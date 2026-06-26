"""§4 — the torch dark-flight port matches the NumPy integrator within metres.

Porting physics is risky, so this guards the torch integrator against both the validated
NumPy core (``synthetic.physics.darkflight``) and, transitively, the scipy oracle it is tested
against. Run in float64 on CPU for an apples-to-apples comparison.
"""

from __future__ import annotations

import numpy as np
import torch

from synthetic.physics.atmosphere import ExponentialAtmosphere
from synthetic.physics.darkflight import integrate as np_integrate
from training.targets.physics_torch import integrate as torch_integrate


def _torch_batch(b, v0, betas, winds):
    n = len(betas)
    bt = torch.tensor(np.broadcast_to(b, (n, 3)), dtype=torch.float64)
    vt = torch.tensor(np.broadcast_to(v0, (n, 3)), dtype=torch.float64)
    wt = torch.tensor(np.broadcast_to(winds, (n, 3)), dtype=torch.float64)
    beta_t = torch.tensor(np.asarray(betas, dtype=float), dtype=torch.float64)
    return torch_integrate(
        bt, vt, beta_t, wt,
        rho0=1.225, scale_height=7_600.0, g=9.81, dt=0.01, max_steps=200_000,
    ).numpy()


def test_torch_matches_numpy_batch_uniform_wind():
    """Apples-to-apples: identical batch + shared adaptive step in both backends."""

    b = np.array([90_000.0, 30_000.0, 26_000.0])
    v0 = np.array([-11_000.0, -4_000.0, -9_000.0])
    wind = (8.0, -3.0, 0.0)
    betas = np.array([50.0, 120.0, 500.0, 1_200.0, 3_000.0])

    atm = ExponentialAtmosphere(1.225, 7_600.0, wind_vec=wind)
    np_land = np_integrate(b, v0, betas, atm, g=9.81, dt=0.01, max_steps=200_000)
    torch_land = _torch_batch(b, v0, betas, wind)
    # Same algorithm, same dtype, same shared step schedule: sub-metre agreement.
    assert np.linalg.norm(np_land - torch_land, axis=1).max() < 1.0


def test_torch_per_fragment_wind_is_physical():
    """Per-fragment wind (the trainer's new capability) lands where a single run does.

    The batch shares one global adaptive step while the per-fragment reference adapts
    independently, so the two valid schedules differ by metres over tens of km — well
    inside the integrator's own oracle bar and negligible against 2.5 km grid cells.
    """

    rng = np.random.default_rng(7)
    n = 64
    b = np.array([70_000.0, -20_000.0, 24_000.0])
    v0 = np.array([-9_000.0, 3_000.0, -8_000.0])
    betas = rng.uniform(30.0, 3_000.0, size=n)
    winds = rng.uniform(-12.0, 12.0, size=(n, 3))
    winds[:, 2] = 0.0

    batch = _torch_batch(b, v0, betas, winds)
    ref = np.empty((n, 2))
    for i in range(n):
        atm = ExponentialAtmosphere(1.225, 7_600.0, wind_vec=tuple(winds[i]))
        ref[i] = np_integrate(
            b, v0, np.array([betas[i]]), atm, g=9.81, dt=0.01, max_steps=200_000
        )[0]
    assert np.linalg.norm(batch - ref, axis=1).max() < 5.0
