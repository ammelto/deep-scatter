"""Per-site Tier-2 sample field for the globe sanity check (model.md §9/§10).

The ML model trains on **single** resolvable (Tier-2) fields: one sampled trajectory
whose recovered, mass-sorted strewn field (the features ``X``) should pin its entry
azimuth (the label ``y``). Before training, we want to *see* that the label is
consistent with the field — i.e. that the resolved azimuth wedge (mean α ± Δ, with
``Δ = spread_deg/2`` from §10) lines up with the scatter's principal axis, heavy
stones down-range.

So for each seed site we generate a handful of candidate fields through the site's
conditioned atmosphere, pick a representative resolvable one, and emit its kept
fragments plus the label/wedge/axis. Everything is in the local ENU metres frame at
the site (origin = idealized impact point); the frontend maps ENU → globe world via
the site tangent basis.
"""

from __future__ import annotations

import math

import numpy as np

from synthetic.conditioned.generate import _site_atmosphere
from synthetic.conditioned.geometry.sites import Site
from synthetic.physics.trajectory import sample_label
from synthetic.sampling.field import ConditionedInputs, FieldResult, generate_field
from synthetic.sampling.params import Params

# How many candidate fields to draw per site before picking a representative one.
# ~60% are resolvable, so this reliably yields a Tier-2 field at almost every site.
_N_CANDIDATES = 40


def _candidate_fields(
    rng: np.random.Generator, p: Params, site: Site, era5_cache: str, k: int
) -> tuple[list[FieldResult], str, tuple[float, float]]:
    """Draw ``k`` fields for one site through its conditioned atmosphere (resolved once)."""

    atmosphere, atmo_tier = _site_atmosphere(rng, p, site, era5_cache)
    fields: list[FieldResult] = []
    for _ in range(k):
        inputs = ConditionedInputs(
            label=sample_label(rng, p),
            atmosphere=atmosphere,
            tier=None,  # derive 2 (resolvable) / 3 (ambiguous) from validity
            spread_deg=None,
            atmo_tier=atmo_tier,
            origin_lat=site.lat,
            origin_lon=site.lon,
            fall_date=site.fall_date,
            site_name=site.name,
        )
        fields.append(generate_field(rng, p, inputs))
    wind = np.asarray(atmosphere.wind(np.asarray(0.0)))
    return fields, atmo_tier, (float(wind[0]), float(wind[1]))


def _representative(fields: list[FieldResult]) -> FieldResult:
    """Pick the *densest* resolvable (Tier-2) field — most kept fragments.

    A sanity check needs a populous scatter to read the elongation and mass-sorting;
    the sparse near-line fields (a handful of collinear stones) are trivially
    "resolvable" with a degenerate ~1000:1 aspect and a meaninglessly tight wedge, so
    they'd flatter the check. Density gives an honest, legible field. Falls back to
    the most elongated field overall when a site yields no resolvable sample."""

    resolvable = [f for f in fields if f.validity.bucket == "resolvable"]
    if resolvable:
        return max(resolvable, key=lambda f: f.validity.n_kept)
    return max(fields, key=lambda f: f.validity.aspect_ratio)


def build_site_geometry(
    rng: np.random.Generator,
    p: Params,
    site: Site,
    era5_cache: str,
    *,
    n_candidates: int = _N_CANDIDATES,
) -> dict:
    """A representative Tier-2 field for one site, as a JSON-able sanity-check bundle."""

    fields, atmo_tier, wind = _candidate_fields(rng, p, site, era5_cache, n_candidates)
    f = _representative(fields)

    kept = f.kept
    e, n, m = f.e[kept], f.n[kept], f.mass[kept]
    # Integer metres for E/N (plenty for a scatter); mass null where the record was
    # dropped (§8 mass dropout).
    landings = [
        [int(round(ee)), int(round(nn)), (None if math.isnan(mm) else float(mm))]
        for ee, nn, mm in zip(e, n, m, strict=True)
    ]

    el = f.ellipse
    return {
        "name": site.name,
        "origin": {"lat": math.degrees(site.lat), "lng": math.degrees(site.lon)},
        "atmo_tier": atmo_tier,
        "wind_enu_ms": [wind[0], wind[1]],
        # The single Tier-2 sample: the label wedge + the field's recovered scatter.
        "sample_field": {
            "alpha_deg": math.degrees(f.label.alpha) % 360.0,  # entry azimuth (label y)
            "theta_deg": math.degrees(f.label.theta),
            "wedge_halfwidth_deg": f.spread_deg / 2.0,  # Δ = spread_deg/2 (§10)
            "bearing_deg": el.bearing_deg,  # scatter principal axis (from X)
            "aspect_ratio": f.validity.aspect_ratio,
            "tier": f.tier,
            "n_kept": int(kept.sum()),
            "landings": landings,  # kept fragments [E_m, N_m, mass_kg|null]
        },
        # The mass-weighted footprint of this field, for context.
        "ellipse": {
            "center_e_m": el.center_e,
            "center_n_m": el.center_n,
            "semi_major_m": el.semi_major_m,
            "semi_minor_m": el.semi_minor_m,
            "bearing_deg": el.bearing_deg,
        },
    }
