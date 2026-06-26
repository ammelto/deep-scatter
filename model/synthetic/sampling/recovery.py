"""Recovery operator (model.md §8) — the dominant realism knob.

Real fields are a biased, incomplete sample: heavy stones are found preferentially,
search concentrates near the expected fall line, terrain hides pieces. We model
per-fragment retention as ``p_keep = sigmoid(a*ln m - b*dist + c*T)`` and corrupt
the surviving observations with coordinate jitter, log-mass noise, and random mass
dropouts.

Output keeps the full population: kept fragments carry their *observed* (corrupted)
values, unkept fragments carry their *true* values with ``kept=False``. The model's
feature set ``X`` (§9) is the ``kept`` subset; the rest is retained for analysing
recovery bias.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from synthetic.sampling.params import Params


@dataclass(frozen=True, slots=True)
class RecoveredField:
    """Full-length per-fragment arrays plus the retention mask."""

    kept: np.ndarray  # bool
    e: np.ndarray
    n: np.ndarray
    mass: np.ndarray  # NaN where a kept fragment's mass record was dropped (§8)


def _sigmoid(z: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-z))


def corridor_distance(e: np.ndarray, n: np.ndarray, bearing: float, halfwidth: float) -> np.ndarray:
    """Perpendicular distance from the fall-line corridor (0 inside the halfwidth)."""

    perp = np.abs(e * np.cos(bearing) - n * np.sin(bearing))
    return np.maximum(0.0, perp - halfwidth)


def keep_probability(
    e: np.ndarray, n: np.ndarray, mass: np.ndarray, terrain: np.ndarray, bearing: float, p: Params
) -> np.ndarray:
    """``p_keep = sigmoid(a*ln m - b*dist + c*T)`` per fragment."""

    dist = corridor_distance(e, n, bearing, p.recover_corridor_halfwidth)
    logit = p.recover_a * np.log(mass) - p.recover_b * dist + p.recover_c * terrain
    return _sigmoid(logit)


def apply_recovery(
    rng: np.random.Generator,
    e: np.ndarray,
    n: np.ndarray,
    mass: np.ndarray,
    corridor_bearing: float,
    p: Params,
) -> RecoveredField:
    """Bias retention by mass/corridor/terrain, then corrupt the survivors."""

    terrain = rng.normal(0.0, 1.0, size=mass.shape)  # per-fragment visibility
    p_keep = keep_probability(e, n, mass, terrain, corridor_bearing, p)
    kept = rng.uniform(0.0, 1.0, size=mass.shape) < p_keep

    jit_e = rng.normal(0.0, p.pos_sigma, size=e.shape)
    jit_n = rng.normal(0.0, p.pos_sigma, size=n.shape)
    log_noise = rng.normal(0.0, p.logmass_sigma, size=mass.shape)

    e_obs = e + np.where(kept, jit_e, 0.0)
    n_obs = n + np.where(kept, jit_n, 0.0)
    m_obs = np.where(kept, np.exp(np.log(mass) + log_noise), mass)

    dropped = (rng.uniform(0.0, 1.0, size=mass.shape) < p.mass_dropout_p) & kept
    m_obs = np.where(dropped, np.nan, m_obs)
    return RecoveredField(kept=kept, e=e_obs, n=n_obs, mass=m_obs)
