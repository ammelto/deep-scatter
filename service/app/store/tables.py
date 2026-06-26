"""ORM tables for the per-impact-site cache.

Three tables, deliberately split so the cache primitive is reusable beyond tiles:

- ``cached_assets`` is the generic cache: one row per stored object, keyed by a
  ``cache_key`` (for tiles, the styled slippy coordinate ``tiles/{style}/{z}/{x}/{y}.png``).
  Because the key is the *tile*, not the site, tiles dedupe naturally across sites
  and users — a tile fetched once is reused everywhere.
- ``impact_sites`` is the entity future per-site computations hang off of. Rows are
  inserted lazily the first time a site is visited (we don't pre-seed all of NASA's
  dataset). ``id`` is the NASA catalogue id (``Landing.id``).
- ``site_assets`` is the many-to-many graph linking a site to the assets gathered
  for it (``kind="tile"`` today; richer kinds later). It answers "what have we
  cached for site X" without coupling the asset's identity to any one site.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, DateTime, Float, ForeignKey, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.store.db import Base


class ImpactSite(Base):
    __tablename__ = "impact_sites"

    # NASA catalogue id (frontend Landing.id). Text, since the dataset uses it so.
    id: Mapped[str] = mapped_column(String, primary_key=True)
    name: Mapped[str | None] = mapped_column(String, nullable=True)
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class CachedAsset(Base):
    __tablename__ = "cached_assets"

    # BigInteger on Postgres; INTEGER on SQLite so the test DB autoincrements the
    # PK (SQLite only treats an exact "INTEGER PRIMARY KEY" as the rowid alias).
    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"),
        primary_key=True,
        autoincrement=True,
    )
    # Logical key AND object key in the bucket (kept identical for simplicity).
    cache_key: Mapped[str] = mapped_column(String, unique=True, index=True)
    bucket_key: Mapped[str] = mapped_column(String)
    content_type: Mapped[str] = mapped_column(String)
    byte_size: Mapped[int] = mapped_column(Integer)
    source: Mapped[str] = mapped_column(String)  # e.g. "stadia"
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    last_access: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    hit_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class SiteAsset(Base):
    __tablename__ = "site_assets"

    site_id: Mapped[str] = mapped_column(
        ForeignKey("impact_sites.id", ondelete="CASCADE"), primary_key=True
    )
    asset_id: Mapped[int] = mapped_column(
        ForeignKey("cached_assets.id", ondelete="CASCADE"), primary_key=True
    )
    kind: Mapped[str] = mapped_column(String, default="tile")
