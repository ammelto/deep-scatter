#!/usr/bin/env bash
# Launch field-predictor training as a Hugging Face GPU Job (see HF_JOBS.md).
#
#   HF_KEY must be set in your environment.
#   Usage:  bash model/scripts/launch_hf.sh [STEPS]      (default 2000)
#   Smoke:  bash model/scripts/launch_hf.sh 100
#
# Prints a job id; follow it with:  hf jobs logs <job-id> -f
set -euo pipefail

STEPS="${1:-2000}"
if [ "$STEPS" -le 200 ]; then CKPT_EVERY="$STEPS"; LOG_EVERY=10; else CKPT_EVERY=250; LOG_EVERY=25; fi

# GitHub repo to clone the code from; HF Hub repo to push the trained model to.
# Override the Hub destination with:  HUB_REPO=you/repo zsh model/scripts/launch_hf.sh
REPO="ammelto/deep-scatter"
BRANCH="feat/field-predictor-training"
HUB_REPO="${HUB_REPO:-seamossfet/deep-scatter-field-predictor}"

: "${HF_KEY:?set HF_KEY in your environment}"

echo ">> submitting HF job: HUB_REPO=${HUB_REPO}  STEPS=${STEPS}  flavor=t4-small" >&2

REMOTE="set -euo pipefail; \
pip install -q uv; \
git clone -q https://\$GITHUB_TOKEN@github.com/${REPO}.git src; \
cd src; git checkout -q ${BRANCH}; \
uv pip install --system -q './model[train]'; \
python model/scripts/hf_job.py"

hf jobs run --detach --flavor t4-small \
  --token "$HF_KEY" \
  -s HF_TOKEN="$HF_KEY" \
  -s GITHUB_TOKEN="$(gh auth token)" \
  -e HUB_REPO="$HUB_REPO" \
  -e STEPS="$STEPS" -e CKPT_EVERY="$CKPT_EVERY" -e LOG_EVERY="$LOG_EVERY" \
  -e BATCH=128 -e NPER=4 -e OT_BATCH=16 \
  --timeout 2h \
  python:3.11 \
  bash -c "$REMOTE"
