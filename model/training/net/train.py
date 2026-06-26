"""The training loop (training.md §10).

Repeat until converged: draw cones from ``D``; build fresh Monte-Carlo targets ``p*``;
predict ``p̂ = softmax(f_phi(c))``; take an AdamW step on ``H(p*, p̂) + lam * W``. The
targets are resampled every step (small ``N``) because the gradient stays unbiased under
sampling noise (§6). Checkpoints and a JSONL loss log land in ``cfg.out_dir``.
"""

from __future__ import annotations

import json
import time
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict
from pathlib import Path

import numpy as np
import torch

from synthetic.sampling.params import make_rng
from training.config import TrainConfig
from training.geometry.cone import Cone, sample_cone, to_features
from training.net.loss import SinkhornLoss, total_loss
from training.net.model import ConeFieldNet
from training.targets.target import build_target


def _build_one(payload: tuple[Cone, TrainConfig, int]) -> np.ndarray:
    """Worker entry: build one cone's target under a derived seed (picklable, top-level)."""

    cone, cfg, seed = payload
    return build_target(make_rng(seed), cone, cfg)


def _batch(
    rng: np.random.Generator,
    cfg: TrainConfig,
    step: int,
    pool: ProcessPoolExecutor | None,
) -> tuple[np.ndarray, np.ndarray, list[Cone]]:
    """Sample a batch of cones; return ``(features, targets, cones)``.

    The serial path (``pool is None``) shares the main RNG and is bit-for-bit
    reproducible. The parallel path seeds each cone independently from
    ``(seed, step, idx)`` so workers stay deterministic without sharing RNG state.
    """

    cones = [sample_cone(rng) for _ in range(cfg.batch)]
    feats = np.stack([to_features(c) for c in cones], axis=0)
    if pool is None:
        targets = np.stack([build_target(rng, c, cfg) for c in cones], axis=0)
    else:
        seeds = [
            int(np.random.SeedSequence([cfg.seed, step, i]).generate_state(1)[0])
            for i in range(cfg.batch)
        ]
        payloads = [(c, cfg, s) for c, s in zip(cones, seeds, strict=True)]
        targets = np.stack(list(pool.map(_build_one, payloads)), axis=0)
    return feats, targets, cones


def _make_device_gen(device: torch.device, seed: int) -> torch.Generator | None:
    """A device RNG for the torch physics path; ``None`` (default RNG) where unsupported."""

    torch.manual_seed(seed)
    if device.type in ("cpu", "cuda"):
        return torch.Generator(device=device).manual_seed(seed)
    return None  # e.g. MPS: fall back to the global default generator


def _make_inputs(rng, gen, cfg, step, pool, device, dtype):
    """Build ``(features, p*)`` tensors on ``device`` for one step (both physics paths)."""

    if cfg.physics == "torch":
        from training.targets.targets_torch import build_targets_torch

        cones = [sample_cone(rng) for _ in range(cfg.batch)]
        feats = torch.as_tensor(
            np.stack([to_features(c) for c in cones], axis=0), device=device
        )
        p_star = build_targets_torch(cones, cfg, device=device, gen=gen, dtype=dtype)
        return feats, p_star

    feats_np, targ_np, _ = _batch(rng, cfg, step, pool)
    feats = torch.as_tensor(feats_np, device=device)
    p_star = torch.as_tensor(targ_np, dtype=dtype, device=device)
    return feats, p_star


def train(cfg: TrainConfig) -> Path:
    """Run training; return the path to the final checkpoint."""

    torch.manual_seed(cfg.seed)
    rng = make_rng(cfg.seed)
    device = torch.device(cfg.device)
    dtype = torch.float32
    gen = _make_device_gen(device, cfg.seed) if cfg.physics == "torch" else None

    net = ConeFieldNet(cfg).to(device)
    opt = torch.optim.AdamW(net.parameters(), lr=cfg.lr, weight_decay=cfg.weight_decay)
    sinkhorn = SinkhornLoss(cfg).to(device) if cfg.lam > 0.0 else None

    out = Path(cfg.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    log_path = out / "loss_log.jsonl"
    ckpt_path = out / "field_predictor.pt"
    start = time.monotonic()

    # The process pool only helps the NumPy path; torch batches targets on-device.
    use_pool = cfg.workers > 0 and cfg.physics == "numpy"
    pool = ProcessPoolExecutor(max_workers=cfg.workers) if use_pool else None
    try:
        with log_path.open("w") as log:
            for step in range(1, cfg.steps + 1):
                feats, p_star = _make_inputs(rng, gen, cfg, step, pool, device, dtype)
                _run_step(net, opt, sinkhorn, cfg, step, feats, p_star, log, start, ckpt_path)
    finally:
        if pool is not None:
            pool.shutdown()

    return ckpt_path


def _run_step(net, opt, sinkhorn, cfg, step, feats, p_star, log, start, ckpt_path) -> None:
    """One optimisation step: forward/backward, log, checkpoint."""

    logits = net(feats)
    loss, parts = total_loss(
        p_star, logits, sinkhorn=sinkhorn, lam=cfg.lam, ot_batch=cfg.ot_batch
    )

    opt.zero_grad(set_to_none=True)
    loss.backward()
    opt.step()

    if step % cfg.log_every == 0 or step == 1:
        rec = {
            "step": step,
            "loss": float(loss.detach()),
            "ce": parts["ce"],
            "ot": parts["ot"],
            "elapsed_s": round(time.monotonic() - start, 1),
        }
        log.write(json.dumps(rec) + "\n")
        log.flush()
        print(
            f"step {step:>6}  loss {rec['loss']:.4f}  "
            f"ce {rec['ce']:.4f}  ot {rec['ot']:.4f}  ({rec['elapsed_s']}s)"
        )

    if step % cfg.ckpt_every == 0 or step == cfg.steps:
        save_checkpoint(ckpt_path, net, cfg, step)


def save_checkpoint(path: Path, net: ConeFieldNet, cfg: TrainConfig, step: int) -> None:
    """Persist weights + the config needed to reconstruct the grid at inference."""

    torch.save({"state_dict": net.state_dict(), "config": asdict(cfg), "step": step}, path)


def load_checkpoint(path: str | Path, device: str = "cpu") -> tuple[ConeFieldNet, TrainConfig]:
    """Reconstruct the network and its config from a checkpoint."""

    blob = torch.load(path, map_location=device, weights_only=False)
    cfg = TrainConfig(**blob["config"])
    net = ConeFieldNet(cfg).to(device)
    net.load_state_dict(blob["state_dict"])
    net.eval()
    return net, cfg
