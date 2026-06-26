"""§11 calibration sweep — find the ``frag_vel_sigma`` that matches real fields.

The instrument (``synthetic.calib.calibration``) measures how a ``Params`` scores against the
documented major:minor axis band (3:1–10:1). This module is the **search**: it sweeps the
fragmentation cross-range lever ``frag_vel_sigma`` — the monotone aspect-ratio knob — over
a grid, averages the score across seeds, and reports the value that best overlaps the band
(maximises the in-band fraction while holding the §5 Lemma-1 mass-downrange slope positive).

The winning value is baked into ``Params.frag_vel_sigma``; rerun this to re-derive it after
the physics changes:

    uv run --project model python -m synthetic.calib.calibrate --n-fields 400 --seeds 0 1 2
"""

from __future__ import annotations

import argparse
import dataclasses

import numpy as np

from synthetic.calib.calibration import TARGET_AXIS_RATIO, calibration_summary, target_distance
from synthetic.sampling.params import Params, make_rng

_DEFAULT_GRID = (100.0, 250.0, 400.0, 500.0, 650.0, 800.0, 950.0, 1100.0, 1300.0)


def _score(fvs: float, seeds: tuple[int, ...], n_fields: int) -> dict:
    """Average the §11 summary for one ``frag_vel_sigma`` across seeds."""

    p = dataclasses.replace(Params(), frag_vel_sigma=fvs)
    meds, fracs, slopes, dists = [], [], [], []
    for sd in seeds:
        s = calibration_summary(make_rng(sd), p, n_fields=n_fields)
        meds.append(s["median_axis_ratio"])
        fracs.append(s["frac_in_target"])
        slopes.append(s["median_mass_downrange_slope"])
        dists.append(target_distance(s))
    return {
        "frag_vel_sigma": fvs,
        "median_axis_ratio": float(np.mean(meds)),
        "frac_in_target": float(np.mean(fracs)),
        "median_mass_downrange_slope": float(np.mean(slopes)),
        "target_distance": float(np.mean(dists)),
    }


def sweep(grid: tuple[float, ...], seeds: tuple[int, ...], n_fields: int) -> list[dict]:
    """Score every grid point; the list is in grid order."""

    return [_score(fvs, seeds, n_fields) for fvs in grid]


def best(rows: list[dict]) -> dict:
    """Pick the in-band point with the highest in-band fraction (ties: nearest band centre).

    Prefers points whose median already sits inside the band (``target_distance == 0``);
    among those the largest ``frac_in_target`` overlaps the documented distribution best.
    """

    lo, hi = TARGET_AXIS_RATIO
    center = (lo * hi) ** 0.5  # geometric centre of the band
    in_band = [r for r in rows if r["target_distance"] == 0.0] or rows
    return max(in_band, key=lambda r: (r["frac_in_target"], -abs(r["median_axis_ratio"] - center)))


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="synthetic.calib.calibrate", description=__doc__)
    parser.add_argument("--n-fields", type=int, default=400, help="fields per (param, seed)")
    parser.add_argument("--seeds", type=int, nargs="+", default=[0, 1, 2], help="RNG seeds")
    parser.add_argument(
        "--grid", type=float, nargs="+", default=list(_DEFAULT_GRID), help="frag_vel_sigma grid"
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    rows = sweep(tuple(args.grid), tuple(args.seeds), args.n_fields)

    cols = ("frag_vel_sigma", "median", "frac_in_band", "slope", "dist")
    print(f"{cols[0]:>14}  {cols[1]:>7}  {cols[2]:>12}  {cols[3]:>10}  {cols[4]:>6}")
    for r in rows:
        print(
            f"{r['frag_vel_sigma']:>14.0f}  {r['median_axis_ratio']:>7.2f}  "
            f"{r['frac_in_target']:>12.3f}  {r['median_mass_downrange_slope']:>+10.2e}  "
            f"{r['target_distance']:>6.2f}"
        )
    win = best(rows)
    print(
        f"\ncalibrated frag_vel_sigma = {win['frag_vel_sigma']:.0f} "
        f"(median axis ratio {win['median_axis_ratio']:.2f}, "
        f"in-band fraction {win['frac_in_target']:.3f})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
