"""Canonical JSON and its hash (NFR-09 *: "every calculation run stores input
hash, rule versions and output hash").

Pure. The same values always give the same bytes: keys sorted, no spaces,
decimals as normalised strings ("80", not "80.000000"; never floats), so a
replay compares hashes, not formatting.
"""

import hashlib
import json
from collections.abc import Mapping, Sequence
from datetime import date, datetime
from decimal import Decimal
from typing import Any


def _plain(value: Any) -> Any:
    if isinstance(value, bool) or value is None or isinstance(value, (int, str)):
        return value
    if isinstance(value, Decimal):
        if not value.is_finite():
            return str(value)
        normal = value.normalize()
        # 1E+2 -> "100"; never scientific notation.
        return format(normal, "f")
    if isinstance(value, float):
        raise TypeError("Floats are never used in a calculation: use Decimal.")
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, Mapping):
        return {str(k): _plain(v) for k, v in value.items()}
    if isinstance(value, Sequence):
        return [_plain(v) for v in value]
    raise TypeError(f"Cannot put {type(value).__name__} in a calculation record.")


def plain(value: Any) -> Any:
    """The JSON form stored in a calculation record (decimals as strings)."""
    return _plain(value)


def dumps(value: Any) -> str:
    return json.dumps(_plain(value), sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def digest(value: Any) -> str:
    """SHA-256 of the canonical JSON, as hex."""
    return hashlib.sha256(dumps(value).encode("utf-8")).hexdigest()
