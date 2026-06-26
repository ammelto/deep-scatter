"""On-device Monte-Carlo targets ``p*`` (training.md §3) — the GPU path.

A torch reimplementation of ``target.build_target`` that samples trajectories and
fragment populations, integrates dark flight (``physics_torch``), and bins mass-weighted
landings onto the canonical grid — all on one device, so an entire batch of cones is
turned into targets without a Python loop over trajectories or a CPU round-trip. The
forward maths matches the NumPy generator (``synthetic``); only the execution moves.

Per-cone uncertainty knobs come from the cone; population/atmosphere/integrator constants
come from ``Params`` defaults (as on the NumPy path via ``cone_to_params``).
"""

from __future__ import annotations

import math

import torch

from synthetic.sampling.params import Params
from training.config import TrainConfig
from training.geometry.cone import Cone

_SQRT2 = math.sqrt(2.0)


def _truncnorm(
    mu: torch.Tensor,
    sigma: torch.Tensor,
    lo: float,
    hi: float,
    gen: torch.Generator | None,
) -> torch.Tensor:
    """Truncated normal by inverse-CDF (vectorised; ``mu``/``sigma`` are per-sample)."""

    device, dtype = mu.device, mu.dtype
    a = (lo - mu) / sigma
    b = (hi - mu) / sigma
    phi_a = 0.5 * (1.0 + torch.erf(a / _SQRT2))
    phi_b = 0.5 * (1.0 + torch.erf(b / _SQRT2))
    u = torch.rand(mu.shape, generator=gen, device=device, dtype=dtype)
    p = phi_a + u * (phi_b - phi_a)
    z = _SQRT2 * torch.erfinv((2.0 * p - 1.0).clamp(-0.999999, 0.999999))
    return mu + sigma * z


def _cone_columns(
    cones: list[Cone], device: torch.device, dtype: torch.dtype
) -> dict[str, torch.Tensor]:
    """Stack a batch of cones into per-field tensors ``(B,)``."""

    def col(fn) -> torch.Tensor:
        return torch.tensor([fn(c) for c in cones], device=device, dtype=dtype)

    return {
        "theta0": col(lambda c: c.theta0),
        "sigma_theta": col(lambda c: c.sigma_theta),
        "sigma_alpha": col(lambda c: c.sigma_alpha),
        "v": col(lambda c: c.v_center),
        "hb": col(lambda c: c.hb_center),
        "wind_e": col(lambda c: c.wind_e),
        "wind_n": col(lambda c: c.wind_n),
        "pareto_s": col(lambda c: c.pareto_s),
        "m_min": col(lambda c: 10.0**c.log10_m_min),
        "m_max": col(lambda c: 10.0**c.log10_m_max),
        "count": torch.tensor(
            [int(round(10.0**c.log10_count)) for c in cones], device=device, dtype=torch.long
        ),
    }


