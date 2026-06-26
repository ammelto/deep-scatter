"""Posterior cone via Monte-Carlo over the entry-direction uncertainty (§7.4).

Sample ``(alpha, theta)`` from the propagated Gaussian core (``Sigma_athetha`` from
fireball.py), then summarise the azimuth scatter with circular statistics: a mean
direction, a von Mises concentration ``kappa_hat`` from the resultant length, and a
wedge half-width. The tuple ``(alpha_hat, kappa_hat, theta_bar, sigma_theta)`` *is*
the Tier-1 cone.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from synthetic.physics.circular import (
    kappa_from_resultant,
    mean_direction,
    resultant_length,
    sigma_circ,
)


@dataclass(frozen=True, slots=True)
class PosteriorCone:
    """Tier-1 cone summary from the Monte-Carlo draws."""

    alpha_hat: float
    kappa_hat: float
    theta_bar: float
    sigma_theta: float
    spread_deg: float
    samples: np.ndarray  # (k, 2) of (alpha, theta) draws


def posterior_cone(
    rng: np.random.Generator,
    alpha: float,
    theta: float,
    cov: np.ndarray,
    n_samples: int,
    z_wedge: float,
) -> PosteriorCone:
    """Monte-Carlo the entry-direction posterior and reduce to a cone (§7.4)."""

    draws = rng.multivariate_normal([alpha, theta], cov, size=n_samples)
    alphas, thetas = draws[:, 0], draws[:, 1]

    r = resultant_length(alphas)
    kappa = kappa_from_resultant(r)
    spread_deg = float(np.degrees(z_wedge * sigma_circ(kappa)))
    return PosteriorCone(
        alpha_hat=mean_direction(alphas),
        kappa_hat=kappa,
        theta_bar=float(np.mean(thetas)),
        sigma_theta=float(np.std(thetas)),
        spread_deg=spread_deg,
        samples=draws,
    )
