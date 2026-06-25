"""Runtime configuration, sourced from the environment (prefix ``PARADIGM_``)."""

from __future__ import annotations

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="PARADIGM_", env_file=".env", extra="ignore"
    )

    # The NASA "Meteorite Landings" dataset, exported in the classic Socrata
    # (meta + positional ``data`` rows) shape. Resolved from the dataset page
    # https://data.nasa.gov/dataset/meteorite-landings via its CKAN record.
    nasa_dataset_url: str = (
        "https://data.nasa.gov/docs/legacy/meteorite_landings/Meteorite_Landings.json"
    )

    # How long a fetched-and-parsed snapshot stays valid before the next request
    # triggers a refresh. The dataset is effectively static, so this is generous.
    cache_ttl_seconds: int = 6 * 60 * 60

    # Upstream fetch budget. The payload is ~12 MB, so allow a real window.
    fetch_timeout_seconds: float = 60.0

    # Browser origins allowed to call this service (the Vite dev server, etc.).
    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://localhost:3000",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:3000",
    ]

    # --- Tile cache: Postgres metadata + S3 object storage -----------------
    # These are read WITHOUT the PARADIGM_ prefix (via validation_alias) because
    # Railway/MinIO inject them under their conventional plain names. The cache is
    # optional: when DATABASE_URL is unset the tile route falls back to proxying
    # Stadia directly (see tiles.py), so the app still runs without the infra.

    # SQLAlchemy async URL. Railway's Postgres plugin provides DATABASE_URL as a
    # ``postgresql://`` DSN; we coerce it to the asyncpg driver in db.py.
    database_url: str | None = Field(default=None, validation_alias="DATABASE_URL")

    # S3-compatible object storage (Railway-hosted MinIO in prod, the MinIO
    # container in dev). Endpoint is the bucket service's URL; keys authenticate.
    s3_endpoint_url: str | None = Field(default=None, validation_alias="S3_ENDPOINT_URL")
    s3_bucket: str = Field(default="paradigm-tiles", validation_alias="S3_BUCKET")
    s3_access_key: str | None = Field(default=None, validation_alias="S3_ACCESS_KEY")
    s3_secret_key: str | None = Field(default=None, validation_alias="S3_SECRET_KEY")
    s3_region: str = Field(default="us-east-1", validation_alias="S3_REGION")

    # Stadia Maps street/POI basemaps. The key moved here from the frontend so it stays
    # server-side and the service can fetch tiles to populate the cache. Two styles, picked
    # per view by the frontend (see tileSources.ts):
    #   - dark ("Alidade Smooth Dark"): the cone fly-in view, served 1x.
    #   - light ("Alidade Smooth"): the top-down heatmap field view — high-contrast under the
    #     warm overlay, fetched at @2x (512px HiDPI) for crisp, readable labels.
    stadia_key: str | None = Field(default=None, validation_alias="STADIA_KEY")
    stadia_tile_url_dark: str = "https://tiles.stadiamaps.com/tiles/alidade_smooth_dark"
    stadia_tile_url_light: str = "https://tiles.stadiamaps.com/tiles/alidade_smooth"

    # Cache-Control returned with cached tiles, so the browser/CDN holds them too.
    tile_cache_control: str = "public, max-age=86400"

    # --- Strewn-field inference engine (Hugging Face Space) ----------------
    # Inference (the torch field-predictor) is hosted off the service as a Gradio
    # Space; the site-geometry route calls it for a predicted heatmap. A Space id
    # ("user/strewnfield-inference") or full URL. Unset → the route simply omits the
    # heatmap (the service stays fully functional without it).
    inference_url: str | None = None

    # Per-request budget for the Space call. The Space cold-starts when idle, so the
    # first call after a nap can be slow; this is generous because the heatmap is fetched
    # on its own endpoint (it never blocks the scene), and bounded so a dead Space can't
    # hang a worker forever.
    inference_timeout_seconds: float = 90.0


settings = Settings()
