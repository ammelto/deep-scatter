"""Conditioned generation (model.md §7.6) — gold-standard samples.

Run the §2-§6 forward core with the *measured* fireball entry state and the *measured*
ERA5 atmosphere instead of sampled priors. The only residual scatter is the
propagated input uncertainty (the posterior cone), so these are the highest-confidence
(Tier-1) anchors of the dataset.
"""

from __future__ import annotations

import sys
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from synthetic.conditioned.era.climatology import (
    ClimatologyMissing,
    climatology_atmosphere,
    load_climatology,
)
from synthetic.conditioned.era.era5 import netcdf_to_atmosphere
from synthetic.conditioned.era.era5_download import _cache_key, download_profile
from synthetic.conditioned.fireball import (
    Fireball,
    entry_covariance,
    isotropic_velocity_cov,
    load_cneos,
    velocity_enu,
    velocity_to_angles,
)
from synthetic.conditioned.geometry.sites import DATA_PATH as SITES_PATH
from synthetic.conditioned.geometry.sites import Site, load_sites
from synthetic.conditioned.posterior import PosteriorCone, posterior_cone
from synthetic.physics.atmosphere import AtmosphereProvider, ExponentialAtmosphere, sample_wind
from synthetic.physics.trajectory import Label, sample_label
from synthetic.sampling.field import ConditionedInputs, FieldResult, generate_field
from synthetic.sampling.params import Params

_VELOCITY_FRAC = 0.03  # §7.5 worked example: 3% per-component velocity error
_CONE_SAMPLES = 2000
_ERA5_MIN_YEAR = 1940  # ERA5 reanalysis does not reach earlier


@dataclass(frozen=True, slots=True)
class ConditionedEvent:
    """Everything needed to generate fields for one fireball."""

    fireball: Fireball
    cone: PosteriorCone
    atmosphere: AtmosphereProvider
    v_measured: float
    h_b: float


def build_event(
    rng: np.random.Generator, fb: Fireball, era5_cache: str, p: Params
) -> ConditionedEvent:
    """Derive the posterior cone and ERA5 atmosphere for a single fireball."""

    v_enu = velocity_enu(fb)
    alpha, theta, j = velocity_to_angles(v_enu)
    cov = entry_covariance(j, isotropic_velocity_cov(v_enu, _VELOCITY_FRAC))
    cone = posterior_cone(rng, alpha, theta, cov, _CONE_SAMPLES, p.z_wedge)

    lat_deg, lon_deg = np.degrees(fb.lat), np.degrees(fb.lon)
    nc_path = download_profile(lat_deg, lon_deg, fb.time, era5_cache)
    import xarray as xr  # lazy: heavy, only on the live conditioned path

    with xr.open_dataset(nc_path) as ds:
        atmosphere = netcdf_to_atmosphere(ds, lat_deg, lon_deg)

    return ConditionedEvent(fb, cone, atmosphere, float(np.linalg.norm(v_enu)), fb.altitude)


def _conditioned_inputs(rng: np.random.Generator, event: ConditionedEvent) -> ConditionedInputs:
    """One draw from the posterior cone -> measured Label + atmosphere."""

    idx = rng.integers(len(event.cone.samples))
    alpha_k, theta_k = event.cone.samples[idx]
    label = Label(alpha=float(alpha_k), theta=float(theta_k), v=event.v_measured, h_b=event.h_b)
    return ConditionedInputs(
        label=label, atmosphere=event.atmosphere, tier=1, spread_deg=event.cone.spread_deg
    )


def generate_conditioned(
    rng: np.random.Generator, p: Params, cneos_path: str | None, era5_cache: str, count: int
) -> Iterator[FieldResult]:
    """Yield ``count`` Tier-1 fields, cycling over the fireballs in the CNEOS file."""

    if not cneos_path:
        raise ValueError("--conditioned requires --cneos <CNEOS CSV path>")
    fireballs = load_cneos(cneos_path)
    if not fireballs:
        raise ValueError(f"no fireball records in {cneos_path}")

    events = [build_event(rng, fb, era5_cache, p) for fb in fireballs]
    for i in range(count):
        event = events[i % len(events)]
        yield generate_field(rng, p, _conditioned_inputs(rng, event))


