"""Pipeline orchestration (model.md §12).

Glues the forward core into one field: sample/measure the trajectory, draw the
fragment population, integrate dark flight, place on the ground, apply the recovery
operator, and classify validity. The same function serves the prior-driven path
(``conditioned=None``) and the §7 data-conditioned path (a ``ConditionedInputs``
supplying the measured label, atmosphere, and confidence tier).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from synthetic.physics import darkflight
from synthetic.physics.atmosphere import AtmosphereProvider, ExponentialAtmosphere, sample_wind
from synthetic.physics.ellipse import Ellipse, mass_weighted_ellipse
from synthetic.physics.trajectory import Label, burst_point, launch_velocity, sample_label
from synthetic.sampling.params import Params
from synthetic.sampling.population import (
    ballistic_coeff,
    sample_count,
    sample_densities,
    sample_ejection,
    sample_masses,
)
from synthetic.sampling.recovery import apply_recovery
from synthetic.sampling.validity import Validity, classify


@dataclass(frozen=True, slots=True)
class ConditionedInputs:
    """Measured inputs for the §7 path: overrides sampling of label + atmosphere.

    The optional geographic/provenance fields anchor the field to a real impact
    site (§7.6 / the NASA-seeded path): ``origin_lat``/``origin_lon`` are the site
    coordinates (radians) used to place fragments on the globe, ``fall_date`` is the
    record's date (or ``None``), and ``atmo_tier`` records which atmosphere tier
    conditioned the field (``era5``/``clim_seasonal``/``clim_annual``/``analytic``).
    """

    label: Label
    atmosphere: AtmosphereProvider
    tier: int | None = 1  # None -> derive 2/3 from validity (prior-trajectory sites path)
    spread_deg: float | None = None  # overrides the geometric proxy when measured
    atmo_tier: str = "era5"
    origin_lat: float | None = None  # radians
    origin_lon: float | None = None  # radians
    fall_date: str | None = None
    site_name: str | None = None


@dataclass(frozen=True, slots=True)
class FieldResult:
    """One synthetic field: features ``X``, label ``y``, and recorded nuisances.

    The ``e/n/mass`` arrays are the full fragment population; ``kept`` selects the
    observed feature set ``X`` (§9). Kept fragments carry corrupted observations,
    unkept fragments their true values.
    """

    label: Label
    count: int  # n fragments before recovery
    wind: tuple[float, float, float]
    kept: np.ndarray  # bool, length == count
    e: np.ndarray
    n: np.ndarray
    mass: np.ndarray  # NaN where a kept fragment's mass record was dropped
    validity: Validity
    tier: int
    spread_deg: float
    # Mass-weighted footprint over the *true* population (pre-recovery), in ENU metres.
    ellipse: Ellipse
    # Geographic anchor + provenance (None on the unanchored prior/CNEOS paths).
    atmo_tier: str = "analytic"
    origin_lat: float | None = None  # radians
    origin_lon: float | None = None  # radians
    fall_date: str | None = None
    site_name: str | None = None


def generate_field(
    rng: np.random.Generator, p: Params, conditioned: ConditionedInputs | None = None
) -> FieldResult:
    """Run the full forward pipeline for a single field."""

    if conditioned is not None:
        label = conditioned.label
        atmosphere: AtmosphereProvider = conditioned.atmosphere
    else:
        label = sample_label(rng, p)
        wind_vec = sample_wind(rng, p.wind_max)
        atmosphere = ExponentialAtmosphere(p.rho0, p.scale_height, wind_vec)

    wind = tuple(np.asarray(atmosphere.wind(np.asarray(0.0))).tolist())

    count = sample_count(rng, p)
    masses = sample_masses(rng, count, p)
    densities = sample_densities(rng, count, p)
    beta = ballistic_coeff(masses, densities, p.c_d)

    b = burst_point(label)
    # Per-fragment launch velocity: the shared ray plus a fragmentation kick, so
    # same-mass fragments fan across-track (§3). integrate accepts the (count, 3) v0.
    v0 = launch_velocity(label) + sample_ejection(rng, count, p.frag_vel_sigma)
    landings = darkflight.integrate(
        b,
        v0,
        beta,
        atmosphere,
        g=p.g,
        dt=p.dt,
        max_steps=p.max_steps,
        rtol=p.rtol,
        atol=p.atol,
        dt_max=p.dt_max,
    )

    # The footprint label is the *true* mass-weighted spread, before the recovery
    # operator biases and corrupts the observed sample.
    ellipse = mass_weighted_ellipse(landings[:, 0], landings[:, 1], masses)

    rec = apply_recovery(rng, landings[:, 0], landings[:, 1], masses, label.alpha, p)
    k = rec.kept
    validity = classify(rec.e[k], rec.n[k], rec.mass[k], p)

    if conditioned is not None:
        tier = conditioned.tier
        if tier is None:  # prior-trajectory path: confidence follows resolvability
            tier = 2 if validity.bucket == "resolvable" else 3
        spread_deg = (
            conditioned.spread_deg if conditioned.spread_deg is not None else validity.spread_deg
        )
        atmo_tier = conditioned.atmo_tier
        origin_lat, origin_lon = conditioned.origin_lat, conditioned.origin_lon
        fall_date = conditioned.fall_date
        site_name = conditioned.site_name
    else:
        tier = 2 if validity.bucket == "resolvable" else 3
        spread_deg = validity.spread_deg
        atmo_tier = "analytic"
        origin_lat = origin_lon = fall_date = site_name = None

    return FieldResult(
        label=label,
        count=count,
        wind=wind,  # type: ignore[arg-type]
        kept=rec.kept,
        e=rec.e,
        n=rec.n,
        mass=rec.mass,
        validity=validity,
        tier=tier,
        spread_deg=spread_deg,
        ellipse=ellipse,
        atmo_tier=atmo_tier,
        origin_lat=origin_lat,
        origin_lon=origin_lon,
        fall_date=fall_date,
        site_name=site_name,
    )
