"""Von Mises circular statistics (model.md §7.4 and §9).

Used both by the §7 posterior cone (concentration of the Monte-Carlo azimuths) and
as the label-side definition of the azimuth uncertainty target that the inverse
model learns.
"""

from __future__ import annotations

import numpy as np
from scipy.special import i0, i1


def mean_direction(angles: np.ndarray) -> float:
    """Resultant-vector mean of a set of angles (radians), wrap-safe."""

    return float(np.arctan2(np.sin(angles).sum(), np.cos(angles).sum()))


def resultant_length(angles: np.ndarray) -> float:
    """Mean resultant length ``R`` in ``[0, 1]`` (1 = perfectly concentrated)."""

    n = len(angles)
    if n == 0:
        return 0.0
    c, s = np.cos(angles).sum(), np.sin(angles).sum()
    return float(np.hypot(c, s) / n)


def kappa_from_resultant(r: float) -> float:
    """Von Mises concentration estimate ``kappa_hat`` from ``R`` (§7.4)."""

    r = min(r, 1.0 - 1e-12)
    return r * (2.0 - r**2) / (1.0 - r**2)


def sigma_circ(kappa: float) -> float:
    """Circular standard deviation from concentration (§9).

    ``sqrt(-2 ln(I1/I0))``, which tends to ``1/sqrt(kappa)`` for large ``kappa``.
    """

    if kappa <= 0.0:
        return float("inf")
    ratio = float(i1(kappa) / i0(kappa))
    ratio = min(max(ratio, 1e-12), 1.0 - 1e-12)
    return float(np.sqrt(-2.0 * np.log(ratio)))


def vonmises_nll(alpha: float, mu: float, kappa: float) -> float:
    """Von Mises negative log-likelihood ``-k cos(a-mu) + ln(2*pi*I0(k))`` (§9)."""

    return float(-kappa * np.cos(alpha - mu) + np.log(2.0 * np.pi * i0(kappa)))
