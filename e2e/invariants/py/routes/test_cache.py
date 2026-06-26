"""Tests for the reusable cache pipeline (app.store.cache.get_or_fetch)."""

from __future__ import annotations

from sqlalchemy import select

from app.store import cache
from app.store.tables import CachedAsset, ImpactSite, SiteAsset


async def test_miss_fetches_once_then_serves_from_cache(session, storage):
    calls = {"n": 0}

    async def fetch() -> bytes:
        calls["n"] += 1
        return b"TILEBYTES"

    key = "tiles/dark/10/1/2.png"

    # First request: a miss — fetch upstream once and store it.
    data = await cache.get_or_fetch(
        session, storage, cache_key=key, fetch=fetch,
        content_type="image/png", source="stadia",
    )
    assert data == b"TILEBYTES"
    assert calls["n"] == 1
    assert storage.put_calls == 1

    asset = (await session.scalars(select(CachedAsset))).one()
    assert asset.cache_key == key
    assert asset.byte_size == len(b"TILEBYTES")
    assert asset.source == "stadia"

    # Second request: a hit — bytes come from storage, upstream is NOT called.
    data2 = await cache.get_or_fetch(
        session, storage, cache_key=key, fetch=fetch,
        content_type="image/png", source="stadia",
    )
    assert data2 == b"TILEBYTES"
    assert calls["n"] == 1
    assert storage.put_calls == 1

    await session.refresh(asset)
    assert asset.hit_count == 1
    assert asset.last_access is not None


async def test_site_id_links_site_to_asset(session, storage):
    async def fetch() -> bytes:
        return b"X"

    await cache.get_or_fetch(
        session, storage, cache_key="tiles/dark/10/3/4.png", fetch=fetch,
        content_type="image/png", source="stadia", site_id="site-42",
    )

    # A bare impact-site row is created lazily and linked to the asset.
    assert await session.get(ImpactSite, "site-42") is not None
    links = (await session.scalars(select(SiteAsset))).all()
    assert len(links) == 1
    assert links[0].site_id == "site-42"
    assert links[0].kind == "tile"


async def test_refetches_when_object_missing_from_bucket(session, storage):
    calls = {"n": 0}

    async def fetch() -> bytes:
        calls["n"] += 1
        return b"A"

    key = "tiles/dark/10/5/6.png"
    await cache.get_or_fetch(
        session, storage, cache_key=key, fetch=fetch,
        content_type="image/png", source="stadia",
    )
    assert calls["n"] == 1

    # The bucket lost the object — the cache should self-heal by re-fetching.
    storage.objects.clear()
    await cache.get_or_fetch(
        session, storage, cache_key=key, fetch=fetch,
        content_type="image/png", source="stadia",
    )
    assert calls["n"] == 2
