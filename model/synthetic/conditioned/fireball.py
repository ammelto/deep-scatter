"""CNEOS fireball velocity -> entry direction with covariance (model.md §7.3).

The CNEOS bolide table gives, at peak brightness, the location and the velocity
components in ECEF (km/s). We rotate the velocity to ENU at the event coordinate,
read off the entry azimuth/elevation, and propagate the velocity covariance through
the analytic Jacobian ``Sigma_athetha = J Sigma_v J^T``.
"""

from __future__ import annotations

import csv
from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True, slots=True)
class Fireball:
    """One CNEOS peak-brightness record (SI: radians, metres, m/s)."""

    time: str
    lat: float  # radians
    lon: float  # radians
    altitude: float  # m
    v_ecef: np.ndarray  # (3,) m/s, ECEF


def ecef_to_enu_matrix(lat: float, lon: float) -> np.ndarray:
    """Rotation mapping an ECEF vector to ENU at ``(lat, lon)`` (inference doc §8)."""

    sla, cla = np.sin(lat), np.cos(lat)
    slo, clo = np.sin(lon), np.cos(lon)
    return np.array(
        [
            [-slo, clo, 0.0],
            [-sla * clo, -sla * slo, cla],
            [cla * clo, cla * slo, sla],
        ]
    )


def velocity_enu(fb: Fireball) -> np.ndarray:
    """The fireball velocity rotated into ENU (m/s)."""

    return ecef_to_enu_matrix(fb.lat, fb.lon) @ fb.v_ecef


def velocity_to_angles(v_enu: np.ndarray) -> tuple[float, float, np.ndarray]:
    """Return ``(alpha, theta, J)`` from an ENU velocity (§7.3).

    ``alpha`` is the entry azimuth (direction of origin), ``theta`` the entry
    elevation, and ``J`` the 2x3 Jacobian ``d(alpha, theta)/d v``.
    """

    v_e, v_n, v_u = v_enu
    speed2 = float(v_enu @ v_enu)
    h = np.hypot(v_e, v_n)

    alpha = float(np.arctan2(v_e, v_n) + np.pi)
    theta = float(np.arcsin(-v_u / np.sqrt(speed2)))

    h2 = h * h
    j = np.array(
        [
            [v_n / h2, -v_e / h2, 0.0],
            [v_u * v_e / (speed2 * h), v_u * v_n / (speed2 * h), -h / speed2],
        ]
    )
    return alpha, theta, j


def entry_covariance(j: np.ndarray, sigma_v: np.ndarray) -> np.ndarray:
    """Propagate velocity covariance to entry-direction covariance ``J Sigma_v J^T``."""

    return j @ sigma_v @ j.T


def isotropic_velocity_cov(v_enu: np.ndarray, frac: float) -> np.ndarray:
    """Isotropic per-component covariance ``(frac * ||v||)^2 I`` (§7.5 worked example)."""

    sigma = frac * float(np.linalg.norm(v_enu))
    return (sigma**2) * np.eye(3)


def load_cneos(path: str) -> list[Fireball]:
    """Load a CNEOS bolide CSV into ``Fireball`` records (SI units).

    Expected columns (CNEOS export names): ``Peak Brightness Date/Time (UT)``,
    ``Latitude (deg)``, ``Longitude (deg)``, ``Altitude (km)``,
    ``vx``, ``vy``, ``vz`` (km/s, ECEF).
    """

    out: list[Fireball] = []
    with open(path, newline="") as fh:
        for row in csv.DictReader(fh):
            out.append(
                Fireball(
                    time=row["Peak Brightness Date/Time (UT)"],
                    lat=np.radians(float(row["Latitude (deg)"])),
                    lon=np.radians(float(row["Longitude (deg)"])),
                    altitude=float(row["Altitude (km)"]) * 1000.0,
                    v_ecef=np.array(
                        [float(row["vx"]), float(row["vy"]), float(row["vz"])]
                    )
                    * 1000.0,
                )
            )
    return out
