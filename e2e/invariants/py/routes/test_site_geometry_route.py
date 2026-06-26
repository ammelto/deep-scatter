"""The /api/site-geometry/{name} route serves a sample field, a cone, or a synthesized one.

Resolution order: a metbull Tier-2 ``sample_field`` → the precomputed observed-fall ``cone``
(``site_cones.json``) → an isotropic mass-scaled cone synthesized from the landing itself
(the ~44k 'Found' meteorites). 404 only when the name is no known landing at all.

The repository (the live NASA fetch) is monkeypatched so these stay offline.
"""

from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import routes
from app.models import (
    Heatmap,
    Landing,
    MetbullSite,
    SampleField,
    SiteGeometry,
    SiteOrigin,
)
from app.sources.nasa import repository
from app.routes import router
from app.geometry.site_cones import load_cones, synthesize_cone
from app.geometry.site_geometry import load_geometry

_app = FastAPI()
_app.include_router(router)
client = TestClient(_app)


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """Default: the landing lookup finds nothing (so no live NASA fetch in tests)."""

    async def _none(_name: str) -> Landing | None:
        return None

    monkeypatch.setattr(repository, "get_by_name", _none)


def test_metbull_site_returns_sample_field():
    geometry = load_geometry()
    if not geometry:
        return  # snapshot not built in this environment
    name = next(iter(geometry))
    body = client.get(f"/api/site-geometry/{name}").json()
    assert body["sample_field"] is not None
    assert body["cone"] is None


def test_precomputed_fall_returns_directional_cone():
    cones = load_cones()
    if not cones:
        return  # snapshot not built in this environment
    name = next(n for n in cones if n not in load_geometry())
    body = client.get(f"/api/site-geometry/{name}").json()
    assert body["sample_field"] is None
    cone = body["cone"]
    assert cone["confidence_tier"] == "prior_azimuth"
    assert 0.0 < cone["azimuth_spread_deg"] <= 180.0
    assert cone["footprint_semi_major_m"] >= cone["footprint_semi_minor_m"] >= 0.0


def test_found_meteorite_synthesizes_isotropic_cone(monkeypatch):
    found = Landing(id="x", name="Alvord", lat=43.32, lng=-96.29, mass=17500.0, fall="Found")

    async def _find(name: str) -> Landing | None:
        return found if name == "Alvord" else None

    monkeypatch.setattr(repository, "get_by_name", _find)

    res = client.get("/api/site-geometry/Alvord")
    assert res.status_code == 200
    cone = res.json()["cone"]
    assert cone["confidence_tier"] == "prior_isotropic"
    assert cone["azimuth_spread_deg"] == 180.0  # uniform azimuth
    assert cone["footprint_aspect"] == 1.0  # a circle
    assert cone["footprint_semi_major_m"] == cone["footprint_semi_minor_m"] > 0.0
    assert cone["mass_total_g"] == 17500.0
    assert cone["mass_source"] == "reported"


def test_unknown_name_still_404s():
    assert client.get("/api/site-geometry/__no_such_site__").status_code == 404


def test_synthesized_footprint_grows_with_mass():
    light = synthesize_cone(Landing(id="1", name="L", lat=0, lng=0, mass=10.0, fall="Found"))
    heavy = synthesize_cone(Landing(id="2", name="H", lat=0, lng=0, mass=1.0e7, fall="Found"))
    assert heavy.cone.footprint_semi_major_m > light.cone.footprint_semi_major_m


def test_missing_mass_synthesizes_default():
    cone = synthesize_cone(Landing(id="3", name="N", lat=0, lng=0, mass=None, fall="Found")).cone
    assert cone.mass_source == "default"
    assert cone.footprint_semi_major_m > 0.0


def _found(name: str, mass: float):
    """Monkeypatch helper: a single 'Found' landing the repository resolves by name."""

    landing = Landing(id="z", name=name, lat=43.32, lng=-96.29, mass=mass, fall="Found")

    async def _lookup(n: str) -> Landing | None:
        return landing if n == name else None

    return _lookup


def test_geometry_route_is_fast_and_never_calls_inference(monkeypatch):
    """The geometry route stamps the recovery verdict but never blocks on (slow) inference.

    The heatmap moved to its own endpoint, so the scene response must not carry one nor
    consult the engine — that's what keeps it from 502-ing on a cold Space."""
    monkeypatch.setattr(repository, "get_by_name", _found("Bigfall", mass=17500.0))

    calls: list[str] = []

    async def _fetch(name: str, *args: float) -> Heatmap | None:
        calls.append(name)
        return None

    monkeypatch.setattr(routes, "fetch_heatmap", _fetch)

    body = client.get("/api/site-geometry/Bigfall").json()
    assert body["recoverable"] is True
    assert "heatmap" not in body  # the heatmap is served separately, never inline
    assert calls == []  # the geometry route does not touch the inference engine


