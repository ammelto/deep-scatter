# `model/` — synthetic strewnfield generator

A **forward** generator: sample a meteor trajectory from the uncertainty cone,
push Pareto-distributed fragments through dark-flight physics, scatter them on the
globe, then bias/corrupt the recovery — producing labeled `(X, y)` samples for the
inverse ML problem. The mathematics is specified in `../.claude/plans/model.md`;
each module cites the section it implements.

This is a standalone `uv` project (separate from `service/`) so its numeric and
ERA5 dependencies stay out of the deployed service container.

## Install

```sh
cd model
uv sync                 # core generator (numpy/scipy/pyarrow)
uv sync --extra era5    # adds the §7 ERA5 + CNEOS conditioned path
```

## Generate

```sh
uv run --project model python -m synthetic --count 10000 --seed 42
```

Writes `fields.parquet` (one row per fragment: `field_id, E, N, m, kept`) and
`labels.parquet` (one row per field: `field_id, alpha, theta, v, H_b, n, tier,
spread_deg, bucket`) under `--out` — `model/synthetic/_generated` by default.
Shards roll over past `--shard-size`.

The shards are also loaded into a local `synthetic.duckdb` (alongside them) as
`fields`/`labels` tables, so the run is queryable with plain SQL (pass
`--no-duckdb` to skip):

```sh
duckdb model/synthetic/_generated/synthetic.duckdb \
  -c "SELECT bucket, count(*) FROM labels GROUP BY bucket;"
```

The data-conditioned path (`--conditioned`) needs Copernicus CDS credentials for
ERA5 downloads. Without them it warns and falls back to the analytic atmosphere
(or exits under `--strict`).

## Test

```sh
uv run --project model pytest e2e/invariants/model    # from repo root
```

The core suite and the §7 transform tests run fully offline (committed fixtures);
only the live ERA5 download test needs CDS credentials and is skipped otherwise.
