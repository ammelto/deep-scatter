"""Batch generation entry point.

    python -m synthetic --count 10000 --seed 42
    python -m synthetic --conditioned --cneos data/cneos.csv --era5-cache ./era5_cache ...

Writes ``fields.parquet`` / ``labels.parquet`` (sharded past ``--shard-size``) under
``--out`` (``model/synthetic/_generated`` by default), loads them into a local
``synthetic.duckdb`` for SQL queries, and prints a summary. The ``--conditioned``
path needs Copernicus CDS credentials; when they are absent it warns and falls back
to the analytic atmosphere, unless ``--strict`` is set.
"""

from __future__ import annotations

import argparse
import dataclasses
import sys
from collections.abc import Iterator
from pathlib import Path

from synthetic.calib.duck import build_db
from synthetic.conditioned.geometry.sites import DATA_PATH as _SITES_PATH
from synthetic.export.writer import ShardWriter
from synthetic.sampling.field import FieldResult, generate_field
from synthetic.sampling.params import Params, make_rng

# Generated Parquet + DuckDB land alongside the package, not in a top-level ./out.
_DEFAULT_OUT = Path(__file__).resolve().parents[1] / "_generated"
# Committed ground-truth data lives under the package's data/ dir.
_DEFAULT_ERA5_CACHE = _SITES_PATH.parent / "era5"

# Params fields exposed as CLI overrides (`--name value`).
_OVERRIDES = ("pareto_s", "m_min", "m_max", "c_d", "wind_max", "frag_vel_sigma", "eta", "dt")


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="synthetic", description=__doc__)
    parser.add_argument("--count", type=int, default=1000, help="number of fields to generate")
    parser.add_argument("--seed", type=int, default=None, help="RNG seed for reproducibility")
    parser.add_argument("--out", default=str(_DEFAULT_OUT), help="output directory")
    parser.add_argument("--shard-size", type=int, default=None, help="fields per Parquet shard")
    parser.add_argument("--no-duckdb", action="store_true", help="skip loading shards into DuckDB")
    parser.add_argument("--conditioned", action="store_true", help="use the §7 ERA5/CNEOS path")
    parser.add_argument("--cneos", default=None, help="CNEOS fireball CSV (conditioned path)")
    parser.add_argument(
        "--sites",
        nargs="?",
        const=str(_SITES_PATH),
        default=None,
        help="seed from real NASA impact sites (committed fell_sites.json, or a given path)",
    )
    parser.add_argument(
        "--era5-cache", default=str(_DEFAULT_ERA5_CACHE), help="ERA5 NetCDF cache dir"
    )
    parser.add_argument("--strict", action="store_true", help="fail instead of falling back")
    for name in _OVERRIDES:
        parser.add_argument(f"--{name.replace('_', '-')}", type=float, default=None)
    return parser


def _params_from_args(args: argparse.Namespace) -> Params:
    changes = {name: getattr(args, name) for name in _OVERRIDES if getattr(args, name) is not None}
    return dataclasses.replace(Params(), **changes)


def _prior_fields(rng, p: Params, count: int) -> Iterator[FieldResult]:
    for _ in range(count):
        yield generate_field(rng, p)


def _conditioned_fields(rng, p: Params, args: argparse.Namespace) -> Iterator[FieldResult]:
    # Imported lazily so the core path never pulls in the heavy ERA5 stack.
    from synthetic.conditioned.era.era5_download import Era5CredentialsMissing
    from synthetic.conditioned.generate import generate_conditioned

    try:
        yield from generate_conditioned(rng, p, args.cneos, args.era5_cache, args.count)
    except Era5CredentialsMissing as exc:
        if args.strict:
            raise
        print(f"warning: {exc}; falling back to the analytic atmosphere", file=sys.stderr)
        yield from _prior_fields(rng, p, args.count)


def _site_fields(rng, p: Params, args: argparse.Namespace) -> Iterator[FieldResult]:
    # Lazy import: keeps the core path free of the conditioned/ERA5 stack.
    from synthetic.conditioned.generate import generate_from_sites

    # generate_from_sites degrades per site (ERA5 -> climatology -> analytic) on its own.
    yield from generate_from_sites(rng, p, args.sites, args.era5_cache, args.count)


def _clear_shards(out_dir: str) -> None:
    """Remove Parquet shards from a prior run so reused output dirs don't mix.

    The default ``--out`` is reused across runs; without this a smaller or
    differently-sharded run would leave stale ``fields*``/``labels*`` files that
    the DuckDB glob would then load alongside the fresh shards.
    """

    out = Path(out_dir)
    for stem in ("fields", "labels"):
        for shard in out.glob(f"{stem}*.parquet"):
            shard.unlink()


def main(argv: list[str] | None = None) -> int:
    args = _build_parser().parse_args(argv)
    p = _params_from_args(args)
    rng = make_rng(args.seed)

    if args.sites is not None:
        fields = _site_fields(rng, p, args)
    elif args.conditioned:
        fields = _conditioned_fields(rng, p, args)
    else:
        fields = _prior_fields(rng, p, args.count)

    Path(args.out).mkdir(parents=True, exist_ok=True)
    _clear_shards(args.out)
    writer = ShardWriter(args.out, args.shard_size)
    resolvable = ambiguous = kept_total = 0
    n_fields = 0
    for field in fields:
        writer.add(field)
        n_fields += 1
        kept_total += int(field.kept.sum())
        if field.validity.bucket == "resolvable":
            resolvable += 1
        else:
            ambiguous += 1
    writer.close()

    db_note = ""
    if not args.no_duckdb:
        db_path = build_db(args.out)
        db_note = f", duckdb -> {db_path}"

    print(
        f"generated {n_fields} fields -> {args.out}{db_note} "
        f"({resolvable} resolvable, {ambiguous} ambiguous, {kept_total} fragments kept)"
    )
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
