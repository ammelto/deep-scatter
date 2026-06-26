"""Closed-form linear-drag surrogate (model.md §5).

Replacing quadratic drag with linear drag (relaxation time ``tau ~ beta``) makes
the dark-flight ODE solvable in closed form. It is not used by the generator; it
exists to validate the two monotonicity lemmas (mass sorting along the bearing,
wind-driven cross-range width) and to sanity-check the RK4 integrator.
"""

from __future__ import annotations

import numpy as np
from scipy.optimize import brentq

_Z = np.array([0.0, 0.0, 1.0])


def terminal_velocity(tau: float, wind: np.ndarray, g: float) -> np.ndarray:
    """``v_inf = w - g*tau*z_hat``."""

    return wind - g * tau * _Z


def state(b: np.ndarray, v0: np.ndarray, tau: float, wind: np.ndarray, g: float, t: float):
    """Position ``r(t)`` of the linear-drag solution."""

    v_inf = terminal_velocity(tau, wind, g)
    return b + v_inf * t + tau * (v0 - v_inf) * (1.0 - np.exp(-t / tau))


def fall_time(b: np.ndarray, v0: np.ndarray, tau: float, wind: np.ndarray, g: float) -> float:
    """Time at which ``r_z(t) = 0`` (the fragment reaches the ground)."""

    def height(t: float) -> float:
        return float(state(b, v0, tau, wind, g, t)[2])

    t_hi = max(tau, 1.0)
    while height(t_hi) > 0.0:
        t_hi *= 2.0
    return brentq(height, 0.0, t_hi)


def landing(b: np.ndarray, v0: np.ndarray, tau: float, wind: np.ndarray, g: float) -> np.ndarray:
    """Landing point ``(E, N)`` of the linear-drag solution."""

    t_f = fall_time(b, v0, tau, wind, g)
    return state(b, v0, tau, wind, g, t_f)[:2]
