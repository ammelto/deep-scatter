"""Parquet schemas and row builders (model.md §6, §9).

Two tables: ``fields`` (one row per fragment) and ``labels`` (one row per field).
A loader reconstructs a sample by grouping ``fields`` on ``field_id`` (filtering
``kept`` for the model feature set ``X``) and joining the ``labels`` row for ``y``.

Geographic columns (``lat``/``lng`` and the ellipse/origin) are present only on the
site-anchored path; they are written in **decimal degrees** (matching the NASA and
strewnfield snapshots) and are ``NaN``/null when a field has no geographic origin
(the unanchored prior/CNEOS paths). The per-field footprint ``ellipse`` lives on the
``labels`` row; its center is the geographic Gaussian mean and ``cov_*`` the ENU
covariance (metres²) from which any n-sigma contour is recovered downstream.
"""

from __future__ import annotations

import numpy as np
import pyarrow as pa

from synthetic.physics.geodetic import enu_to_geodetic
from synthetic.sampling.field import FieldResult

# Spherical Earth radius for ENU<->geodetic placement (matches Params.r_earth and
# the geodetic test/era5 module constants).
R_EARTH = 6_371_000.0

FIELDS_SCHEMA = pa.schema(
    [
        ("field_id", pa.int64()),
        ("E", pa.float64()),
        ("N", pa.float64()),
        ("lat", pa.float64()),  # decimal degrees; NaN when unanchored
        ("lng", pa.float64()),  # decimal degrees; NaN when unanchored
        ("m", pa.float64()),
        ("kept", pa.bool_()),
    ]
)

LABELS_SCHEMA = pa.schema(
    [
        ("field_id", pa.int64()),
        ("alpha", pa.float64()),
        ("theta", pa.float64()),
        ("v", pa.float64()),
        ("H_b", pa.float64()),
        ("n", pa.int64()),
        ("n_kept", pa.int64()),
        ("tier", pa.int32()),
        ("spread_deg", pa.float64()),
        ("bucket", pa.string()),
        ("wind_E", pa.float64()),
        ("wind_N", pa.float64()),
        ("aspect_ratio", pa.float64()),
        ("cov_mass_axis", pa.float64()),
        # Site anchor + provenance (null/NaN on the unanchored paths).
        ("site_name", pa.string()),
        ("fall_date", pa.string()),
        ("atmo_tier", pa.string()),
        ("origin_lat", pa.float64()),  # decimal degrees
        ("origin_lng", pa.float64()),  # decimal degrees
        # Mass-weighted footprint ellipse.
        ("center_lat", pa.float64()),  # decimal degrees
        ("center_lng", pa.float64()),  # decimal degrees
        ("cov_ee", pa.float64()),  # ENU metres^2
        ("cov_en", pa.float64()),
        ("cov_nn", pa.float64()),
        ("semi_major_m", pa.float64()),
        ("semi_minor_m", pa.float64()),
        ("bearing_deg", pa.float64()),
    ]
)


def _to_geodetic_deg(
    e: np.ndarray, n: np.ndarray, origin_lat: float | None, origin_lon: float | None
) -> tuple[np.ndarray, np.ndarray]:
    """ENU ``(e, n)`` metres -> ``(lat, lng)`` decimal degrees about a radian origin.

    Returns ``NaN`` arrays (same shape as ``e``) when the field has no origin.
    """

    e = np.asarray(e, dtype=float)
    if origin_lat is None or origin_lon is None:
        nan = np.full(e.shape, np.nan)
        return nan, nan
    lat, lon = enu_to_geodetic(e, np.asarray(n, dtype=float), origin_lat, origin_lon, R_EARTH)
    return np.degrees(lat), np.degrees(lon)


def field_rows(field_id: int, f: FieldResult) -> dict[str, np.ndarray]:
    """Per-fragment columns for the ``fields`` table."""

    n = f.count
    lat, lng = _to_geodetic_deg(f.e, f.n, f.origin_lat, f.origin_lon)
    return {
        "field_id": np.full(n, field_id, dtype=np.int64),
        "E": f.e.astype(np.float64),
        "N": f.n.astype(np.float64),
        "lat": lat.astype(np.float64),
        "lng": lng.astype(np.float64),
        "m": f.mass.astype(np.float64),
        "kept": f.kept.astype(bool),
    }


def label_row(field_id: int, f: FieldResult) -> dict[str, object]:
    """The single ``labels`` row for a field."""

    el = f.ellipse
    center = _to_geodetic_deg(
        np.array([el.center_e]), np.array([el.center_n]), f.origin_lat, f.origin_lon
    )
    origin_lat_deg = np.degrees(f.origin_lat) if f.origin_lat is not None else float("nan")
    origin_lon_deg = np.degrees(f.origin_lon) if f.origin_lon is not None else float("nan")

    return {
        "field_id": field_id,
        "alpha": f.label.alpha,
        "theta": f.label.theta,
        "v": f.label.v,
        "H_b": f.label.h_b,
        "n": f.count,
        "n_kept": int(f.kept.sum()),
        "tier": f.tier,
        "spread_deg": f.spread_deg,
        "bucket": f.validity.bucket,
        "wind_E": f.wind[0],
        "wind_N": f.wind[1],
        "aspect_ratio": f.validity.aspect_ratio,
        "cov_mass_axis": f.validity.cov_mass_axis,
        "site_name": f.site_name,
        "fall_date": f.fall_date,
        "atmo_tier": f.atmo_tier,
        "origin_lat": origin_lat_deg,
        "origin_lng": origin_lon_deg,
        "center_lat": float(center[0][0]),
        "center_lng": float(center[1][0]),
        "cov_ee": el.cov_ee,
        "cov_en": el.cov_en,
        "cov_nn": el.cov_nn,
        "semi_major_m": el.semi_major_m,
        "semi_minor_m": el.semi_minor_m,
        "bearing_deg": el.bearing_deg,
    }
