"""§11 calibration metrics — the measurement a calibration sweep drives.

These guard the *instrument* and its outcome: that the axis-ratio metric discriminates
shape, the mass–downrange slope has the Lemma-1 sign, the ``calibration_summary`` a sweep
reads is well-shaped and reproducible for a seed, and that the **calibrated default**
``Params`` (the ``synthetic.calib.calibrate`` sweep winner) lands the median axis ratio inside
the documented 3:1–10:1 band.
"""

from __future__ import annotations

import dataclasses

import numpy as np

from synthetic.calib.calibration import (
    TARGET_AXIS_RATIO,
    axis_ratio,
    calibration_summary,
    mass_downrange_slope,
    target_distance,
)
from synthetic.sampling.params import Params, make_rng
from synthetic.sampling.population import sample_ejection


def test_axis_ratio_discriminates_round_vs_elongated():
    rng = make_rng(0)
    mass = rng.uniform(1.0, 10.0, size=400)

    # An isotropic blob is near-circular; a 20:1 cloud is strongly elongated.
    round_e, round_n = rng.normal(0, 1000, 400), rng.normal(0, 1000, 400)
    long_e, long_n = rng.normal(0, 10_000, 400), rng.normal(0, 500, 400)

    assert axis_ratio(round_e, round_n, mass) < 2.0
    assert axis_ratio(long_e, long_n, mass) > 5.0


def test_axis_ratio_is_inf_for_a_degenerate_line():
    # A perfectly collinear cloud has no minor axis -> the over-elongated extreme.
    e = np.linspace(-1000.0, 1000.0, 20)
    n = np.zeros(20)
    assert axis_ratio(e, n, np.ones(20)) == float("inf")


def test_mass_downrange_slope_positive_when_heavy_falls_downrange():
    # alpha=0 -> travel track along -N, so down-range distance d = -N. Place the heavy
    # stones down-range (negative N) and the light ones up-range (positive N).
    n = np.array([-2000.0, -2000.0, 2000.0, 2000.0])
    e = np.zeros(4)
    mass = np.array([100.0, 80.0, 0.1, 0.2])
    assert mass_downrange_slope(e, n, mass, alpha=0.0) > 0.0

    # Flipping the field up/down-range flips the sign.
    assert mass_downrange_slope(e, -n, mass, alpha=0.0) < 0.0


def test_calibration_summary_is_reproducible_and_well_shaped():
    p = Params()
    summary = calibration_summary(make_rng(7), p, n_fields=20)
    again = calibration_summary(make_rng(7), p, n_fields=20)

    assert summary == again  # seeded -> identical, so a sweep compares params fairly
    assert summary["n_fields"] == 20
    assert summary["target_axis_ratio"] == TARGET_AXIS_RATIO
    assert summary["median_axis_ratio"] > 1.0  # an axis ratio is never below 1
    assert 0.0 <= summary["frac_in_target"] <= 1.0

    # The scalar the sweep minimises: never negative, and zero exactly when the
    # median ratio is inside the band.
    lo, hi = TARGET_AXIS_RATIO
    distance = target_distance(summary)
    assert distance >= 0.0
    assert (distance == 0.0) == (lo <= summary["median_axis_ratio"] <= hi)


def test_ejection_kick_shape_and_off_switch():
    # Off (sigma<=0) is the original shared-velocity model; on gives a real spread.
    assert np.array_equal(sample_ejection(make_rng(0), 50, 0.0), np.zeros((50, 3)))
    kick = sample_ejection(make_rng(0), 2000, 80.0)
    assert kick.shape == (2000, 3)
    assert abs(kick.std() - 80.0) < 8.0  # ~N(0, sigma^2)


def test_default_params_are_calibrated_in_band():
    # The committed default frag_vel_sigma is the §11 sweep winner: the median recovered
    # axis ratio sits inside the documented 3:1-10:1 band (target_distance == 0), with the
    # Lemma-1 mass-downrange slope still positive. Guards against a regression that would
    # silently de-calibrate the generator the field-predictor trains on.
    summary = calibration_summary(make_rng(0), Params(), n_fields=300)
    lo, hi = TARGET_AXIS_RATIO
    assert lo <= summary["median_axis_ratio"] <= hi
    assert target_distance(summary) == 0.0
    assert summary["median_mass_downrange_slope"] > 0.0


def test_fragmentation_kick_is_the_cross_range_calibration_lever():
    # The fragmentation ejection velocity is the knob the sweep tunes: a larger kick
    # fans same-mass fragments across-track, so the field gets *less* elongated (lower
    # median axis ratio, more fields in the target band). Monotone, unlike the wind.
    base = dataclasses.replace(Params(), frag_vel_sigma=0.0)
    kicked = dataclasses.replace(Params(), frag_vel_sigma=150.0)
    none = calibration_summary(make_rng(2), base, n_fields=40)
    lots = calibration_summary(make_rng(2), kicked, n_fields=40)

    assert lots["median_axis_ratio"] < none["median_axis_ratio"]
    assert lots["frac_in_target"] >= none["frac_in_target"]
