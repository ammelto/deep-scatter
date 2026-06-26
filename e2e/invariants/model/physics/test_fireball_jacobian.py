"""§7.3 — entry-direction Jacobian and the §7.5 uncertainty worked example."""

from __future__ import annotations

import numpy as np

from synthetic.conditioned.fireball import (
    entry_covariance,
    isotropic_velocity_cov,
    velocity_to_angles,
)


def _enu_velocity(speed: float, theta: float, travel_az: float) -> np.ndarray:
    ct, st = np.cos(theta), np.sin(theta)
    return speed * np.array([ct * np.sin(travel_az), ct * np.cos(travel_az), -st])


def test_jacobian_matches_finite_difference():
    v = _enu_velocity(19_000.0, np.radians(45.0), np.radians(30.0))
    _, _, j = velocity_to_angles(v)

    eps = 1.0
    num = np.zeros((2, 3))
    for k in range(3):
        dv = np.zeros(3)
        dv[k] = eps
        a_p, t_p, _ = velocity_to_angles(v + dv)
        a_m, t_m, _ = velocity_to_angles(v - dv)
        num[0, k] = (a_p - a_m) / (2 * eps)
        num[1, k] = (t_p - t_m) / (2 * eps)

    np.testing.assert_allclose(j, num, atol=1e-7)


def test_worked_example_uncertainty():
    # §7.5: 3% per-component velocity error at theta=45 deg -> ~2.5 deg, ~1.7 deg.
    v = _enu_velocity(19_000.0, np.radians(45.0), np.radians(30.0))
    _, _, j = velocity_to_angles(v)
    cov = entry_covariance(j, isotropic_velocity_cov(v, 0.03))

    sigma_alpha = np.degrees(np.sqrt(cov[0, 0]))
    sigma_theta = np.degrees(np.sqrt(cov[1, 1]))
    assert np.isclose(sigma_alpha, 2.43, atol=0.15)
    assert np.isclose(sigma_theta, 1.72, atol=0.15)
