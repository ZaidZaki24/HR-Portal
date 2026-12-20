"""Reading a provider's answer, for every agent task (plan R2-1B; AGT-10 `*`).

An answer is never trusted: each field is read on its own and anything
malformed is dropped. Numbers are kept only if they come from a source the
task allows ("agents cite or stay silent"):
- in a structured field, a number from nowhere drops that field alone;
- in free text (a summary, a note), one number from nowhere withholds the
  whole text (A-39), and the call counts as a citation failure.
"""

import re
import unicodedata
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any


def ascii_digits(text: str) -> str:
    """Urdu and other digits as 0-9, so "۴۰۰" reads as 400."""
    return "".join(
        str(unicodedata.digit(ch)) if ch.isdigit() and not ch.isascii() else ch for ch in text
    )


_NUMBER = re.compile(r"(?<![\w.])\d[\d,]*(?:\.\d+)?")


def numbers_in(text: str) -> set[Decimal]:
    """Every number written in the text ("1,200" is 1200)."""
    found: set[Decimal] = set()
    for match in _NUMBER.finditer(ascii_digits(text)):
        try:
            found.add(Decimal(match.group().replace(",", "")))
        except InvalidOperation:
            continue
    return found


def withhold_unsupported(text: str, allowed: set[Decimal]) -> str | None:
    """Free text with a number that is not in `allowed` is withheld whole
    (A-39): returns why, or None when every number in it is supported."""
    unsupported = numbers_in(text) - allowed
    if unsupported:
        return "The text has a number that is not in its sources."
    return None


def text(value: Any, limit: int) -> str | None:
    """A string, on one line, cut to `limit`; None if empty or not a string."""
    if not isinstance(value, str):
        return None
    value = " ".join(value.split())
    return value[:limit] or None


def number(value: Any) -> Decimal | None:
    """A plain decimal, or None if the value is not a sensible number."""
    if isinstance(value, bool) or value is None:
        return None
    try:
        found = Decimal(ascii_digits(str(value)).replace(",", "").strip())
    except InvalidOperation:
        return None
    if not found.is_finite() or abs(found) >= Decimal(10) ** 14:
        return None
    # 400, not 4E+2.
    return Decimal(format(found.quantize(Decimal("0.000001")).normalize(), "f"))


def iso_date(value: Any) -> date | None:
    if not isinstance(value, str):
        return None
    try:
        return date.fromisoformat(value.strip()[:10])
    except ValueError:
        return None
