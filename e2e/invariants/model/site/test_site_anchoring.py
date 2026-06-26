"""Site-anchored generation: geographic placement, ellipse, and atmosphere tiering."""

from __future__ import annotations

import json

import numpy as np

from synthetic.sampling import schema
from synthetic.physics.atmosphere import ExponentialAtmosphere, sample_wind
from synthetic.conditioned.generate import _month_of, _site_atmosphere, generate_from_sites
from synthetic.conditioned.geometry.sites import Site
from synthetic.sampling.field import ConditionedInputs, generate_field
from synthetic.sampling.params import make_rng
from synthetic.physics.trajectory import sample_label


def _fixed_label(p):
    return sample_label(make_rng(0), p)


def test_fragments_anchor_near_origin(params):
    olat, olon = np.radians(40.0), np.radians(-100.0)
    inputs = ConditionedInputs(
        label=_fixed_label(params),
        atmosphere=ExponentialAtmosphere(),
        tier=None,
        origin_lat=olat,
        origin_lon=olon,
    )
    f = generate_field(make_rng(3), params, inputs)
    rows = schema.field_rows(0, f)
    assert np.isfinite(rows["lat"]).all()
    assert np.isfinite(rows["lng"]).all()
    # Fragments land within ~1 degree of the seed site.
    assert abs(np.median(rows["lat"]) - 40.0) < 1.0
    assert abs(np.median(rows["lng"]) + 100.0) < 1.0


def test_unanchored_field_has_nan_latlng(params):
    f = generate_field(
        make_rng(3),
        params,
        ConditionedInputs(label=_fixed_label(params), atmosphere=ExponentialAtmosphere(), tier=None),
    )
    rows = schema.field_rows(0, f)
    assert np.isnan(rows["lat"]).all()


def test_known_wind_tightens_the_footprint_ensemble(params):
    """The cone-tightening claim, stated honestly as a wind-*uncertainty* effect.

    A single constant wind merely shifts (and may compress or stretch) one footprint,
    so per-field area is not monotonic in wind speed. The conditioning win is across the
    ensemble: a broad wind *prior* (the analytic path's ``U(0, wind_max)``, random
    bearing) scatters footprint centers far more than a known wind (what ERA5/climatology
    supply). So the spread of centers shrinks when the wind is pinned down.
    """

    label = _fixed_label(params)

    def center_spread(*, known: bool) -> float:
        centers = []
        for s in range(40):
            wind = (5.0, 0.0, 0.0) if known else sample_wind(make_rng(900 + s), params.wind_max)
            atm = ExponentialAtmosphere(wind_vec=wind)
            f = generate_field(
                make_rng(100 + s), params, ConditionedInputs(label=label, atmosphere=atm, tier=None)
            )
            centers.append((f.ellipse.center_e, f.ellipse.center_n))
        return float(np.var(np.array(centers), axis=0).sum())

    assert center_spread(known=False) > center_spread(known=True)


def test_month_parsing():
    assert _month_of("2013-02-15") == 2
    assert _month_of("2013-02") == 2
    assert _month_of("2013") is None
    assert _month_of(None) is None


def test_site_atmosphere_falls_back_without_data(params):
    # No CDS credentials and no committed climatology snapshot -> analytic; never ERA5
    # for a pre-1940, dateless site regardless.
    site = Site(name="X", lat=np.radians(10.0), lon=np.radians(20.0), year=1850, fall_date=None, mass=None)
    _, tier = _site_atmosphere(make_rng(0), params, site, era5_cache="/tmp/era5_absent")
    assert tier in {"clim_annual", "analytic"}
    assert tier != "era5"


def test_generate_from_sites_anchors_each_field(params, tmp_path):
    path = tmp_path / "sites.json"
    path.write_text(
        json.dumps(
            {"sites": [{"name": "A", "lat": 50.0, "lng": 6.0, "year": 1900, "fall_date": None, "mass": 21.0}]}
        )
    )
    out = list(generate_from_sites(make_rng(1), params, str(path), "/tmp/era5_absent", 3))
    assert len(out) == 3
    assert all(f.origin_lat is not None for f in out)
    assert all(f.site_name == "A" for f in out)
    assert all(f.atmo_tier != "era5" for f in out)  # no creds -> not the ERA5 tier
