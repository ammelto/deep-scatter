#!/usr/bin/env bash
# Stage the Space's runtime dependencies from the repo into this directory so the
# whole folder can be uploaded as a self-contained Hugging Face Space.
#
# The model packages and the site-cone parquet are the single source of truth under
# model/; they are git-ignored here (see .gitignore) and copied in fresh on each publish
# so the Space never drifts from the repo. The trained checkpoint is NOT staged: it lives
# in its own HF model repo and predictor.py pulls it at runtime (needs an HF_TOKEN secret
# on the Space for the private repo).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
model_root="$(cd "$here/.." && pwd)"

echo "staging from $model_root"

# The two importable packages predictor.py needs.
rm -rf "$here/training" "$here/synthetic"
cp -R "$model_root/training" "$here/training"
cp -R "$model_root/synthetic" "$here/synthetic"

# Strip generated/cache cruft so we don't ship megabytes of training artifacts.
rm -rf "$here/training/_generated" "$here/synthetic/_generated"
find "$here/training" "$here/synthetic" -name '__pycache__' -type d -prune -exec rm -rf {} +

# The site-cone parquet, at the path training.sites expects (model/data/...).
mkdir -p "$here/data/trajectories"
cp "$model_root/data/trajectories/nasa_site_cones.parquet" "$here/data/trajectories/"

echo "staged: training/ synthetic/ data/trajectories/nasa_site_cones.parquet"
echo "(checkpoint not staged — pulled from the HF model repo at runtime)"
echo "now publish, e.g.:  hf upload <user>/strewnfield-inference . --repo-type space"
