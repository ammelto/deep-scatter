"""§1/§4 — the per-site trajectory bundle exported to the globe.

``integrate_path`` must trace the same flight ``integrate`` lands (it reuses the same
controller), and ``build_site_geometry`` must emit a well-formed bundle: burst→ground
polylines, a non-negative footprint ellipse, and the prior entry wedge.
"""

from __future__ import annotations

import numpy as np

from synthetic.physics.atmosphere import ExponentialAtmosphere
from synthetic.conditioned.geometry.site_geometry import build_site_geometry
from synthetic.conditioned.geometry.sites import Site
from synthetic.physics.darkflight import integrate, integrate_path
from synthetic.sampling.params import Params, make_rng
from synthetic.physics.trajectory import Label, burst_point, launch_velocity


def test_integrate_path_endpoint_matches_landing():
    """The path's ground crossing equals the landing the batch integrator reports."""
    label = Label(alpha=2.1, theta=np.radians(40.0), v=17_000.0, h_b=26_000.0)
    b = burst_point(label)
    v0 = launch_velocity(label)
    atmosphere = ExponentialAtmosphere(rho0=1.225, scale_height=7_600.0, wind_vec=(12.0, -5.0, 0.0))
    beta = 250.0

    landing = integrate(b, v0, np.array([beta]), atmosphere, g=9.81, dt=0.05, max_steps=100_000)[0]
    path = integrate_path(b, v0, beta, atmosphere, g=9.81, dt=0.05, max_steps=100_000)

    # Starts at the burst point, ends on the ground, and lands where `integrate` says.
    assert np.allclose(path[0], b)
    assert abs(path[-1, 2]) < 1e-6
    assert np.linalg.norm(path[-1, :2] - landing) < 1.0


def test_build_site_geometry_sample_field_is_well_formed():
    p = Params()
    rng = make_rng(7)
    site = Site(
        name="Testville",
        lat=float(np.radians(45.0)),
        lon=float(np.radians(-100.0)),
        year=None,
        fall_date=None,
        mass=None,
    )

    geo = build_site_geometry(rng, p, site, era5_cache="/nonexistent", n_candidates=30)

    assert geo["name"] == "Testville"
    assert len(geo["wind_enu_ms"]) == 2

    sf = geo["sample_field"]
    # A resolvable (Tier-2) field with a populous scatter and a sane label.
    assert sf["tier"] in (2, 3)
    assert sf["n_kept"] == len(sf["landings"])
    assert sf["n_kept"] >= p.n_min_valid
    assert 0.0 <= sf["alpha_deg"] < 360.0
    assert sf["wedge_halfwidth_deg"] > 0.0
    assert sf["aspect_ratio"] >= 1.0

    # Each kept stone carries finite (E, N) metres and a non-negative mass or null.
    for e, n, m in sf["landings"]:
        assert np.isfinite(e) and np.isfinite(n)
        assert m is None or m >= 0.0

    ell = geo["ellipse"]
    assert ell["semi_major_m"] >= ell["semi_minor_m"] >= 0.0
