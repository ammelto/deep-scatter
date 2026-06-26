"""Offline export: derive seed ``Site`` records for the held-out strewn-field test set.

The ~32 strewn fields in ``service/app/data/strewnfields.json`` are the model's ground
truth and are deliberately absent from every seed source (the leakage guard). To predict
and validate their fields we still need a site record per meteorite. We synthesise one
from the recovered stones themselves: a mass-weighted centroid for the origin and the
summed recovered mass as the total — no entry trajectory is assumed, matching the
deployment case (the entry azimuth stays a wide prior in ``build_site_cone``).

    uv run --project model python -m synthetic.export.export_strewnfield_sites

Writes ``model/synthetic/data/strewnfield_sites.json`` in the ``conditioned.sites.Site``
schema, ready for ``synthetic.export.export_wedges --sites ...``.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[3]
_DEFAULT_STREWNFIELDS = _REPO_ROOT / "service" / "app" / "data" / "strewnfields.json"
_DEFAULT_OUT = Path(__file__).resolve().parents[1] / "data" / "strewnfield_sites.json"


def derive_sites(strewnfields: dict) -> list[dict]:
    """One site record per meteorite: mass-weighted centroid + summed recovered mass (g)."""

    sites: list[dict] = []
    for name, stones in strewnfields.items():
        if name.startswith("_") or not stones:
            continue
        masses = [float(s.get("mass") or 0.0) for s in stones]
        total = sum(masses)
        # Mass-weighted centroid; fall back to a plain mean when masses are absent.
        weights = masses if total > 0 else [1.0] * len(stones)
        wsum = sum(weights)
        lat = sum(s["lat"] * w for s, w in zip(stones, weights, strict=True)) / wsum
        lng = sum(s["lng"] * w for s, w in zip(stones, weights, strict=True)) / wsum
        sites.append(
            {
                "name": name,
                "lat": lat,
                "lng": lng,
                "year": None,
                "fall_date": None,  # unknown -> climatology-annual wind in build_site_cone
                "mass": total if total > 0 else None,  # grams, summed recovered stones
                "id": None,
                "n_stones": len(stones),
            }
        )
    return sites


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="synthetic.export.export_strewnfield_sites", description=__doc__
    )
    parser.add_argument("--strewnfields", default=str(_DEFAULT_STREWNFIELDS))
    parser.add_argument("--out", default=str(_DEFAULT_OUT))
    args = parser.parse_args(argv)

    strewnfields = json.loads(Path(args.strewnfields).read_text())
    sites = derive_sites(strewnfields)
    out = {
        "_note": (
            "Held-out strewn-field test sites derived from recovered stones "
            "(mass-weighted centroid + summed mass). Seed for synthetic.export.export_wedges; "
            "regenerate with `python -m synthetic.export.export_strewnfield_sites`."
        ),
        "_source": (
            "service/app/data/strewnfields.json via "
            "synthetic.export.export_strewnfield_sites"
        ),
        "sites": sites,
    }
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(out, indent=2) + "\n")
    print(f"wrote {len(sites)} strewn-field sites to {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
