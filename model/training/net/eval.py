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

import json
import math
from dataclasses import dataclass, replace
from pathlib import Path

import numpy as np

from synthetic.physics.geodetic import geodetic_to_enu
from synthetic.sampling.params import Params, make_rng
from training.config import TrainConfig
from training.geometry.cone import Cone, sample_cone
from training.geometry.sites import load_site_cones
from training.net.infer import predict_field
from training.net.model import ConeFieldNet

_REPO_ROOT = Path(__file__).resolve().parents[3]
_STREWNFIELD_CONES = _REPO_ROOT / "model" / "data" / "trajectories" / "strewnfield_cones.parquet"
_STREWNFIELDS_JSON = _REPO_ROOT / "service" / "app" / "data" / "strewnfields.json"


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
    from training.targets.target import build_target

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


def load_strewnfield_stones(path: str | Path | None = None) -> dict[str, np.ndarray]:
    """Held-out ground truth: ``{normalised name -> (M, 2) lat/lng}`` recovered stones."""

    data = json.loads(Path(path or _STREWNFIELDS_JSON).read_text())
    out: dict[str, np.ndarray] = {}
    for name, stones in data.items():
        if name.startswith("_") or not stones:
            continue
        out[name.strip().lower()] = np.array([[s["lat"], s["lng"]] for s in stones], dtype=float)
    return out


@dataclass(frozen=True, slots=True)
class StrewnfieldReport:
    """Aggregate of the held-out strewn-field overlap test."""

    n_sites: int
    mean_logp: float  # mean over sites of per-site mean log p̂ at the stones
    uniform_logp: float  # the no-skill baseline; mean_logp above it = the model concentrates
    mean_coverage: float  # mean fraction of stones inside the predicted grid extent
    per_site: list[tuple[str, StoneScore]]


def evaluate_strewnfields(
    net: ConeFieldNet,
    cfg: TrainConfig,
    *,
    cones_path: str | Path | None = None,
    strewnfields_path: str | Path | None = None,
    device: str = "cpu",
) -> StrewnfieldReport:
    """Score predicted heatmaps against the held-out strewn fields (ground truth).

    For each test meteorite we feed its deployment-realistic cone (wide prior azimuth,
    climatological wind, mass-anchored Pareto — built by ``synthetic.export.export_wedges``) to
    the model, place the field at the site, and score where stones were actually found.
    ``mean_logp`` above ``uniform_logp`` means the model concentrates probability where the
    meteorites really are — i.e. it usefully narrows the search.
    """

    cones = load_site_cones(cones_path or _STREWNFIELD_CONES)
    stones = load_strewnfield_stones(strewnfields_path)

    per_site: list[tuple[str, StoneScore]] = []
    for key, sc in cones.items():
        if key not in stones:
            continue
        s = score_stones(
            net, cfg, sc.cone, sc.alpha0_deg, sc.lat, sc.lng, stones[key], device=device
        )
        per_site.append((sc.name, s))

    scored = [s for _, s in per_site if s.in_grid > 0]
    n = len(scored)
    mean_logp = float(np.mean([s.mean_logp for s in scored])) if n else float("nan")
    coverage = float(np.mean([s.in_grid / s.n_stones for _, s in per_site])) if per_site else 0.0
    uniform = math.log(1.0 / (cfg.grid * cfg.grid))
    return StrewnfieldReport(len(per_site), mean_logp, uniform, coverage, per_site)
