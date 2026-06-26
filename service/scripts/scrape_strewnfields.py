"""Offline scraper: pull strewn-field geometry from the Meteoritical Bulletin
Database and write the committed snapshot ``app/data/strewnfields.json``.

Run this *manually* to refresh the snapshot; the service never imports it and
never hits the network at runtime — it only reads the JSON this produces.

    uv run --project service --group scraper python service/scripts/scrape_strewnfields.py

Why a browser (Playwright) and not httpx
----------------------------------------
metbull sits behind Cloudflare's "Just a moment..." JS challenge, so a plain
HTTP client (httpx/curl) gets HTTP 403 regardless of headers. A real browser
context clears the challenge. Datacenter IPs are often blocked outright, so run
this from a normal network (headed mode if the challenge needs a click).

Pipeline
--------
1. Load the ``strewn=yes`` search listing — the meteorites that have per-stone
   member data — and read each result's ``code`` + ``name``.
2. Open each strewn-field page (``strewnfield.php?id=NNNNN`` — the ``code`` from
   the listing) and parse its member table of individual stones. The summary
   page (``metbull.php?code=NNNNN``) has no per-stone table; the members live on
   ``strewnfield.php``. Coordinates there are DMS (``54°50'8"N``) and masses
   carry units (``25 g``, ``1.2 kg``), so both are normalized while parsing.
3. Write ``{normalized name: [{lat, lng, mass}, ...]}`` (decimal degrees, grams).

The HTML parsing lives in pure functions (``parse_listing`` / ``parse_stones``)
so it can be unit-tested against a saved fixture without a browser or network.
"""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

from bs4 import BeautifulSoup

# The service package's committed snapshot location.
DATA_PATH = Path(__file__).resolve().parent.parent / "app" / "data" / "strewnfields.json"

BASE = "https://www.lpi.usra.edu/meteor"
# strewn=yes restricts the listing to meteorites with stored member data; the big
# lrec returns them all in one page; pnt=Normal table keeps the plain HTML table.
LISTING_URL = (
    f"{BASE}/metbull.php?sea=&sfor=names&ants=&nwas=&falls=&valids="
    "&stype=contains&lrec=2000&map=ge&browse=&country=All&srt=name&categ=All"
    "&mblist=All&rect=&phot=&strewn=yes&snew=0&pnt=Normal+table"
)


def _parse_coord(text: str) -> float | None:
    """Parse a latitude/longitude cell to signed decimal degrees.

    metbull serves DMS with a hemisphere letter (``54°50'8"N``, ``61°6'32"E``),
    but plain decimal (``-87.682``) also appears, so handle both. A trailing
    S/W — or a leading minus — makes the value negative."""
    if text is None:
        return None
    t = text.strip()
    if not t:
        return None
    nums = re.findall(r"\d+(?:\.\d+)?", t)
    if not nums:
        return None
    hemi = re.search(r"[NSEW]", t, re.IGNORECASE)
    if hemi or any(ch in t for ch in "°'\"′″"):
        deg = float(nums[0])
        minutes = float(nums[1]) if len(nums) > 1 else 0.0
        seconds = float(nums[2]) if len(nums) > 2 else 0.0
        value = deg + minutes / 60 + seconds / 3600
        if (hemi and hemi.group().upper() in ("S", "W")) or t.lstrip().startswith("-"):
            value = -value
        return round(value, 6)
    return float(t.replace(",", ""))


def _parse_mass(text: str) -> float | None:
    """Parse a mass cell to grams, honouring ``kg``/``g``/``mg`` units. A
    unit-less number (and the thousands commas metbull sometimes uses) is grams."""
    if text is None:
        return None
    m = re.search(r"(-?\d[\d,]*(?:\.\d+)?)\s*(kg|mg|g)?", text.strip(), re.IGNORECASE)
    if not m:
        return None
    value = float(m.group(1).replace(",", ""))
    unit = (m.group(2) or "g").lower()
    if unit == "kg":
        return value * 1000
    if unit == "mg":
        return value / 1000
    return value


