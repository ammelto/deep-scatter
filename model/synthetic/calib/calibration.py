"""§11 calibration metrics — the measurement a calibration sweep drives.

The forward generator's free parameters (wind scale, ``C_d``, the Pareto slope and
mass bounds) are calibrated so synthetic strewn fields match *documented* real ones
on two summary statistics:

  - the **major:minor axis ratio**, commonly ~3:1–10:1 (``TARGET_AXIS_RATIO``); and
  - a clear **mass-vs-downrange gradient** — big stones fall farther down-range
    (model.md §5 Lemma 1).

This module turns a ``Params`` into those numbers over a batch of fields, plus a
single scalar ``target_distance`` a sweep can minimise. It does **not** assert a
target (the current defaults sit far above the band); it is the instrument the sweep
reads while searching parameter space:

    from synthetic.calib.calibration import calibration_summary, target_distance
    summary = calibration_summary(make_rng(0), params, n_fields=200)
    score = target_distance(summary)   # 0 ⇒ median axis ratio is inside the band

Metrics are computed over the **recovered** fragments (``kept``) — the observable
field the real documented data is, not the full pre-recovery population.
"""

from __future__ import annotations

import numpy as np

from synthetic.physics.ellipse import mass_weighted_ellipse
from synthetic.sampling.field import FieldResult, generate_field
from synthetic.sampling.params import Params

# Documented real-field major:minor axis band (model.md §11).
TARGET_AXIS_RATIO = (3.0, 10.0)


def axis_ratio(e: np.ndarray, n: np.ndarray, mass: np.ndarray) -> float:
    """Major:minor axis ratio of the mass-weighted footprint (semi_major/semi_minor).

    ``inf`` for a degenerate (collinear or <2-point) cloud, where the minor axis
    collapses — the over-elongated regime the sweep is trying to escape.
    """

    el = mass_weighted_ellipse(e, n, mass)
    return float("inf") if el.semi_minor_m <= 0.0 else el.semi_major_m / el.semi_minor_m


def mass_downrange_slope(e: np.ndarray, n: np.ndarray, mass: np.ndarray, alpha: float) -> float:
    """Slope of ``log10(mass)`` vs down-range distance along the travel direction.

    The travel (down-range) ground direction is ``-incoming = -(sin α, cos α)``;
    projecting positions onto it gives a signed down-range coordinate. A **positive**
    slope means heavier stones fall farther down-range (§5 Lemma 1). Zero when there
    are <2 mass-bearing stones or no spread along-track.
    """

    travel = np.array([-np.sin(alpha), -np.cos(alpha)])
    d = e * travel[0] + n * travel[1]
    present = np.isfinite(mass) & (mass > 0.0)
    if present.sum() < 2 or np.ptp(d[present]) == 0.0:
        return 0.0
    return float(np.polyfit(d[present], np.log10(mass[present]), 1)[0])


def field_metrics(field: FieldResult) -> tuple[float, float]:
    """``(axis_ratio, mass_downrange_slope)`` over a field's recovered stones."""

    kept = field.kept
    e, n, mass = field.e[kept], field.n[kept], field.mass[kept]
    return axis_ratio(e, n, mass), mass_downrange_slope(e, n, mass, field.label.alpha)


def calibration_summary(rng: np.random.Generator, p: Params, n_fields: int) -> dict:
    """Summarise ``n_fields`` generated fields against the §11 targets, for a sweep."""

    ratios = np.empty(n_fields)
    slopes = np.empty(n_fields)
    for i in range(n_fields):
        ratios[i], slopes[i] = field_metrics(generate_field(rng, p))

    finite = np.isfinite(ratios)
    lo, hi = TARGET_AXIS_RATIO
    return {
        "n_fields": int(n_fields),
        "median_axis_ratio": float(np.median(ratios[finite])) if finite.any() else float("inf"),
        "frac_in_target": float(np.mean((ratios >= lo) & (ratios <= hi))),
        "median_mass_downrange_slope": float(np.median(slopes)),
        "target_axis_ratio": TARGET_AXIS_RATIO,
    }


def target_distance(summary: dict) -> float:
    """How far the median axis ratio sits outside the target band (0 ⇒ inside it).

    The scalar a sweep minimises over parameter space.
    """

    lo, hi = summary["target_axis_ratio"]
    median = summary["median_axis_ratio"]
    return max(0.0, lo - median, median - hi)
