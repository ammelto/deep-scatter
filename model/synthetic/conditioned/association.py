"""Fireball <-> meteorite association and validation (model.md §7.1).

Match a fireball to a recovered field when they are close in time and (allowing for
dark-flight range) in space, then confirm by forward-integrating the §4 ODE with the
ERA5 atmosphere: the predicted landing must fall near the recovery point. The
residual both validates the match and enters the §7.5 error budget.
"""

from __future__ import annotations

import numpy as np

from synthetic.physics import darkflight
from synthetic.physics.atmosphere import AtmosphereProvider
from synthetic.physics.geodetic import geodetic_to_enu
from synthetic.physics.trajectory import Label, burst_point, launch_velocity


def within_tolerance(
    dt_days: float, ground_dist_m: float, delta_t_days: float, delta_x_m: float
) -> bool:
    """Time/space gate for a candidate match (§7.1)."""

    return abs(dt_days) <= delta_t_days and ground_dist_m <= delta_x_m


def predicted_landing(
    label: Label,
    beta: float,
    atmosphere: AtmosphereProvider,
    *,
    g: float,
    dt: float,
    max_steps: int,
) -> np.ndarray:
    """Forward-integrate a single representative fragment to its ENU landing."""

    b = burst_point(label)
    v0 = launch_velocity(label)
    landing = darkflight.integrate(
        b, v0, np.array([beta]), atmosphere, g=g, dt=dt, max_steps=max_steps
    )
    return landing[0]


def association_residual(
    predicted_enu: np.ndarray,
    recovery_lat: float,
    recovery_lon: float,
    site_lat: float,
    site_lon: float,
    r_earth: float,
) -> np.ndarray:
    """Residual ``x_pred - x_rec`` in ENU metres about the impact site (§7.1)."""

    rec_e, rec_n = geodetic_to_enu(recovery_lat, recovery_lon, site_lat, site_lon, r_earth)
    return predicted_enu - np.array([rec_e, rec_n])
