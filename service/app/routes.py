"""HTTP surface: health plus the landings the globe renders."""

from __future__ import annotations

import httpx
from fastapi import APIRouter, HTTPException, Query

from .models import LandingsResponse
from .nasa import repository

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
