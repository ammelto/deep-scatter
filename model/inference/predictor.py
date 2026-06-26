"""Site -> predicted strewn-field heatmap, the inference engine's one job.

Wraps the trained field predictor (``training``) so a bare site name becomes a
geolocated probability field in a single forward pass. The heavy lifting is all
existing model code: :func:`training.train.load_checkpoint` rebuilds the net,
:func:`training.sites.get_site_cone` resolves the site's best-guess entry cone +
pose from ``nasa_site_cones.parquet``, and :func:`training.infer.predict_field`
runs the net. The only thing added here is the §7 pose's *rotation* into the
site's real centre azimuth, emitted as ENU-metre cells so the globe can place
them with the same ENU frame it uses for the recovered-stone scatter.

Loaded once per process (the net + config are module-level), so each request is a
single cheap forward pass — exactly the amortisation the trainer paid for.
"""

from __future__ import annotations

import math
import os
from functools import lru_cache

import numpy as np
from huggingface_hub import hf_hub_download

from training.geometry.cone import RANGES, Cone
from training.geometry.grid import CanonicalGrid
from training.geometry.sites import RECOVERABLE_MIN_TOTAL_KG, get_site_cone
from training.net.infer import predict_field
from training.net.train import load_checkpoint

# The trained weights live in their own (private) HF model repo, not in this Space — so
# the Space tracks the model without re-uploading checkpoints. They are pulled via the
# Hub API on first use; the private repo needs an ``HF_TOKEN`` secret on the Space.
_CKPT_REPO = os.environ.get("FIELD_PREDICTOR_REPO", "seamossfet/deep-scatter-field-predictor")
_CKPT_FILE = os.environ.get("FIELD_PREDICTOR_FILE", "field_predictor.pt")
# Optional explicit local checkpoint, for dev runs against a specific file without a
# network round-trip; takes precedence over the Hub download when it exists.
_CKPT_LOCAL = os.environ.get("FIELD_PREDICTOR_CKPT")
_DEVICE = os.environ.get("FIELD_PREDICTOR_DEVICE", "cpu")


def _checkpoint_path() -> str:
    """Resolve the checkpoint: an explicit/bundled local file, else the HF model repo."""

    if _CKPT_LOCAL and os.path.exists(_CKPT_LOCAL):
        return _CKPT_LOCAL
    if os.path.exists(_CKPT_FILE):  # a file bundled next to the app, if present
        return _CKPT_FILE
    token = os.environ.get("HF_TOKEN")
    return hf_hub_download(repo_id=_CKPT_REPO, filename=_CKPT_FILE, token=token)

# Cells this far below the peak carry no visual weight on the globe; dropping them
# keeps the payload small (a 48x48 field is mostly near-zero tail) without changing
# what the heatmap looks like.
_CELL_PROB_FLOOR_FRAC = 1e-3


@lru_cache(maxsize=1)
def _model() -> tuple:
    """Load the net + config once. Cached so repeated requests reuse the weights."""

    return load_checkpoint(_checkpoint_path(), device=_DEVICE)


def _rotate_to_azimuth(centers: np.ndarray, alpha0_deg: float) -> tuple[np.ndarray, np.ndarray]:
    """Rotate canonical (E, N) cell centres onto the site's real centre azimuth.

    The net predicts in the canonical frame (centre azimuth == +N); this is the
    rotation half of the weightless §7 pose (``training.pose.place_field``), kept in
    ENU metres rather than projected to geodetic so the frontend can reuse its ENU
    frame. The translation half is just the site origin, returned separately.
    """

    a = math.radians(alpha0_deg)
    ca, sa = math.cos(a), math.sin(a)
    e_can, n_can = centers[:, 0], centers[:, 1]
    e = ca * e_can + sa * n_can
    n = -sa * e_can + ca * n_can
    return e, n


def _mid(field_name: str) -> float:
    """Midpoint of a cone field's training range — the prior when nothing is known."""

    lo, hi = RANGES[field_name]
    return 0.5 * (lo + hi)


