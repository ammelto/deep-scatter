"""Real-site cones: turn the precomputed per-site entry cones into predictor inputs.

``model/data/trajectories/nasa_site_cones.parquet`` holds one best-guess entry cone per
NASA landing site (built offline by the generator's wedge/cone export). This loads a row
as a :class:`~training.geometry.cone.Cone` plus its pose — the centre azimuth ``center_dir_deg``
and the site ``(lat, lng)`` — so a trained model can predict that site's field with one
forward pass and the §7 pose places it on the globe.

Some cone fields are not measured per site and fall back to the generator's prior
(``sigma_theta``, burst altitude, fragment count); the ones the cone export does provide
(geometry centre, azimuth spread, speed, wind, mass law) come straight from the row.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import pyarrow.parquet as pq

from synthetic.sampling.params import Params
from training.geometry.cone import Cone

_DEFAULT_PARQUET = (
    Path(__file__).resolve().parents[2] / "data" / "trajectories" / "nasa_site_cones.parquet"
)

# Below this total recovered/estimated mass a strewn field has so little material that
# the odds of finding anything are negligible — not worth predicting or hunting. Sites
# under it are flagged ``recoverable == False`` so callers can skip them. A starting
# heuristic, not a hard physical line; tune for the hunt's appetite.
RECOVERABLE_MIN_TOTAL_KG = 1.0


@dataclass(frozen=True, slots=True)
class SiteCone:
    """A real site's cone plus the §7 pose needed to place its field on the globe."""

    name: str
    cone: Cone
    alpha0_deg: float  # centre azimuth (down-range bearing) — the pose rotation
    lat: float
    lng: float
    mass_total_kg: float  # reported/estimated total fallen mass

    @property
    def recoverable(self) -> bool:
        """Whether the site has enough mass to be worth hunting (see threshold above)."""

        return self.mass_total_kg >= RECOVERABLE_MIN_TOTAL_KG


def _normalize(name: str) -> str:
    return name.strip().lower()


def _row_to_site(row: dict, p: Params) -> SiteCone:
    """Map one parquet row to a :class:`SiteCone` (prior fallback for unmeasured knobs)."""

    return SiteCone(
        name=row["site_name"],
        cone=Cone(
            theta0=math.radians(row["theta0_deg"]),
            sigma_theta=p.sigma_theta,  # not per-site in the export; use the prior spread
            sigma_alpha=math.radians(row["azimuth_spread_deg"]),
            v_center=0.5 * (row["speed_min_ms"] + row["speed_max_ms"]),
            hb_center=0.5 * (p.hb_min + p.hb_max),  # burst altitude not exported; prior midpoint
            wind_e=row["wind_e_ms"],
            wind_n=row["wind_n_ms"],
            pareto_s=row["pareto_s"],
            log10_m_min=math.log10(row["m_min_kg"]),
            log10_m_max=math.log10(row["m_max_kg"]),
            log10_count=math.log10(80.0),  # fragment count not exported; mid-prior default
        ),
        alpha0_deg=row["center_dir_deg"],
        lat=row["lat_deg"],
        lng=row["lng_deg"],
        mass_total_kg=(row["mass_total_g"] or 0.0) / 1000.0,
    )


def load_site_cones(
    path: str | Path | None = None, *, recoverable_only: bool = False
) -> dict[str, SiteCone]:
    """Load site cones keyed by normalised name.

    With ``recoverable_only`` the too-small-to-hunt sites (below
    ``RECOVERABLE_MIN_TOTAL_KG``) are dropped.
    """

    table = pq.read_table(path or _DEFAULT_PARQUET)
    p = Params()
    out: dict[str, SiteCone] = {}
    for row in table.to_pylist():
        site = _row_to_site(row, p)
        if recoverable_only and not site.recoverable:
            continue
        out[_normalize(row["site_name"])] = site
    return out


def get_site_cone(name: str, path: str | Path | None = None) -> SiteCone:
    """Look up one site cone by name (case-insensitive)."""

    sites = load_site_cones(path)
    key = _normalize(name)
    if key not in sites:
        raise KeyError(f"no cone for site {name!r} (have {len(sites)} sites)")
    return sites[key]
