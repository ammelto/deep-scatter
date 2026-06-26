"""The reusable cache pipeline: *get from storage, or fetch-and-store once*.

``get_or_fetch`` is intentionally asset-agnostic — it knows nothing about tiles.
Give it a ``cache_key`` and an async ``fetch`` that produces the bytes on a miss,
and it guarantees the underlying ``fetch`` (an external API call) runs at most once
per key across the whole deployment: the first miss populates Postgres + the bucket,
every later request is served from the bucket. Future per-site computations reuse
this same function with a different ``fetch``.

The optional ``site_id`` records a row in ``site_assets`` linking the asset to an
impact site, building the site→asset graph without changing how the asset is keyed
or deduped.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import UTC, datetime

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.store.storage import Storage
from app.store.tables import CachedAsset, ImpactSite, SiteAsset

Fetch = Callable[[], Awaitable[bytes]]


async def _ensure_site_link(
    session: AsyncSession, site_id: str, asset_id: int
) -> None:
    """Lazily create a bare impact-site row (id only — richer fields backfilled
    later) and link it to the asset, ignoring an existing link."""
    site = await session.get(ImpactSite, site_id)
    if site is None:
        session.add(ImpactSite(id=site_id))
        try:
            await session.flush()
        except IntegrityError:  # created concurrently
            await session.rollback()

    existing = await session.get(SiteAsset, (site_id, asset_id))
    if existing is None:
        session.add(SiteAsset(site_id=site_id, asset_id=asset_id, kind="tile"))
        try:
            await session.flush()
        except IntegrityError:
            await session.rollback()


async def get_or_fetch(
    session: AsyncSession,
    storage: Storage,
    *,
    cache_key: str,
    fetch: Fetch,
    content_type: str,
    source: str,
    site_id: str | None = None,
) -> bytes:
    """Return the bytes for ``cache_key`` from the cache, fetching+storing on miss."""
    asset = (
        await session.scalars(
            select(CachedAsset).where(CachedAsset.cache_key == cache_key)
        )
    ).first()

    # Hit — serve from the bucket. (If the object vanished from the bucket, fall
    # through and re-fetch so the cache self-heals.)
    if asset is not None:
        data = await storage.get_object(asset.bucket_key)
        if data is not None:
            await session.execute(
                update(CachedAsset)
                .where(CachedAsset.id == asset.id)
                .values(hit_count=CachedAsset.hit_count + 1,
                        last_access=datetime.now(UTC))
            )
            if site_id is not None:
                await _ensure_site_link(session, site_id, asset.id)
            await session.commit()
            return data

    # Miss — fetch upstream once, store it, record the row.
    data = await fetch()
    await storage.put_object(cache_key, data, content_type)

    asset = CachedAsset(
        cache_key=cache_key,
        bucket_key=cache_key,
        content_type=content_type,
        byte_size=len(data),
        source=source,
        last_access=datetime.now(UTC),
        hit_count=0,
    )
    session.add(asset)
    try:
        await session.flush()
    except IntegrityError:
        # Lost a race with another concurrent miss; adopt the winner's row.
        await session.rollback()
        asset = (
            await session.scalars(
                select(CachedAsset).where(CachedAsset.cache_key == cache_key)
            )
        ).one()

    if site_id is not None:
        await _ensure_site_link(session, site_id, asset.id)
    await session.commit()
    return data
