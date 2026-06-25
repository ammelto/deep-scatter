"""HTTP surface: health plus the landings the globe renders."""

from __future__ import annotations

import httpx
from fastapi import APIRouter, HTTPException, Path, Query

from .metbull import load_sites
from .models import LandingsResponse, MetbullSitesResponse, SiteGeometry
from .nasa import repository
from .site_geometry import get_site_geometry

router = APIRouter()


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
    refresh: bool = Query(
        default=False, description="Bypass the cache and re-fetch from NASA."
    ),
) -> LandingsResponse:
    """Return meteorite landing locations for the globe. Each landing carries at
    least an id, name, and lat/lng; richer fields are layered on later."""
    try:
        landings = await repository.get_landings(force_refresh=refresh)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502, detail=f"failed to fetch NASA dataset: {exc}"
        ) from exc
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
    """Return the precomputed trajectory bundle (dark-flight paths, ground ellipse,
    entry wedge) for one site, which the globe draws when a scene starts. 404 when
    the site has no committed geometry."""
    geometry = get_site_geometry(name)
    if geometry is None:
        raise HTTPException(status_code=404, detail=f"no site geometry for {name!r}")
    return geometry
