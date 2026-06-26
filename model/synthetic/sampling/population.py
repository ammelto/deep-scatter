"""Fragment population — count, masses, ballistic coefficient (model.md §3).

Masses follow a bounded Pareto ``N(>m) ~ m^-s`` drawn by inverse CDF. Mass affects
the landing point through one channel only: the ballistic coefficient
``beta = m / (C_d A)``, which for a sphere is ``(1/C_d)(4 rho/3)^(2/3)(m/pi)^(1/3)``,
so ``beta`` scales as ``rho^(2/3) m^(1/3)``.
"""

from __future__ import annotations

import numpy as np

from synthetic.sampling.params import Params


def sample_count(rng: np.random.Generator, p: Params) -> int:
    """Fragment count ``n``, discrete log-uniform on ``[count_min, count_max]``."""

    lo, hi = np.log(p.count_min), np.log(p.count_max)
    return int(round(np.exp(rng.uniform(lo, hi))))


def sample_masses(rng: np.random.Generator, n: int, p: Params) -> np.ndarray:
    """``n`` masses (kg) from the bounded Pareto via inverse CDF (§3)."""

    u = rng.uniform(0.0, 1.0, size=n)
    a = p.m_min ** (-p.pareto_s)
    b = p.m_max ** (-p.pareto_s)
    return (a - u * (a - b)) ** (-1.0 / p.pareto_s)


def sample_densities(rng: np.random.Generator, n: int, p: Params) -> np.ndarray:
    """Per-fragment bulk density (kg/m^3): iron with prob ``iron_fraction``, else stony."""

    is_iron = rng.uniform(0.0, 1.0, size=n) < p.iron_fraction
    return np.where(is_iron, p.rho_iron, p.rho_stony)


def ballistic_coeff(mass: np.ndarray, rho_m: np.ndarray, c_d: float) -> np.ndarray:
    """Ballistic coefficient ``beta`` (kg/m^2) for spheres (§3)."""

    return (1.0 / c_d) * (4.0 * rho_m / 3.0) ** (2.0 / 3.0) * (mass / np.pi) ** (1.0 / 3.0)


def sample_ejection(rng: np.random.Generator, n: int, sigma: float) -> np.ndarray:
    """Per-fragment fragmentation velocity kick ``(n, 3)`` in m/s (model.md §3).

    At breakup the fragments separate with small relative velocities; modelled as an
    isotropic Gaussian ``N(0, sigma^2 I)`` added to the shared launch velocity. The
    transverse component fans same-mass fragments across-track — the source of the
    strewn field's minor-axis width that a mass-only spread cannot produce. Returns
    zeros when ``sigma <= 0`` (the original shared-velocity model).
    """

    if sigma <= 0.0:
        return np.zeros((n, 3))
    return rng.normal(0.0, sigma, size=(n, 3))
