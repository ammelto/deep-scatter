"""The uncertainty cone as a bundle of trajectories (model.md §1).

Anchored at the impact site (apex at the ENU origin), the cone is the map
``P(s, alpha, theta) = s * p_s`` with ``p_s = (d sin a, d cos a, H)`` and
``d = H cot(theta)``. Fixing ``(alpha, theta)`` and moving along ``s`` traces one
valid trajectory; the tangent ``dP/ds`` is that trajectory's velocity ray. The
remaining two Jacobian columns span the uncertainty tangent plane.
"""

from __future__ import annotations

import numpy as np


def cone_point(s: float, alpha: float, theta: float, height: float) -> np.ndarray:
    """A point on the cone surface in ENU metres."""

    d = height / np.tan(theta)
    return s * np.array([d * np.sin(alpha), d * np.cos(alpha), height])


def cone_jacobian(
    s: float, alpha: float, theta: float, height: float
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """The three Jacobian columns ``(dP/ds, dP/dalpha, dP/dtheta)``.

    ``dP/ds`` is the trajectory; the other two are orthogonal to it in the
    informative direction (``<d_s, d_alpha> = <d_alpha, d_theta> = 0``).
    """

    sin_a, cos_a = np.sin(alpha), np.cos(alpha)
    d = height / np.tan(theta)

    d_s = np.array([d * sin_a, d * cos_a, height])
    d_alpha = s * np.array([d * cos_a, -d * sin_a, 0.0])
    d_theta = -s * height / np.sin(theta) ** 2 * np.array([sin_a, cos_a, 0.0])
    return d_s, d_alpha, d_theta
