"""training.md §3, §6, §7 — the Monte-Carlo target ``p*``.

``p*`` must be a valid probability field, it must reduce variance toward the true field
``P`` as more trajectories are averaged (§6), and it must live in the canonical frame —
symmetric about the centre axis when the cone is azimuth-symmetric and windless (§7).
"""

from __future__ import annotations

import math

import numpy as np

from training.geometry.cone import Cone
from training.config import TrainConfig
from training.geometry.grid import normalize
from training.targets.target import build_target

_DEG = math.pi / 180.0


def _cone(**over) -> Cone:
    base = dict(
        theta0=45.0 * _DEG,
        sigma_theta=10.0 * _DEG,
        sigma_alpha=10.0 * _DEG,
        v_center=16_000.0,
        hb_center=25_000.0,
        wind_e=0.0,
        wind_n=0.0,
        pareto_s=0.7,
        log10_m_min=-2.0,
        log10_m_max=1.5,
        log10_count=math.log10(40.0),
    )
    base.update(over)
    return Cone(**base)


def test_target_is_a_probability_field(rng):
    cfg = TrainConfig(grid=20, n_per_cone=4)
    p = build_target(rng, _cone(), cfg)
    assert p.shape == (20, 20)
    assert (p >= 0.0).all()
    assert math.isclose(float(p.sum()), 1.0, rel_tol=1e-9, abs_tol=1e-9)
    # Not the degenerate uniform fallback: the field concentrates somewhere.
    assert p.max() > 4.0 / p.size


def test_empty_field_falls_back_to_uniform():
    g = np.zeros((8, 8))
    u = normalize(g)
    assert math.isclose(float(u.sum()), 1.0)
    assert np.allclose(u, 1.0 / u.size)


def test_averaging_reduces_variance_toward_truth(rng):
    """§6 — the mean of many cheap targets is closer to a high-N target than one is."""

    cfg_small = TrainConfig(grid=20, n_per_cone=1)
    cfg_large = TrainConfig(grid=20, n_per_cone=80)
    cone = _cone()

    truth = build_target(rng, cone, cfg_large)
    singles = [build_target(rng, cone, cfg_small) for _ in range(24)]
    mean = normalize(np.mean(singles, axis=0))

    l1_mean = float(np.abs(mean - truth).sum())
    l1_single = np.median([float(np.abs(s - truth).sum()) for s in singles])
    assert l1_mean < l1_single


def test_canonical_frame_symmetric_in_east(rng):
    """§7 — an azimuth-symmetric, windless cone yields a field symmetric about +N."""

    cfg = TrainConfig(grid=24, n_per_cone=60)
    p = build_target(rng, _cone(wind_e=0.0, wind_n=0.0), cfg)
    half = cfg.grid // 2
    left = float(p[:half, :].sum())  # East < 0
    right = float(p[half:, :].sum())  # East > 0
    assert abs(left - right) < 0.15


def test_target_is_deterministic_under_seed():
    from synthetic.sampling.params import make_rng

    cfg = TrainConfig(grid=16, n_per_cone=3)
    cone = _cone()
    a = build_target(make_rng(7), cone, cfg)
    b = build_target(make_rng(7), cone, cfg)
    assert np.array_equal(a, b)
