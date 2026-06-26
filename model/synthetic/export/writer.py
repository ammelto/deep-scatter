"""Parquet shard writer.

Buffers generated fields and flushes ``fields``/``labels`` Parquet files, rolling
over to a new shard once ``shard_size`` fields have accumulated. With no
``shard_size`` everything lands in a single ``fields.parquet`` / ``labels.parquet``.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

from synthetic.sampling.field import FieldResult
from synthetic.sampling.schema import FIELDS_SCHEMA, LABELS_SCHEMA, field_rows, label_row


class ShardWriter:
    """Accumulates fields, assigns ``field_id``, and writes Parquet shards."""

    def __init__(self, out_dir: str | Path, shard_size: int | None = None) -> None:
        self.out_dir = Path(out_dir)
        self.out_dir.mkdir(parents=True, exist_ok=True)
        self.shard_size = shard_size
        self._next_id = 0
        self._shard_index = 0
        self._fields: list[dict[str, np.ndarray]] = []
        self._labels: list[dict[str, object]] = []

    def add(self, field: FieldResult) -> int:
        """Buffer one field; returns its assigned ``field_id``."""

        field_id = self._next_id
        self._next_id += 1
        self._fields.append(field_rows(field_id, field))
        self._labels.append(label_row(field_id, field))
        if self.shard_size is not None and len(self._labels) >= self.shard_size:
            self._flush()
        return field_id

    def close(self) -> None:
        """Flush any remaining buffered fields."""

        if self._labels:
            self._flush()

    def _name(self, stem: str) -> str:
        if self.shard_size is None:
            return f"{stem}.parquet"
        return f"{stem}-{self._shard_index:03d}.parquet"

    def _flush(self) -> None:
        fields_cols = {name: _concat(self._fields, name) for name in FIELDS_SCHEMA.names}
        fields_table = pa.table(fields_cols, schema=FIELDS_SCHEMA)
        pq.write_table(fields_table, self.out_dir / self._name("fields"))

        labels_cols = {name: [row[name] for row in self._labels] for name in LABELS_SCHEMA.names}
        labels_table = pa.table(labels_cols, schema=LABELS_SCHEMA)
        pq.write_table(labels_table, self.out_dir / self._name("labels"))

        self._fields.clear()
        self._labels.clear()
        self._shard_index += 1


def _concat(chunks: list[dict[str, np.ndarray]], name: str) -> np.ndarray:
    if not chunks:
        return np.array([])
    return np.concatenate([chunk[name] for chunk in chunks])
