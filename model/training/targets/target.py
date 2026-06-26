"""The Monte-Carlo target ``p*`` (training.md §3, §6, §10).

For a fixed cone we cannot average infinitely many trajectories, so we sample a few,
render each one's fragment footprint, accumulate, and normalise:

    p*_ij = (1/N) sum_k  footprint(tau_k) in cell ij,   tau_k ~ pi(tau | c).

``p*`` is an *unbiased* estimate of the true field ``P`` (§3); because cross-entropy is
linear in the target, even a small ``N`` gives an unbiased training gradient (§6), so we
resample a fresh ``p*`` every step rather than precomputing.

We assemble the footprint from the forward primitives directly and **skip** the recovery
and validity operators: those model observation bias, which is not part of the true
field ``P``. The target is therefore the pre-recovery, mass-weighted landing density.
"""

from __future__ import annotations

import numpy as np

from synthetic.physics import darkflight
from synthetic.physics.atmosphere import ExponentialAtmosphere
from synthetic.physics.trajectory import Label, burst_point, launch_velocity
from synthetic.sampling.population import (
    ballistic_coeff,
    sample_densities,
    sample_ejection,
    sample_masses,
)
from training.config import TrainConfig
from training.geometry.cone import Cone, cone_to_params
from training.geometry.grid import CanonicalGrid, normalize


def _truncnorm(rng: np.random.Generator, mu: float, sigma: float, lo: float, hi: float) -> float:
    """Truncated normal via rejection (mirrors ``synthetic.physics.trajectory._truncnorm``)."""

    if sigma <= 0.0:
        return mu
    while True:
        x = rng.normal(mu, sigma)
        if lo <= x <= hi:
            return x


def _footprint(rng: np.random.Generator, cone: Cone, p) -> tuple[np.ndarray, np.ndarray]:
    """One trajectory's fragment landings ``(e, n)`` and masses, in the canonical frame.

    The azimuth is drawn about 0 with the cone's ``sigma_alpha`` (canonical frame);
    entry angle keeps the generator's truncated-normal prior; speed and burst altitude
    are the cone's fixed values (``v_min == v_max``, ``hb_min == hb_max``).
    """

    alpha = _truncnorm(rng, 0.0, cone.sigma_alpha, -np.pi, np.pi)
    theta = _truncnorm(rng, p.theta0, p.sigma_theta, p.theta_min, p.theta_max)
    label = Label(alpha=alpha, theta=theta, v=p.v_min, h_b=p.hb_min)

    count = p.count_min  # fixed per cone (count_min == count_max)
    masses = sample_masses(rng, count, p)
    densities = sample_densities(rng, count, p)
    beta = ballistic_coeff(masses, densities, p.c_d)

    atmosphere = ExponentialAtmosphere(p.rho0, p.scale_height, (cone.wind_e, cone.wind_n, 0.0))
    b = burst_point(label)
    v0 = launch_velocity(label) + sample_ejection(rng, count, p.frag_vel_sigma)
    landings = darkflight.integrate(
        b,
        v0,
        beta,
        atmosphere,
        g=p.g,
        dt=p.dt,
        max_steps=p.max_steps,
        rtol=p.rtol,
        atol=p.atol,
        dt_max=p.dt_max,
    )
    return landings[:, 0], landings[:, 1], masses


def build_target(rng: np.random.Generator, cone: Cone, cfg: TrainConfig) -> np.ndarray:
    """Build ``p*`` for one cone: average ``cfg.n_per_cone`` footprints on the grid."""

    p = cone_to_params(cone)
    cg = CanonicalGrid(cfg)
    acc = np.zeros((cfg.grid, cfg.grid), dtype=float)
    for _ in range(cfg.n_per_cone):
        e, n, mass = _footprint(rng, cone, p)
        acc += cg.bin_mass(e, n, mass)
    return normalize(acc)


def build_batch(
    rng: np.random.Generator, cones: list[Cone], cfg: TrainConfig
) -> np.ndarray:
    """Stack of targets ``(B, grid, grid)`` for a batch of cones."""

    return np.stack([build_target(rng, c, cfg) for c in cones], axis=0)
