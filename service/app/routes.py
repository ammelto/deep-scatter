"""HTTP surface: health plus the landings the globe renders."""

from __future__ import annotations

from functools import lru_cache

import httpx
from fastapi import APIRouter, HTTPException, Path, Query

from app.geometry.inference import fetch_heatmap
from app.geometry.site_cones import get_site_cone, synthesize_cone
from app.geometry.site_geometry import get_site_geometry
from app.models import Heatmap, LandingsResponse, MetbullSite, MetbullSitesResponse, SiteGeometry
from app.sources.metbull import load_sites
from app.sources.nasa import repository

router = APIRouter()

# Total mass below which a strewn field has too little material to be worth hunting —
# mirrors the model's training.geometry.sites.RECOVERABLE_MIN_TOTAL_KG. Below it the UI shows a
# 'too small to find' warning and the heatmap endpoint 404s.
_RECOVERABLE_MIN_TOTAL_G = 1_000.0
# Stand-in total when a site carries no reported mass (mirrors site_cones._DEFAULT_MASS_G).
_DEFAULT_MASS_G = 1_000.0


@lru_cache(maxsize=1)
def _metbull_by_name() -> dict[str, MetbullSite]:
    """Name → metbull observed-fall record, for the reported mass + location of a site."""

    return {site.name: site for site in load_sites()}


@router.get("/healthz")
async def healthz() -> dict[str, bool]:
    return {"ok": True}


@router.get("/api/landings", response_model=LandingsResponse)
async def get_landings(
    limit: int | None = Query(
        default=None,
        ge=1,
        description="Cap the number of landings returned (omit for all).",
    ),
    refresh: bool = Query(default=False, description="Bypass the cache and re-fetch from NASA."),
) -> LandingsResponse:
    """Return meteorite landing locations for the globe. Each landing carries at
    least an id, name, and lat/lng; richer fields are layered on later."""
    try:
        landings = await repository.get_landings(force_refresh=refresh)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"failed to fetch NASA dataset: {exc}") from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=502, detail=f"unexpected NASA dataset shape: {exc}"
        ) from exc

    if limit is not None:
        landings = landings[:limit]
    return LandingsResponse(count=len(landings), landings=landings)


@router.get("/api/metbull-sites", response_model=MetbullSitesResponse)
async def get_metbull_sites() -> MetbullSitesResponse:
    """Return the Meteoritical Bulletin observed-fall seed sites for the globe's
    toggleable reference layer. Read from the committed snapshot on disk; no
    network access at runtime."""
    sites = load_sites()
    return MetbullSitesResponse(count=len(sites), sites=sites)


@router.get("/api/site-geometry/{name}", response_model=SiteGeometry)
async def get_site_geometry_route(
    name: str = Path(description="Meteorite/site name, as in the metbull layer."),
) -> SiteGeometry:
    """Return what the globe draws when a scene starts for one site: the richer metbull
    Tier-2 sample field, else the precomputed observed-fall cone, else an isotropic
    mass-scaled cone synthesized from the landing itself. 404 only when the name is not a
    known landing at all."""
    geometry = await _resolve_geometry(name)
    if geometry is None:
        raise HTTPException(status_code=404, detail=f"no site geometry for {name!r}")
    return _with_recoverability(geometry, name)


@router.get("/api/site-geometry/{name}/heatmap", response_model=Heatmap)
async def get_site_heatmap_route(
    name: str = Path(description="Meteorite/site name, as in the metbull layer."),
) -> Heatmap:
    """The predicted strewn-field heatmap for one site — the slow, inference-backed call.

    Split out from ``/api/site-geometry/{name}`` so the scene loads instantly (geometry +
    recovery verdict) and the heatmap streams in behind a loading indicator: the trip to
    the external inference Space can be slow (cold starts), and must never block or 502
    the geometry. Every site is treated the same — a NASA cone, a synthesized 'Found'
    cone, or a metbull observed fall — driven by the site's mass + location (the engine
    uses a parquet cone when it knows the name, else synthesizes a wide one). 404 when the
    site is unknown or below the mass threshold; 503 when inference is unavailable.
    """

    geometry = await _resolve_geometry(name)
    inputs = _mass_and_pose(geometry, name)
    if inputs is None or inputs[0] < _RECOVERABLE_MIN_TOTAL_G:
        raise HTTPException(status_code=404, detail=f"no predictable heatmap for {name!r}")

    heatmap = await fetch_heatmap(name, *inputs)
    if heatmap is None:
        raise HTTPException(
            status_code=503, detail=f"heatmap inference unavailable for {name!r}"
        )
    return heatmap


async def _resolve_geometry(name: str) -> SiteGeometry | None:
    """The bundle for a name: metbull sample field → precomputed cone → synthesized cone."""

    geometry = get_site_geometry(name) or get_site_cone(name)
    if geometry is None:
        landing = await repository.get_by_name(name)
        if landing is not None:
            geometry = synthesize_cone(landing)
    return geometry


def _mass_and_pose(geometry: SiteGeometry | None, name: str) -> tuple[float, float, float] | None:
    """Best ``(mass_g, lat, lng)`` to drive inference for a site, or None if it's unknown.

    A cone bundle carries its own total mass + origin. A metbull sample-field bundle has no
    single mass (its scatter is synthetic and ignored), so we take the observed fall's
    reported mass + location from the metbull record instead. Either way the engine gets
    enough to use a parquet cone (by name) or synthesize a wide one (from mass)."""

    if geometry is not None and geometry.cone is not None:
        return geometry.cone.mass_total_g, geometry.origin.lat, geometry.origin.lng
    site = _metbull_by_name().get(name)
    if site is not None:
        mass_g = site.mass if site.mass and site.mass > 0 else _DEFAULT_MASS_G
        return mass_g, site.lat, site.lng
    if geometry is not None:
        return _DEFAULT_MASS_G, geometry.origin.lat, geometry.origin.lng
    return None


def _with_recoverability(geometry: SiteGeometry, name: str) -> SiteGeometry:
    """Stamp the recovery verdict on a bundle from the site's best mass estimate (no inference).

    Applies to every site that has a mass to assess — a NASA cone or a metbull observed fall
    — so below-threshold sites get the 'too small to find' warning and the heatmap endpoint
    404s uniformly. A bundle with no mass source passes through unjudged."""

    inputs = _mass_and_pose(geometry, name)
    if inputs is None:
        return geometry
    recoverable = inputs[0] >= _RECOVERABLE_MIN_TOTAL_G
    return geometry.model_copy(update={"recoverable": recoverable})
