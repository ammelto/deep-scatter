"""§12 — end-to-end generation, Parquet round-trip, and unit sanity."""

from __future__ import annotations

import numpy as np
import pyarrow.parquet as pq

from synthetic import ShardWriter, generate_field, make_rng


def test_generate_field_well_formed(params):
    rng = make_rng(11)
    f = generate_field(rng, params)
    assert f.kept.shape == (f.count,)
    assert f.e.shape == (f.count,)
    kept_e = f.e[f.kept]
    assert np.isfinite(kept_e).all()
    assert f.tier in (2, 3)
    assert 0.0 < f.spread_deg <= 180.0
    assert f.validity.bucket in ("resolvable", "ambiguous")


def test_landing_ranges_are_kilometre_scale(params):
    rng = make_rng(12)
    ranges = []
    for _ in range(30):
        f = generate_field(rng, params)
        r = np.hypot(f.e[f.kept], f.n[f.kept])
        ranges.append(r)
    allr = np.concatenate([r for r in ranges if r.size])
    # Tens of metres up to ~100 km, never planet-scale (a metres/kilometres bug).
    assert allr.max() < 300_000.0
    assert np.median(allr) > 100.0


def test_both_buckets_appear(params):
    rng = make_rng(13)
    buckets = {generate_field(rng, params).validity.bucket for _ in range(60)}
    assert buckets == {"resolvable", "ambiguous"}


def test_parquet_roundtrip(params, tmp_path):
    rng = make_rng(14)
    writer = ShardWriter(tmp_path)
    total_frags = 0
    for _ in range(20):
        f = generate_field(rng, params)
        writer.add(f)
        total_frags += f.count
    writer.close()

    fields = pq.read_table(tmp_path / "fields.parquet")
    labels = pq.read_table(tmp_path / "labels.parquet")
    assert fields.num_rows == total_frags
    assert labels.num_rows == 20
    assert set(labels.column_names) >= {"field_id", "alpha", "theta", "tier", "bucket"}
    # field_id is a valid join key across both tables.
    assert set(fields.column("field_id").to_pylist()) <= set(labels.column("field_id").to_pylist())
