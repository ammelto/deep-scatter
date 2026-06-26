"""Offline export: per-site trajectory bundles → the service's static snapshot.

Computes the §1 trajectory bundle (paths + ground ellipse + entry wedge) for every
seed site and writes ``service/app/data/site_geometry.json``, which the service
serves at ``/api/site-geometry/{name}`` and the globe renders when a site is picked.

Like the other snapshots this is **offline**: run it after the seed sites or the
physics change. Defaults to the metbull seed set (the richer, conditioned-atmosphere
sites the generator uses).

    uv run --project model python -m synthetic.export.export_site_geometry --seed 42
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from synthetic.conditioned.geometry.site_geometry import build_site_geometry
from synthetic.conditioned.geometry.sites import load_sites
from synthetic.sampling.params import Params, make_rng

_SYNTHETIC_DIR = Path(__file__).resolve().parents[1]
_REPO_ROOT = _SYNTHETIC_DIR.parent.parent
_DEFAULT_SITES = _SYNTHETIC_DIR / "data" / "metbull_sites.json"
_DEFAULT_OUT = _REPO_ROOT / "service" / "app" / "data" / "site_geometry.json"
_DEFAULT_ERA5_CACHE = _SYNTHETIC_DIR / "data" / "era5"


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="synthetic.export.export_site_geometry", description=__doc__
    )
    parser.add_argument("--sites", default=str(_DEFAULT_SITES), help="seed sites JSON")
    parser.add_argument("--out", default=str(_DEFAULT_OUT), help="output snapshot path")
    parser.add_argument("--seed", type=int, default=42, help="RNG seed for reproducibility")
    parser.add_argument("--era5-cache", default=str(_DEFAULT_ERA5_CACHE), help="ERA5 cache dir")
    parser.add_argument("--limit", type=int, default=None, help="cap sites (debug)")
    parser.add_argument("--candidates", type=int, default=40, help="candidate fields per site")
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

    geometries = []
    for i, site in enumerate(sites):
        geometries.append(
            build_site_geometry(rng, p, site, args.era5_cache, n_candidates=args.candidates)
        )
        if (i + 1) % 20 == 0 or i + 1 == len(sites):
            print(f"  {i + 1}/{len(sites)} sites", file=sys.stderr)

    by_name = {g["name"]: g for g in geometries}
    out = {
        "_note": (
            "Per-site trajectory bundles (model.md §1/§4): sampled dark-flight paths, "
            "mass-weighted ground ellipse, and entry wedge, in the local ENU metres "
            "frame at each site. Regenerate with `python -m synthetic.export.export_site_geometry`."
        ),
        "_source": "model/synthetic forward generator (prior-driven, conditioned atmosphere)",
        "sites": by_name,
    }
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(out) + "\n")
    print(f"wrote {len(geometries)} site bundles to {out_path}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
