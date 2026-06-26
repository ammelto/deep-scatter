"""The field-predictor network ``f_phi`` (training.md §2, §7).

A small MLP body maps a normalised cone feature vector to ``grid*grid`` logits, reshaped
to the canonical grid. Softmax is applied in the loss, not here, so that cross-entropy is
computed in a numerically stable log-softmax form (``loss.py``). The network is small by
design: it learns only the field's *shape*, never the §7 pose.
"""

from __future__ import annotations

import torch
from torch import nn

from training.config import TrainConfig
from training.geometry.cone import FEATURE_DIM


class ConeFieldNet(nn.Module):
    """Cone features -> ``(B, grid, grid)`` logits."""

    def __init__(self, cfg: TrainConfig) -> None:
        super().__init__()
        self.grid = cfg.grid
        layers: list[nn.Module] = []
        in_dim = FEATURE_DIM
        for _ in range(cfg.depth):
            layers += [nn.Linear(in_dim, cfg.hidden), nn.GELU()]
            in_dim = cfg.hidden
        layers.append(nn.Linear(in_dim, cfg.grid * cfg.grid))
        self.body = nn.Sequential(*layers)

    def forward(self, features: torch.Tensor) -> torch.Tensor:
        """``features`` ``(B, FEATURE_DIM)`` -> logits ``(B, grid, grid)``."""

        logits = self.body(features)
        return logits.view(-1, self.grid, self.grid)
