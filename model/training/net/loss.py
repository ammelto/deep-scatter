"""Training loss (training.md §4, §5, §9).

The core term is cross-entropy ``H(p*, p̂) = -sum p* log p̂`` between the Monte-Carlo
target and the network's softmax field — equivalently KL up to the constant ``H(p*)``
(§4), with the famously simple gradient ``dL/dz = p̂ - p*`` (§5). The optional entropic
optimal-transport (Sinkhorn) term ``W(p*, p̂)`` (§9) knows distance and sharpens edges;
the total is ``H + lam * W`` with ``lam`` small so cross-entropy keeps doing the work
and the §6 unbiasedness is preserved.
"""

from __future__ import annotations

import torch
from torch import nn

from training.config import TrainConfig
from training.geometry.grid import CanonicalGrid


def softmax_field(logits: torch.Tensor) -> torch.Tensor:
    """Softmax over the grid -> probability field ``p̂`` of the same shape."""

    b = logits.shape[0]
    return torch.softmax(logits.reshape(b, -1), dim=1).view_as(logits)


def cross_entropy(p_star: torch.Tensor, logits: torch.Tensor) -> torch.Tensor:
    """Mean cross-entropy ``H(p*, p̂)`` over the batch (§4).

    ``p_star`` and ``logits`` are ``(B, grid, grid)``. Uses log-softmax for numerical
    stability; its gradient w.r.t. ``logits`` is exactly ``p̂ - p*`` (§5).
    """

    b = logits.shape[0]
    log_phat = torch.log_softmax(logits.reshape(b, -1), dim=1)
    p = p_star.reshape(b, -1)
    return -(p * log_phat).sum(dim=1).mean()


class SinkhornLoss(nn.Module):
    """Entropic-OT distance ``W(p*, p̂)`` over the fixed canonical grid (§9).

    Wraps ``geomloss.SamplesLoss`` on the shared cell-centre support, normalised to
    ``[-1, 1]`` so the cost is O(1) and ``lam`` is unit-free. geomloss is imported lazily
    (it lives in the ``train`` extra) so the cross-entropy path has no heavy dependency.
    """

    def __init__(self, cfg: TrainConfig) -> None:
        super().__init__()
        from geomloss import SamplesLoss  # lazy: only needed when the OT term is on

        cg = CanonicalGrid(cfg)
        pts = torch.as_tensor(cg.cell_centers_m() / cfg.extent_m, dtype=torch.float32)
        self.register_buffer("points", pts)  # (grid*grid, 2), normalised to [-1, 1]
        blur = cfg.sinkhorn_blur_cells * (cg.cell_m / cfg.extent_m)
        self.loss = SamplesLoss(loss="sinkhorn", p=2, blur=blur, debias=True)

    def forward(self, p_star: torch.Tensor, p_hat: torch.Tensor) -> torch.Tensor:
        """Mean Sinkhorn divergence over the batch; inputs are ``(B, grid, grid)``."""

        b = p_star.shape[0]
        a = p_star.reshape(b, -1).to(self.points.dtype)
        # geomloss views the support internally, so it must be contiguous (not a
        # zero-stride broadcast).
        x = self.points.unsqueeze(0).expand(b, -1, -1).contiguous()
        w = self.loss(a, x, p_hat.reshape(b, -1), x)
        return w.mean()


def total_loss(
    p_star: torch.Tensor,
    logits: torch.Tensor,
    *,
    sinkhorn: SinkhornLoss | None = None,
    lam: float = 0.0,
    ot_batch: int = 0,
) -> tuple[torch.Tensor, dict[str, float]]:
    """``H + lam * W``; returns the scalar loss and a parts dict for logging.

    Cross-entropy uses the whole batch; the Sinkhorn term is evaluated on the first
    ``ot_batch`` cones (0 = all) to bound its ``O(batch * grid^4)`` cost.
    """

    ce = cross_entropy(p_star, logits)
    parts = {"ce": float(ce.detach()), "ot": 0.0}
    if sinkhorn is None or lam == 0.0:
        return ce, parts
    k = ot_batch if 0 < ot_batch < p_star.shape[0] else p_star.shape[0]
    ot = sinkhorn(p_star[:k], softmax_field(logits[:k]))
    parts["ot"] = float(ot.detach())
    return ce + lam * ot, parts
