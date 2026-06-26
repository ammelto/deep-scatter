"""Hugging Face Jobs entrypoint: train the field predictor on a GPU, push to the Hub.

Invoked by the ``hf jobs run`` command in ``scripts/HF_JOBS.md`` after the runner has
cloned the repo and installed ``model[train]``. All knobs come from environment variables
so the same script serves a quick smoke run and the full run. On completion the output
folder (checkpoint + JSONL loss log) is uploaded to ``HUB_REPO`` if set.
"""

from __future__ import annotations

import os


def _config():
    from training.config import TrainConfig

    return TrainConfig(
        physics="torch",
        device=os.environ.get("DEVICE", "cuda"),
        steps=int(os.environ.get("STEPS", "2000")),
        batch=int(os.environ.get("BATCH", "128")),
        n_per_cone=int(os.environ.get("NPER", "4")),
        ot_batch=int(os.environ.get("OT_BATCH", "16")),
        lr=float(os.environ.get("LR", "3e-4")),
        lam=float(os.environ.get("LAM", "0.05")),
        seed=int(os.environ.get("SEED", "20240624")),
        log_every=int(os.environ.get("LOG_EVERY", "25")),
        ckpt_every=int(os.environ.get("CKPT_EVERY", "250")),
        out_dir=os.environ.get("OUT_DIR", "/tmp/field_predictor_out"),
    )


def main() -> None:
    import torch

    from training.net.train import train

    cfg = _config()
    print(f"cuda available: {torch.cuda.is_available()}  device: {cfg.device}")
    print(f"config: {cfg}")

    path = train(cfg)
    print(f"training complete -> {path}")

    repo = os.environ.get("HUB_REPO")
    if not repo:
        print(f"HUB_REPO unset; checkpoint left at {cfg.out_dir}")
        return

    from huggingface_hub import HfApi

    api = HfApi(token=os.environ.get("HF_TOKEN"))
    api.create_repo(repo, repo_type="model", exist_ok=True, private=True)
    api.upload_folder(folder_path=cfg.out_dir, repo_id=repo, repo_type="model")
    print(f"uploaded checkpoint + loss log to https://huggingface.co/{repo}")


if __name__ == "__main__":
    main()
