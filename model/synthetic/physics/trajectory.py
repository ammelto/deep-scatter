"""Sampling a trajectory — the ground-truth label (model.md §2).

For each synthetic field we draw ``(alpha, theta, v, H_b)`` from the cone prior,
then derive the burst point ``b`` and launch velocity ``v0`` in ENU (origin = the
idealised impact site / apex). With no drag, wind or gravity the straight ray from
``b`` along ``v0`` meets the ground exactly at the origin, so the apex is the
natural label anchor.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from synthetic.sampling.params import Params


@dataclass(frozen=True, slots=True)
class Label:
    """The ground-truth trajectory of one field."""

    alpha: float  # entry azimuth, radians in [0, 2pi)
    theta: float  # entry elevation, radians
    v: float  # entry speed, m/s
    h_b: float  # burst altitude, m


def _truncnorm(rng: np.random.Generator, mu: float, sigma: float, lo: float, hi: float) -> float:
    """TruncNormal via rejection (the prior is far from the bounds, so cheap)."""

    while True:
        x = rng.normal(mu, sigma)
        if lo <= x <= hi:
            return x


def sample_label(rng: np.random.Generator, p: Params) -> Label:
    """Draw one ground-truth trajectory from the cone prior."""

    alpha = rng.uniform(0.0, 2.0 * np.pi)
    theta = _truncnorm(rng, p.theta0, p.sigma_theta, p.theta_min, p.theta_max)
    v = rng.uniform(p.v_min, p.v_max)
    h_b = rng.uniform(p.hb_min, p.hb_max)
    return Label(alpha=alpha, theta=theta, v=v, h_b=h_b)


def incoming_direction(label: Label) -> np.ndarray:
    """Unit vector the meteor *comes from* (up-range, up)."""

    ct, st = np.cos(label.theta), np.sin(label.theta)
    return np.array([ct * np.sin(label.alpha), ct * np.cos(label.alpha), st])


def travel_direction(label: Label) -> np.ndarray:
    """Unit vector the meteor *travels* along (down-range, down)."""

    return -incoming_direction(label)


def burst_point(label: Label) -> np.ndarray:
    """Burst location ``b`` in ENU metres (origin = impact site)."""

    d_b = label.h_b / np.tan(label.theta)
    return np.array([d_b * np.sin(label.alpha), d_b * np.cos(label.alpha), label.h_b])


def launch_velocity(label: Label) -> np.ndarray:
    """Launch velocity ``v0 = v * t_hat`` in ENU metres/second."""

    return label.v * travel_direction(label)
