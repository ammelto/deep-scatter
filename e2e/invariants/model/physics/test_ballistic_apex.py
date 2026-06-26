"""§2/§4 — with no drag, wind, or gravity the ray lands exactly at the apex."""

from __future__ import annotations

import numpy as np

from synthetic.physics.atmosphere import ExponentialAtmosphere
from synthetic.physics.darkflight import integrate
from synthetic.physics.trajectory import Label, burst_point, launch_velocity


def test_ballistic_ray_lands_at_origin():
    label = Label(alpha=1.3, theta=np.radians(35.0), v=16_000.0, h_b=28_000.0)
    b = burst_point(label)
    v0 = launch_velocity(label)

    vacuum = ExponentialAtmosphere(rho0=0.0)  # density 0 -> no drag
    beta = np.array([100.0])
    landing = integrate(b, v0, beta, vacuum, g=0.0, dt=0.05, max_steps=40_000)[0]

    # Straight-line motion + exact crossing interpolation -> the ENU origin.
    assert np.linalg.norm(landing) < 1e-3
