"""Load the committed Meteoritical Bulletin observed-fall seed sites.

The snapshot (``app/data/metbull_sites.json``) is produced offline by
``scripts/export_metbull_sites.py``, which re-derives ``{name, lat, lng, year,
fall_date, mass}`` from the archived metbull record DOMs. Like the strewnfield
snapshot, the runtime never touches the network for this — it just reads the JSON
from disk once and hands it to the globe as a toggleable reference layer.

Shape on disk::

    {"_note": ..., "_source": ..., "sites": [{"name": .., "lat": .., ...}, ...]}
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from app.models import MetbullSite

_DATA_PATH = Path(__file__).parents[1] / "data" / "metbull_sites.json"


@lru_cache(maxsize=1)
def load_sites() -> list[MetbullSite]:
    """Parse the committed JSON once. Missing/empty file → no sites (the route
    still answers, just with an empty layer)."""
    if not _DATA_PATH.exists():
        return []
    raw = json.loads(_DATA_PATH.read_text())
    return [MetbullSite(**site) for site in raw.get("sites", [])]
