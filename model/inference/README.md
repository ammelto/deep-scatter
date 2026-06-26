---
title: Strewn-field Inference Engine
emoji: ☄️
colorFrom: indigo
colorTo: yellow
sdk: gradio
app_file: app.py
pinned: false
---

# Strewn-field inference engine

The amortised cone → probability-field predictor, hosted as a Gradio Space and called
by the Deep Scatter service so that **inference stays off the service** (no torch in the
web container) without precomputing every site offline.

Site name in → predicted strewn-field heatmap out, in one forward pass:

1. `training.sites.get_site_cone(name)` resolves the site's best-guess entry cone and
   §7 pose from `nasa_site_cones.parquet`.
2. `training.infer.predict_field` runs the trained net. The checkpoint is **not** bundled
   here — `predictor.py` pulls `field_predictor.pt` from the HF model repo
   `seamossfet/deep-scatter-field-predictor` via `hf_hub_download` on first use, so the Space
   tracks the model without re-uploading weights.
3. The canonical field is rotated into the site's real centre azimuth and emitted as
   ENU-metre cells `[e_m, n_m, prob]`, with the recovery verdict.

Names with no precomputed cone (almost every 'Found' meteorite) return
`{"found": false}`; the service falls back to its own isotropic footprint.

### Required Space secret

The model repo is private, so set an **`HF_TOKEN`** secret on the Space (Settings →
Variables and secrets) with read access to `seamossfet/deep-scatter-field-predictor`.
Override the source with `FIELD_PREDICTOR_REPO` / `FIELD_PREDICTOR_FILE`, or point at a
local file with `FIELD_PREDICTOR_CKPT` for offline runs.

## API

```python
from gradio_client import Client

client = Client("YOUR-USERNAME/strewnfield-inference")
result = client.predict("Sikhote-Alin", api_name="/predict_site")
# {"found": true, "recoverable": true, "mass_total_kg": 23000.0,
#  "origin": {...}, "grid": 48, "cell_m": 2500.0, "cells": [[e, n, p], ...], ...}
```

## Publishing / updating

This directory holds only the Space's own source. The model packages, the parquet, and
the trained checkpoint are **staged in** at publish time (they live elsewhere in the
repo and are git-ignored here) by `./stage.sh`. After staging, push with the
Hugging Face CLI — see the repo's task notes for the exact commands.

```bash
./stage.sh                      # copy training/, synthetic/, parquet, checkpoint in
hf upload YOUR-USERNAME/strewnfield-inference . --repo-type space
```
