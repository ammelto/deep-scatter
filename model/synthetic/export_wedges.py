"""Offline export: best-guess entry cone per NASA site -> a queryable parquet table.

Precomputes the training.md §1 conditioning cone (``conditioned.wedge.build_site_cone``)
for every NASA observed-fall seed site and writes one row per site to
``model/data/trajectories/nasa_site_cones.parquet``, keyed by the NASA Socrata record
id. The field-predictor reads these rows as its conditioning input; query them later with
plain SQL/pandas/pyarrow.

    uv run --project model python -m synthetic.export_wedges --seed 42

Like the other snapshots this is **offline**: rerun it after the seed sites, the
climatology, or the physics change. The committed ``fell_sites.json`` does not yet carry
the NASA id, so by default we attach it by joining the seed names against the live NASA
dataset; pass ``--no-fetch-ids`` to skip the network and key rows on the site name.
"""

from __future__ import annotations

import argparse
import dataclasses
import json
import sys
import urllib.request
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq

from .conditioned.climatology import load_climatology
from .conditioned.sites import DATA_PATH as SITES_PATH
from .conditioned.sites import Site, load_sites
from .conditioned.wedge import build_site_cone
from .params import Params, make_rng

_SYNTHETIC_DIR = Path(__file__).resolve().parent
_REPO_ROOT = _SYNTHETIC_DIR.parent.parent
_DEFAULT_OUT = _REPO_ROOT / "model" / "data" / "trajectories" / "nasa_site_cones.parquet"
_DEFAULT_ERA5_CACHE = _SYNTHETIC_DIR / "data" / "era5"
_NASA_URL = "https://data.nasa.gov/docs/legacy/meteorite_landings/Meteorite_Landings.json"


def _fetch_name_to_id(url: str) -> dict[str, str]:
    """Build a ``name -> Socrata id`` map from the live NASA dataset (best-effort)."""

    req = urllib.request.Request(url, headers={"User-Agent": "paradigm-export/1"})
    with urllib.request.urlopen(req, timeout=120) as resp:  # noqa: S310 (trusted NASA URL)
        payload = json.loads(resp.read())
    cols = payload["meta"]["view"]["columns"]
    pos = {c.get("fieldName"): i for i, c in enumerate(cols)}
    name_i, id_i = pos.get("name"), pos.get("id")
    if name_i is None or id_i is None:
        raise ValueError("NASA payload missing name/id columns")
    return {str(row[name_i]): str(row[id_i]) for row in payload.get("data", [])}


def _attach_ids(sites: list[Site], url: str) -> list[Site]:
    """Return ``sites`` with ``id`` filled from the live dataset where missing."""

    name_to_id = _fetch_name_to_id(url)
    matched = 0
    out: list[Site] = []
    for s in sites:
        if s.id is not None:
            out.append(s)
            continue
        nasa_id = name_to_id.get(s.name)
        matched += nasa_id is not None
        out.append(dataclasses.replace(s, id=nasa_id))
    print(f"  matched NASA ids for {matched}/{len(sites)} sites", file=sys.stderr)
    return out


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="synthetic.export_wedges", description=__doc__)
    parser.add_argument("--sites", default=str(SITES_PATH), help="seed sites JSON")
    parser.add_argument("--out", default=str(_DEFAULT_OUT), help="output parquet path")
    parser.add_argument("--seed", type=int, default=42, help="RNG seed for reproducibility")
    parser.add_argument("--era5-cache", default=str(_DEFAULT_ERA5_CACHE), help="ERA5 cache dir")
    parser.add_argument("--samples", type=int, default=48, help="MC fields per site")
    parser.add_argument(
        "--z", type=float, default=None, help="wedge confidence factor (default p.z_wedge)"
    )
    parser.add_argument("--limit", type=int, default=None, help="cap sites (debug)")
    parser.add_argument(
        "--no-fetch-ids", action="store_true", help="skip NASA id join; key on name"
    )
    parser.add_argument("--nasa-url", default=_NASA_URL, help="NASA dataset URL for the id join")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    p = Params()
    rng = make_rng(args.seed)

    sites = load_sites(args.sites)
    if args.limit is not None:
        sites = sites[: args.limit]
    if not sites:
        print(f"no sites in {args.sites}", file=sys.stderr)
        return 1

    if not args.no_fetch_ids and any(s.id is None for s in sites):
        try:
            sites = _attach_ids(sites, args.nasa_url)
        except Exception as exc:  # network/parse failure must not abort the precompute
            print(f"warning: NASA id join failed ({exc}); keying on site name", file=sys.stderr)

    clim = load_climatology()  # resolved once, shared across sites
    rows: list[dict] = []
    for i, site in enumerate(sites):
        rows.append(
            build_site_cone(
                rng, p, site, args.era5_cache, clim=clim, n_samples=args.samples, z=args.z
            )
        )
        if (i + 1) % 50 == 0 or i + 1 == len(sites):
            print(f"  {i + 1}/{len(sites)} sites", file=sys.stderr)

    table = pa.Table.from_pylist(rows)
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    pq.write_table(table, out_path)
    print(f"wrote {len(rows)} site cones to {out_path}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
