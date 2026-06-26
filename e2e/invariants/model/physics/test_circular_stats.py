"""§7.4/§9 — von Mises circular statistics."""

from __future__ import annotations

import numpy as np

from synthetic.physics.circular import (
    kappa_from_resultant,
    mean_direction,
    resultant_length,
    sigma_circ,
    vonmises_nll,
)


def test_kappa_and_mean_recovery():
    rng = np.random.default_rng(7)
    mu, kappa = 0.8, 4.0
    samples = rng.vonmises(mu, kappa, size=50_000)

    assert abs(mean_direction(samples) - mu) < 0.02
    est = kappa_from_resultant(resultant_length(samples))
    assert abs(est - kappa) / kappa < 0.1


def test_sigma_circ_monotone():
    # Higher concentration -> smaller circular spread.
    assert sigma_circ(1.0) > sigma_circ(10.0) > sigma_circ(100.0)
    # Large-kappa limit approaches 1/sqrt(kappa).
    assert np.isclose(sigma_circ(200.0), 1.0 / np.sqrt(200.0), rtol=0.05)


def test_nll_minimized_at_truth():
    mu, kappa = 1.2, 6.0
    here = vonmises_nll(mu, mu, kappa)
    assert here < vonmises_nll(mu, mu + 0.4, kappa)
    assert here < vonmises_nll(mu, mu - 0.4, kappa)
