"""Load the committed strewnfield snapshot and join it onto landings by name.

The snapshot (``app/data/strewnfields.json``) is produced offline by
``scripts/scrape_strewnfields.py`` against the Meteoritical Bulletin Database.
It is tiny (a few dozen meteorites) and nearly static, so the service just reads
it from disk once and looks fields up by a normalized meteorite name. The
runtime never touches the network for this — only the scraper does.

Shape on disk::

    {"<normalized name>": [{"lat": .., "lng": .., "mass": ..}, ...], ...}
"""

from __future__ import annotations

import json
from collections.abc import Iterable
from functools import lru_cache
from pathlib import Path

from app.models import Landing, Strewnfield, StrewnfieldStone

_DATA_PATH = Path(__file__).parents[1] / "data" / "strewnfields.json"


def normalize(name: str) -> str:
    """The join key: case/space-insensitive so 'Sikhote-Alin' matches across
    sources. Names are otherwise authoritative (NASA mirrors the official names)."""
    return " ".join(name.lower().split())


@lru_cache(maxsize=1)
def _snapshot() -> dict[str, Strewnfield]:
    """Parse the committed JSON once. Missing/empty file → no strewnfields (the
    app still serves landings, every one just reports ``has_strewnfield=False``)."""
    if not _DATA_PATH.exists():
        return {}
    raw = json.loads(_DATA_PATH.read_text())
    out: dict[str, Strewnfield] = {}
    for name, stones in raw.items():
        if name.startswith("_"):  # reserved for metadata (e.g. "_note")
            continue
        out[normalize(name)] = Strewnfield(
            stones=[StrewnfieldStone(**stone) for stone in stones]
        )
    return out


def lookup(name: str) -> Strewnfield | None:
    """Return the strewn field recorded for ``name``, or ``None``."""
    return _snapshot().get(normalize(name))


def attach_strewnfields(landings: Iterable[Landing]) -> list[Landing]:
    """Set ``has_strewnfield``/``strewnfield`` on each landing that has a mapped
    strewn field. Returns the same landings (mutated in place) for convenience."""
    result = list(landings)
    for landing in result:
        field = lookup(landing.name)
        if field is not None:
            landing.has_strewnfield = True
            landing.strewnfield = field
    return result
