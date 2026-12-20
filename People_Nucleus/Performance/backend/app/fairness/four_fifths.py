"""The four-fifths test, pure (plain BRD sections 8 and 13: "whether any
group's rate of top ratings falls below 80% of the highest group's",
29 CFR 1607.4; Developer BRD section 12 *; A-253).

Each group's rate is its top ratings over its people. The highest rate is
taken among the groups large enough to test; a group's ratio is its rate
over that highest rate. A group below the minimum is "too few to test" and
is never compared. Figures are kept exact and shown to one decimal.

The bottom ratings (plan R3-2D slice 3, A-320) are the mirror: each group's
NI + U rate against the lowest group's, failing above 125%.
"""

from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal

HUNDRED = Decimal(100)
SHOWN = Decimal("0.1")


@dataclass(frozen=True)
class GroupResult:
    key: str
    people: int
    top: int
    rate: Decimal  # percent, exact
    ratio: Decimal | None  # percent of the highest rate; None: too few, or nobody has the top
    status: str  # "pass", "fail", "too_few"


def shown(value: Decimal | None) -> str | None:
    return None if value is None else str(value.quantize(SHOWN, rounding=ROUND_HALF_UP))


def test(
    groups: dict[str, tuple[int, int]], *, min_group: int, threshold: Decimal
) -> tuple[list[GroupResult], str | None]:
    """`groups`: key -> (people, top). Returns each group's result, largest
    first, and the key of the group with the highest rate (None if no group
    can be tested)."""
    rates = {
        key: (Decimal(top) * HUNDRED / Decimal(people) if people else Decimal(0))
        for key, (people, top) in groups.items()
    }
    testable = [key for key, (people, _) in groups.items() if people >= min_group]
    highest = max(testable, key=lambda k: (rates[k], k)) if testable else None
    best = rates[highest] if highest is not None else Decimal(0)
    found = []
    for key, (people, top) in groups.items():
        if people < min_group:
            found.append(GroupResult(key, people, top, rates[key], None, "too_few"))
            continue
        if best == 0:
            found.append(GroupResult(key, people, top, rates[key], None, "pass"))
            continue
        ratio = rates[key] * HUNDRED / best
        found.append(
            GroupResult(
                key, people, top, rates[key], ratio, "fail" if ratio < threshold else "pass"
            )
        )
    found.sort(key=lambda g: (-g.people, g.key))
    return found, highest


def bottom_test(
    groups: dict[str, tuple[int, int]], *, min_group: int, limit: Decimal
) -> tuple[list[GroupResult], str | None]:
    """The bottom ratings (the Calibration Authority Matrix 10a, A-320):
    `groups`: key -> (people, bottom). A group fails when its rate is more
    than `limit` percent of the lowest testable group's. Where the lowest
    group has none, as written, every group with any fails (its ratio has no
    value). Returns each group's result, largest first, and the key of the
    group with the lowest rate (None if no group can be tested)."""
    rates = {
        key: (Decimal(count) * HUNDRED / Decimal(people) if people else Decimal(0))
        for key, (people, count) in groups.items()
    }
    testable = [key for key, (people, _) in groups.items() if people >= min_group]
    lowest = min(testable, key=lambda k: (rates[k], k)) if testable else None
    least = rates[lowest] if lowest is not None else Decimal(0)
    found = []
    for key, (people, count) in groups.items():
        rate = rates[key]
        if people < min_group:
            found.append(GroupResult(key, people, count, rate, None, "too_few"))
        elif least == 0:
            found.append(GroupResult(key, people, count, rate, None, "fail" if rate else "pass"))
        else:
            ratio = rate * HUNDRED / least
            found.append(
                GroupResult(key, people, count, rate, ratio, "fail" if ratio > limit else "pass")
            )
    found.sort(key=lambda g: (-g.people, g.key))
    return found, lowest
