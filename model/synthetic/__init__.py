"""Synthetic strewnfield generator — forward map trajectory -> labeled field.

See ``../.claude/plans/model.md`` for the mathematics; each module cites its section.
"""

from __future__ import annotations

from .field import ConditionedInputs, FieldResult, generate_field
from .params import Params, make_rng
from .writer import ShardWriter

__all__ = [
    "ConditionedInputs",
    "FieldResult",
    "Params",
    "ShardWriter",
    "generate_field",
    "make_rng",
]
