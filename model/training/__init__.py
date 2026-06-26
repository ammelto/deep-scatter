"""Field-predictor trainer (training.md).

An amortized surrogate for the cone -> probability-field map: a small network learns the
average fragment footprint of a cone of uncertainty, trained by maximum likelihood
(cross-entropy) against Monte-Carlo targets from the ``synthetic`` forward generator.
"""

from __future__ import annotations

from training.config import TrainConfig
from training.geometry.cone import Cone, cone_to_params, sample_cone, to_features
from training.geometry.grid import CanonicalGrid, normalize
from training.geometry.sites import SiteCone, get_site_cone, load_site_cones
from training.net.eval import (
    evaluate_strewnfields,
    held_out_kl,
    load_strewnfield_stones,
    score_stones,
)
from training.net.infer import predict_at_site, predict_field
from training.net.loss import SinkhornLoss, cross_entropy, softmax_field, total_loss
from training.net.model import ConeFieldNet
from training.net.train import load_checkpoint, train
from training.targets.target import build_target

__all__ = [
    "CanonicalGrid",
    "Cone",
    "ConeFieldNet",
    "SinkhornLoss",
    "SiteCone",
    "TrainConfig",
    "build_target",
    "cone_to_params",
    "cross_entropy",
    "evaluate_strewnfields",
    "get_site_cone",
    "held_out_kl",
    "load_strewnfield_stones",
    "load_checkpoint",
    "load_site_cones",
    "normalize",
    "predict_at_site",
    "predict_field",
    "sample_cone",
    "score_stones",
    "softmax_field",
    "to_features",
    "total_loss",
    "train",
]
