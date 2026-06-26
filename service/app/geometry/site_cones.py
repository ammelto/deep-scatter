"""Load the committed per-NASA-site best-guess entry cones.

The snapshot (``app/data/site_cones.json``) is the service-facing projection of the
model's ``model/data/trajectories/nasa_site_cones.parquet``, written offline by
``python -m synthetic.export.export_wedges``. One ``SiteGeometry`` (carrying a ``cone``, not a
``sample_field``) per NASA observed-fall site, keyed by name. Read once, served on demand
when the globe starts a scene for a site that has no richer metbull sample field — so NASA
landings no longer 404 on ``/api/site-geometry`` and draw their own directional cone.

Shape on disk mirrors ``site_geometry.json``::

    {"_note": .., "_source": .., "sites": {"<name>": {<SiteGeometry with cone>}, ...}}
"""

from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path

from app.models import Landing, SiteCone, SiteGeometry, SiteOrigin

_DATA_PATH = Path(__file__).parents[1] / "data" / "site_cones.json"

# Entry-angle prior (model/synthetic/params.py theta0/min/max), degrees — the same
# prior the precomputed cones and the frontend's coneModel carry.
_THETA0_DEG, _THETA_MIN_DEG, _THETA_MAX_DEG = 45.0, 20.0, 70.0
_DEFAULT_MASS_G = 1_000.0  # stand-in when a landing carries no reported mass


@lru_cache(maxsize=1)
def load_cones() -> dict[str, SiteGeometry]:
    """Parse the committed JSON once into a name → cone bundle index. Missing file → empty."""
    if not _DATA_PATH.exists():
        return {}
    raw = json.loads(_DATA_PATH.read_text())
    return {name: SiteGeometry(**bundle) for name, bundle in raw.get("sites", {}).items()}


@lru_cache(maxsize=1)
def _footprint_fit() -> dict | None:
    """The committed mass→footprint power law (``_footprint_fit`` block), or None."""
    if not _DATA_PATH.exists():
        return None
    return json.loads(_DATA_PATH.read_text()).get("_footprint_fit")


def get_site_cone(name: str) -> SiteGeometry | None:
    """The best-guess entry cone bundle for one site by name, or None when absent."""
    return load_cones().get(name)


def _footprint_radius_m(mass_g: float) -> float:
    """Area-equivalent footprint radius for a fall of ``mass_g`` from the fitted law."""
    fit = _footprint_fit()
    if fit is None:
        return 800.0  # mid-range fallback if the fit block is missing
    r = 10.0 ** (fit["log10_a"] + fit["b"] * math.log10(max(mass_g, 1e-6)))
    return float(min(max(r, fit["rep_min_m"]), fit["rep_max_m"]))


def synthesize_cone(landing: Landing) -> SiteGeometry:
    """An **isotropic** best-guess cone for a landing with no precomputed cone.

    Almost every NASA record is a 'Found' meteorite — no observed fall, so no trajectory:
    the entry azimuth is genuinely a uniform prior (no wind pose, unlike the observed-fall
    cones). What the find's mass still implies is a *footprint scale*, so we draw a uniform
    cone with a mass-scaled circular footprint via the committed surrogate law. This keeps
    the API from 404-ing on the ~44k finds while staying honest about what is known."""

    mass_g = landing.mass if landing.mass and landing.mass > 0 else _DEFAULT_MASS_G
    source = "reported" if landing.mass and landing.mass > 0 else "default"
    r = _footprint_radius_m(mass_g)
    return SiteGeometry(
        name=landing.name,
        origin=SiteOrigin(lat=landing.lat, lng=landing.lng),
        atmo_tier="none",
        wind_enu_ms=[0.0, 0.0],
        cone=SiteCone(
            center_dir_deg=0.0,
            azimuth_spread_deg=180.0,  # uniform azimuth (no fireball, no wind pose)
            theta0_deg=_THETA0_DEG,
            theta_min_deg=_THETA_MIN_DEG,
            theta_max_deg=_THETA_MAX_DEG,
            footprint_semi_major_m=r,
            footprint_semi_minor_m=r,  # isotropic: a circle
            footprint_aspect=1.0,
            wind_speed_ms=0.0,
            mass_total_g=mass_g,
            mass_source=source,
            confidence_tier="prior_isotropic",
        ),
    )
