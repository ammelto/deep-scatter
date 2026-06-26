"""Best-guess entry cone per NASA impact site (training.md §1 conditioning input).

The field-predictor (``.claude/plans/training.md``) reads a **cone** ``c`` — *center
direction, azimuth spread, entry-angle range, speed, wind, and mass distribution* —
and returns the footprint probability map in a canonical frame. This module precomputes
that cone for every NASA observed-fall site, from the only data we have offline: the
site coordinate, the reported mass, and the committed ERA5 monthly-means climatology.

No fireball means the entry **azimuth is unmeasured** (model.md §7): there is no velocity
vector to pin which way the meteor came in. So we make a *best-guess* cone:

* **center direction** = the site's prevailing-wind bearing. Per training.md §7 the
  center direction is the field's *pose* (a fixed, weightless rotation applied after the
  network), not a learned shape input, so a climatological proxy is an honest stand-in.
* **azimuth spread** = a deliberately *wide* half-width, scaled by how steady that wind is
  across the year (circular concentration of the 12 monthly bearings) and a confidence
  factor ``z``. A steady-wind site gets a tighter wedge; a season-swinging one stays broad.
* **entry-angle range / speed** = the model.md §2 priors (no per-site information).
* **wind** = the climatological column wind vector (ENU m/s).
* **mass distribution** = a bounded Pareto whose scale is anchored to the site's reported
  NASA mass.

A short Monte-Carlo of the §2–§6 forward generator through the site's climatological
atmosphere then summarises the *realised* footprint (the target side: major/minor axes,
aspect, resolvable fraction) so each cone carries a reference scale alongside its inputs.
"""

from __future__ import annotations

import dataclasses
import math

import numpy as np

from synthetic.conditioned.era.climatology import (
    Climatology,
    climatology_atmosphere,
    load_climatology,
)
from synthetic.conditioned.generate import _site_atmosphere
from synthetic.conditioned.geometry.sites import Site
from synthetic.physics.circular import kappa_from_resultant, resultant_length, sigma_circ
from synthetic.physics.trajectory import sample_label
from synthetic.sampling.field import ConditionedInputs, generate_field
from synthetic.sampling.params import Params

# Dark-flight column: fragments fall from a ~15-35 km burst, so the winds that steer
# them sit below this. We characterise the cone's wind by the mean over this band.
_COLUMN_TOP_M = 30_000.0

# Spread guards: even the steadiest prevailing wind is a weak proxy for an unmeasured
# entry azimuth, so never let the best-guess wedge collapse below a broad floor; and a
# directionless (seasonally-reversing) wind saturates at a half-circle.
_SPREAD_FLOOR_DEG = 30.0
_SPREAD_CAP_DEG = 180.0

# Mass distribution: span the per-field Pareto this many decades below the reported mass
# (which anchors the largest fragment); matches the doc's default 4-decade default span.
_MASS_DECADES = 4.0
_M_MIN_FLOOR_KG = 1.0e-3
_DEFAULT_MASS_G = 1_000.0  # stand-in total mass where NASA reports none


def _column_wind(
    clim: Climatology, lat_deg: float, lon_deg: float, month: int | None
) -> tuple[float, float]:
    """Band-averaged horizontal wind ``(u_E, v_N)`` m/s below the dark-flight column top."""

    atmo = climatology_atmosphere(clim, lat_deg, lon_deg, month)
    band = atmo.heights <= _COLUMN_TOP_M
    if not band.any():
        band = np.ones_like(atmo.heights, dtype=bool)
    return float(np.mean(atmo.u[band])), float(np.mean(atmo.v[band]))


def _wind_steadiness(clim: Climatology, lat_deg: float, lon_deg: float) -> float:
    """Von Mises concentration of the 12 monthly column-wind bearings (1 = steady)."""

    bearings = []
    for month in range(1, 13):
        u, v = _column_wind(clim, lat_deg, lon_deg, month)
        if math.hypot(u, v) > 1e-9:
            bearings.append(math.atan2(u, v))  # atan2(E, N): bearing from North
    if len(bearings) < 2:
        return 0.0
    return kappa_from_resultant(resultant_length(np.asarray(bearings)))


def _mass_scaled_params(
    p: Params, mass_g: float | None, decades: float
) -> tuple[Params, float, str]:
    """Anchor the per-field Pareto bounds to the site's reported total mass (kg)."""

    if mass_g and mass_g > 0.0:
        total_g, source = mass_g, "reported"
    else:
        total_g, source = _DEFAULT_MASS_G, "default"
    m_max = total_g / 1000.0  # reported mass anchors the largest fragment
    m_min = max(m_max / (10.0**decades), _M_MIN_FLOOR_KG)
    return dataclasses.replace(p, m_min=m_min, m_max=m_max), total_g, source


