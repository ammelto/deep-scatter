"""Trainer configuration (training.md §10).

A frozen dataclass mirroring ``synthetic.sampling.params.Params``: this is an offline numeric
tool, so immutability + cheap ``dataclasses.replace`` for sweeps is all we need, with
no per-step validation overhead. The grid geometry (``grid``/``extent_m``) defines the
canonical frame shared by the Monte-Carlo target (``target.py``) and the network
output (``model.py``); they must agree, so both read it from here.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class TrainConfig:
    """All free knobs of the field-predictor trainer."""

    # §2 canonical grid: a ``grid x grid`` lattice over a fixed square of half-width
    # ``extent_m`` metres, centred on the impact point with +N ("north") pointing along
    # the cone's centre direction. Fixed extent (no per-cone scale) keeps the §7 pose to
    # rotate+translate only. ``extent_m`` is generous because synthetic fields are
    # currently over-elongated (~175:1); calibrate the generator (white paper §11)
    # before narrowing it.
    grid: int = 48
    extent_m: float = 60_000.0

    # §3 Monte-Carlo target: ``n_per_cone`` fresh trajectories averaged into p* each
    # step. Small by design — cross-entropy is linear in p*, so a noisy target still
    # gives an unbiased gradient toward the true field (§6).
    n_per_cone: int = 4

    # §10 optimisation.
    batch: int = 32
    steps: int = 2_000
    lr: float = 3.0e-4
    weight_decay: float = 1.0e-2
    hidden: int = 256
    depth: int = 3

    # §9 optional entropic-OT (Sinkhorn) sharpening: total = H(p*,p̂) + lam * W(p*,p̂).
    # Keep ``lam`` small — cross-entropy does the main work and preserves §6
    # unbiasedness; the transport term only sharpens edges. ``blur`` is the geomloss
    # length scale (~sqrt(eps)); set in grid-cell units, converted to metres internally.
    lam: float = 0.05
    sinkhorn_blur_cells: float = 1.0
    # The Sinkhorn term costs ``O(batch * grid^4)`` — it dominates at scale. Since it is a
    # secondary edge-sharpening regulariser (cross-entropy does the main work), evaluate it
    # on at most ``ot_batch`` cones per step (a stochastic estimate); 0 means the full batch.
    ot_batch: int = 16

    # Target generation is the per-step bottleneck (batch * n_per_cone trajectories
    # through the physics integrator). ``workers > 0`` builds the batch's targets across
    # a process pool; 0 keeps the (reproducible) serial path. ``workers`` applies only to
    # the NumPy physics path.
    workers: int = 0

    # Physics backend for the Monte-Carlo targets: ``numpy`` (CPU, the reference path) or
    # ``torch`` (batched on ``device``, so an HF GPU job integrates trajectories on the
    # GPU alongside the net and the Sinkhorn loss). Both estimate the same field P.
    physics: str = "numpy"

    # Reproducibility + bookkeeping.
    seed: int = 20240624
    device: str = "cpu"
    log_every: int = 50
    ckpt_every: int = 500
    out_dir: str = "model/training/_generated"

    @property
    def cell_m(self) -> float:
        """Edge length of one grid cell, metres."""

        return 2.0 * self.extent_m / self.grid
