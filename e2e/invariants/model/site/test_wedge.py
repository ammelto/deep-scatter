"""training.md §1 — the best-guess per-site entry cone (conditioning input).

``build_site_cone`` must emit a well-formed cone row: a wind-derived center direction,
a wide-but-bounded azimuth spread, the §2 entry-angle/speed priors, a mass-anchored
Pareto, and a non-degenerate Monte-Carlo footprint summary. Runs offline against the
committed ERA5 climatology snapshot.
"""

from __future__ import annotations

import numpy as np
import pytest

from synthetic.conditioned.era.climatology import ClimatologyMissing, load_climatology
from synthetic.conditioned.geometry.sites import Site
from synthetic.conditioned.geometry.wedge import build_site_cone
from synthetic.sampling.params import Params, make_rng


@pytest.fixture(scope="module")
def clim():
    try:
        return load_climatology()
    except ClimatologyMissing:
        pytest.skip("climatology snapshot not built")


def _site(mass: float | None) -> Site:
    return Site(
        name="Testville",
        lat=float(np.radians(45.0)),
        lon=float(np.radians(-100.0)),
        year=1990,
        fall_date=None,
        mass=mass,
        id="42",
    )


def test_build_site_cone_is_well_formed(clim):
    p = Params()
    rng = make_rng(7)
    cone = build_site_cone(
        rng, p, _site(5000.0), era5_cache="/nonexistent", clim=clim, n_samples=24
    )

    # Identity + provenance.
    assert cone["site_id"] == "42"
    assert cone["confidence_tier"] == "prior_azimuth"
    assert cone["atmo_tier"] in ("era5", "clim_seasonal", "clim_annual", "analytic")

    # Center direction is a bearing; spread is wide but bounded by the guards.
    assert 0.0 <= cone["center_dir_deg"] < 360.0
    assert cone["center_dir_deg"] == cone["wind_bearing_deg"]
    assert 30.0 <= cone["azimuth_spread_deg"] <= 180.0
    assert cone["wind_steadiness_kappa"] >= 0.0

    # §2 priors carried through.
    assert cone["theta_min_deg"] < cone["theta0_deg"] < cone["theta_max_deg"]
    assert cone["speed_min_ms"] < cone["speed_max_ms"]

    # Mass distribution anchored to the reported mass (5000 g -> 5 kg largest fragment).
    assert cone["mass_source"] == "reported"
    assert cone["mass_total_g"] == 5000.0
    assert cone["m_max_kg"] == pytest.approx(5.0)
    assert 0.0 < cone["m_min_kg"] < cone["m_max_kg"]

    # Monte-Carlo footprint summary: non-negative, ordered, elongated.
    assert cone["n_samples"] == 24
    assert 0 <= cone["n_resolvable"] <= 24
    assert cone["footprint_semi_major_m"] >= cone["footprint_semi_minor_m"] >= 0.0
    assert cone["footprint_semi_major_p90_m"] >= cone["footprint_semi_major_m"]
    assert cone["footprint_aspect"] >= 1.0


def test_missing_mass_falls_back_to_default(clim):
    p = Params()
    rng = make_rng(11)
    cone = build_site_cone(rng, p, _site(None), era5_cache="/nonexistent", clim=clim, n_samples=8)

    assert cone["mass_source"] == "default"
    assert cone["mass_total_g"] > 0.0
    assert cone["m_max_kg"] > cone["m_min_kg"] > 0.0


def test_heavier_mass_gives_larger_footprint(clim):
    """Mass enters only through beta (model.md §3): a heavier fall scatters wider."""
    p = Params()
    light = build_site_cone(make_rng(3), p, _site(50.0), "/nonexistent", clim=clim, n_samples=40)
    heavy = build_site_cone(
        make_rng(3), p, _site(500_000.0), "/nonexistent", clim=clim, n_samples=40
    )

    assert heavy["footprint_semi_major_m"] > light["footprint_semi_major_m"]
