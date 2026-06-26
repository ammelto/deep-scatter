"""Integration test for the cached basemap tile route, driven through the ASGI app.

Uses httpx's ASGITransport (same event loop as the DB fixture, so the in-memory
SQLite engine is shared correctly) and monkeypatches the cache wiring + the Stadia
fetch so no real Postgres/S3/Stadia is touched.
"""

from __future__ import annotations

import httpx
from sqlalchemy.ext.asyncio import async_sessionmaker

import app.store.db as db_mod
import app.sources.tiles as tiles_mod
from app.main import app


async def test_tile_is_cached_after_first_fetch(engine, storage, monkeypatch):
    calls = {"n": 0}

    async def fake_fetch(style: str, z: int, x: int, y: int) -> bytes:
        calls["n"] += 1
        return b"PNGDATA"

    # Point the route at the in-memory DB + fake storage, and stub the upstream.
    monkeypatch.setattr(db_mod, "cache_enabled", lambda: True)
    monkeypatch.setattr(
        db_mod, "Session", async_sessionmaker(engine, expire_on_commit=False)
    )
    monkeypatch.setattr(tiles_mod, "get_storage", lambda: storage)
    monkeypatch.setattr(tiles_mod, "_fetch_stadia", fake_fetch)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r1 = await client.get("/api/tiles/dark/10/1/2.png")
        assert r1.status_code == 200
        assert r1.headers["content-type"] == "image/png"
        assert "max-age" in r1.headers["cache-control"]
        assert r1.content == b"PNGDATA"
        assert calls["n"] == 1

        # Same tile again — served from cache, no second upstream fetch.
        r2 = await client.get("/api/tiles/dark/10/1/2.png?site=site-7")
        assert r2.status_code == 200
        assert r2.content == b"PNGDATA"
        assert calls["n"] == 1

        # A different coord is a separate cache key — misses and fetches once more.
        r3 = await client.get("/api/tiles/dark/10/3/4.png")
        assert r3.status_code == 200
        assert r3.content == b"PNGDATA"
        assert calls["n"] == 2

        # Dark is the only style now — every other one (the retired "light" included) is
        # rejected before any upstream fetch.
        for style in ("light", "teal"):
            rejected = await client.get(f"/api/tiles/{style}/10/1/2.png")
            assert rejected.status_code == 404
        assert calls["n"] == 2
