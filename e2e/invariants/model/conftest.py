"""Shared fixtures for the synthetic-generator invariant suite."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from synthetic.sampling.params import Params, make_rng

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture
def params() -> Params:
    return Params()


@pytest.fixture
def rng() -> np.random.Generator:
    return make_rng(20240622)


@pytest.fixture
def cneos_csv() -> Path:
    return FIXTURES / "cneos_sample.csv"
