"""Placement on the globe (model.md §6).

Convert each ENU landing to geodetic coordinates about the impact site using the
spherical destination formula, with horizontal range ``r = ||x||`` and bearing
``atan2(E, N)`` (note the E, N order). The inverse (geodetic -> ENU) is provided
for round-trip testing. All latitudes/longitudes are in **radians**.
"""

from __future__ import annotations

import numpy as np


def enu_to_geodetic(
    e: np.ndarray, n: np.ndarray, lat1: float, lon1: float, r_earth: float
) -> tuple[np.ndarray, np.ndarray]:
    """ENU offsets ``(E, N)`` metres -> geodetic ``(lat, lon)`` radians."""

    r = np.hypot(e, n)
    bearing = np.arctan2(e, n)
    delta = r / r_earth

    lat2 = np.arcsin(
        np.sin(lat1) * np.cos(delta) + np.cos(lat1) * np.sin(delta) * np.cos(bearing)
    )
    lon2 = lon1 + np.arctan2(
        np.sin(bearing) * np.sin(delta) * np.cos(lat1),
        np.cos(delta) - np.sin(lat1) * np.sin(lat2),
    )
    return lat2, lon2


def geodetic_to_enu(
    lat2: np.ndarray, lon2: np.ndarray, lat1: float, lon1: float, r_earth: float
) -> tuple[np.ndarray, np.ndarray]:
    """Geodetic ``(lat, lon)`` radians -> ENU offsets ``(E, N)`` metres (inverse)."""

    dlat = lat2 - lat1
    dlon = lon2 - lon1
    a = np.sin(dlat / 2.0) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin(dlon / 2.0) ** 2
    delta = 2.0 * np.arctan2(np.sqrt(a), np.sqrt(1.0 - a))
    r = r_earth * delta

    bearing = np.arctan2(
        np.sin(dlon) * np.cos(lat2),
        np.cos(lat1) * np.sin(lat2) - np.sin(lat1) * np.cos(lat2) * np.cos(dlon),
    )
    return r * np.sin(bearing), r * np.cos(bearing)
