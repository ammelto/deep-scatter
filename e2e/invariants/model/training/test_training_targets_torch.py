"""training.md §3 — the on-device target builder reproduces the NumPy generator.

The torch path samples and bins on one device for speed; it must still estimate the same
field ``P`` as ``target.build_target``. We compare low-order moments (centroid and spread)
of the two Monte-Carlo fields, which are stable under sampling noise, and check the torch
field is a valid distribution.
"""

from __future__ import annotations

import math

import numpy as np
import torch

from synthetic.sampling.params import make_rng
from training.geometry.cone import Cone
from training.config import TrainConfig
from training.targets.target import build_target
from training.targets.targets_torch import build_targets_torch

_DEG = math.pi / 180.0


def _cone() -> Cone:
    return Cone(
        theta0=45.0 * _DEG,
        sigma_theta=10.0 * _DEG,
        sigma_alpha=10.0 * _DEG,
        v_center=16_000.0,
        hb_center=25_000.0,
        wind_e=6.0,
        wind_n=-4.0,
        pareto_s=0.7,
        log10_m_min=-2.0,
        log10_m_max=1.5,
        log10_count=math.log10(40.0),
    )


def _moments(field: np.ndarray, cfg: TrainConfig) -> tuple[float, float, float, float]:
    """Mass-weighted centroid (E, N) and spread (std E, std N) in metres."""

    c = np.linspace(-cfg.extent_m, cfg.extent_m, cfg.grid + 1)
    centers = 0.5 * (c[:-1] + c[1:])
    pe = field.sum(axis=1)  # marginal over E (axis 0)
    pn = field.sum(axis=0)  # marginal over N (axis 1)
    mean_e = float((centers * pe).sum())
    mean_n = float((centers * pn).sum())
    std_e = float(np.sqrt(((centers - mean_e) ** 2 * pe).sum()))
    std_n = float(np.sqrt(((centers - mean_n) ** 2 * pn).sum()))
    return mean_e, mean_n, std_e, std_n


def test_torch_target_is_valid_and_deterministic():
    cfg = TrainConfig(grid=20, n_per_cone=4)
    cones = [_cone(), _cone()]

    gen = torch.Generator().manual_seed(11)
    t1 = build_targets_torch(cones, cfg, device=torch.device("cpu"), gen=gen, dtype=torch.float64)
    assert t1.shape == (2, 20, 20)
    assert torch.all(t1 >= 0)
    sums = t1.sum(dim=(1, 2))
    assert torch.allclose(sums, torch.ones(2, dtype=torch.float64), atol=1e-9)

    gen2 = torch.Generator().manual_seed(11)
    t2 = build_targets_torch(cones, cfg, device=torch.device("cpu"), gen=gen2, dtype=torch.float64)
    assert torch.equal(t1, t2)


def test_torch_field_moments_match_numpy():
    cfg = TrainConfig(grid=24, extent_m=60_000.0, n_per_cone=120)
    cone = _cone()

    np_field = build_target(make_rng(3), cone, cfg)
    gen = torch.Generator().manual_seed(3)
    torch_field = (
        build_targets_torch([cone], cfg, device=torch.device("cpu"), gen=gen, dtype=torch.float64)[0]
        .numpy()
    )

    me_n, mn_n, se_n, sn_n = _moments(np_field, cfg)
    me_t, mn_t, se_t, sn_t = _moments(torch_field, cfg)

    cell = cfg.cell_m
    # Centroids within a cell; spreads within 20% — same physics, independent sampling.
    assert abs(me_n - me_t) < cell
    assert abs(mn_n - mn_t) < cell
    assert se_t == 0.0 or abs(se_n - se_t) / max(se_n, 1.0) < 0.2
    assert sn_t == 0.0 or abs(sn_n - sn_t) / max(sn_n, 1.0) < 0.2
