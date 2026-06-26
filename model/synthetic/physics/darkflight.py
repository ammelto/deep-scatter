"""Forward dark flight (model.md §4).

Each fragment integrates from ``(b, v0)`` to the ground ``h = 0`` under quadratic
drag in the atmosphere/wind supplied by an ``AtmosphereProvider``:

    dr/dt = v,  dv/dt = -(rho(h)/(2*beta)) * ||v - w|| * (v - w) + g.

The integrator is a **vectorised, adaptive-step RK4** over all fragments at once,
with per-fragment ground termination: a fragment that crosses ``h <= 0`` on a step
is frozen and its landing recorded by linearly interpolating ``E, N`` at the
``h = 0`` crossing.

Why adaptive, and why still custom
----------------------------------
A fragment's dynamics have two regimes: a short, sharp deceleration right after the
burst, then a long, smooth descent at terminal velocity. A *fixed* step must be tiny
for the transient, which then wastes tens of thousands of steps on the smooth tail —
the small-``beta`` (low terminal velocity) fragments dominated the original runtime by
falling for thousands of seconds at ``dt = 0.05``.

The step size is now controlled by **step doubling** (Richardson extrapolation of the
order-4 RK4): each attempt compares one full step against two half steps, forms a
local error estimate, and grows/shrinks a single *shared* step to hold the error near
tolerance. The shared step is bounded by the most dynamic *active* fragment, but the
fast fragments are heavy/ballistic and land within seconds, after which the step grows
freely across the smooth terminal tail. ``scipy.solve_ivp`` still cannot do this in
batch (one adaptive controller, one scalar event), so the integrator stays custom;
``solve_ivp`` instead guards it as a single-fragment oracle in the tests.
"""

from __future__ import annotations

import numpy as np

from synthetic.physics.atmosphere import AtmosphereProvider

# Step-size controller constants (standard embedded-RK values).
_SAFETY = 0.9
_MIN_FACTOR = 0.2
_MAX_FACTOR = 10.0
_RK4_ORDER = 4
_EXTRAP_DENOM = 2**_RK4_ORDER - 1  # 15, the Richardson factor for RK4


def _accel(
    r: np.ndarray, v: np.ndarray, beta: np.ndarray, atmosphere: AtmosphereProvider, g: float
) -> np.ndarray:
    """Acceleration ``-(rho/2beta)||v-w||(v-w) + g`` for a batch of fragments.

    Height is clamped at ``>= 0`` for the atmosphere lookup so that a step which
    transiently overshoots below the ground (before the crossing is recorded) cannot
    blow up the exponential density and destabilise the controller.
    """

    h = np.maximum(r[:, 2], 0.0)
    rho = atmosphere.density(h)
    w = atmosphere.wind(h)
    rel = v - w
    speed = np.sqrt(np.einsum("ij,ij->i", rel, rel))
    a = (-(rho / (2.0 * beta)) * speed)[:, None] * rel
    a[:, 2] -= g
    return a


def _rk4_step(
    r: np.ndarray,
    v: np.ndarray,
    beta: np.ndarray,
    atmosphere: AtmosphereProvider,
    g: float,
    dt: float,
) -> tuple[np.ndarray, np.ndarray]:
    """One classical RK4 step of the coupled ``(r, v)`` system."""

    k1r, k1v = v, _accel(r, v, beta, atmosphere, g)
    k2r = v + 0.5 * dt * k1v
    k2v = _accel(r + 0.5 * dt * k1r, k2r, beta, atmosphere, g)
    k3r = v + 0.5 * dt * k2v
    k3v = _accel(r + 0.5 * dt * k2r, k3r, beta, atmosphere, g)
    k4r = v + dt * k3v
    k4v = _accel(r + dt * k3r, k4r, beta, atmosphere, g)
    new_r = r + dt / 6.0 * (k1r + 2.0 * k2r + 2.0 * k3r + k4r)
    new_v = v + dt / 6.0 * (k1v + 2.0 * k2v + 2.0 * k3v + k4v)
    return new_r, new_v


def _error_norm(
    rr: np.ndarray,
    vv: np.ndarray,
    half_r: np.ndarray,
    half_v: np.ndarray,
    err_r: np.ndarray,
    err_v: np.ndarray,
    rtol: float,
    atol: float,
) -> float:
    """RMS of the scaled local error over all active fragments and components."""

    y_old = np.concatenate([rr, vv], axis=1)
    y_new = np.concatenate([half_r, half_v], axis=1)
    err = np.concatenate([err_r, err_v], axis=1)
    scale = atol + rtol * np.maximum(np.abs(y_old), np.abs(y_new))
    return float(np.sqrt(np.mean((err / scale) ** 2)))


