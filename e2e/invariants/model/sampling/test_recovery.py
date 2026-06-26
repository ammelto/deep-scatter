"""§8 — recovery bias monotonicity and observation corruption."""

from __future__ import annotations

import numpy as np

from synthetic.sampling.recovery import apply_recovery, keep_probability


def test_pkeep_increases_with_mass(params):
    e = np.array([100.0, 100.0])
    n = np.array([0.0, 0.0])
    mass = np.array([0.01, 100.0])
    terrain = np.zeros(2)
    p = keep_probability(e, n, mass, terrain, 0.0, params)
    assert p[1] > p[0]  # heavier fragment more likely kept


def test_pkeep_increases_with_proximity(params):
    # Same mass; one on the fall line, one far off it (bearing 0 -> corridor along N).
    mass = np.array([1.0, 1.0])
    terrain = np.zeros(2)
    e = np.array([0.0, 50_000.0])  # perpendicular offset from the corridor
    n = np.array([0.0, 0.0])
    p = keep_probability(e, n, mass, terrain, 0.0, params)
    assert p[0] > p[1]


def test_apply_recovery_corrupts_and_drops(params):
    rng = np.random.default_rng(5)
    n = 500
    e = rng.normal(0, 5_000, n)
    north = rng.normal(0, 5_000, n)
    mass = rng.uniform(0.1, 50, n)

    rec = apply_recovery(rng, e, north, mass, 0.0, params)
    assert rec.kept.dtype == bool
    assert rec.e.shape == e.shape
    # Unkept fragments keep their true coordinates; kept ones are jittered.
    np.testing.assert_array_equal(rec.e[~rec.kept], e[~rec.kept])
    assert not np.allclose(rec.e[rec.kept], e[rec.kept])
    # Some kept fragments have their mass record dropped (NaN).
    assert np.isnan(rec.mass[rec.kept]).any()


def test_empty_field_does_not_crash(params):
    rng = np.random.default_rng(6)
    empty = np.array([])
    rec = apply_recovery(rng, empty, empty, empty, 0.0, params)
    assert rec.kept.size == 0
