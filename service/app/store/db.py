"""Async SQLAlchemy engine + session wiring for the tile/asset cache.

The cache is *optional infrastructure*: when ``DEEP_SCATTER`` has no ``DATABASE_URL``
configured, ``engine`` is ``None`` and ``cache_enabled()`` is False — callers then
fall back to proxying upstream directly (see ``tiles.py``). This keeps the service
runnable with zero extra services (e.g. a bare ``uvicorn`` run or a test that only
exercises the NASA routes).

Schema is created with ``Base.metadata.create_all`` at startup (``init_db``). That
is enough while the schema is small and additive; Alembic is the next step once we
need real migrations.
"""

from __future__ import annotations

from collections.abc import AsyncIterator

from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from app.config import settings


class Base(DeclarativeBase):
    """Declarative base for all ORM models (see ``tables.py``)."""


def _async_url(url: str) -> str:
    """Coerce a plain ``postgresql://`` DSN (what Railway/libpq hand us) to the
    asyncpg driver SQLAlchemy needs. Other drivers (e.g. sqlite+aiosqlite in
    tests) are passed through untouched."""
    if url.startswith("postgresql://"):
        return url.replace("postgresql://", "postgresql+asyncpg://", 1)
    if url.startswith("postgres://"):  # Heroku/Railway legacy alias
        return url.replace("postgres://", "postgresql+asyncpg://", 1)
    return url


# A single engine + sessionmaker for the process, or ``None`` when no database is
# configured. ``pool_pre_ping`` survives connections dropped by an idle Postgres.
engine: AsyncEngine | None = (
    create_async_engine(_async_url(settings.database_url), pool_pre_ping=True)
    if settings.database_url
    else None
)

Session: async_sessionmaker[AsyncSession] | None = (
    async_sessionmaker(engine, expire_on_commit=False) if engine else None
)


def cache_enabled() -> bool:
    """True when both the database and the object store are configured."""
    return Session is not None and bool(settings.s3_endpoint_url)


async def init_db() -> None:
    """Create cache tables if they don't exist. No-op when no DB is configured."""
    if engine is None:
        return
    # Import models so they're registered on Base.metadata before create_all.
    from app.store import tables  # noqa: F401

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


async def get_session() -> AsyncIterator[AsyncSession]:
    """FastAPI dependency yielding a session. Only call when ``cache_enabled()``."""
    assert Session is not None, "get_session requires a configured DATABASE_URL"
    async with Session() as session:
        yield session