# --- NASA-anchored path (prior trajectory, geography + atmosphere conditioned) ---------


def _month_of(fall_date: str | None) -> int | None:
    """The calendar month from a ``YYYY-MM-DD[ HH:MM]`` fall date, else ``None``."""

    if not fall_date:
        return None
    parts = fall_date.split("-")
    if len(parts) < 2:
        return None
    try:
        return int(parts[1])
    except ValueError:
        return None


def _site_atmosphere(
    rng: np.random.Generator, p: Params, site: Site, era5_cache: str
) -> tuple[AtmosphereProvider, str]:
    """Pick the tightest available atmosphere for a site; return ``(provider, tier)``.

    Order: real ERA5 (precise date, ERA5 era) > seasonal climatology (month known) >
    annual climatology > analytic exponential with a sampled wind (last resort).
    """

    lat_deg, lon_deg = float(np.degrees(site.lat)), float(np.degrees(site.lon))
    month = _month_of(site.fall_date)
    # ERA5 needs a day-precision date ("YYYY-MM-DD"); a month-only date still feeds
    # seasonal climatology but not a real hourly profile.
    full_date = bool(site.fall_date) and site.fall_date.split(" ")[0].count("-") >= 2

    # ERA5 is used only from a *pre-cached* profile: a live CDS download here would
    # queue for minutes per site and stall the run. Prefetch profiles offline into
    # ``era5_cache`` to enable this tier; otherwise we fall through to climatology.
    if full_date and site.year is not None and site.year >= _ERA5_MIN_YEAR:
        cached = Path(era5_cache) / _cache_key(lat_deg, lon_deg, site.fall_date)
        if cached.exists():
            try:
                import xarray as xr  # lazy: heavy, only when a cached profile exists

                with xr.open_dataset(cached) as ds:
                    return netcdf_to_atmosphere(ds, lat_deg, lon_deg), "era5"
            except Exception as exc:  # unreadable cache must not abort the run
                print(f"warning: cached ERA5 unreadable for {site.name}: {exc}", file=sys.stderr)

    try:
        clim = load_climatology()
        tier = "clim_seasonal" if month is not None else "clim_annual"
        return climatology_atmosphere(clim, lat_deg, lon_deg, month), tier
    except ClimatologyMissing:
        pass  # no snapshot -> fall through to the analytic atmosphere

    wind = sample_wind(rng, p.wind_max)
    return ExponentialAtmosphere(p.rho0, p.scale_height, wind), "analytic"


def generate_from_sites(
    rng: np.random.Generator,
    p: Params,
    sites_path: str | Path | None,
    era5_cache: str,
    count: int,
) -> Iterator[FieldResult]:
    """Yield ``count`` fields seeded from real impact sites (model.md §7.6, NASA-anchored).

    The trajectory is prior-sampled (no measured velocity); each field is anchored at a
    real site's coordinates and conditioned on the tightest available atmosphere. Sites
    are cycled, and each site's atmosphere is resolved once and reused.
    """

    sites = load_sites(sites_path or SITES_PATH)
    if not sites:
        raise ValueError(f"no seed sites in {sites_path or SITES_PATH}")

    atmospheres: dict[int, tuple[AtmosphereProvider, str]] = {}
    for i in range(count):
        si = i % len(sites)
        site = sites[si]
        if si not in atmospheres:
            atmospheres[si] = _site_atmosphere(rng, p, site, era5_cache)
        atmosphere, atmo_tier = atmospheres[si]

        inputs = ConditionedInputs(
            label=sample_label(rng, p),
            atmosphere=atmosphere,
            tier=None,  # prior trajectory -> resolvability-based tier
            spread_deg=None,  # use the validity spread proxy
            atmo_tier=atmo_tier,
            origin_lat=site.lat,
            origin_lon=site.lon,
            fall_date=site.fall_date,
            site_name=site.name,
        )
        yield generate_field(rng, p, inputs)
