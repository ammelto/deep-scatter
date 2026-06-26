"""§7 — CNEOS loading, the posterior cone, and the credential gate (offline parts)."""

from __future__ import annotations

import numpy as np
import pytest

from synthetic.conditioned.era.era5_download import (
    Era5CredentialsMissing,
    download_profile,
    has_credentials,
)
from synthetic.conditioned.fireball import (
    entry_covariance,
    isotropic_velocity_cov,
    load_cneos,
    velocity_enu,
    velocity_to_angles,
)
from synthetic.conditioned.posterior import posterior_cone


def test_load_cneos_units(cneos_csv):
    fireballs = load_cneos(str(cneos_csv))
    assert len(fireballs) == 2
    fb = fireballs[0]
    assert np.isclose(np.degrees(fb.lat), 41.5)
    assert np.isclose(fb.altitude, 29_500.0)  # km -> m
    assert np.isclose(np.linalg.norm(fb.v_ecef), np.linalg.norm([3.1, 11.4, 14.2]) * 1000.0)


def test_posterior_cone_is_tight(cneos_csv):
    rng = np.random.default_rng(3)
    fb = load_cneos(str(cneos_csv))[0]
    v_enu = velocity_enu(fb)
    alpha, theta, j = velocity_to_angles(v_enu)
    cov = entry_covariance(j, isotropic_velocity_cov(v_enu, 0.03))

    cone = posterior_cone(rng, alpha, theta, cov, 4000, z_wedge=2.0)
    # A measured fireball collapses the prior's 180 deg azimuth wedge to a few degrees.
    assert cone.spread_deg < 30.0
    assert cone.kappa_hat > 1.0


@pytest.mark.skipif(has_credentials(), reason="CDS credentials present; skip the gate test")
def test_download_without_credentials_raises(tmp_path):
    with pytest.raises(Era5CredentialsMissing):
        download_profile(41.5, -87.7, "2003-03-27 05:50:26", tmp_path)
