"""training.md §10 — the end-to-end loop runs, learns, and checkpoints.

A short multi-cone run must reduce the loss and write a loadable checkpoint that
round-trips its config. This is the integration guard over the whole trainer.
"""

from __future__ import annotations

import json
from pathlib import Path

import torch

from training.config import TrainConfig
from training.net.train import load_checkpoint, train


def test_short_run_reduces_loss_and_checkpoints(tmp_path):
    cfg = TrainConfig(
        grid=16,
        n_per_cone=1,
        batch=4,
        steps=30,
        lam=0.0,  # keep the smoke test off the OT path for speed
        lr=3e-3,
        log_every=1,
        ckpt_every=30,
        seed=123,
        out_dir=str(tmp_path),
    )
    ckpt = train(cfg)

    records = [json.loads(line) for line in (tmp_path / "loss_log.jsonl").read_text().splitlines()]
    assert len(records) >= 5
    first = sum(r["loss"] for r in records[:3]) / 3
    last = sum(r["loss"] for r in records[-3:]) / 3
    assert last < first  # the loop is learning

    assert Path(ckpt).exists()
    net, loaded = load_checkpoint(ckpt)
    assert loaded.grid == cfg.grid
    assert loaded.steps == cfg.steps

    feats = torch.zeros(1, net.body[0].in_features)
    assert net(feats).shape == (1, cfg.grid, cfg.grid)
