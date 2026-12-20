"""Made-up scorecard results (plan R2-3A; A-71): what the data warehouse and
Finance's feeds might send, for trying the screens and tests. Nothing here
is real and nothing is stored by this module.

Each line gets a steady pace towards its target, between 85% and 115% of it
over the year, worked out from the line's id so every run gives the same
numbers. For each month up to `through`:
- the data warehouse sends a provisional year-to-date number (to month end);
- Finance sends a closed number for that month alone.
For December, Finance also sends the closed number for the whole year.
A line without a target value is paced against 100.
"""

import calendar
import hashlib
from datetime import date
from decimal import Decimal

from app.scorecards.models import Scorecard
from app.scorecards.result_sources import FeedRow

PLACES = Decimal("0.01")


def _pace(line_id: object) -> Decimal:
    """85% to 115% of the target over the year, fixed per line."""
    digest = hashlib.sha256(str(line_id).encode()).digest()
    return Decimal(85 + digest[0] % 31) / 100


class StandInResultFeed:
    def fetch(self, card: Scorecard, through: date) -> list[FeedRow]:
        if through.year < card.plan_year:
            return []
        last_month = 12 if through.year > card.plan_year else through.month
        rows: list[FeedRow] = []
        for line in card.lines:
            year_value = (line.target_value or Decimal(100)) * _pace(line.id)
            if line.better == "lower":
                # Below target is the good side for a cost: mirror the pace.
                year_value = (line.target_value or Decimal(100)) * (2 - _pace(line.id))
            month_value = year_value / 12
            first = date(card.plan_year, 1, 1)
            for month in range(1, last_month + 1):
                start = date(card.plan_year, month, 1)
                end = date(card.plan_year, month, calendar.monthrange(card.plan_year, month)[1])
                label = f"{card.plan_year}-{month:02d}"
                rows.append(
                    FeedRow(
                        line,
                        first,
                        end,
                        "ytd",
                        (month_value * month).quantize(PLACES),
                        "provisional",
                        "data_warehouse",
                        f"stand-in data warehouse {label}",
                    )
                )
                rows.append(
                    FeedRow(
                        line,
                        start,
                        end,
                        "period",
                        month_value.quantize(PLACES),
                        "closed",
                        "finance",
                        f"stand-in Finance close {label}",
                    )
                )
            if last_month == 12:
                rows.append(
                    FeedRow(
                        line,
                        first,
                        date(card.plan_year, 12, 31),
                        "ytd",
                        year_value.quantize(PLACES),
                        "closed",
                        "finance",
                        f"stand-in Finance close {card.plan_year} full year",
                    )
                )
        return rows
