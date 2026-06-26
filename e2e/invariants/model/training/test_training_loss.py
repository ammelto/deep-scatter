"""training.md §4, §5, §9 — the loss and its gradient.

The signature property of the cross-entropy loss is that its gradient w.r.t. the logits
is exactly ``p̂ - p*`` (§5); the minimum sits at ``p̂ = p*`` with value ``H(p*)`` (§4).
The optional Sinkhorn term is a genuine distance: zero between equal fields and smaller
for fields that are closer on the grid (§9).
"""

from __future__ import annotations

import pytest
import torch

from training.net.loss import cross_entropy, softmax_field, total_loss


def test_ce_gradient_is_prediction_minus_target():
    """§5 — dL/dz = p̂ - p* (checked against autograd, batch size 1)."""

    torch.manual_seed(0)
    logits = torch.randn(1, 8, 8, dtype=torch.float64, requires_grad=True)
    p = torch.rand(1, 8, 8, dtype=torch.float64)
    p = p / p.sum()

    cross_entropy(p, logits).backward()
    expected = softmax_field(logits.detach()) - p
    assert torch.allclose(logits.grad, expected, atol=1e-10)


def test_ce_minimum_is_entropy_at_the_target():
    """§4 — H(p*, p̂) is minimised at p̂ = p* with value H(p*)."""

    torch.manual_seed(1)
    p = torch.rand(1, 6, 6, dtype=torch.float64)
    p = p / p.sum()

    logits_opt = torch.log(p)  # softmax(log p) == p when p sums to 1
    entropy = -(p * torch.log(p)).sum()
    ce_opt = cross_entropy(p, logits_opt)
    assert torch.allclose(ce_opt, entropy, atol=1e-9)

    perturbed = logits_opt + 0.5 * torch.randn_like(logits_opt)
    assert cross_entropy(p, perturbed) > ce_opt


def test_total_loss_is_pure_ce_when_lambda_zero():
    torch.manual_seed(2)
    p = torch.rand(1, 8, 8)
    p = p / p.sum()
    logits = torch.randn(1, 8, 8)

    loss, parts = total_loss(p, logits)
    assert parts["ot"] == 0.0
    assert abs(parts["ce"] - float(cross_entropy(p, logits))) < 1e-6
    assert torch.allclose(loss, cross_entropy(p, logits))


def test_sinkhorn_zero_for_equal_and_monotone_in_distance():
    """§9 — W(p, p) ≈ 0, and W grows as the mass moves further on the grid."""

    pytest.importorskip("geomloss")
    from training.config import TrainConfig
    from training.net.loss import SinkhornLoss

    cfg = TrainConfig(grid=12, extent_m=10_000.0)
    sk = SinkhornLoss(cfg)

    def delta(i: int, j: int) -> torch.Tensor:
        f = torch.zeros(1, cfg.grid, cfg.grid)
        f[0, i, j] = 1.0
        return f

    p = torch.rand(1, cfg.grid, cfg.grid)
    p = p / p.sum()
    assert abs(float(sk(p, p))) < 1e-3

    a = delta(6, 6)
    near = sk(a, delta(6, 8))
    far = sk(a, delta(6, 11))
    assert float(near) < float(far)
