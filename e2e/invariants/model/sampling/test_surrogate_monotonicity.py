"""§5 — the two monotonicity lemmas that shape the strewnfield."""

from __future__ import annotations

import numpy as np

from synthetic.sampling.surrogate import landing
from synthetic.physics.trajectory import Label, burst_point, launch_velocity

# A trajectory travelling due south (alpha=0 -> ground track along -N), so the
# along-track coordinate is N and the cross-track coordinate is E.
_LABEL = Label(alpha=0.0, theta=np.radians(40.0), v=15_000.0, h_b=25_000.0)
_B = burst_point(_LABEL)
_V0 = launch_velocity(_LABEL)
_G = 9.81


def test_lemma1_mass_sorting_along_track():
    # Larger tau (larger fragment) lands further down-range, toward the apex (N->0).
    taus = np.array([5.0, 20.0, 80.0, 320.0])
    n_coords = [landing(_B, _V0, tau, np.zeros(3), _G)[1] for tau in taus]
    assert np.all(np.diff(n_coords) < 0.0)  # monotone toward the apex


def test_lemma2_wind_cross_range_width():
    # A crosswind (along +E) drifts small fragments far more than large ones.
    wind = np.array([20.0, 0.0, 0.0])
    e_small = abs(landing(_B, _V0, 2.0, wind, _G)[0])
    e_large = abs(landing(_B, _V0, 200.0, wind, _G)[0])
    assert e_small / e_large > 10.0
