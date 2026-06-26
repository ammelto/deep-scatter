"""§4 — the batched RK4 agrees with a scipy single-fragment oracle.

Guards the hand-rolled integrator against an independent adaptive solver.
"""

from __future__ import annotations

import numpy as np
from scipy.integrate import solve_ivp

from synthetic.physics.atmosphere import ExponentialAtmosphere
from synthetic.physics.darkflight import integrate


def _oracle_landing(b, v0, beta, atm, g):
    def rhs(_t, y):
        r, v = y[:3], y[3:]
        rho = atm.density(np.array(r[2]))
        w = atm.wind(np.array(r[2]))
        rel = v - w
        a = -(rho / (2.0 * beta)) * np.linalg.norm(rel) * rel
        a[2] -= g
        return np.concatenate([v, a])

    def hit_ground(_t, y):
        return y[2]

    hit_ground.terminal = True
    hit_ground.direction = -1

    sol = solve_ivp(
        rhs,
        (0.0, 600.0),
        np.concatenate([b, v0]),
        events=hit_ground,
        rtol=1e-9,
        atol=1e-9,
        max_step=0.5,
    )
    return sol.y_events[0][0][:2]


def test_batched_rk4_matches_oracle():
    atm = ExponentialAtmosphere(1.225, 7_600.0, wind_vec=(8.0, -3.0, 0.0))
    g = 9.81
    b = np.array([90_000.0, 30_000.0, 26_000.0])
    v0 = np.array([-11_000.0, -4_000.0, -9_000.0])

    for beta in (50.0, 500.0, 3_000.0):
        mine = integrate(b, v0, np.array([beta]), atm, g=g, dt=0.01, max_steps=200_000)[0]
        oracle = _oracle_landing(b, v0, beta, atm, g)
        assert np.linalg.norm(mine - oracle) < 5.0  # metres, over tens of km of flight
