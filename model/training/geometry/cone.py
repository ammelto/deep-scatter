"""The cone of uncertainty ``c`` and its sampling distribution ``D`` (training.md §1, §7).

A cone is the *prior* ``pi(tau | c)`` over trajectories: a centre, spreads, speed,
wind and mass law. The network reads a cone and predicts its average footprint, so a
cone is exactly the network's input. Two things are deliberately *absent* — the centre
azimuth and the impact site — because they are the §7 pose, stripped out and reapplied
weightlessly at inference. Everything here lives in the canonical frame (centre azimuth
== 0); the trainer never spends capacity on pose, only on shape.

``cone_to_params`` projects a cone onto the forward generator's ``Params`` so the
existing physics (``synthetic``) produces the footprints; ``to_features`` encodes a cone
as a normalised vector for the network.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, fields, replace

import numpy as np

from synthetic.sampling.params import Params

_DEG = math.pi / 180.0


@dataclass(frozen=True, slots=True)
class Cone:
    """A cone of uncertainty in the canonical frame (centre azimuth == 0)."""

    theta0: float  # entry-angle centre, radians
    sigma_theta: float  # entry-angle spread, radians
    sigma_alpha: float  # azimuth spread, radians
    v_center: float  # entry speed, m/s
    hb_center: float  # burst altitude, m
    wind_e: float  # canonical-frame wind, East component, m/s
    wind_n: float  # canonical-frame wind, North component, m/s
    pareto_s: float  # bounded-Pareto mass-law exponent
    log10_m_min: float  # log10 of the minimum fragment mass, kg
    log10_m_max: float  # log10 of the maximum fragment mass, kg
    log10_count: float  # log10 of the fragment count per trajectory


# The support of ``D`` (and the normalisation box for ``to_features``): one
# ``(lo, hi)`` per cone field, in the field's own SI units. Order defines the
# feature-vector layout. Aligned to the real per-site cone distribution
# (``nasa_site_cones.parquet``) so the trainer covers what it will be asked at
# inference:
#   * ``sigma_alpha`` spans tight to near-uniform (5deg..180deg) — the model trains on
#     data-rich, well-constrained cones *and* the wide-azimuth historical sites it must
#     generalise to.
#   * the mass law sits in the realistic, hunt-worthy regime; truly tiny-mass sites are
#     filtered upstream (see ``sites.recoverable``) rather than learned, and inference
#     inputs are clamped into this box by ``to_features``.
RANGES: dict[str, tuple[float, float]] = {
    "theta0": (30.0 * _DEG, 60.0 * _DEG),
    "sigma_theta": (5.0 * _DEG, 15.0 * _DEG),
    "sigma_alpha": (5.0 * _DEG, 180.0 * _DEG),
    "v_center": (12_000.0, 20_000.0),
    "hb_center": (15_000.0, 35_000.0),
    "wind_e": (-25.0, 25.0),
    "wind_n": (-25.0, 25.0),
    "pareto_s": (0.5, 0.9),
    "log10_m_min": (-3.0, -1.5),
    "log10_m_max": (-0.5, 2.5),
    "log10_count": (math.log10(30.0), math.log10(200.0)),
}

FEATURE_DIM = len(RANGES)


def sample_cone(rng: np.random.Generator) -> Cone:
    """Draw one cone from ``D`` — independent uniforms over each field's range."""

    drawn = {name: float(rng.uniform(lo, hi)) for name, (lo, hi) in RANGES.items()}
    return Cone(**drawn)


def cone_to_params(cone: Cone, base: Params | None = None) -> Params:
    """Project a cone onto the forward generator's ``Params`` (one prior per cone).

    Speed and burst altitude are fixed per cone (``v_min == v_max``,
    ``hb_min == hb_max``); within-cone trajectory variation comes from the entry-angle
    and azimuth spreads plus the fragment population. The azimuth itself is *not* set
    here — ``target.py`` samples it about 0 with ``sigma_alpha`` to stay in the
    canonical frame.
    """

    base = base or Params()
    count = int(round(10.0**cone.log10_count))
    return replace(
        base,
        theta0=cone.theta0,
        sigma_theta=cone.sigma_theta,
        v_min=cone.v_center,
        v_max=cone.v_center,
        hb_min=cone.hb_center,
        hb_max=cone.hb_center,
        pareto_s=cone.pareto_s,
        m_min=10.0**cone.log10_m_min,
        m_max=10.0**cone.log10_m_max,
        count_min=count,
        count_max=count,
    )


def to_features(cone: Cone) -> np.ndarray:
    """Encode a cone as a normalised feature vector in ``[-1, 1]`` (``float32``).

    Each field is mapped to ``[-1, 1]`` over its ``RANGES`` box so the network sees
    inputs of comparable scale regardless of SI units. The result is **clamped** to
    ``[-1, 1]``: sampled training cones already lie in the box (no-op), while a real
    site whose cone falls outside ``D`` (e.g. an unusually large mass) is pinned to the
    nearest trained value rather than extrapolated into territory the net never saw.
    """

    out = np.empty(FEATURE_DIM, dtype=np.float32)
    for i, (name, (lo, hi)) in enumerate(RANGES.items()):
        x = getattr(cone, name)
        mid, half = 0.5 * (lo + hi), 0.5 * (hi - lo)
        out[i] = (x - mid) / half
    return np.clip(out, -1.0, 1.0)


def _assert_field_coverage() -> None:
    """Guard: every ``Cone`` field must appear in ``RANGES`` (feature completeness)."""

    cone_fields = {f.name for f in fields(Cone)}
    assert cone_fields == set(RANGES), (cone_fields, set(RANGES))


_assert_field_coverage()