def parse_listing(html: str) -> list[tuple[str, str]]:
    """Return ``(code, name)`` for every meteorite in the strewn-field listing.

    Result rows link to ``metbull.php?code=NNNNN``; the link text is the name."""
    soup = BeautifulSoup(html, "lxml")
    seen: dict[str, str] = {}
    for a in soup.select("a[href*='code=']"):
        href = a.get("href", "")
        m = re.search(r"code=(\d+)", href)
        name = a.get_text(strip=True)
        if m and name:
            seen.setdefault(m.group(1), name)
    return list(seen.items())


def parse_stones(html: str) -> list[dict]:
    """Extract individual strewn-field stones from a strewn-field page.

    Looks for the table whose header row names latitude, longitude (and usually
    mass), then reads those columns out of each body row. The mass header is
    matched by prefix so the ``Meteorite [mass name]`` and ``Type spec mass``
    columns don't masquerade as the mass column. Returns one dict per stone with
    usable coordinates; rows missing lat/lng are skipped."""
    soup = BeautifulSoup(html, "lxml")
    for table in soup.find_all("table"):
        headers = [th.get_text(strip=True).lower() for th in table.find_all("th")]
        lat_i = next((i for i, h in enumerate(headers) if h.startswith("lat")), None)
        lng_i = next(
            (i for i, h in enumerate(headers) if h.startswith("long") or h.startswith("lon")),
            None,
        )
        if lat_i is None or lng_i is None:
            continue
        mass_i = next((i for i, h in enumerate(headers) if h.startswith("mass")), None)

        stones: list[dict] = []
        for row in table.find_all("tr"):
            cells = row.find_all("td")
            if len(cells) <= max(lat_i, lng_i):
                continue
            lat = _parse_coord(cells[lat_i].get_text())
            lng = _parse_coord(cells[lng_i].get_text())
            if lat is None or lng is None:
                continue
            mass = (
                _parse_mass(cells[mass_i].get_text())
                if mass_i is not None and mass_i < len(cells)
                else None
            )
            stones.append({"lat": lat, "lng": lng, "mass": mass})
        if stones:
            return stones
    return []


def scrape() -> dict[str, list[dict]]:
    """Drive a real browser through Cloudflare and scrape every strewn field."""
    from playwright.sync_api import sync_playwright

    out: dict[str, list[dict]] = {}
    with sync_playwright() as p:
        # headless=False lets a human clear the Cloudflare challenge if needed.
        browser = p.chromium.launch(headless=False)
        page = browser.new_page()

        page.goto(LISTING_URL, wait_until="networkidle")
        listing = parse_listing(page.content())
        print(f"found {len(listing)} strewn-field meteorites", file=sys.stderr)

        for code, name in listing:
            page.goto(f"{BASE}/strewnfield.php?id={code}", wait_until="networkidle")
            stones = parse_stones(page.content())
            if stones:
                out[name] = stones
                print(f"  {name}: {len(stones)} stones", file=sys.stderr)
            else:
                print(f"  {name}: no stone table found", file=sys.stderr)
            time.sleep(1)  # be polite

        browser.close()
    return out


def main() -> None:
    data = scrape()
    if not data:
        print("scrape produced no strewn fields; leaving snapshot unchanged", file=sys.stderr)
        return
    # Provenance rides along under a "_"-prefixed key, which the loader ignores.
    out: dict[str, object] = {
        "_note": (
            "Real strewn-field member data scraped from the Meteoritical Bulletin "
            "Database (strewnfield.php). Coordinates are decimal degrees; mass is "
            "grams. Regenerate with `scripts/scrape_strewnfields.py`. Keys are "
            "meteorite names that must match the NASA dataset name to join; not "
            "every fall here exists in NASA's (older) snapshot."
        ),
        "_source": f"{BASE}/strewnfield.php",
    }
    out.update(data)
    DATA_PATH.parent.mkdir(parents=True, exist_ok=True)
    DATA_PATH.write_text(json.dumps(out, indent=2, sort_keys=True) + "\n")
    print(f"wrote {len(data)} strewn fields to {DATA_PATH}", file=sys.stderr)


if __name__ == "__main__":
    main()
