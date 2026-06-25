"""Field-predictor trainer (training.md).

An amortized surrogate for the cone -> probability-field map: a small network learns the
average fragment footprint of a cone of uncertainty, trained by maximum likelihood
(cross-entropy) against Monte-Carlo targets from the ``synthetic`` forward generator.
"""

from __future__ import annotations

from .cone import Cone, cone_to_params, sample_cone, to_features
from .config import TrainConfig
from .eval import (
    evaluate_strewnfields,
    held_out_kl,
    load_strewnfield_stones,
    score_stones,
)
from .grid import CanonicalGrid, normalize
from .infer import predict_at_site, predict_field
from .loss import SinkhornLoss, cross_entropy, softmax_field, total_loss
from .model import ConeFieldNet
from .sites import SiteCone, get_site_cone, load_site_cones
from .target import build_target
from .train import load_checkpoint, train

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
