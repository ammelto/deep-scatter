"""DuckDB sink — generated shards load into queryable tables."""

from __future__ import annotations

import duckdb
import pyarrow.parquet as pq

from synthetic import ShardWriter, generate_field, make_rng
from synthetic.calib.duck import build_db


def test_build_db_loads_shards(params, tmp_path):
    rng = make_rng(21)
    writer = ShardWriter(tmp_path, shard_size=5)  # forces multiple shards
    for _ in range(12):
        writer.add(generate_field(rng, params))
    writer.close()

    db_path = build_db(tmp_path)
    assert db_path.exists()

    expected_fields = sum(
        pq.read_table(p).num_rows for p in sorted(tmp_path.glob("fields*.parquet"))
    )
    con = duckdb.connect(str(db_path))
    try:
        # Tables cover every shard, and the join key is consistent across both.
        assert con.execute("SELECT count(*) FROM labels").fetchone()[0] == 12
        assert con.execute("SELECT count(*) FROM fields").fetchone()[0] == expected_fields
        orphans = con.execute(
            "SELECT count(*) FROM fields f LEFT JOIN labels l USING (field_id) "
            "WHERE l.field_id IS NULL"
        ).fetchone()[0]
        assert orphans == 0
    finally:
        con.close()


def test_build_db_is_idempotent(params, tmp_path):
    rng = make_rng(22)
    writer = ShardWriter(tmp_path)
    for _ in range(6):
        writer.add(generate_field(rng, params))
    writer.close()

    build_db(tmp_path)
    db_path = build_db(tmp_path)  # CREATE OR REPLACE -> no duplication on rerun
    con = duckdb.connect(str(db_path))
    try:
        assert con.execute("SELECT count(*) FROM labels").fetchone()[0] == 6
    finally:
        con.close()
