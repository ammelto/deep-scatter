"""Synthetic strewnfield generator — forward map trajectory -> labeled field.

See ``../.claude/plans/model.md`` for the mathematics; each module cites its section.
"""

from __future__ import annotations

from synthetic.export.writer import ShardWriter
from synthetic.sampling.field import ConditionedInputs, FieldResult, generate_field
from synthetic.sampling.params import Params, make_rng

__all__ = [
    "ConditionedInputs",
    "FieldResult",
    "Params",
    "ShardWriter",
    "generate_field",
    "make_rng",
]
