"""Tests for the inference client's in-process result memo."""

from __future__ import annotations

import pytest

from app.geometry import inference as inf


class _FakeClient:
    def __init__(self) -> None:
        self.calls: list[tuple[str, float, float, float]] = []

    def predict(
        self,
        name: str,
        mass_g: float,
        lat: float,
        lng: float,
        *,
        api_name: str,
    ) -> dict:
        self.calls.append((name, mass_g, lat, lng))
        return {
            "found": True,
            "grid": 48,
            "cell_m": 2500.0,
            "cells": [[0.0, 0.0, 0.1]],
            "peak": {"e_m": 0.0, "n_m": 0.0, "prob": 0.1},
        }


@pytest.fixture(autouse=True)
def _reset_inference_cache(monkeypatch: pytest.MonkeyPatch) -> None:
    inf._result_cache.clear()
    inf._client = None
    monkeypatch.setattr(inf.settings, "inference_url", "http://fake-space")


def test_result_cache_hits_on_identical_inputs() -> None:
    fake = _FakeClient()
    inf._client = fake

    inf._predict_blocking("Alvord", 17500.0, 43.32, -96.29)
    inf._predict_blocking("Alvord", 17500.0, 43.32, -96.29)

    assert fake.calls == [("Alvord", 17500.0, 43.32, -96.29)]


def test_result_cache_misses_when_mass_or_pose_differs() -> None:
    fake = _FakeClient()
    inf._client = fake

    inf._predict_blocking("Alvord", 17500.0, 43.32, -96.29)
    inf._predict_blocking("Alvord", 5000.0, 43.32, -96.29)
    inf._predict_blocking("Alvord", 17500.0, 10.0, 20.0)

    assert len(fake.calls) == 3


def test_result_cache_is_per_name() -> None:
    fake = _FakeClient()
    inf._client = fake

    inf._predict_blocking("Allende", 17500.0, 26.97, -105.72)
    inf._predict_blocking("Sikhote-Alin", 17500.0, 46.16, 134.67)

    assert len(fake.calls) == 2
