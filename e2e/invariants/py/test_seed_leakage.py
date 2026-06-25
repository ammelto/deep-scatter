"""Leakage guard: the strewn-field test set must never seed synthetic training data.

The ~34 meteorites in ``strewnfields.json`` are the held-out test set for the future
strewn-field-estimation model. ``export_landings.py`` drops them from the seed set; this
asserts the committed ``fell_sites.json`` honours that.
"""

import json
from pathlib import Path

from app.strewnfields import _snapshot, normalize

_FELL_SITES = (
    Path(__file__).resolve().parents[3] / "model" / "synthetic" / "data" / "fell_sites.json"
)


def test_no_strewnfield_name_in_seed_sites():
    data = json.loads(_FELL_SITES.read_text())
    seed_names = {normalize(site["name"]) for site in data["sites"]}
    test_set = set(_snapshot().keys())
    assert seed_names.isdisjoint(test_set)
