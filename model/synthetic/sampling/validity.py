"""Validity filter (model.md §10).

Recompute the §7-style spatial statistics of each generated field: principal
eigenvalues ``lambda1 >= lambda2`` of the (E, N) covariance and the mass-along-axis
covariance ``cov(m, t)``. A field is "resolvable" when it is elongated enough,
populous enough, and mass-sorted enough; otherwise it is routed to an "ambiguous"
bucket with a wide spread (never silently discarded), because those fields teach
the model when to be uncertain.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from synthetic.sampling.params import Params


@dataclass(frozen=True, slots=True)
class Validity:
    """Field-level resolvability summary."""

    bucket: str  # "resolvable" | "ambiguous"
    n_kept: int
    lambda1: float
    lambda2: float
    aspect_ratio: float
    cov_mass_axis: float
    spread_deg: float


def _spread_deg(lambda1: float, lambda2: float, n_kept: int, p: Params) -> float:
    """A geometric azimuth-wedge proxy: opening angle widened for sparse fields."""

    if lambda1 <= 0.0:
        return 180.0
    geom = np.arctan(np.sqrt(max(lambda2, 0.0) / lambda1))  # smaller when elongated
    n_factor = np.sqrt(p.n_min_valid / max(n_kept, 1))
    # Floor at 0.5 deg: even a near-perfect line carries irreducible azimuth error.
    return float(min(180.0, max(0.5, np.degrees(p.z_wedge * geom * n_factor))))


def classify(e: np.ndarray, n: np.ndarray, mass: np.ndarray, p: Params) -> Validity:
    """Compute eigen/mass statistics and assign the resolvable/ambiguous bucket."""

    n_kept = len(e)
    if n_kept < 2:
        return Validity("ambiguous", n_kept, 0.0, 0.0, 0.0, 0.0, 180.0)

    pts = np.column_stack([e, n])
    cov = np.cov(pts, rowvar=False)
    evals, evecs = np.linalg.eigh(cov)  # ascending
    lambda2, lambda1 = float(evals[0]), float(evals[1])
    axis = evecs[:, 1]
    aspect = lambda1 / lambda2 if lambda2 > 0.0 else np.inf

    t = pts @ axis
    present = ~np.isnan(mass)
    cov_mt = float(np.cov(mass[present], t[present])[0, 1]) if present.sum() >= 2 else 0.0

    resolvable = (
        aspect >= p.eta and n_kept >= p.n_min_valid and abs(cov_mt) >= p.cov_eps
    )
    return Validity(
        bucket="resolvable" if resolvable else "ambiguous",
        n_kept=n_kept,
        lambda1=lambda1,
        lambda2=lambda2,
        aspect_ratio=float(aspect),
        cov_mass_axis=cov_mt,
        spread_deg=_spread_deg(lambda1, lambda2, n_kept, p),
    )
