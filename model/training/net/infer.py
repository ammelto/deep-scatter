"""Inference (training.md §8): one forward pass replaces trajectory sampling.

A trained ``f_phi`` turns a brand-new cone into its full probability field in a single
forward pass — the averaging cost was paid once, during training. Optionally place the
field in the world with the weightless §7 pose (``pose.py``).
"""

from __future__ import annotations

import numpy as np
import torch

from training.config import TrainConfig
from training.geometry.cone import Cone, to_features
from training.geometry.pose import place_field
from training.net.loss import softmax_field
from training.net.model import ConeFieldNet


def predict_field(net: ConeFieldNet, cone: Cone, device: str = "cpu") -> np.ndarray:
    """Predict the canonical probability field ``p̂`` for one cone -> ``(grid, grid)``."""

    feats = torch.as_tensor(to_features(cone)[None, :], device=torch.device(device))
    with torch.no_grad():
        field = softmax_field(net(feats))[0]
    return field.cpu().numpy()


def predict_at_site(
    net: ConeFieldNet,
    cone: Cone,
    cfg: TrainConfig,
    alpha0_deg: float,
    site_lat_deg: float,
    site_lng_deg: float,
    device: str = "cpu",
) -> dict:
    """Predict and geolocate: canonical field -> §7 pose at ``(site, alpha0)``."""

    field = predict_field(net, cone, device=device)
    return place_field(field, alpha0_deg, site_lat_deg, site_lng_deg, cfg)
