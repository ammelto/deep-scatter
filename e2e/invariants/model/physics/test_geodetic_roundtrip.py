"""§6 — ENU -> geodetic -> ENU is the identity."""

from __future__ import annotations

import numpy as np

from synthetic.physics.geodetic import enu_to_geodetic, geodetic_to_enu

_R = 6_371_000.0


def test_roundtrip_grid():
    lat1, lon1 = np.radians(41.5), np.radians(-87.7)
    e = np.linspace(-60_000, 60_000, 25)
    n = np.linspace(-60_000, 60_000, 25)
    ee, nn = np.meshgrid(e, n)
    ee, nn = ee.ravel(), nn.ravel()

    lat2, lon2 = enu_to_geodetic(ee, nn, lat1, lon1, _R)
    e_back, n_back = geodetic_to_enu(lat2, lon2, lat1, lon1, _R)

    np.testing.assert_allclose(e_back, ee, atol=1e-3)
    np.testing.assert_allclose(n_back, nn, atol=1e-3)


def test_bearing_and_range():
    # A pure-East offset has bearing 90 deg and the given range.
    lat1, lon1 = 0.0, 0.0
    lat2, lon2 = enu_to_geodetic(np.array([10_000.0]), np.array([0.0]), lat1, lon1, _R)
    e_back, n_back = geodetic_to_enu(lat2, lon2, lat1, lon1, _R)
    assert np.isclose(e_back[0], 10_000.0, atol=1e-3)
    assert abs(n_back[0]) < 1e-3
