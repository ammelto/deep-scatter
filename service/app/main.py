"""FastAPI application: the Python middleware between NASA and the globe."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.routes import router
from app.sources import tiles
from app.sources.nasa import repository
from app.store import db
from app.store.storage import get_storage


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Warm the NASA snapshot so the first browser request is fast. A failure here
    # is non-fatal: the route will retry the fetch on demand.
    try:
        await repository.get_landings()
    except Exception:  # noqa: BLE001 - best-effort warm-up, never block boot
        pass

    # Prepare the tile cache (create tables + bucket). Best-effort: if the cache
    # infra is down/misconfigured, the tile route falls back to a direct proxy.
    if db.cache_enabled():
        try:
            await db.init_db()
            await get_storage().ensure_bucket()
        except Exception:  # noqa: BLE001 - never block boot on cache setup
            pass

    yield
    await tiles.close_client()


app = FastAPI(
    title="Deep Scatter Service",
    summary="NASA meteorite landing middleware for the globe frontend.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["GET"],
    allow_headers=["*"],
)

app.include_router(router)
app.include_router(tiles.router)
