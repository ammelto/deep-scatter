# Training the field predictor on a Hugging Face GPU Job

The trainer's bottleneck is Monte-Carlo target generation (trajectory integration). The
torch physics path (`--physics torch`) runs that integrator — plus the network and the
Sinkhorn loss — on the GPU, so the whole step stays on-device. This runs it as an
[HF Job](https://huggingface.co/docs/huggingface_hub/guides/jobs).

## What the job does

`scripts/hf_job.py` builds a `TrainConfig` from env vars (`STEPS`, `BATCH`, `NPER`,
`OT_BATCH`, `LR`, `LAM`, …), trains on CUDA, and uploads the output folder (checkpoint
`field_predictor.pt` + `loss_log.jsonl`) to `HUB_REPO` on the Hub.

## Prerequisites

- An HF account with Jobs billing (Pro/Team/PAYG) and a token.
- This repo is **private**, so the runner needs a GitHub token to clone it. A fine-grained
  or classic PAT with `repo` read access works; `gh auth token` prints the local one.

## Launch

The runner clones the repo, installs `model[train]`, then runs the entry script. Secrets
(`GITHUB_TOKEN`, `HF_TOKEN`) are passed with `--secrets` and never baked into the image.

```bash
hf jobs run --flavor t4-small \
  --secrets GITHUB_TOKEN=$(gh auth token) \
  --secrets HF_TOKEN=$HF_KEY \
  -e HUB_REPO=seamossfet/deep-scatter-field-predictor \
  -e STEPS=2000 -e BATCH=128 -e NPER=4 -e OT_BATCH=16 \
  python:3.11 \
  bash -c 'set -euo pipefail; \
    pip install -q uv; \
    git clone -q https://$GITHUB_TOKEN@github.com/ammelto/deep-scatter.git src; \
    cd src && git checkout -q feat/field-predictor-training; \
    uv pip install --system -q "./model[train]"; \
    python model/scripts/hf_job.py'
```

Smoke first (cheap, ~100 steps) to confirm CUDA throughput and the upload before the full
run: add `-e STEPS=100 -e CKPT_EVERY=100`.

## Monitor / fetch

```bash
hf jobs ps                 # running jobs
hf jobs logs <job-id> -f   # stream logs (per-step loss prints here)
```

After it finishes, pull the trained model:

```bash
hf download seamossfet/deep-scatter-field-predictor --local-dir model/training/_generated
```

Then predict locally:

```bash
uv run --project model python -m training predict \
  --checkpoint model/training/_generated/field_predictor.pt --site 10.39,-84.34
```

## Notes

- The PyPI `torch` wheel bundles CUDA, so the plain `python:3.11` image runs on the GPU
  flavor's driver — no custom CUDA image needed.
- `t4-small` (16 GB) is ample for this tiny net. Bump `BATCH` to improve GPU utilisation;
  the Sinkhorn term is capped by `OT_BATCH` regardless of batch.
