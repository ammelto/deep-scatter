"""The §7 pose transform — fixed, weightless, applied only when *using* the model.

The network predicts a field in the canonical frame (centred at the impact point,
centre azimuth pointing "up" / +N). To place it in the world we rotate by the real
centre azimuth ``alpha0`` and translate to the site — a formula with no weights, so no
gradient flows through it (§7). This mirrors the forward generator's placement
(``synthetic.physics.geodetic``) and the frontend's ENU frame.
"""

from __future__ import annotations

import math

import numpy as np

from synthetic.physics.geodetic import enu_to_geodetic
from synthetic.sampling.params import Params
from training.config import TrainConfig
from training.geometry.grid import CanonicalGrid


def place_field(
    field: np.ndarray,
    alpha0_deg: float,
    site_lat_deg: float,
    site_lng_deg: float,
    cfg: TrainConfig,
    *,
    r_earth: float = Params().r_earth,
) -> dict:
    """Geolocate a canonical probability field at a site under centre azimuth ``alpha0``.

    Rotates each cell centre by ``alpha0`` in the canonical (E, N) plane, then maps the
    ENU offset to geodetic about the site. Returns per-cell ``(lat, lng, prob)`` plus the
    pose, shaped for globe visualization (cf. ``site_geometry.json`` ``sample_field``).
    """

    cg = CanonicalGrid(cfg)
    centers = cg.cell_centers_m()  # (grid*grid, 2) canonical (E, N) metres
    a = math.radians(alpha0_deg)
    ca, sa = math.cos(a), math.sin(a)
    # Rotate the canonical frame onto the real azimuth: +N (cone centre) -> bearing alpha0.
    e_can, n_can = centers[:, 0], centers[:, 1]
    e = ca * e_can + sa * n_can
    n = -sa * e_can + ca * n_can

    lat0, lng0 = math.radians(site_lat_deg), math.radians(site_lng_deg)
    lat, lng = enu_to_geodetic(e, n, lat0, lng0, r_earth)

    prob = field.ravel()
    return {
        "alpha0_deg": alpha0_deg,
        "origin": {"lat": site_lat_deg, "lng": site_lng_deg},
        "grid": cfg.grid,
        "cells": np.stack([np.degrees(lat), np.degrees(lng), prob], axis=1),
    }
