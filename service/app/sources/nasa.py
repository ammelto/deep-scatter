"""Fetch the NASA meteorite dataset and reduce it to globe-ready landings.

The upstream payload is the classic Socrata export: a ``meta`` block describing
the columns and a ``data`` array whose rows are *positional* (a list per row,
not an object). We resolve the columns we care about by name -> index from the
metadata rather than hard-coding offsets, so the parser survives column shuffles.
"""

from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass

import httpx

from app.config import settings
from app.models import Landing
from app.sources.strewnfields import attach_strewnfields

# Socrata field names we pull out of each row.
_FIELDS = ("id", "name", "mass", "recclass", "fall", "year", "reclat", "reclong")


def _column_index(meta: dict) -> dict[str, int]:
    """Map Socrata fieldName -> position in each data row."""
    columns = meta.get("view", {}).get("columns", [])
    return {col["fieldName"]: i for i, col in enumerate(columns) if col.get("fieldName") in _FIELDS}


def _to_float(value: object) -> float | None:
    try:
        return float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None


def _to_int(value: object) -> int | None:
    # ``year`` arrives as an ISO date string like "1880-01-01T00:00:00".
    if not value:
        return None
    text = str(value)
    return int(text[:4]) if text[:4].isdigit() else None


def parse_landings(payload: dict) -> list[Landing]:
    """Turn a raw Socrata payload into Landings, dropping rows without usable
    coordinates (a meteorite with no lat/lng can't be placed on the globe)."""
    idx = _column_index(payload["meta"])
    if "reclat" not in idx or "reclong" not in idx:
        raise ValueError("dataset is missing reclat/reclong columns")

    landings: list[Landing] = []
    for row in payload.get("data", []):
        lat = _to_float(row[idx["reclat"]])
        lng = _to_float(row[idx["reclong"]])
        if lat is None or lng is None:
            continue
        # A handful of records sit at the null-island (0,0) placeholder; treat
        # those as "no coordinates" rather than dropping a point in the ocean.
        if lat == 0.0 and lng == 0.0:
            continue
        if not (-90 <= lat <= 90 and -180 <= lng <= 180):
            continue

        landings.append(
            Landing(
                id=str(row[idx["id"]]),
                name=str(row[idx["name"]]),
                lat=lat,
                lng=lng,
                mass=_to_float(row[idx["mass"]]),
                recclass=row[idx["recclass"]],
                fall=row[idx["fall"]],
                year=_to_int(row[idx["year"]]),
            )
        )
    return landings


@dataclass
class _CacheEntry:
    landings: list[Landing]
    fetched_at: float


class LandingsRepository:
    """Fetches and caches the parsed landings. A single in-flight refresh is
    shared across concurrent requests via the lock, so a cold cache under load
    pulls the upstream dataset once, not once per request."""

    def __init__(self) -> None:
        self._cache: _CacheEntry | None = None
        self._lock = asyncio.Lock()

    def _is_fresh(self) -> bool:
        return (
            self._cache is not None
            and (time.monotonic() - self._cache.fetched_at) < settings.cache_ttl_seconds
        )

    async def _fetch(self) -> list[Landing]:
        async with httpx.AsyncClient(
            timeout=settings.fetch_timeout_seconds, follow_redirects=True
        ) as client:
            response = await client.get(settings.nasa_dataset_url)
            response.raise_for_status()
            # Parsing stays pure (the invariant tests assert on it); the strewn
            # field snapshot is layered on here, after the upstream parse.
            return attach_strewnfields(parse_landings(response.json()))

    async def get_landings(self, *, force_refresh: bool = False) -> list[Landing]:
        if not force_refresh and self._is_fresh():
            return self._cache.landings  # type: ignore[union-attr]

        async with self._lock:
            # Re-check inside the lock: a request that waited may now find the
            # cache filled by the request that held the lock.
            if not force_refresh and self._is_fresh():
                return self._cache.landings  # type: ignore[union-attr]
            landings = await self._fetch()
            self._cache = _CacheEntry(landings=landings, fetched_at=time.monotonic())
            return landings

    async def get_by_name(self, name: str) -> Landing | None:
        """The first landing with this exact name, or None. Used to synthesize a cone
        for finds that have no precomputed geometry."""
        for landing in await self.get_landings():
            if landing.name == name:
                return landing
        return None


repository = LandingsRepository()
