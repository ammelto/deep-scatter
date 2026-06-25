"""ERA5 download + local cache (model.md §7.2).

Network- and credential-bound: needs a Copernicus CDS account (``~/.cdsapirc`` or
the ``CDSAPI_URL``/``CDSAPI_KEY`` env vars). ``cdsapi`` is imported lazily so the
core generator and its tests never require it. Downloads are cached as NetCDF under
``cache_dir`` keyed by rounded ``(lat, lon, time)``.
"""

from __future__ import annotations

import os
from pathlib import Path


class Era5CredentialsMissing(RuntimeError):
    """Raised when no Copernicus CDS credentials are configured."""


def has_credentials() -> bool:
    """True if CDS credentials are available via env or ``~/.cdsapirc``."""

    if os.environ.get("CDSAPI_URL") and os.environ.get("CDSAPI_KEY"):
        return True
    return (Path.home() / ".cdsapirc").exists()


def _cache_key(lat: float, lon: float, time: str) -> str:
    safe_time = time.replace(":", "").replace(" ", "T").replace("/", "")
    return f"era5_{lat:.2f}_{lon:.2f}_{safe_time}.nc"


def download_profile(lat: float, lon: float, time: str, cache_dir: str | Path) -> Path:
    """Return a NetCDF path for the ERA5 column at ``(lat, lon, time)``.

    Serves the local cache when present; otherwise downloads via ``cdsapi``.
    Raises ``Era5CredentialsMissing`` if no credentials are configured.
    """

    cache_dir = Path(cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    target = cache_dir / _cache_key(lat, lon, time)
    if target.exists():
        return target

    if not has_credentials():
        raise Era5CredentialsMissing(
            "no Copernicus CDS credentials (set CDSAPI_URL/CDSAPI_KEY or ~/.cdsapirc)"
        )

    import cdsapi  # lazy: heavy + only needed for live downloads

    date, _, hms = time.partition(" ")
    hour = hms[:5] if hms else "00:00"
    client = cdsapi.Client()
    client.retrieve(
        "reanalysis-era5-complete",
        {
            "class": "ea",
            "type": "an",
            "levtype": "ml",
            "param": "129/130/152/133/131/132",  # z, t, lnsp, q, u, v
            "date": date,
            "time": hour,
            "area": [lat + 0.5, lon - 0.5, lat - 0.5, lon + 0.5],
            "grid": [0.25, 0.25],
            "format": "netcdf",
        },
        str(target),
    )
    return target
