"""Offline builder for the ERA5 monthly-means climatology snapshot.

Run this *manually* (like the strewnfield scraper) to refresh
``model/synthetic/data/climatology/era5_climatology.npz``; the generator never runs it
and never needs CDS credentials at generation time — it only reads the committed snapshot
(see ``climatology.py``).

    uv run --project model --extra era5 python -m synthetic.conditioned.era.build_climatology

It downloads ERA5 **monthly-averaged** pressure-level fields (u, v, t, z, q) over a year
range on a coarse global grid, averages over years per calendar month to form a
climatology, converts each cell/month/level to geometric height + density, interpolates
onto a common height axis, and saves the compact arrays consumed by
``Climatology``/``climatology_atmosphere``.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np

from synthetic.conditioned.era.climatology import DATA_PATH
from synthetic.conditioned.era.era5 import air_density, geometric_height
from synthetic.conditioned.era.era5_download import Era5CredentialsMissing, has_credentials

# Coarse global grid + a common vertical axis (surface to ~45 km).
_GRID_DEG = 5.0
_PRESSURE_LEVELS_HPA = (1, 5, 10, 30, 50, 100, 200, 300, 500, 700, 850, 925, 1000)
_HEIGHTS_M = np.linspace(0.0, 45_000.0, 91)
_DEFAULT_YEARS = tuple(range(1991, 2021))  # 1991–2020 climate-normal window


def _retrieve(years: tuple[int, ...], cache: Path) -> Path:
    """Download the monthly-means NetCDF (cached) via cdsapi. Needs CDS credentials."""

    cache.mkdir(parents=True, exist_ok=True)
    target = cache / f"era5_monthly_{years[0]}_{years[-1]}.nc"
    if target.exists():
        return target
    if not has_credentials():
        raise Era5CredentialsMissing(
            "no Copernicus CDS credentials (set CDSAPI_URL/CDSAPI_KEY or ~/.cdsapirc)"
        )

    import cdsapi  # lazy: heavy + only needed for the offline build

    client = cdsapi.Client()
    client.retrieve(
        "reanalysis-era5-pressure-levels-monthly-means",
        {
            "product_type": "monthly_averaged_reanalysis",
            "variable": [
                "geopotential",
                "temperature",
                "specific_humidity",
                "u_component_of_wind",
                "v_component_of_wind",
            ],
            "pressure_level": [str(p) for p in _PRESSURE_LEVELS_HPA],
            "year": [str(y) for y in years],
            "month": [f"{m:02d}" for m in range(1, 13)],
            "time": "00:00",
            "grid": [_GRID_DEG, _GRID_DEG],
            "format": "netcdf",
        },
        str(target),
    )
    return target


def _to_common_height(
    height: np.ndarray, values: np.ndarray
) -> np.ndarray:
    """Interpolate a per-level column onto the common ``_HEIGHTS_M`` axis (ascending)."""

    order = np.argsort(height)
    return np.interp(_HEIGHTS_M, height[order], values[order])


def build(years: tuple[int, ...], out: Path, cache: Path) -> Path:
    """Build and write the climatology snapshot; returns its path."""

    nc = _retrieve(years, cache)
    import xarray as xr  # lazy: heavy, only on the offline build

    with xr.open_dataset(nc) as ds:
        # Drop the degenerate ensemble/version coords the CDS returns.
        for extra in ("number", "expver"):
            if extra in ds.dims:
                ds = ds.isel({extra: 0}, drop=True)
            elif extra in ds.coords:
                ds = ds.reset_coords(extra, drop=True)

        # Average over the years to form a 12-month climatology (time coord is
        # ``valid_time`` on the current CDS; tolerate the older names too).
        tname = next(
            (c for c in ("valid_time", "time", "forecast_reference_time") if c in ds.coords), None
        )
        monthly = ds.groupby(f"{tname}.month").mean() if tname else ds
        monthly = monthly.transpose("month", "pressure_level", "latitude", "longitude")

        lats = np.asarray(monthly["latitude"].values, dtype=float)
        lons = np.asarray(monthly["longitude"].values, dtype=float)
        levels_pa = np.asarray(monthly["pressure_level"].values, dtype=float) * 100.0

        # Normalise to ascending lat and lon in [-180, 180).
        lons = ((lons + 180.0) % 360.0) - 180.0
        lon_order, lat_order = np.argsort(lons), np.argsort(lats)
        lons, lats = lons[lon_order], lats[lat_order]

        def field(name: str) -> np.ndarray:
            # -> (month, level, lat, lon)
            arr = np.asarray(monthly[name].values, dtype=float)
            return arr[:, :, lat_order][:, :, :, lon_order]

        z, t, q = field("z"), field("t"), field("q")
        u, v = field("u"), field("v")

    nmon, _, nlat, nlon = z.shape
    nlev = _HEIGHTS_M.size
    u_out = np.empty((nmon, nlat, nlon, nlev))
    v_out = np.empty_like(u_out)
    rho_out = np.empty_like(u_out)

    pres_col = levels_pa  # (level,)
    for mo in range(nmon):
        for i in range(nlat):
            for j in range(nlon):
                h = geometric_height(z[mo, :, i, j])
                rho = air_density(pres_col, t[mo, :, i, j], q[mo, :, i, j])
                rho_out[mo, i, j] = _to_common_height(h, rho)
                u_out[mo, i, j] = _to_common_height(h, u[mo, :, i, j])
                v_out[mo, i, j] = _to_common_height(h, v[mo, :, i, j])

    out.parent.mkdir(parents=True, exist_ok=True)
    # float32 halves the committed snapshot; wind/density precision is far coarser.
    np.savez_compressed(
        out,
        lats=lats,
        lons=lons,
        heights=_HEIGHTS_M.astype(np.float32),
        u=u_out.astype(np.float32),
        v=v_out.astype(np.float32),
        rho=rho_out.astype(np.float32),
    )
    return out


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="build_climatology", description=__doc__)
    parser.add_argument("--out", default=str(DATA_PATH))
    parser.add_argument("--cache", default="./era5_monthly_cache")
    parser.add_argument("--year-start", type=int, default=_DEFAULT_YEARS[0])
    parser.add_argument("--year-end", type=int, default=_DEFAULT_YEARS[-1])
    args = parser.parse_args(argv)

    years = tuple(range(args.year_start, args.year_end + 1))
    path = build(years, Path(args.out), Path(args.cache))
    print(f"wrote climatology snapshot -> {path}")
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
