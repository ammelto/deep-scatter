"""Local DuckDB sink for generated Parquet shards.

After a run the ``fields``/``labels`` Parquet shards in ``out_dir`` are loaded
into a self-contained DuckDB database (``synthetic.duckdb``) as tables of the
same name, so the output is queryable with plain SQL without any server:

    duckdb model/synthetic/_generated/synthetic.duckdb
    SELECT bucket, count(*) FROM labels GROUP BY bucket;

Tables are materialized (not views) so the database stays valid even if the
Parquet shards are later moved or removed.
"""

from __future__ import annotations

from pathlib import Path

import duckdb

DB_NAME = "synthetic.duckdb"
_TABLES = ("fields", "labels")


def build_db(out_dir: str | Path, db_name: str = DB_NAME) -> Path:
    """(Re)load the Parquet shards in ``out_dir`` into a DuckDB database.

    Each table is rebuilt from the matching ``<stem>*.parquet`` glob, covering
    both single-file (``fields.parquet``) and sharded (``fields-000.parquet``)
    output. A stem with no matching shards is skipped. Returns the db path.
    """

    out_dir = Path(out_dir)
    db_path = out_dir / db_name
    con = duckdb.connect(str(db_path))
    try:
        for stem in _TABLES:
            shards = sorted(out_dir.glob(f"{stem}*.parquet"))
            if not shards:
                continue
            con.execute(
                f"CREATE OR REPLACE TABLE {stem} AS SELECT * FROM read_parquet(?)",
                [[str(p) for p in shards]],
            )
    finally:
        con.close()
    return db_path
