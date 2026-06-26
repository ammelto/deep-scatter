"""The canonical-frame grid (training.md §2, §7).

Both the Monte-Carlo target ``p*`` and the network output live on a fixed
``grid x grid`` lattice over a square of half-width ``extent_m`` metres, centred on
the impact point (the ENU origin / trajectory apex) with axes aligned to ENU East/North.
Because every cone is built with its centre azimuth at 0, fields are pre-aligned here;
the real-world azimuth and translation are the weightless §7 pose applied only at
inference (``pose.py``).
"""

from __future__ import annotations

import numpy as np

from training.config import TrainConfig


class CanonicalGrid:
    """Mass-weighted binning of ENU landings onto the fixed canonical lattice."""

    def __init__(self, cfg: TrainConfig) -> None:
        self.grid = cfg.grid
        self.extent_m = cfg.extent_m
        self.cell_m = cfg.cell_m
        # Shared bin edges for both axes (E along axis 0, N along axis 1).
        self.edges = np.linspace(-cfg.extent_m, cfg.extent_m, cfg.grid + 1)

    def bin_mass(self, e: np.ndarray, n: np.ndarray, mass: np.ndarray) -> np.ndarray:
        """Accumulate mass into cells; fragments outside the extent are dropped.

        Returns an unnormalised ``(grid, grid)`` array (axis 0 = East, axis 1 = North).
        """

        hist, _, _ = np.histogram2d(
            np.asarray(e, dtype=float),
            np.asarray(n, dtype=float),
            bins=[self.edges, self.edges],
            weights=np.asarray(mass, dtype=float),
        )
        return hist

    def cell_centers_m(self) -> np.ndarray:
        """Cell-centre coordinates ``(grid*grid, 2)`` in metres, row-major (E, N).

        Used as the support points for the entropic-OT (Sinkhorn) loss (§9).
        """

        c = 0.5 * (self.edges[:-1] + self.edges[1:])
        ee, nn = np.meshgrid(c, c, indexing="ij")
        return np.stack([ee.ravel(), nn.ravel()], axis=1)


def normalize(grid: np.ndarray) -> np.ndarray:
    """Normalise a non-negative grid to a probability field (sum 1).

    A field with no in-extent mass falls back to uniform, keeping ``p*`` a valid
    distribution (the validity filter handles degenerate cones downstream).
    """

    total = float(grid.sum())
    if total <= 0.0:
        return np.full_like(grid, 1.0 / grid.size)
    return grid / total
