"""§1 — the cone Jacobian separates trajectory from uncertainty."""

from __future__ import annotations

import numpy as np

from synthetic.physics.geometry import cone_jacobian, cone_point


def test_jacobian_orthogonality():
    rng = np.random.default_rng(0)
    for _ in range(200):
        s = rng.uniform(0.1, 1.0)
        alpha = rng.uniform(0.0, 2.0 * np.pi)
        theta = rng.uniform(np.radians(20), np.radians(70))
        height = rng.uniform(15_000, 35_000)

        d_s, d_alpha, d_theta = cone_jacobian(s, alpha, theta, height)
        scale = np.linalg.norm(d_s) * np.linalg.norm(d_alpha)

        # Trajectory is orthogonal to both azimuth and (within the plane) elevation
        # in the informative direction; <d_s, d_theta> is the one that does NOT vanish.
        assert abs(d_s @ d_alpha) < 1e-6 * scale
        assert abs(d_alpha @ d_theta) < 1e-6 * np.linalg.norm(d_alpha) * np.linalg.norm(d_theta)
        assert abs(d_s @ d_theta) > 1e-3 * scale


def test_cone_point_apex_and_tangent():
    # dP/ds equals p_s (the point at s=1): moving along s traces the trajectory.
    d_s, _, _ = cone_jacobian(0.5, 1.1, np.radians(40), 25_000)
    np.testing.assert_allclose(d_s, cone_point(1.0, 1.1, np.radians(40), 25_000))