def _synthesized_cone(mass_g: float) -> Cone:
    """A maximum-uncertainty cone for a site with no measured trajectory.

    Almost every NASA record is a 'Found' meteorite (no observed fall), so there is no
    entry cone in the parquet. We still want a prediction — it should just be honestly
    *broad*. So we build a cone at the widest trained azimuth spread (near-isotropic) with
    prior midpoints for the unmeasured knobs (entry angle, speed, burst altitude, wind = 0,
    fragment count), and a mass law anchored to the find's reported total. ``to_features``
    clamps everything into the trained box, so the net sees an in-distribution cone and
    returns a wide, diffuse field — the right shape for "we know very little here".
    """

    log10_total = math.log10(max(mass_g / 1000.0, 1e-3))  # total fallen mass, log10 kg
    return Cone(
        theta0=_mid("theta0"),
        sigma_theta=_mid("sigma_theta"),
        sigma_alpha=RANGES["sigma_alpha"][1],  # widest trained spread → near-isotropic
        v_center=_mid("v_center"),
        hb_center=_mid("hb_center"),
        wind_e=0.0,
        wind_n=0.0,
        pareto_s=_mid("pareto_s"),
        log10_m_min=RANGES["log10_m_min"][0],
        log10_m_max=log10_total,  # clamped into the trained box by to_features
        log10_count=_mid("log10_count"),
    )


def _heatmap_payload(
    cone: Cone,
    *,
    name: str,
    alpha0_deg: float,
    lat: float,
    lng: float,
    mass_total_kg: float,
    recoverable: bool,
) -> dict:
    """Run the net for one cone + pose and shape the geolocated field for the globe."""

    net, cfg = _model()
    field = predict_field(net, cone, device=_DEVICE)  # (grid, grid), sums to 1

    centers = CanonicalGrid(cfg).cell_centers_m()  # (grid*grid, 2) canonical (E, N)
    e, n = _rotate_to_azimuth(centers, alpha0_deg)
    prob = field.ravel()

    peak_i = int(prob.argmax())
    floor = _CELL_PROB_FLOOR_FRAC * float(prob[peak_i])
    keep = prob >= floor

    cells = [
        [round(float(ei), 1), round(float(ni), 1), round(float(pi), 6)]
        for ei, ni, pi in zip(e[keep], n[keep], prob[keep], strict=True)
    ]

    return {
        "found": True,
        "name": name,
        "recoverable": recoverable,
        "mass_total_kg": mass_total_kg,
        "alpha0_deg": alpha0_deg,
        "origin": {"lat": lat, "lng": lng},
        "grid": cfg.grid,
        "cell_m": cfg.cell_m,
        "peak": {
            "e_m": round(float(e[peak_i]), 1),
            "n_m": round(float(n[peak_i]), 1),
            "prob": round(float(prob[peak_i]), 6),
        },
        "cells": cells,
    }


def predict_site(name: str, mass_g: float = 0.0, lat: float = 0.0, lng: float = 0.0) -> dict:
    """Predict one site's strewn-field heatmap.

    Two paths, both returning a geolocated field:

    * **Known site** — the name has a precomputed entry cone in the parquet (an observed
      fall): use it, with its real azimuth pose. ``mass_g``/``lat``/``lng`` are ignored.
    * **Unknown site** — almost every NASA record is a 'Found' meteorite with no observed
      trajectory. Rather than give up, synthesize a maximum-uncertainty wide cone from the
      find's ``mass_g`` (priors for everything unmeasured) and predict at ``(lat, lng)``.
      The result is broad and diffuse — honest for how little is known.

    Returns ``{"found": False}`` only when the name is unknown *and* no mass is supplied to
    synthesize from (nothing to predict).
    """

    try:
        sc = get_site_cone(name)
    except KeyError:
        if mass_g <= 0:
            return {"found": False, "name": name}
        return _heatmap_payload(
            _synthesized_cone(mass_g),
            name=name,
            alpha0_deg=0.0,  # no wind pose for a find; the wide cone is ~rotation-invariant
            lat=lat,
            lng=lng,
            mass_total_kg=mass_g / 1000.0,
            recoverable=mass_g / 1000.0 >= RECOVERABLE_MIN_TOTAL_KG,
        )

    return _heatmap_payload(
        sc.cone,
        name=sc.name,
        alpha0_deg=sc.alpha0_deg,
        lat=sc.lat,
        lng=sc.lng,
        mass_total_kg=sc.mass_total_kg,
        recoverable=sc.recoverable,
    )
