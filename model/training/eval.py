"""Evaluating the trained field predictor (training.md §4, §6).

Two complementary checks:

* :func:`held_out_kl` — the principled quality metric. Sample fresh cones from ``D``,
  build *high-N* Monte-Carlo targets, and measure ``KL(p* || p̂)``. Since training
  resamples cones every step there is no fixed train set; a low held-out KL means the
  network learned the averaging operator ``c -> E[footprint]`` (§6), not memorised cones.

* :func:`score_stones` — a real-world overlap check. Given a site's cone and pose, predict
  the field and score the log-likelihood of actually-recovered stones under it, against a
  uniform baseline. This is how we hold the model to real strewn fields once we have a
  cone for the site.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, replace

import numpy as np

from synthetic.geodetic import geodetic_to_enu
from synthetic.params import Params, make_rng

from .cone import Cone, sample_cone
from .config import TrainConfig
from .infer import predict_field
from .model import ConeFieldNet


@dataclass(frozen=True, slots=True)
class HeldOutMetrics:
    """Mean cross-entropy / KL / target-entropy over a held-out set of cones (nats)."""

    n_cones: int
    mean_ce: float
    mean_kl: float
    mean_entropy: float


def held_out_kl(
    net: ConeFieldNet,
    cfg: TrainConfig,
    *,
    n_cones: int = 64,
    target_n_per_cone: int = 64,
    seed: int = 0,
    device: str = "cpu",
) -> HeldOutMetrics:
    """Mean ``KL(p* || p̂)`` on fresh cones with low-variance targets."""

    rng = make_rng(seed)
    tcfg = replace(cfg, n_per_cone=target_n_per_cone)
    from .target import build_target

    ce = kl = ent = 0.0
    for _ in range(n_cones):
        cone = sample_cone(rng)
        p = build_target(rng, cone, tcfg)
        q = predict_field(net, cone, device=device)
        nz = p > 0
        ent += float(-(p[nz] * np.log(p[nz])).sum())
        ce += float(-(p[nz] * np.log(q[nz])).sum())
        kl += float((p[nz] * np.log(p[nz] / q[nz])).sum())
    return HeldOutMetrics(n_cones, ce / n_cones, kl / n_cones, ent / n_cones)


@dataclass(frozen=True, slots=True)
class StoneScore:
    """Log-likelihood of recovered stones under the predicted field vs a uniform baseline."""

    n_stones: int
    in_grid: int
    mean_logp: float  # mean log p̂ at the stones (in-grid)
    uniform_logp: float  # log(1/grid^2): the no-skill baseline


def score_stones(
    net: ConeFieldNet,
    cfg: TrainConfig,
    cone: Cone,
    alpha0_deg: float,
    lat: float,
    lng: float,
    stones_latlng: np.ndarray,
    *,
    device: str = "cpu",
    r_earth: float = Params().r_earth,
) -> StoneScore:
    """Score recovered stones ``(M, 2)`` lat/lng (degrees) under the geolocated field.

    Inverts the §7 pose: map each stone to the site's ENU frame, rotate by ``-alpha0`` into
    the canonical frame, read the predicted probability at its cell. Stones outside the
    grid extent are excluded from the mean and counted in ``in_grid``.
    """

    field = predict_field(net, cone, device=device)
    lat0, lng0 = math.radians(lat), math.radians(lng)
    slat = np.radians(stones_latlng[:, 0])
    slng = np.radians(stones_latlng[:, 1])
    e, n = geodetic_to_enu(slat, slng, lat0, lng0, r_earth)

    a = math.radians(alpha0_deg)
    ca, sa = math.cos(a), math.sin(a)
    e_can = ca * e - sa * n
    n_can = sa * e + ca * n

    cell, extent, grid = cfg.cell_m, cfg.extent_m, cfg.grid
    ix = np.floor((e_can + extent) / cell).astype(int)
    iy = np.floor((n_can + extent) / cell).astype(int)
    inside = (ix >= 0) & (ix < grid) & (iy >= 0) & (iy < grid)

    logp = np.log(field[ix[inside], iy[inside]]) if inside.any() else np.array([])
    mean_logp = float(logp.mean()) if logp.size else float("nan")
    return StoneScore(
        n_stones=int(stones_latlng.shape[0]),
        in_grid=int(inside.sum()),
        mean_logp=mean_logp,
        uniform_logp=math.log(1.0 / (grid * grid)),
    )
