"""training.md §4, §6 — the evaluation harness and real-site predictor plumbing.

These validate the machinery (well-formed metrics, KL >= 0, the parquet cone -> predict
-> pose path), not model accuracy: an untrained net suffices to exercise every code path.
"""

from __future__ import annotations

import math
from dataclasses import asdict

import numpy as np

from training.config import TrainConfig
from training.net.eval import held_out_kl, score_stones
from training.net.model import ConeFieldNet
from training.geometry.sites import get_site_cone, load_site_cones


def test_held_out_kl_is_well_formed():
    cfg = TrainConfig(grid=16)
    net = ConeFieldNet(cfg)
    m = held_out_kl(net, cfg, n_cones=3, target_n_per_cone=8, seed=1)

    assert m.n_cones == 3
    assert math.isfinite(m.mean_kl) and m.mean_kl >= -1e-6  # KL >= 0
    assert math.isfinite(m.mean_entropy) and m.mean_entropy >= 0.0
    # By definition H(p*,p̂) = H(p*) + KL(p*||p̂).
    assert abs(m.mean_ce - (m.mean_entropy + m.mean_kl)) < 1e-6


def test_site_cone_loads_and_predicts_at_site():
    from training.net.infer import predict_at_site, predict_field

    sites = load_site_cones()
    assert len(sites) > 100  # the parquet has ~1081 sites

    sc = get_site_cone("Aachen")
    assert sc.name == "Aachen"
    assert -90 <= sc.lat <= 90 and -180 <= sc.lng <= 180
    assert 0.0 <= sc.alpha0_deg <= 360.0
    for v in asdict(sc.cone).values():
        assert math.isfinite(v)

    cfg = TrainConfig(grid=16)
    net = ConeFieldNet(cfg)
    field = predict_field(net, sc.cone)
    assert field.shape == (16, 16)
    assert math.isclose(float(field.sum()), 1.0, abs_tol=1e-5)

    placed = predict_at_site(net, sc.cone, cfg, sc.alpha0_deg, sc.lat, sc.lng)
    assert placed["cells"].shape == (16 * 16, 3)


def test_score_stones_against_predicted_field():
    cfg = TrainConfig(grid=16)
    net = ConeFieldNet(cfg)
    sc = get_site_cone("Aachen")

    # Synthetic "recovered stones" clustered within a few km of the site origin.
    rng = np.random.default_rng(0)
    stones = np.stack(
        [sc.lat + rng.normal(0, 0.03, 12), sc.lng + rng.normal(0, 0.03, 12)], axis=1
    )
    s = score_stones(net, cfg, sc.cone, sc.alpha0_deg, sc.lat, sc.lng, stones)

    assert s.n_stones == 12
    assert 0 < s.in_grid <= 12
    assert math.isfinite(s.mean_logp)
    assert math.isclose(s.uniform_logp, math.log(1.0 / (16 * 16)))


def test_evaluate_strewnfields_pipeline():
    """The held-out strewn-field overlap test runs end-to-end on real cones + stones."""

    from training.net.eval import evaluate_strewnfields, load_strewnfield_stones

    stones = load_strewnfield_stones()
    assert len(stones) >= 20  # ~32 held-out meteorites

    cfg = TrainConfig(grid=24)
    net = ConeFieldNet(cfg)
    r = evaluate_strewnfields(net, cfg)

    assert r.n_sites > 0
    assert 0.0 <= r.mean_coverage <= 1.0
    assert math.isfinite(r.mean_logp)
    assert math.isclose(r.uniform_logp, math.log(1.0 / (24 * 24)))
    assert len(r.per_site) == r.n_sites
