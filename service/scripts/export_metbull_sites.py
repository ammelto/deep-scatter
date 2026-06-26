"""Offline export: Meteoritical Bulletin observed falls -> generator seed sites.

An alternative (richer) seed to ``export_landings.py``. NASA's snapshot is old and
drops the recent, precisely-dated falls; the Met Bulletin ``falls=yes`` set keeps them,
and we already archived every record DOM (``scrape_fall_dates.py``), so this re-derives
``{name, lat, lng, year, fall_date, mass}`` **entirely offline** from those DOMs — no
browser, no network, no re-scrape.

Only falls with usable coordinates are kept (old year-only falls frequently have none in
metbull). Strewn-field test-set names are excluded. Writes the snapshot to both
``model/synthetic/data/metbull_sites.json`` (generator seed) and
``service/app/data/metbull_sites.json`` (served to the globe), in the same shape, so:

    uv run --project service python service/scripts/export_metbull_sites.py
    uv run --project model python -m synthetic --sites model/synthetic/data/metbull_sites.json ...
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

_SERVICE_DIR = Path(__file__).resolve().parents[1]
_REPO_ROOT = _SERVICE_DIR.parent
for _p in (_SERVICE_DIR, _SERVICE_DIR / "scripts"):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from scrape_fall_dates import _LISTING_KEY, parse_record_date, read_cached_html  # noqa: E402
from scrape_strewnfields import _parse_coord, _parse_mass, parse_listing  # noqa: E402

from app.sources.strewnfields import _snapshot, normalize  # noqa: E402

# Two consumers, kept in sync by writing both on every regen: the synthetic
# generator reads the model copy as a seed; the service reads the app/data copy
# to serve the globe's metbull reference layer (the model dir isn't in the
# service's Docker build context, so the service needs its own committed copy).
_OUT_PATHS = (
    _REPO_ROOT / "model" / "synthetic" / "data" / "metbull_sites.json",
    _SERVICE_DIR / "app" / "data" / "metbull_sites.json",
)

_LAT_RE = re.compile(r"Latitude:\s*([0-9.°'\"NSEW+\-\s]{2,30}?)\s*Longitude", re.IGNORECASE)
_LON_RE = re.compile(r"Longitude:\s*([0-9.°'\"NSEW+\-\s]{2,30})", re.IGNORECASE)
_MASS_RE = re.compile(r"\bMass\b[^:]*:\s*([0-9.,]+\s*[a-zA-Z]+)", re.IGNORECASE)
_YEAR_RE = re.compile(r"Year fell:\s*(\d{4})", re.IGNORECASE)


def _field(regex: re.Pattern, text: str) -> str | None:
    m = regex.search(text)
    return m.group(1).strip() if m else None


def build_sites() -> list[dict]:
    from bs4 import BeautifulSoup

    listing_html = read_cached_html(_LISTING_KEY)
    if listing_html is None:
        raise SystemExit("no cached metbull listing; run scrape_fall_dates.py first")

    test_set = set(_snapshot().keys())
    sites: list[dict] = []
    for code, name in parse_listing(listing_html):
        if normalize(name) in test_set:  # held-out strewn-field test set
            continue
        html = read_cached_html(code)
        if not html:
            continue
        text = BeautifulSoup(html, "lxml").get_text(" ", strip=True)

        lat = _parse_coord(_field(_LAT_RE, text) or "")
        lng = _parse_coord(_field(_LON_RE, text) or "")
        if lat is None or lng is None or (lat == 0.0 and lng == 0.0):
            continue

        fall_date = parse_record_date(html)
        year_field = _field(_YEAR_RE, text)
        year = int(fall_date[:4]) if fall_date and len(fall_date) >= 4 else None
        if year is None and year_field:
            year = int(year_field)
        mass = _parse_mass(_field(_MASS_RE, text) or "")

        sites.append(
            {
                "name": name,
                "lat": lat,
                "lng": lng,
                "year": year,
                "fall_date": fall_date,
                "mass": mass,
            }
        )
    sites.sort(key=lambda s: s["name"])
    return sites


def main() -> None:
    sites = build_sites()
    if not sites:
        print("no metbull sites parsed; leaving snapshot unchanged", file=sys.stderr)
        return
    dated = sum(1 for s in sites if s["fall_date"])
    out = {
        "_note": (
            "Meteoritical Bulletin observed-fall seed sites, re-derived offline from the "
            "archived metbull DOMs (model/synthetic/data/metbull_html/). Coordinates are "
            "decimal degrees; mass is grams; fall_date is ISO when known. Strewn-field "
            "test-set names excluded. Regenerate with `scripts/export_metbull_sites.py`."
        ),
        "_source": "https://www.lpi.usra.edu/meteor/metbull.php?falls=yes",
        "sites": sites,
    }
    payload = json.dumps(out, indent=2) + "\n"
    for path in _OUT_PATHS:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(payload)
    dests = ", ".join(str(p) for p in _OUT_PATHS)
    print(f"wrote {len(sites)} metbull seed sites ({dated} dated) to {dests}", file=sys.stderr)


if __name__ == "__main__":
    main()
