"""Where scorecard results come from automatically (section 7): the data
warehouse (provisional, daily) and Finance's systems (closed, after
month-end close). One interface, so the real feeds of plan R2-4B (X-20)
replace the stand-in without changing anything that calls get_result_feed().

Until then only the stand-in exists, and it runs only on a development
command, never as a scheduled job (A-71): no made-up number can reach a
real system.
"""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from functools import lru_cache
from typing import Literal, Protocol

from app.scorecards.models import Scorecard, ScorecardLine


@dataclass(frozen=True)
class FeedRow:
    line: ScorecardLine
    period_start: date
    period_end: date
    basis: Literal["period", "ytd"]
    value: Decimal
    tier: Literal["provisional", "closed"]
    source: Literal["data_warehouse", "finance"]
    batch: str  # the feed's own reference for the batch, kept as source_ref


class ResultFeed(Protocol):
    def fetch(self, card: Scorecard, through: date) -> list[FeedRow]:
        """Every number the feeds hold for a published scorecard's lines, up
        to and including the month of `through`."""
        ...


@lru_cache
def get_result_feed() -> ResultFeed:
    from app.platform.stand_in.result_feed import StandInResultFeed

    return StandInResultFeed()
