"""Offline scraper: real fall dates for observed falls, from the Met Bulletin.

NASA only records a *year* (and defaults it to Jan 1), but a precise fall date unlocks
the tightest atmosphere conditioning in the synthetic generator: a correct-season ERA5
profile (post-1940) or seasonal climatology otherwise. The Meteoritical Bulletin record
carries the real date, so we scrape the ``falls=yes`` listing and read each record's
``Date`` field, writing ``model/synthetic/data/fall_dates.json`` (``{name: ISO date}``)
that ``export_landings.py`` joins onto the seed sites.

Like ``scrape_strewnfields.py`` this drives a real browser (Playwright) because metbull
sits behind Cloudflare. Run it manually:

    uv run --project service --group scraper python service/scripts/scrape_fall_dates.py

Every fetched DOM is archived (gzipped) under ``model/synthetic/data/metbull_html/`` so a
re-run never re-fetches a cached page and any *other* field can be re-derived later
without touching the site. ``--from-cache`` rebuilds the dates purely from that archive
(no browser/network); ``--limit N`` caps the run for testing.

The HTML parsing (``parse_record_date`` / ``to_iso_date``) is pure so it is unit-tested
against a saved fixture without a browser or network.
"""

from __future__ import annotations

import gzip
import json
import re
import sys
from collections.abc import Callable
from datetime import datetime
from pathlib import Path

from bs4 import BeautifulSoup

BASE = "https://www.lpi.usra.edu/meteor"

_REPO_ROOT = Path(__file__).resolve().parents[2]
_DATA_DIR = _REPO_ROOT / "model" / "synthetic" / "data"
DATA_PATH = _DATA_DIR / "fall_dates.json"
# Every fetched metbull DOM is archived here (gzip) so we can re-derive other fields
# later (place, velocity, classification, ...) without ever re-scraping the site.
HTML_DIR = _DATA_DIR / "metbull_html"
_LISTING_KEY = "_listing"


def _cache_path(code: str) -> Path:
    return HTML_DIR / f"{code}.html.gz"


def read_cached_html(code: str) -> str | None:
    """The archived DOM for a metbull code (or the listing), or ``None`` if absent."""
    path = _cache_path(code)
    if not path.exists():
        return None
    return gzip.decompress(path.read_bytes()).decode("utf-8", "replace")


def write_cached_html(code: str, html: str) -> None:
    HTML_DIR.mkdir(parents=True, exist_ok=True)
    _cache_path(code).write_bytes(gzip.compress(html.encode("utf-8")))

# falls=yes restricts the listing to observed falls; the big lrec returns them all.
LISTING_URL = (
    f"{BASE}/metbull.php?sea=&sfor=names&ants=&nwas=&falls=yes&valids="
    "&stype=contains&lrec=5000&map=ge&browse=&country=All&srt=name&categ=All"
    "&mblist=All&rect=&phot=&strewn=&snew=0&pnt=Normal+table"
)

# Met Bulletin's date field is inconsistent: "15 Feb 2013", "2015 July 30",
# "March 1, 2009", "Feb 2013", or "2013". Try day-precision formats first (any token
# order), then month/year, then give up (a bare year adds nothing over NASA's year).
_FULL_FORMATS = (
    "%d %b %Y",  # 15 Feb 2013
    "%d %B %Y",  # 11 March 2023
    "%Y %b %d",  # 2016 Feb 6
    "%Y %B %d",  # 2015 July 30
    "%b %d %Y",  # Mar 1 2009  (comma stripped)
    "%B %d %Y",  # March 1 2009
)
_MONTH_FORMATS = ("%b %Y", "%B %Y", "%Y %b", "%Y %B")


def to_iso_date(text: str) -> str | None:
    """Normalize a Met Bulletin date string to ISO precision we can use.

    Returns ``YYYY-MM-DD`` for a full date, ``YYYY-MM`` for a month/year (enough for
    seasonal climatology), and ``None`` for a year-only or unparseable value (NASA
    already gives us the year). Handles day-first, year-first, and US month-first orders.
    """

    text = " ".join(text.replace(",", " ").split())
    if not text:
        return None
    for fmt in _FULL_FORMATS:
        try:
            return datetime.strptime(text, fmt).strftime("%Y-%m-%d")
        except ValueError:
            pass
    for fmt in _MONTH_FORMATS:
        try:
            return datetime.strptime(text, fmt).strftime("%Y-%m")
        except ValueError:
            pass
    return None


# The record page carries the fall date inline, e.g. "Fell: 15 Feb 2013; 3:22 UT" or
# "... Date: 15 Feb 2013; 3:22 UT Latitude: ...". Capture the date token after a
# ``Fell:``/``Date:`` label; "Year fell: 2013" yields a year-only match we discard.
_DATE_RE = re.compile(
    r"\b(?:Fell|Date)\b\s*:?\s*"
    r"(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}"  # 15 Feb 2013
    r"|\d{4}\s+[A-Za-z]{3,9}\s+\d{1,2}"  # 2015 July 30
    r"|[A-Za-z]{3,9}\s+\d{1,2},?\s*\d{4}"  # March 1, 2009
    r"|[A-Za-z]{3,9}\s+\d{4}"  # Feb 2013
    r"|\d{4})",  # 2013
    re.IGNORECASE,
)


