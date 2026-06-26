"""Leakage guard: the strewn-field test set must never seed synthetic training data.

The ~34 meteorites in ``strewnfields.json`` are the held-out test set for the future
strewn-field-estimation model. ``export_landings.py`` drops them from the seed set; this
asserts the committed ``fell_sites.json`` honours that.
"""

import json
from pathlib import Path

from app.sources.strewnfields import _snapshot, normalize

_REPO = Path(__file__).resolve().parents[4]
_FELL_SITES = _REPO / "model" / "synthetic" / "data" / "fell_sites.json"
_SITE_CONES = _REPO / "service" / "app" / "data" / "site_cones.json"


def test_no_strewnfield_name_in_seed_sites():
    data = json.loads(_FELL_SITES.read_text())
    seed_names = {normalize(site["name"]) for site in data["sites"]}
    test_set = set(_snapshot().keys())
    assert seed_names.isdisjoint(test_set)


def test_no_strewnfield_name_in_served_cones():
    # The served best-guess cones are derived from the same test-set-excluded seed set,
    # so the held-out strewn fields must not leak into what the API hands the globe.
    if not _SITE_CONES.exists():
        return  # snapshot not built in this environment
    cone_names = {normalize(name) for name in json.loads(_SITE_CONES.read_text())["sites"]}
    assert cone_names.isdisjoint(set(_snapshot().keys()))
