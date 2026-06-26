"""Offline export: NASA observed falls -> the synthetic generator's seed sites.

Run this *manually* to refresh ``model/synthetic/data/fell_sites.json`` — the committed
ground-truth seed set the synthetic generator anchors to. The runtime never runs this.

    uv run --project service python service/scripts/export_landings.py

Pipeline
--------
1. Fetch the NASA "Meteorite Landings" dataset and parse it with the service's own
   ``parse_landings`` (so coordinate/year handling stays identical to the API).
2. Keep observed falls (``fall == "Fell"``) with usable coordinates.
3. **Drop** any name present in ``strewnfields.json`` — those are the held-out test set
   and must never seed training data.
4. Join real fall dates from ``model/synthetic/data/fall_dates.json`` when present
   (produced by ``scrape_fall_dates.py``); absent dates are left ``null`` and the
   generator falls back to climatology/analytic atmosphere.
5. Write ``{name, lat, lng, year, fall_date, mass}`` records (decimal degrees, grams).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import httpx

_SERVICE_DIR = Path(__file__).resolve().parents[1]
_REPO_ROOT = _SERVICE_DIR.parent
if str(_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(_SERVICE_DIR))

from app.config import settings  # noqa: E402  (path set up above)
from app.sources.nasa import parse_landings  # noqa: E402
from app.sources.strewnfields import _snapshot, normalize  # noqa: E402

_DATA_DIR = _REPO_ROOT / "model" / "synthetic" / "data"
_OUT_PATH = _DATA_DIR / "fell_sites.json"
_DATES_PATH = _DATA_DIR / "fall_dates.json"


def _load_dates() -> dict[str, str]:
    """Normalized-name -> ISO fall date, from the committed scrape (if any)."""
    if not _DATES_PATH.exists():
        return {}
    raw = json.loads(_DATES_PATH.read_text())
    return {normalize(k): v for k, v in raw.items() if not k.startswith("_") and v}


def build_sites() -> list[dict]:
    """Fetch + filter NASA observed falls into seed-site records."""
    with httpx.Client(timeout=settings.fetch_timeout_seconds, follow_redirects=True) as client:
        response = client.get(settings.nasa_dataset_url)
        response.raise_for_status()
        landings = parse_landings(response.json())

    test_set = set(_snapshot().keys())  # normalized strewnfield names (held-out)
    dates = _load_dates()

    sites: list[dict] = []
    for ld in landings:
        if ld.fall != "Fell":
            continue
        key = normalize(ld.name)
        if key in test_set:
            continue
        sites.append(
            {
                "id": ld.id,  # NASA Socrata record id, for downstream joins
                "name": ld.name,
                "lat": ld.lat,
                "lng": ld.lng,
                "year": ld.year,
                "fall_date": dates.get(key),
                "mass": ld.mass,
            }
        )
    sites.sort(key=lambda s: s["name"])
    return sites


def main() -> None:
    sites = build_sites()
    if not sites:
        print("no observed falls parsed; leaving snapshot unchanged", file=sys.stderr)
        return

    dated = sum(1 for s in sites if s["fall_date"])
    out = {
        "_note": (
            "NASA observed-fall (fall=='Fell') impact sites used to seed the synthetic "
            "strewn-field generator. Coordinates are decimal degrees; mass is grams; "
            "fall_date (ISO, when known) is scraped from the Meteoritical Bulletin. "
            "Strewn-field test-set names are excluded. Regenerate with "
            "`scripts/export_landings.py`."
        ),
        "_source": settings.nasa_dataset_url,
        "sites": sites,
    }
    _OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    _OUT_PATH.write_text(json.dumps(out, indent=2) + "\n")
    print(
        f"wrote {len(sites)} seed sites ({dated} with fall dates) to {_OUT_PATH}",
        file=sys.stderr,
    )


if __name__ == "__main__":
    main()
