"""§3 — bounded-Pareto masses and the ballistic-coefficient scaling."""

from __future__ import annotations

import numpy as np

from synthetic.sampling.population import ballistic_coeff, sample_masses


def _bounded_pareto_ratio(m_lo: float, m_hi: float, s: float, m_min: float, m_max: float) -> float:
    """Analytic ``N(>m_lo)/N(>m_hi)`` for the bounded Pareto."""

    tail = lambda m: m ** (-s) - m_max ** (-s)  # noqa: E731
    return tail(m_lo) / tail(m_hi)


def test_pareto_tail_ratio(params, rng):
    masses = sample_masses(rng, 200_000, params)
    assert masses.min() >= params.m_min - 1e-9
    assert masses.max() <= params.m_max + 1e-6

    empirical = (masses > 0.1).sum() / (masses > 1.0).sum()
    expected = _bounded_pareto_ratio(0.1, 1.0, params.pareto_s, params.m_min, params.m_max)
    assert abs(empirical - expected) / expected < 0.05


def test_ballistic_coeff_scaling():
    # beta ~ rho^(2/3) m^(1/3): doubling each scales beta predictably.
    base = ballistic_coeff(np.array([1.0]), np.array([3400.0]), 1.0)[0]
    heavier = ballistic_coeff(np.array([8.0]), np.array([3400.0]), 1.0)[0]
    denser = ballistic_coeff(np.array([1.0]), np.array([6800.0]), 1.0)[0]

    assert np.isclose(heavier / base, 8.0 ** (1.0 / 3.0))
    assert np.isclose(denser / base, 2.0 ** (2.0 / 3.0))
