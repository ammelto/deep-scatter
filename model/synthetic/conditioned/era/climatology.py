"""Climatological atmosphere for the no-ERA5 tiers (model.md §7, fallback).

Most observed falls predate ERA5 (≥1940) or lack a precise date, so they cannot get a
real hourly profile. Instead we condition on an offline-built **ERA5 monthly-means
climatology** snapshot: a compact, committed table of monthly mean wind/density vs
height on a coarse global grid. Selecting the cell + month (or the annual mean) yields a
height-indexed profile that reuses the core ``Era5Atmosphere`` provider — far narrower
than the broad ``U(0, wind_max)`` analytic wind, so the realised field spread (the cone)
tightens.

The snapshot is read-only at generation time (no CDS credentials); build/refresh it with
``build_climatology.py``. A missing snapshot raises ``ClimatologyMissing`` so the caller
can fall back to the analytic atmosphere.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np

from synthetic.conditioned.era.era5 import Era5Atmosphere

DATA_PATH = Path(__file__).resolve().parents[2] / "data" / "climatology" / "era5_climatology.npz"


class ClimatologyMissing(RuntimeError):
    """Raised when the committed climatology snapshot is absent."""


@dataclass(frozen=True, slots=True)
class Climatology:
    """Gridded monthly-mean profiles on a common height axis."""

    lats: np.ndarray  # (nlat,) degrees, ascending
    lons: np.ndarray  # (nlon,) degrees in [-180, 180), ascending
    heights: np.ndarray  # (nlev,) metres, ascending
    u: np.ndarray  # (12, nlat, nlon, nlev) eastward wind, m/s
    v: np.ndarray  # (12, nlat, nlon, nlev) northward wind, m/s
    rho: np.ndarray  # (12, nlat, nlon, nlev) density, kg/m^3


@lru_cache(maxsize=4)
def load_climatology(path: str | Path = DATA_PATH) -> Climatology:
    """Load (and cache) the committed climatology snapshot."""

    p = Path(path)
    if not p.exists():
        raise ClimatologyMissing(
            f"no climatology snapshot at {p}; build it with build_climatology.py"
        )
    with np.load(p) as d:
        return Climatology(d["lats"], d["lons"], d["heights"], d["u"], d["v"], d["rho"])


def _nearest(grid: np.ndarray, value: float) -> int:
    return int(np.argmin(np.abs(grid - value)))


def climatology_atmosphere(
    clim: Climatology, lat_deg: float, lon_deg: float, month: int | None
) -> Era5Atmosphere:
    """Nearest-cell monthly (or annual, ``month=None``) mean profile at ``(lat, lon)``."""

    lon = ((lon_deg + 180.0) % 360.0) - 180.0
    i = _nearest(clim.lats, lat_deg)
    j = _nearest(clim.lons, lon)

    if month is None:
        u = clim.u[:, i, j, :].mean(axis=0)
        v = clim.v[:, i, j, :].mean(axis=0)
        rho = clim.rho[:, i, j, :].mean(axis=0)
    else:
        m = int(month) - 1
        u, v, rho = clim.u[m, i, j, :], clim.v[m, i, j, :], clim.rho[m, i, j, :]

    return Era5Atmosphere(clim.heights, np.asarray(rho), np.asarray(u), np.asarray(v))
