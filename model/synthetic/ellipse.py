"""Mass-weighted footprint ellipse (the per-field probability distribution).

A single sampled field's true footprint is summarized as a 2D Gaussian over the
fragment landing positions: a center and a covariance in the local ENU (E, N) metres
frame, weighted by fragment mass so the ellipse follows where the recoverable mass
concentrates. Downstream this is anchored to a real impact site (``enu_to_geodetic``)
and rasterized into a signed distance field; any n-sigma contour is recovered from the
covariance, so only the Gaussian moments are stored here.

The covariance idiom (eigendecomposition of the (E, N) second moment) mirrors the
field statistics in ``validity.py``; here the moments are mass-weighted.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True, slots=True)
class Ellipse:
    """Mass-weighted Gaussian footprint of one field, in the ENU metres frame."""

    center_e: float
    center_n: float
    cov_ee: float
    cov_en: float
    cov_nn: float
    semi_major_m: float  # 1-sigma along the major axis (sqrt of larger eigenvalue)
    semi_minor_m: float  # 1-sigma along the minor axis (sqrt of smaller eigenvalue)
    bearing_deg: float  # major-axis azimuth from North, in [0, 180)


def mass_weighted_ellipse(e: np.ndarray, n: np.ndarray, mass: np.ndarray) -> Ellipse:
    """Fit a mass-weighted 2D Gaussian to ``(e, n)`` landings in ENU metres.

    Fragments are weighted by ``mass``; the covariance is the (biased) weighted
    second central moment, so the ellipse describes the spatial spread of mass.
    Degenerate inputs (fewer than two fragments, or non-positive total weight)
    return a zero-covariance ellipse at the weighted/plain centroid.
    """

    e = np.asarray(e, dtype=float)
    n = np.asarray(n, dtype=float)
    w = np.asarray(mass, dtype=float)

    finite = np.isfinite(e) & np.isfinite(n) & np.isfinite(w) & (w > 0.0)
    e, n, w = e[finite], n[finite], w[finite]

    if e.size == 0:
        return Ellipse(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)

    wsum = float(w.sum())
    center_e = float(w @ e / wsum)
    center_n = float(w @ n / wsum)

    if e.size < 2:
        return Ellipse(center_e, center_n, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)

    de, dn = e - center_e, n - center_n
    cov_ee = float(w @ (de * de) / wsum)
    cov_nn = float(w @ (dn * dn) / wsum)
    cov_en = float(w @ (de * dn) / wsum)

    cov = np.array([[cov_ee, cov_en], [cov_en, cov_nn]])
    evals, evecs = np.linalg.eigh(cov)  # ascending; symmetric -> real
    lambda2, lambda1 = float(evals[0]), float(evals[1])
    major = evecs[:, 1]  # eigenvector of the larger eigenvalue (E, N)

    # Bearing from North uses the (E, N) order to match geodetic.enu_to_geodetic;
    # an axis is undirected, so fold into [0, 180).
    bearing = float(np.degrees(np.arctan2(major[0], major[1])) % 180.0)

    return Ellipse(
        center_e=center_e,
        center_n=center_n,
        cov_ee=cov_ee,
        cov_en=cov_en,
        cov_nn=cov_nn,
        semi_major_m=float(np.sqrt(max(lambda1, 0.0))),
        semi_minor_m=float(np.sqrt(max(lambda2, 0.0))),
        bearing_deg=bearing,
    )
