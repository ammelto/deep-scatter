"""Cached terrain-tile endpoint.

Replaces the frontend's old direct-to-Stadia proxy. The browser requests
``/api/tiles/terrain/{z}/{x}/{y}.png`` (proxied through ``web``'s ``/api``); we
serve it from the cache, fetching from Stadia only on a miss. An optional
``?site=<landing id>`` links the tile to the impact site that triggered it.

When no cache infrastructure is configured (``cache_enabled()`` is False), we fall
straight back to proxying Stadia — so the service still works without Postgres/S3.
"""

from __future__ import annotations

import httpx
from fastapi import APIRouter, HTTPException, Query, Response

from . import cache, db
from .config import settings
from .storage import get_storage

router = APIRouter()

# Shared HTTP client for upstream tile fetches (created lazily; closed on shutdown).
_client: httpx.AsyncClient | None = None


def _get_client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(timeout=settings.fetch_timeout_seconds)
    return _client


async def close_client() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


async def _fetch_stadia(z: int, x: int, y: int) -> bytes:
    """Fetch one terrain tile from Stadia, appending the server-side API key."""
    if not settings.stadia_key:
        raise HTTPException(status_code=502, detail="STADIA_KEY is not configured")
    url = f"{settings.stadia_terrain_url}/{z}/{x}/{y}.png"
    try:
        resp = await _get_client().get(url, params={"api_key": settings.stadia_key})
        resp.raise_for_status()
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"tile upstream error: {exc}") from exc
    return resp.content


@router.get("/api/tiles/terrain/{z}/{x}/{y}.png")
async def terrain_tile(
    z: int,
    x: int,
    y: int,
    site: str | None = Query(default=None, description="Impact site id to link."),
) -> Response:
    content_type = "image/png"
    cache_key = f"tiles/terrain/{z}/{x}/{y}.png"

    if db.cache_enabled():
        assert db.Session is not None  # implied by cache_enabled()
        async with db.Session() as session:
            data = await cache.get_or_fetch(
                session,
                get_storage(),
                cache_key=cache_key,
                fetch=lambda: _fetch_stadia(z, x, y),
                content_type=content_type,
                source="stadia",
                site_id=site,
            )
    else:
        data = await _fetch_stadia(z, x, y)

    return Response(
        content=data,
        media_type=content_type,
        headers={"cache-control": settings.tile_cache_control},
    )
