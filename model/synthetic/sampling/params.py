"""Generator parameters (model.md §12 table) and the seeded RNG factory.

A frozen dataclass rather than pydantic: this is an offline numeric tool with no
env/HTTP trust boundary, so immutability + cheap ``dataclasses.replace`` (for §11
parameter sweeps) is all we need, with no per-call validation overhead in the hot
loops. Every value is **SI** (metres, kilograms, seconds, radians); the km/km·s
figures in the doc table are converted to SI here, once, at definition time.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

_DEG = math.pi / 180.0


@dataclass(frozen=True, slots=True)
class Params:
    """All free parameters of the forward generator, in SI units."""

    # §2 entry-angle prior (radians) and TruncNormal spread.
    theta0: float = 45.0 * _DEG
    theta_min: float = 20.0 * _DEG
    theta_max: float = 70.0 * _DEG
    sigma_theta: float = 10.0 * _DEG

    # §2 entry speed (m/s) and burst altitude (m).
    v_min: float = 12_000.0
    v_max: float = 20_000.0
    hb_min: float = 15_000.0
    hb_max: float = 35_000.0

    # §3 fragment count (log-uniform) and bounded-Pareto mass law (kg).
    count_min: int = 5
    count_max: int = 500
    pareto_s: float = 0.7
    m_min: float = 1e-2
    m_max: float = 1e2

    # §3 fragmentation ejection velocity (m/s): per-fragment isotropic Gaussian kick
    # added to the shared launch velocity at the burst point. Its transverse part fans
    # same-mass fragments across-track — the strewn field's *minor* axis (cross-range
    # width). Without it every fragment shares one launch velocity, so the field is a
    # 1-D mass-sorted curve (unrealistically elongated). This is the cross-range knob
    # the §11 aspect-ratio calibration tunes; the effect is sub-linear because drag
    # damps the kick fast at altitude, so even an energetic value only partly fattens
    # the field (calibrate via synthetic.calib.calibration; see also a complementary
    # burst-point spread for the rest).
    #
    # Calibrated value (§11): a sweep of ``synthetic.calib.calibrate`` over this lever lands
    # the *median* recovered-field axis ratio at ~5.8 — inside the documented 3:1–10:1
    # band and near its geometric centre — and maximises the fraction of fields in-band,
    # while keeping the §5 Lemma-1 mass-downrange slope positive. The large kick is the
    # surrogate's price for lacking other cross-range mechanisms (see comment above).
    frag_vel_sigma: float = 800.0

    # §3 bulk densities (kg/m^3), iron-fraction prior, and drag coefficient.
    rho_stony: float = 3400.0
    rho_iron: float = 7800.0
    iron_fraction: float = 0.05
    c_d: float = 1.0

    # §4 analytic atmosphere and gravity.
    rho0: float = 1.225
    scale_height: float = 7_600.0
    g: float = 9.81
    # Prior horizontal wind: magnitude ~ U(0, wind_max), uniform bearing.
    wind_max: float = 30.0

    # §8 recovery operator. p_keep = sigmoid(a*ln m - b*dist + c*T).
    recover_a: float = 0.6
    recover_b: float = 1.0e-3
    recover_c: float = 1.0
    recover_corridor_halfwidth: float = 2_000.0
    pos_sigma: float = 50.0
    logmass_sigma: float = 0.3
    mass_dropout_p: float = 0.1

    # §10 validity thresholds.
    eta: float = 3.0
    n_min_valid: int = 5
    cov_eps: float = 1.0e-3
    z_wedge: float = 2.0

    # §6 sphere model.
    r_earth: float = 6_371_000.0

    # §4 integrator controls. ``dt`` is the *initial* step; the adaptive step-doubling
    # controller grows it up to ``dt_max`` across the smooth terminal descent and
    # shrinks it through the post-burst transient to hold the error near
    # ``atol + rtol*|y|``. ``max_steps`` is a safety cap on step attempts.
    dt: float = 0.05
    dt_max: float = 10.0
    rtol: float = 1.0e-6
    atol: float = 1.0e-3
    max_steps: int = 100_000

    # §7 constants (ERA5): dry-air gas constant, standard gravity.
    r_dry: float = 287.05
    g0: float = 9.80665


def make_rng(seed: int | None = None) -> np.random.Generator:
    """A PCG64 generator. Pass an explicit seed for reproducible fields."""

    return np.random.default_rng(seed)
