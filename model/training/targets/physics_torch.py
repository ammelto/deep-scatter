"""Dark flight on the GPU — a torch port of ``synthetic.physics.darkflight`` (model.md §4).

A line-for-line reimplementation of the vectorised, adaptive step-doubling RK4 in
PyTorch so trajectory integration — the training bottleneck — runs on the same device as
the network and the Sinkhorn loss. The algorithm (shared adaptive step bounded by the
most dynamic active fragment, per-fragment ground termination by linear interpolation) is
identical to the NumPy version; ``test_training_physics_torch.py`` guards the equivalence
within metres.

The atmosphere is inlined as the analytic exponential model with a *per-fragment*
horizontal wind (each fragment inherits its cone's constant wind), which is all the
trainer needs; the ERA5 seam is not ported.
"""

from __future__ import annotations

import torch

# Step-size controller constants (match synthetic.physics.darkflight).
_SAFETY = 0.9
_MIN_FACTOR = 0.2
_MAX_FACTOR = 10.0
_RK4_ORDER = 4
_EXTRAP_DENOM = 2**_RK4_ORDER - 1  # 15, the Richardson factor for RK4


def _accel(
    r: torch.Tensor,
    v: torch.Tensor,
    beta: torch.Tensor,
    wind: torch.Tensor,
    rho0: float,
    scale_height: float,
    g: float,
) -> torch.Tensor:
    """Acceleration ``-(rho/2beta)||v-w||(v-w) + g`` for a batch of fragments.

    Height is clamped at ``>= 0`` for the density lookup so a transient sub-ground
    overshoot cannot blow up the exponential density (matches the NumPy core).
    """

    h = r[:, 2].clamp_min(0.0)
    rho = rho0 * torch.exp(-h / scale_height)
    rel = v - wind
    speed = torch.linalg.vector_norm(rel, dim=1)
    a = (-(rho / (2.0 * beta)) * speed).unsqueeze(1) * rel
    a = a.clone()
    a[:, 2] = a[:, 2] - g
    return a


def _rk4_step(
    r: torch.Tensor,
    v: torch.Tensor,
    beta: torch.Tensor,
    wind: torch.Tensor,
    rho0: float,
    scale_height: float,
    g: float,
    dt: float,
) -> tuple[torch.Tensor, torch.Tensor]:
    """One classical RK4 step of the coupled ``(r, v)`` system."""

    k1r, k1v = v, _accel(r, v, beta, wind, rho0, scale_height, g)
    k2r = v + 0.5 * dt * k1v
    k2v = _accel(r + 0.5 * dt * k1r, k2r, beta, wind, rho0, scale_height, g)
    k3r = v + 0.5 * dt * k2v
    k3v = _accel(r + 0.5 * dt * k2r, k3r, beta, wind, rho0, scale_height, g)
    k4r = v + dt * k3v
    k4v = _accel(r + dt * k3r, k4r, beta, wind, rho0, scale_height, g)
    new_r = r + dt / 6.0 * (k1r + 2.0 * k2r + 2.0 * k3r + k4r)
    new_v = v + dt / 6.0 * (k1v + 2.0 * k2v + 2.0 * k3v + k4v)
    return new_r, new_v


def _error_norm(
    r: torch.Tensor,
    v: torch.Tensor,
    half_r: torch.Tensor,
    half_v: torch.Tensor,
    err_r: torch.Tensor,
    err_v: torch.Tensor,
    active: torch.Tensor,
    rtol: float,
    atol: float,
) -> torch.Tensor:
    """RMS of the scaled local error over the *active* fragments and all components.

    Computed over the full ``(N, 6)`` tensors with inactive (landed) fragments masked
    out, matching ``synthetic.physics.darkflight`` (mean over active fragments × components) while
    avoiding the host-side compaction that would force a device sync each step.
    """

    y_old = torch.cat([r, v], dim=1)
    y_new = torch.cat([half_r, half_v], dim=1)
    err = torch.cat([err_r, err_v], dim=1)
    scale = atol + rtol * torch.maximum(y_old.abs(), y_new.abs())
    sq = (err / scale) ** 2
    mask = active.unsqueeze(1)
    denom = active.sum().clamp_min(1) * sq.shape[1]
    return torch.sqrt((sq * mask).sum() / denom)


def integrate(
    b: torch.Tensor,
    v0: torch.Tensor,
    beta: torch.Tensor,
    wind: torch.Tensor,
    *,
    rho0: float,
    scale_height: float,
    g: float,
    dt: float,
    max_steps: int,
    rtol: float = 1e-6,
    atol: float = 1e-3,
    dt_max: float = 10.0,
    break_check_every: int = 32,
) -> torch.Tensor:
    """Integrate every fragment to ground; return landing ``(N, 2)`` in ENU metres.

    ``b``/``v0``/``wind`` are ``(N, 3)`` and ``beta`` is ``(N,)``, all on the same device
    and dtype. Same adaptive step-doubling algorithm as ``synthetic.physics.darkflight.integrate``,
    but **GPU-shaped**: every step operates on the full batch with landed fragments masked
    (rather than compacted via ``nonzero``), and the only per-step host sync is reading the
    scalar error norm for the step controller. The all-landed early exit is checked every
    ``break_check_every`` steps to keep that sync off the hot path.
    """

    n = beta.shape[0]
    r = b.clone()
    v = v0.clone()
    active = torch.ones(n, dtype=torch.bool, device=beta.device)
    landings = torch.full((n, 2), float("nan"), dtype=beta.dtype, device=beta.device)
    step = float(dt)

    for it in range(max_steps):
        full_r, full_v = _rk4_step(r, v, beta, wind, rho0, scale_height, g, step)
        half_r, half_v = _rk4_step(r, v, beta, wind, rho0, scale_height, g, 0.5 * step)
        half_r, half_v = _rk4_step(half_r, half_v, beta, wind, rho0, scale_height, g, 0.5 * step)

        err_r = (half_r - full_r) / _EXTRAP_DENOM
        err_v = (half_v - full_v) / _EXTRAP_DENOM
        err_norm = float(_error_norm(r, v, half_r, half_v, err_r, err_v, active, rtol, atol))

        if err_norm > 1.0:
            step *= max(_MIN_FACTOR, _SAFETY * err_norm**-0.2)
            continue

        new_r = half_r + err_r
        new_v = half_v + err_v

        crossed = active & (new_r[:, 2] <= 0.0)
        cp, cn = r[:, 2], new_r[:, 2]
        frac = (cp / (cp - cn)).unsqueeze(1)
        land = r[:, :2] + frac * (new_r[:, :2] - r[:, :2])
        landings = torch.where(crossed.unsqueeze(1), land, landings)

        advance = (active & ~crossed).unsqueeze(1)
        r = torch.where(advance, new_r, r)
        v = torch.where(advance, new_v, v)
        active = active & ~crossed

        factor = _MAX_FACTOR if err_norm == 0.0 else min(_MAX_FACTOR, _SAFETY * err_norm**-0.2)
        step = min(dt_max, step * factor)

        if it % break_check_every == 0 and not bool(active.any()):
            break

    # Fragments that never reached the ground keep their last horizontal position.
    return torch.where(active.unsqueeze(1), r[:, :2], landings)