def build_targets_torch(
    cones: list[Cone],
    cfg: TrainConfig,
    *,
    device: torch.device,
    gen: torch.Generator | None,
    dtype: torch.dtype = torch.float32,
    params: Params | None = None,
) -> torch.Tensor:
    """Build ``p*`` for a batch of cones -> ``(B, grid, grid)`` on ``device``.

    ``gen`` may be ``None`` (uses the device's default RNG, seeded via
    ``torch.manual_seed``) for backends like MPS that don't accept an explicit
    ``torch.Generator``.
    """

    p = params or Params()
    col = _cone_columns(cones, device, dtype)
    n_per = cfg.n_per_cone
    b_size = len(cones)

    # One row per trajectory: n_per trajectories per cone, in cone-major order.
    cone_of_traj = torch.arange(b_size, device=device).repeat_interleave(n_per)
    t = cone_of_traj.numel()

    def per_traj(name: str) -> torch.Tensor:
        return col[name][cone_of_traj]

    theta = _truncnorm(per_traj("theta0"), per_traj("sigma_theta"), p.theta_min, p.theta_max, gen)
    zeros = torch.zeros(t, device=device, dtype=dtype)
    alpha = _truncnorm(zeros, per_traj("sigma_alpha"), -math.pi, math.pi, gen)
    v = per_traj("v")
    hb = per_traj("hb")

    ct, st = torch.cos(theta), torch.sin(theta)
    sa, ca = torch.sin(alpha), torch.cos(alpha)
    d_b = hb / torch.tan(theta)
    burst = torch.stack([d_b * sa, d_b * ca, hb], dim=1)  # (T, 3)
    launch = (v.unsqueeze(1)) * torch.stack([-ct * sa, -ct * ca, -st], dim=1)  # (T, 3)

    # Expand trajectories to fragments: each trajectory drops ``count`` fragments.
    count_of_traj = col["count"][cone_of_traj]  # (T,)
    traj_id = torch.arange(t, device=device).repeat_interleave(count_of_traj)  # (N,)
    cone_id = cone_of_traj[traj_id]  # (N,)
    n_frag = traj_id.numel()

    # Bounded-Pareto masses with per-fragment (per-cone) mass law.
    s = col["pareto_s"][cone_id]
    a_pareto = col["m_min"][cone_id] ** (-s)
    b_pareto = col["m_max"][cone_id] ** (-s)
    u_m = torch.rand(n_frag, generator=gen, device=device, dtype=dtype)
    mass = (a_pareto - u_m * (a_pareto - b_pareto)) ** (-1.0 / s)

    is_iron = torch.rand(n_frag, generator=gen, device=device, dtype=dtype) < p.iron_fraction
    rho_m = torch.where(
        is_iron, torch.full_like(mass, p.rho_iron), torch.full_like(mass, p.rho_stony)
    )
    beta = (1.0 / p.c_d) * (4.0 * rho_m / 3.0) ** (2.0 / 3.0) * (mass / math.pi) ** (1.0 / 3.0)

    ejection = torch.randn(n_frag, 3, generator=gen, device=device, dtype=dtype) * p.frag_vel_sigma
    b_frag = burst[traj_id]
    v0_frag = launch[traj_id] + ejection
    wind_up = torch.zeros(n_frag, device=device, dtype=dtype)
    wind_frag = torch.stack([col["wind_e"][cone_id], col["wind_n"][cone_id], wind_up], dim=1)

    from training.targets.physics_torch import integrate

    landings = integrate(
        b_frag, v0_frag, beta, wind_frag,
        rho0=p.rho0, scale_height=p.scale_height, g=p.g,
        dt=p.dt, max_steps=p.max_steps, rtol=p.rtol, atol=p.atol, dt_max=p.dt_max,
    )

    return _bin(landings, mass, cone_id, b_size, cfg, device)


def _bin(
    landings: torch.Tensor,
    mass: torch.Tensor,
    cone_id: torch.Tensor,
    b_size: int,
    cfg: TrainConfig,
    device: torch.device,
) -> torch.Tensor:
    """Scatter mass-weighted landings into ``(B, grid, grid)`` and normalise per cone."""

    grid, extent, cell = cfg.grid, cfg.extent_m, cfg.cell_m
    e, n = landings[:, 0], landings[:, 1]
    ix = torch.floor((e + extent) / cell).long()
    iy = torch.floor((n + extent) / cell).long()
    in_box = (ix >= 0) & (ix < grid) & (iy >= 0) & (iy < grid)
    valid = in_box & torch.isfinite(e) & torch.isfinite(n)

    flat = cone_id[valid] * (grid * grid) + ix[valid] * grid + iy[valid]
    acc = torch.zeros(b_size * grid * grid, device=device, dtype=mass.dtype)
    acc.scatter_add_(0, flat, mass[valid])
    acc = acc.view(b_size, grid, grid)

    sums = acc.sum(dim=(1, 2), keepdim=True)
    uniform = torch.full_like(acc, 1.0 / (grid * grid))
    return torch.where(sums > 0, acc / sums.clamp_min(1e-30), uniform)