def test_heatmap_endpoint_returns_prediction_and_forwards_mass_and_pose(monkeypatch):
    """The heatmap endpoint returns the prediction and forwards mass + location.

    The mass/location are what let the engine synthesize a wide cone for a 'Found' site,
    so the route must pass them through (the bug that 503'd historical finds was the
    engine having no cone — it needs these)."""
    monkeypatch.setattr(repository, "get_by_name", _found("Bigfall", mass=17500.0))

    fake = Heatmap(grid=48, cell_m=2500.0, cells=[[0.0, 0.0, 0.03]], peak=[0.0, 0.0, 0.03])
    calls: list[tuple] = []

    async def _fetch(name: str, mass_g: float, lat: float, lng: float) -> Heatmap:
        calls.append((name, mass_g, lat, lng))
        return fake

    monkeypatch.setattr(routes, "fetch_heatmap", _fetch)

    res = client.get("/api/site-geometry/Bigfall/heatmap")
    assert res.status_code == 200
    body = res.json()
    assert body["grid"] == 48
    assert body["cells"] == [[0.0, 0.0, 0.03]]
    # name + reported mass (g) + the site's lat/lng forwarded for cone synthesis.
    assert calls == [("Bigfall", 17500.0, 43.32, -96.29)]


def test_heatmap_endpoint_404s_below_threshold(monkeypatch):
    """A below-threshold site has no predictable heatmap (404) and never calls the engine."""
    monkeypatch.setattr(repository, "get_by_name", _found("Tiny", mass=10.0))

    calls: list[str] = []

    async def _fetch(name: str, *args: float) -> Heatmap | None:
        calls.append(name)
        return None

    monkeypatch.setattr(routes, "fetch_heatmap", _fetch)

    assert client.get("/api/site-geometry/Tiny/heatmap").status_code == 404
    assert calls == []  # not recoverable → no (pointless) inference call


def test_heatmap_endpoint_503s_when_engine_unavailable(monkeypatch):
    """When inference is down (returns nothing) for a recoverable site, the endpoint 503s."""
    monkeypatch.setattr(repository, "get_by_name", _found("Bigfall", mass=17500.0))

    async def _fetch(_name: str, *args: float) -> Heatmap | None:
        return None

    monkeypatch.setattr(routes, "fetch_heatmap", _fetch)

    assert client.get("/api/site-geometry/Bigfall/heatmap").status_code == 503


def _metbull_bundle(name: str) -> SiteGeometry:
    """A metbull observed-fall bundle: a (synthetic) sample field, no cone."""

    field = SampleField(
        alpha_deg=0.0,
        theta_deg=45.0,
        wedge_halfwidth_deg=30.0,
        bearing_deg=0.0,
        aspect_ratio=3.0,
        tier=2,
        n_kept=5,
        landings=[],
    )
    return SiteGeometry(
        name=name,
        origin=SiteOrigin(lat=10.0, lng=20.0),
        atmo_tier="clim_annual",
        wind_enu_ms=[1.0, 2.0],
        sample_field=field,
    )


def test_metbull_observed_fall_gets_heatmap_from_its_mass_and_pose(monkeypatch):
    """A metbull site (no cone) is treated like every other: its heatmap comes from the
    observed fall's reported mass + location, not its synthetic scatter."""
    monkeypatch.setattr(routes, "get_site_geometry", lambda n: _metbull_bundle(n))
    site = MetbullSite(name="Pultusk", lat=10.0, lng=20.0, mass=5000.0)
    monkeypatch.setattr(routes, "_metbull_by_name", lambda: {"Pultusk": site})

    fake = Heatmap(grid=48, cell_m=2500.0, cells=[[0.0, 0.0, 0.02]], peak=[0.0, 0.0, 0.02])
    calls: list[tuple] = []

    async def _fetch(name: str, mass_g: float, lat: float, lng: float) -> Heatmap:
        calls.append((name, mass_g, lat, lng))
        return fake

    monkeypatch.setattr(routes, "fetch_heatmap", _fetch)

    res = client.get("/api/site-geometry/Pultusk/heatmap")
    assert res.status_code == 200
    assert res.json()["cells"] == [[0.0, 0.0, 0.02]]
    # the metbull reported mass + the site's own location drive inference.
    assert calls == [("Pultusk", 5000.0, 10.0, 20.0)]


def test_metbull_geometry_carries_recovery_verdict(monkeypatch):
    """The geometry response stamps recoverable for a metbull site too (uniform UX)."""
    monkeypatch.setattr(routes, "get_site_geometry", lambda n: _metbull_bundle(n))
    site = MetbullSite(name="Pultusk", lat=10.0, lng=20.0, mass=5000.0)
    monkeypatch.setattr(routes, "_metbull_by_name", lambda: {"Pultusk": site})

    body = client.get("/api/site-geometry/Pultusk").json()
    assert body["sample_field"] is not None
    assert body["cone"] is None
    assert body["recoverable"] is True