def parse_record_date(html: str) -> str | None:
    """Read the fall date from a ``metbull.php?code=`` record page.

    Returns the most precise parseable date found (full date over month/year), or
    ``None`` when only a year (or nothing) is present.
    """

    text = BeautifulSoup(html, "lxml").get_text(" ", strip=True)
    best: str | None = None
    for match in _DATE_RE.finditer(text):
        iso = to_iso_date(match.group(1))
        if iso is None:
            continue
        if len(iso) == 10:  # YYYY-MM-DD — the best we can get
            return iso
        best = best or iso  # YYYY-MM
    return best


def scrape(limit: int = 0, save: Callable[[dict[str, str]], None] | None = None) -> dict[str, str]:
    """Drive a real browser through Cloudflare and read each fall's date.

    ``limit`` caps the number of records (0 = all); ``save`` is an optional callback
    invoked every 25 records so a long run persists progress before it finishes.
    """
    from playwright.sync_api import sync_playwright
    from scrape_strewnfields import parse_listing  # scripts/ is on sys.path at runtime

    out: dict[str, str] = {}
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=False)
        page = browser.new_page()
        page.set_default_timeout(90_000)

        listing_html = read_cached_html(_LISTING_KEY)
        if listing_html is None:
            page.goto(LISTING_URL, wait_until="networkidle")
            listing_html = page.content()
            if not parse_listing(listing_html):
                # Likely the Cloudflare "Just a moment" interstitial — give a human
                # window to clear it, then re-read the listing.
                print("listing empty; waiting 30s to clear the challenge...", file=sys.stderr)
                page.wait_for_timeout(30_000)
                listing_html = page.content()
            write_cached_html(_LISTING_KEY, listing_html)
        listing = parse_listing(listing_html)
        if limit:
            listing = listing[:limit]
        print(f"found {len(listing)} observed falls", file=sys.stderr)

        for i, (code, name) in enumerate(listing, 1):
            html = read_cached_html(code)  # archived DOM -> no re-fetch
            if html is None:
                try:
                    page.goto(f"{BASE}/metbull.php?code={code}", wait_until="networkidle")
                    html = page.content()
                    write_cached_html(code, html)
                except Exception as exc:  # one bad page must not lose the whole run
                    print(f"  [{i}/{len(listing)}] {name}: {exc}", file=sys.stderr)
                    html = ""
                page.wait_for_timeout(800)  # be polite (only when we actually fetched)
            iso = parse_record_date(html) if html else None
            if iso:
                out[name] = iso
            if save is not None and i % 25 == 0:
                save(out)
                print(f"  ...{i}/{len(listing)} ({len(out)} dated, DOMs archived)", file=sys.stderr)

        browser.close()
    return out


def reprocess_cache() -> dict[str, str]:
    """Re-derive fall dates from the archived DOMs offline — no browser or network."""
    from scrape_strewnfields import parse_listing

    listing_html = read_cached_html(_LISTING_KEY)
    if listing_html is None:
        raise SystemExit(
            f"no cached listing at {_cache_path(_LISTING_KEY)}; run a live scrape first"
        )

    out: dict[str, str] = {}
    for code, name in parse_listing(listing_html):
        html = read_cached_html(code)
        if not html:
            continue
        iso = parse_record_date(html)
        if iso:
            out[name] = iso
    return out


def _write(dates: dict[str, str]) -> None:
    """Write the committed snapshot (used for incremental + final saves)."""
    out: dict[str, object] = {
        "_note": (
            "Real fall dates scraped from the Meteoritical Bulletin Database "
            "(metbull.php, falls=yes). ISO precision: YYYY-MM-DD when known, else "
            "YYYY-MM. Keys are meteorite names joined to NASA by normalized name. "
            "Regenerate with `scripts/scrape_fall_dates.py`."
        ),
        "_source": f"{BASE}/metbull.php?falls=yes",
    }
    out.update(dict(sorted(dates.items())))
    DATA_PATH.parent.mkdir(parents=True, exist_ok=True)
    DATA_PATH.write_text(json.dumps(out, indent=2) + "\n")


def main(argv: list[str] | None = None) -> None:
    import argparse

    parser = argparse.ArgumentParser(prog="scrape_fall_dates", description=__doc__)
    parser.add_argument("--limit", type=int, default=0, help="only the first N falls (0 = all)")
    parser.add_argument(
        "--from-cache",
        action="store_true",
        help="re-derive dates from archived DOMs offline (no browser/network)",
    )
    args = parser.parse_args(argv)

    dates = reprocess_cache() if args.from_cache else scrape(limit=args.limit, save=_write)
    if not dates:
        print("scrape produced no dates; leaving snapshot unchanged", file=sys.stderr)
        return
    _write(dates)
    print(f"wrote {len(dates)} fall dates to {DATA_PATH}", file=sys.stderr)


if __name__ == "__main__":
    main()
