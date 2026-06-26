"""The metbull seed-sites loader + the snapshot it serves to the globe.

The service ships a committed snapshot (``app/data/metbull_sites.json``) of
Meteoritical Bulletin observed falls, kept in sync with the model copy by
``export_metbull_sites.py``. The loader reads it once and the route hands it to
the globe's toggleable reference layer. These tests pin the committed data's
shape and the held-out test-set invariant so a bad export can't ship silently.
"""

from app.sources.metbull import load_sites
from app.sources.strewnfields import _snapshot, normalize


def test_load_sites_parses_committed_snapshot():
    sites = load_sites()
    # The snapshot is non-trivial and every site is globe-placeable.
    assert len(sites) > 50
    for site in sites:
        assert site.name
        assert -90 <= site.lat <= 90
        assert -180 <= site.lng <= 180


def test_sites_exclude_strewnfield_test_set():
    # The strewn-field names are the held-out model test set and must never leak
    # into the metbull seed/reference sites (mirrors export_metbull_sites.py).
    test_set = set(_snapshot().keys())
    leaked = [s.name for s in load_sites() if normalize(s.name) in test_set]
    assert leaked == []
