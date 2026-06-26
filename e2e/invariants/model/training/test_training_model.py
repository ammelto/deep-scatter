"""training.md §2, §10 — the network and the single-cone convergence guarantee.

The network maps a cone feature vector to a normalised field of the right shape, and
training it against one fixed target drives the KL divergence ``H(p*, p̂) - H(p*)`` to
zero — the minimum of §4 sits exactly at ``p̂ = p*``.
"""

from __future__ import annotations

import math

import numpy as np
import torch

from training.geometry.cone import FEATURE_DIM, Cone, to_features
from training.config import TrainConfig
from training.net.loss import cross_entropy, softmax_field
from training.net.model import ConeFieldNet
from training.targets.target import build_target

_DEG = math.pi / 180.0


def _cone() -> Cone:
    return Cone(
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


def test_forward_shape_and_normalization():
    cfg = TrainConfig(grid=16)
    net = ConeFieldNet(cfg)
    feats = torch.zeros(5, FEATURE_DIM)
    logits = net(feats)
    assert logits.shape == (5, 16, 16)

    field = softmax_field(logits)
    sums = field.reshape(5, -1).sum(dim=1)
    assert torch.allclose(sums, torch.ones(5), atol=1e-5)


def test_overfit_one_cone_drives_kl_to_zero(rng):
    """§10 — gradient descent on one cone converges p̂ -> p* (KL -> 0)."""

    cfg = TrainConfig(grid=16, n_per_cone=40)
    cone = _cone()
    target = build_target(rng, cone, cfg)

    p_star = torch.as_tensor(target, dtype=torch.float32)[None]
    feats = torch.as_tensor(to_features(cone))[None]
    entropy = float(-(target[target > 0] * np.log(target[target > 0])).sum())

    torch.manual_seed(0)
    net = ConeFieldNet(cfg)
    opt = torch.optim.AdamW(net.parameters(), lr=1e-2)
    for _ in range(400):
        opt.zero_grad(set_to_none=True)
        loss = cross_entropy(p_star, net(feats))
        loss.backward()
        opt.step()

    with torch.no_grad():
        kl = float(cross_entropy(p_star, net(feats))) - entropy
    assert kl < 0.1
