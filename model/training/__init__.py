"""Field-predictor trainer (training.md).

An amortized surrogate for the cone -> probability-field map: a small network learns the
average fragment footprint of a cone of uncertainty, trained by maximum likelihood
(cross-entropy) against Monte-Carlo targets from the ``synthetic`` forward generator.
"""

from __future__ import annotations

from .cone import Cone, cone_to_params, sample_cone, to_features
from .config import TrainConfig
from .grid import CanonicalGrid, normalize
from .loss import SinkhornLoss, cross_entropy, softmax_field, total_loss
from .model import ConeFieldNet
from .target import build_target
from .train import load_checkpoint, train

__all__ = [
    "CanonicalGrid",
    "Cone",
    "ConeFieldNet",
    "SinkhornLoss",
    "TrainConfig",
    "build_target",
    "cone_to_params",
    "cross_entropy",
    "load_checkpoint",
    "normalize",
    "sample_cone",
    "softmax_field",
    "to_features",
    "total_loss",
    "train",
]
