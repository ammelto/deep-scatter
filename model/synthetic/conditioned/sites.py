"""Real impact sites as generation seeds (the NASA-anchored path).

The committed ``model/synthetic/data/fell_sites.json`` snapshot holds NASA observed
falls (``fall == "Fell"``) with usable coordinates, with the strewn-field test-set
names excluded, optionally enriched with a real fall date scraped from the
Meteoritical Bulletin. Each becomes a ``Site``: a geographic origin (radians) plus the
date used to condition the atmosphere. This is the analogue of ``fireball.load_cneos``
for the prior-trajectory, geography-anchored path.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np

# Default committed snapshot (written by service/scripts/export_landings.py).
DATA_PATH = Path(__file__).resolve().parents[1] / "data" / "fell_sites.json"


@dataclass(frozen=True, slots=True)
class Site:
    """One real impact site used to anchor synthetic fields (SI: radians)."""

    name: str
    lat: float  # radians
    lon: float  # radians
    year: int | None
    fall_date: str | None  # e.g. "2013-02-15" or "2013-02-15 03:20:00", else None
    mass: float | None  # grams, as reported by NASA (may be None)
    id: str | None = None  # NASA Socrata record id; falls back to the name when absent


def load_sites(path: str | Path = DATA_PATH) -> list[Site]:
    """Load seed sites from the committed snapshot. Coordinates -> radians."""

    payload = json.loads(Path(path).read_text())
    records = payload["sites"] if isinstance(payload, dict) else payload

    out: list[Site] = []
    for r in records:
        out.append(
            Site(
                name=r["name"],
                lat=float(np.radians(r["lat"])),
                lon=float(np.radians(r["lng"])),
                year=r.get("year"),
                fall_date=r.get("fall_date"),
                mass=r.get("mass"),
                id=r.get("id"),
            )
        )
    return out
