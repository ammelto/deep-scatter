"""§10 — resolvable vs ambiguous bucketing (failing fields are routed, not dropped)."""

from __future__ import annotations

import numpy as np

from synthetic.sampling.validity import classify


def test_elongated_mass_sorted_is_resolvable(params):
    rng = np.random.default_rng(1)
    n = 200
    t = np.linspace(-8_000, 8_000, n)  # along-axis coordinate
    e = t + rng.normal(0, 100, n)
    north = rng.normal(0, 150, n)  # narrow cross-axis
    mass = np.exp(t / 4_000.0)  # mass correlated with along-axis position
    res = classify(e, north, mass, params)
    assert res.bucket == "resolvable"
    assert res.aspect_ratio >= params.eta
    assert abs(res.cov_mass_axis) >= params.cov_eps


def test_round_blob_is_ambiguous(params):
    rng = np.random.default_rng(2)
    e = rng.normal(0, 1_000, 200)
    north = rng.normal(0, 1_000, 200)
    mass = rng.uniform(0.1, 10, 200)
    res = classify(e, north, mass, params)
    assert res.bucket == "ambiguous"
    assert res.aspect_ratio < params.eta


def test_sparse_field_is_ambiguous(params):
    e = np.array([0.0, 5_000.0, 10_000.0])
    north = np.array([0.0, 10.0, -5.0])
    mass = np.array([1.0, 2.0, 3.0])
    res = classify(e, north, mass, params)  # n < n_min_valid
    assert res.bucket == "ambiguous"
