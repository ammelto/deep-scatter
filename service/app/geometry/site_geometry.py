"""Load the committed per-site trajectory bundles.

The snapshot (``app/data/site_geometry.json``) is produced offline by the model's
``python -m synthetic.export.export_site_geometry``, which integrates a bundle of
dark-flight paths per seed site. Like the other snapshots the runtime never touches
the network — it reads the JSON once and serves one site's bundle on demand, keyed
by name, when the globe starts a scene for it.

Shape on disk::

    {"_note": .., "_source": .., "sites": {"<name>": {<SiteGeometry>}, ...}}
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from app.models import SiteGeometry

_DATA_PATH = Path(__file__).parents[1] / "data" / "site_geometry.json"


@lru_cache(maxsize=1)
def load_geometry() -> dict[str, SiteGeometry]:
    """Parse the committed JSON once into a name → bundle index. Missing file → empty."""
    if not _DATA_PATH.exists():
        return {}
    raw = json.loads(_DATA_PATH.read_text())
    return {name: SiteGeometry(**bundle) for name, bundle in raw.get("sites", {}).items()}


def get_site_geometry(name: str) -> SiteGeometry | None:
    """The trajectory bundle for one site by name, or None when absent."""
    return load_geometry().get(name)
