"""ERA5 -> wind and density profiles (model.md §7.2).

Converts per-level ERA5 fields into a height-indexed atmosphere that implements the
core ``AtmosphereProvider`` Protocol, so it drops straight into the §4 integrator.
The numeric transform (``profile_from_levels``) is pure and array-based — tested
without any NetCDF/xarray dependency; ``netcdf_to_atmosphere`` is the thin xarray
adapter used at runtime.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

_G0 = 9.80665  # standard gravity (geopotential definition)
_R_DRY = 287.05  # dry-air gas constant, J/(kg*K)
_R_EARTH = 6_371_000.0


def geometric_height(geopotential: np.ndarray) -> np.ndarray:
    """Geometric height (m) from geopotential ``Phi`` (m^2/s^2): ``Re*z/(Re-z)``."""

    z = geopotential / _G0  # geopotential height
    return _R_EARTH * z / (_R_EARTH - z)


def air_density(pressure: np.ndarray, temperature: np.ndarray, humidity: np.ndarray) -> np.ndarray:
    """Density from ideal gas law with virtual temperature ``Tv = T(1+0.6077 q)``."""

    t_v = temperature * (1.0 + 0.6077 * humidity)
    return pressure / (_R_DRY * t_v)


@dataclass(frozen=True, slots=True)
class Era5Atmosphere:
    """Height-indexed measured atmosphere (implements ``AtmosphereProvider``)."""

    heights: np.ndarray  # ascending (m)
    densities: np.ndarray  # kg/m^3
    u: np.ndarray  # eastward wind, m/s
    v: np.ndarray  # northward wind, m/s

    def density(self, h: np.ndarray) -> np.ndarray:
        return np.interp(np.asarray(h), self.heights, self.densities)

    def wind(self, h: np.ndarray) -> np.ndarray:
        h = np.asarray(h)
        out = np.zeros(h.shape + (3,), dtype=float)
        out[..., 0] = np.interp(h, self.heights, self.u)
        out[..., 1] = np.interp(h, self.heights, self.v)
        return out


def profile_from_levels(
    geopotential: np.ndarray,
    temperature: np.ndarray,
    pressure: np.ndarray,
    humidity: np.ndarray,
    u: np.ndarray,
    v: np.ndarray,
) -> Era5Atmosphere:
    """Build an ``Era5Atmosphere`` from per-level arrays (any level ordering)."""

    h = geometric_height(geopotential)
    rho = air_density(pressure, temperature, humidity)
    order = np.argsort(h)  # np.interp needs ascending x
    return Era5Atmosphere(h[order], rho[order], np.asarray(u)[order], np.asarray(v)[order])


def netcdf_to_atmosphere(ds, lat: float, lon: float) -> Era5Atmosphere:
    """Interpolate an opened ERA5 xarray dataset at ``(lat, lon)`` to a profile.

    Expects model-level variables ``z`` (geopotential), ``t``, ``pres`` (or level
    pressure), ``q``, ``u``, ``v``. ``lat``/``lon`` are in **degrees** here to match
    ERA5 coordinate conventions.
    """

    col = ds.interp(latitude=lat, longitude=lon)

    def arr(name: str) -> np.ndarray:
        return np.asarray(col[name].values, dtype=float).reshape(-1)

    pressure = arr("pres") if "pres" in col else arr("level") * 100.0
    return profile_from_levels(
        geopotential=arr("z"),
        temperature=arr("t"),
        pressure=pressure,
        humidity=arr("q"),
        u=arr("u"),
        v=arr("v"),
    )
