"""Mass-weighted footprint ellipse properties (synthetic.physics.ellipse)."""

from __future__ import annotations

import numpy as np

from synthetic.physics.ellipse import mass_weighted_ellipse


def test_center_is_mass_centroid():
    e = np.array([0.0, 10.0, 0.0, 10.0])
    n = np.array([0.0, 0.0, 10.0, 10.0])
    el = mass_weighted_ellipse(e, n, np.ones(4))
    assert np.isclose(el.center_e, 5.0)
    assert np.isclose(el.center_n, 5.0)


def test_heavier_fragment_pulls_center():
    e = np.array([0.0, 100.0])
    n = np.zeros(2)
    el = mass_weighted_ellipse(e, n, np.array([1.0, 9.0]))
    assert el.center_e > 50.0  # pulled toward the heavy stone at E=100


def test_mass_weighting_differs_from_unweighted():
    e = np.array([0.0, 100.0])
    n = np.zeros(2)
    weighted = mass_weighted_ellipse(e, n, np.array([1.0, 9.0])).center_e
    plain = mass_weighted_ellipse(e, n, np.array([1.0, 1.0])).center_e
    assert not np.isclose(weighted, plain)


def test_elongation_sets_axes_and_bearing():
    rng = np.random.default_rng(0)
    n = rng.normal(0.0, 100.0, 500)  # spread mostly along North
    e = rng.normal(0.0, 5.0, 500)
    el = mass_weighted_ellipse(e, n, np.ones(500))
    assert el.semi_major_m > 3.0 * el.semi_minor_m
    # Major axis ~ North -> bearing near 0 or 180 (an axis is undirected).
    assert min(el.bearing_deg, 180.0 - el.bearing_deg) < 10.0


def test_covariance_is_psd():
    rng = np.random.default_rng(1)
    e = rng.normal(0.0, 30.0, 200)
    n = rng.normal(0.0, 10.0, 200)
    m = np.abs(rng.normal(5.0, 1.0, 200))
    el = mass_weighted_ellipse(e, n, m)
    cov = np.array([[el.cov_ee, el.cov_en], [el.cov_en, el.cov_nn]])
    assert (np.linalg.eigvalsh(cov) >= -1e-9).all()


def test_degenerate_inputs_are_safe():
    empty = mass_weighted_ellipse(np.array([]), np.array([]), np.array([]))
    assert empty.semi_major_m == 0.0
    one = mass_weighted_ellipse(np.array([3.0]), np.array([4.0]), np.array([2.0]))
    assert np.isclose(one.center_e, 3.0)
    assert one.cov_ee == 0.0