def integrate(
    b: np.ndarray,
    v0: np.ndarray,
    beta: np.ndarray,
    atmosphere: AtmosphereProvider,
    *,
    g: float,
    dt: float,
    max_steps: int,
    rtol: float = 1e-6,
    atol: float = 1e-3,
    dt_max: float = 10.0,
) -> np.ndarray:
    """Integrate every fragment to ground; return landing ``(N, 2)`` in ENU metres.

    ``b`` and ``v0`` may be a single ``(3,)`` state (broadcast to all fragments) or a
    per-fragment ``(N, 3)`` array; ``beta`` is ``(N,)``. ``dt`` is the *initial* step,
    which the controller adapts within ``(0, dt_max]`` to keep the step doubling error
    near ``atol + rtol * |y|``. ``max_steps`` bounds step *attempts* (accepted plus
    rejected) as a safety cap.
    """

    beta = np.asarray(beta, dtype=float)
    n = beta.shape[0]
    r = np.array(np.broadcast_to(b, (n, 3)), dtype=float)
    v = np.array(np.broadcast_to(v0, (n, 3)), dtype=float)

    active = np.ones(n, dtype=bool)
    landings = np.full((n, 2), np.nan)
    step = float(dt)

    for _ in range(max_steps):
        idx = np.flatnonzero(active)
        if idx.size == 0:
            break
        rr, vv, bb = r[idx], v[idx], beta[idx]

        full_r, full_v = _rk4_step(rr, vv, bb, atmosphere, g, step)
        half_r, half_v = _rk4_step(rr, vv, bb, atmosphere, g, 0.5 * step)
        half_r, half_v = _rk4_step(half_r, half_v, bb, atmosphere, g, 0.5 * step)

        # Richardson error of the two-half-step solution, and its order-5 extrapolation.
        err_r = (half_r - full_r) / _EXTRAP_DENOM
        err_v = (half_v - full_v) / _EXTRAP_DENOM
        err_norm = _error_norm(rr, vv, half_r, half_v, err_r, err_v, rtol, atol)

        if err_norm > 1.0:
            # Reject: shrink the step and retry from the same state.
            step *= max(_MIN_FACTOR, _SAFETY * err_norm**-0.2)
            continue

        new_r = half_r + err_r
        new_v = half_v + err_v

        h_prev, h_new = rr[:, 2], new_r[:, 2]
        crossed = h_new <= 0.0
        if crossed.any():
            cp, cn = h_prev[crossed], h_new[crossed]
            frac = cp / (cp - cn)
            land = rr[crossed, :2] + frac[:, None] * (new_r[crossed, :2] - rr[crossed, :2])
            landings[idx[crossed]] = land
            active[idx[crossed]] = False

        keep = ~crossed
        if keep.any():
            kept = idx[keep]
            r[kept], v[kept] = new_r[keep], new_v[keep]

        factor = _MAX_FACTOR if err_norm == 0.0 else min(_MAX_FACTOR, _SAFETY * err_norm**-0.2)
        step = min(dt_max, step * factor)

    # Any fragment that never reached the ground within max_steps falls back to its
    # last horizontal position; the validity filter (§10) handles degenerate fields.
    stuck = np.flatnonzero(active)
    if stuck.size:
        landings[stuck] = r[stuck, :2]
    return landings


def integrate_path(
    b: np.ndarray,
    v0: np.ndarray,
    beta: float,
    atmosphere: AtmosphereProvider,
    *,
    g: float,
    dt: float,
    max_steps: int,
    rtol: float = 1e-6,
    atol: float = 1e-3,
    dt_max: float = 10.0,
    max_points: int = 48,
) -> np.ndarray:
    """Integrate a *single* fragment to ground, returning its ENU path ``(M, 3)``.

    Unlike :func:`integrate` (which batches fragments and keeps only landings), this
    records the full trajectory polyline — burst point through the ground crossing —
    for visualizing the §1 "bundle of trajectories". It reuses the same adaptive
    step-doubling controller and per-step physics, so a path here matches the landing
    :func:`integrate` would produce. The result is subsampled to at most ``max_points``
    vertices (evenly along the accepted-step sequence) so the polyline stays compact.
    """

    r = np.asarray(b, dtype=float).reshape(1, 3)
    v = np.asarray(v0, dtype=float).reshape(1, 3)
    beta_arr = np.array([beta], dtype=float)
    path: list[np.ndarray] = [r[0].copy()]
    step = float(dt)

    for _ in range(max_steps):
        full_r, full_v = _rk4_step(r, v, beta_arr, atmosphere, g, step)
        half_r, half_v = _rk4_step(r, v, beta_arr, atmosphere, g, 0.5 * step)
        half_r, half_v = _rk4_step(half_r, half_v, beta_arr, atmosphere, g, 0.5 * step)

        err_r = (half_r - full_r) / _EXTRAP_DENOM
        err_v = (half_v - full_v) / _EXTRAP_DENOM
        err_norm = _error_norm(r, v, half_r, half_v, err_r, err_v, rtol, atol)
        if err_norm > 1.0:
            step *= max(_MIN_FACTOR, _SAFETY * err_norm**-0.2)
            continue

        new_r = half_r + err_r
        new_v = half_v + err_v

        if new_r[0, 2] <= 0.0:
            # Linearly interpolate the ground crossing, then stop.
            cp, cn = r[0, 2], new_r[0, 2]
            frac = cp / (cp - cn)
            ground = r[0] + frac * (new_r[0] - r[0])
            ground[2] = 0.0
            path.append(ground)
            break

        r, v = new_r, new_v
        path.append(r[0].copy())
        factor = _MAX_FACTOR if err_norm == 0.0 else min(_MAX_FACTOR, _SAFETY * err_norm**-0.2)
        step = min(dt_max, step * factor)
    else:
        path.append(r[0].copy())  # never reached the ground; keep the last state

    pts = np.asarray(path)
    if pts.shape[0] > max_points:
        keep = np.linspace(0, pts.shape[0] - 1, max_points).round().astype(int)
        pts = pts[keep]
    return pts
