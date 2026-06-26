"""Atmosphere provider seam (model.md §4, and the §7 plug-in point).

The dark-flight integrator depends only on the ``AtmosphereProvider`` Protocol,
never on a concrete atmosphere. The core generator uses the analytic exponential
atmosphere; the §7 conditioned path supplies an ERA5-backed implementation of the
same Protocol (see ``synthetic.conditioned.era.era5``).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

import numpy as np


class AtmosphereProvider(Protocol):
    """Density and wind as functions of geometric height ``h`` (metres)."""

    def density(self, h: np.ndarray) -> np.ndarray:
        """Air density (kg/m^3), vectorised over ``h``."""
        ...

    def wind(self, h: np.ndarray) -> np.ndarray:
        """Wind vector in ENU metres/second, shape ``(*h.shape, 3)``."""
        ...


@dataclass(frozen=True, slots=True)
class ExponentialAtmosphere:
    """Isothermal exponential atmosphere with a constant horizontal wind (§4)."""

    rho0: float = 1.225
    scale_height: float = 7_600.0
    wind_vec: tuple[float, float, float] = (0.0, 0.0, 0.0)

    def density(self, h: np.ndarray) -> np.ndarray:
        return self.rho0 * np.exp(-np.asarray(h) / self.scale_height)

    def wind(self, h: np.ndarray) -> np.ndarray:
        h = np.asarray(h)
        out = np.empty(h.shape + (3,), dtype=float)
        out[...] = self.wind_vec
        return out


def sample_wind(rng: np.random.Generator, wind_max: float) -> tuple[float, float, float]:
    """A constant horizontal wind: magnitude ``U(0, wind_max)``, uniform bearing."""

    speed = rng.uniform(0.0, wind_max)
    bearing = rng.uniform(0.0, 2.0 * np.pi)
    return (speed * np.sin(bearing), speed * np.cos(bearing), 0.0)