def _footprint_stats(
    rng: np.random.Generator, p: Params, site: Site, atmosphere, atmo_tier: str, n_samples: int
) -> dict:
    """Monte-Carlo the forward field through the site atmosphere; summarise the footprint."""

    semi_major, semi_minor, aspect = [], [], []
    n_resolvable = 0
    for _ in range(n_samples):
        inputs = ConditionedInputs(
            label=sample_label(rng, p),
            atmosphere=atmosphere,
            tier=None,  # resolvability-derived; we only read the bucket
            spread_deg=None,
            atmo_tier=atmo_tier,
            origin_lat=site.lat,
            origin_lon=site.lon,
            fall_date=site.fall_date,
            site_name=site.name,
        )
        f = generate_field(rng, p, inputs)
        el = f.ellipse
        semi_major.append(el.semi_major_m)
        semi_minor.append(el.semi_minor_m)
        aspect.append(el.semi_major_m / max(el.semi_minor_m, 1e-6))
        n_resolvable += f.validity.bucket == "resolvable"

    return {
        "n_samples": n_samples,
        "n_resolvable": n_resolvable,
        "resolvable_frac": n_resolvable / n_samples if n_samples else 0.0,
        "footprint_semi_major_m": float(np.median(semi_major)),
        "footprint_semi_major_p90_m": float(np.percentile(semi_major, 90)),
        "footprint_semi_minor_m": float(np.median(semi_minor)),
        "footprint_aspect": float(np.median(aspect)),
    }


def build_site_cone(
    rng: np.random.Generator,
    p: Params,
    site: Site,
    era5_cache: str,
    *,
    clim: Climatology | None = None,
    n_samples: int = 48,
    z: float | None = None,
    mass_decades: float = _MASS_DECADES,
) -> dict:
    """The best-guess cone ``c`` for one NASA site, as a flat parquet-ready row."""

    if clim is None:
        clim = load_climatology()
    z = p.z_wedge if z is None else z

    lat_deg, lon_deg = float(np.degrees(site.lat)), float(np.degrees(site.lon))

    # Wind centerline (pose) + spread (steadiness-scaled). Use the seasonal column wind
    # when the fall month is known, else the annual mean.
    month = None
    if site.fall_date and len(site.fall_date.split("-")) >= 2:
        try:
            month = int(site.fall_date.split("-")[1])
        except ValueError:
            month = None
    wind_e, wind_n = _column_wind(clim, lat_deg, lon_deg, month)
    wind_speed = math.hypot(wind_e, wind_n)
    center_dir_deg = math.degrees(math.atan2(wind_e, wind_n)) % 360.0

    kappa = _wind_steadiness(clim, lat_deg, lon_deg)
    spread = math.degrees(z * sigma_circ(kappa)) if kappa > 0.0 else _SPREAD_CAP_DEG
    azimuth_spread_deg = float(min(max(spread, _SPREAD_FLOOR_DEG), _SPREAD_CAP_DEG))

    # Mass-conditioned forward Monte-Carlo through the tightest available atmosphere.
    pm, mass_total_g, mass_source = _mass_scaled_params(p, site.mass, mass_decades)
    atmosphere, atmo_tier = _site_atmosphere(rng, pm, site, era5_cache)
    footprint = _footprint_stats(rng, pm, site, atmosphere, atmo_tier, n_samples)

    return {
        "site_id": site.id or site.name,
        "site_name": site.name,
        "lat_deg": lat_deg,
        "lng_deg": lon_deg,
        "year": site.year,
        "fall_date": site.fall_date,
        "atmo_tier": atmo_tier,
        "confidence_tier": "prior_azimuth",  # azimuth is a wind proxy, not a fireball
        # --- cone center direction (training.md §7 pose) ---
        "center_dir_deg": center_dir_deg,
        # --- azimuth spread (cone half-width) ---
        "azimuth_spread_deg": azimuth_spread_deg,
        "wind_steadiness_kappa": float(kappa),
        "z_wedge": float(z),
        # --- entry-angle range (model.md §2 prior) ---
        "theta0_deg": math.degrees(p.theta0),
        "theta_min_deg": math.degrees(p.theta_min),
        "theta_max_deg": math.degrees(p.theta_max),
        # --- entry speed (model.md §2 prior), m/s ---
        "speed_min_ms": p.v_min,
        "speed_max_ms": p.v_max,
        # --- wind (climatological column mean, ENU m/s) ---
        "wind_e_ms": wind_e,
        "wind_n_ms": wind_n,
        "wind_speed_ms": wind_speed,
        "wind_bearing_deg": center_dir_deg,
        # --- mass distribution (bounded Pareto, kg) ---
        "mass_total_g": mass_total_g,
        "mass_source": mass_source,
        "pareto_s": pm.pareto_s,
        "m_min_kg": pm.m_min,
        "m_max_kg": pm.m_max,
        # --- realised footprint reference (MC target-side summary, ENU metres) ---
        **footprint,
    }
