"""§7.2 — ERA5 geopotential->height and virtual-temperature density transforms."""

from __future__ import annotations

import numpy as np

from synthetic.conditioned.era.era5 import air_density, geometric_height, profile_from_levels


def test_geometric_height_formula():
    # At geopotential height z, geometric height slightly exceeds z (Re/(Re-z) > 1).
    g0, r_e = 9.80665, 6_371_000.0
    z_geo = 30_000.0
    geopotential = z_geo * g0
    h = geometric_height(np.array([geopotential]))[0]
    assert h > z_geo
    assert np.isclose(h, r_e * z_geo / (r_e - z_geo))


def test_air_density_virtual_temperature():
    # Humid air is less dense than dry air at the same p, T (virtual temp raises Tv).
    p, t = np.array([90_000.0]), np.array([280.0])
    dry = air_density(p, t, np.array([0.0]))[0]
    humid = air_density(p, t, np.array([0.01]))[0]
    assert humid < dry
    assert np.isclose(dry, 90_000.0 / (287.05 * 280.0))


def test_profile_interpolation_monotone():
    # Levels supplied top-down (descending height) to exercise the internal sort.
    geopotential = (np.array([0.0, 5_000.0, 12_000.0, 20_000.0, 30_000.0]) * 9.80665)[::-1]
    temperature = np.array([288.0, 255.0, 220.0, 217.0, 227.0])[::-1]
    pressure = np.array([101_325.0, 54_000.0, 19_000.0, 5_500.0, 1_200.0])[::-1]
    humidity = np.array([0.008, 0.002, 1e-5, 1e-6, 1e-6])[::-1]
    u = np.array([5.0, 12.0, 25.0, 30.0, 20.0])[::-1]
    v = np.array([-2.0, 3.0, 8.0, 10.0, 5.0])[::-1]

    atm = profile_from_levels(geopotential, temperature, pressure, humidity, u, v)
    assert np.all(np.diff(atm.heights) > 0)  # sorted ascending for np.interp
    # Density falls off with height.
    assert atm.density(np.array(1_000.0)) > atm.density(np.array(25_000.0))
    # Wind returns an (E, N, 0) vector.
    w = atm.wind(np.array(12_000.0))
    assert w.shape == (3,)
    assert w[2] == 0.0
