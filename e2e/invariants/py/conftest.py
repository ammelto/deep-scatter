"""Shared async test fixtures: an in-memory SQLite database standing in for the
Postgres cache, plus a fake object store. SQLite (via aiosqlite) exercises the same
SQLAlchemy models and the get_or_fetch flow without needing real infra.

A StaticPool keeps a single shared connection so every session sees the same
in-memory database (the default would give each connection its own empty DB).
"""

from __future__ import annotations

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

import app.store.tables  # noqa: F401 - register models on Base.metadata
from app.store.db import Base


class FakeStorage:
    """In-memory stand-in for S3 storage, with a put counter for assertions."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}
        self.put_calls = 0

    async def get_object(self, key: str) -> bytes | None:
        return self.objects.get(key)

    async def put_object(self, key: str, data: bytes, content_type: str) -> None:
        self.put_calls += 1
        self.objects[key] = data


@pytest_asyncio.fixture
async def engine():
    eng = create_async_engine(
        "sqlite+aiosqlite://",
        poolclass=StaticPool,
        connect_args={"check_same_thread": False},
    )
    async with eng.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield eng
    await eng.dispose()


@pytest_asyncio.fixture
async def session(engine):
    Session = async_sessionmaker(engine, expire_on_commit=False)
    async with Session() as s:
        yield s


@pytest.fixture
def storage() -> FakeStorage:
    return FakeStorage()
