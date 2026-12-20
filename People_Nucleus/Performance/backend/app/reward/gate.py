"""The pay gate (F57; plain BRD section 4: "nothing about pay can be
calculated until ratings are locked by the CPO and the year's scorecard
results are locked by the CFO"; A-160).

Three checks, all needed: the plan year is approved; every published
scorecard of the year is locked by the Group CFO, the JazzWorld one at
least; the ratings are locked by the CPO (plan R3-2A; A-189 moved the lock
there from R3-2B). Golden tests and what-if runs do not pass through here
(engine.run).
"""

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ratings.models import RatingYearStep
from app.reward.models import PlanYear
from app.scorecards.models import Scorecard


@dataclass(frozen=True)
class Check:
    name: str  # plan_year, scorecards, ratings
    passed: bool
    reason: str  # stable code
    message: str  # plain English


@dataclass(frozen=True)
class Gate:
    plan_year: int | None
    checks: list[Check]

    @property
    def ready(self) -> bool:
        return all(c.passed for c in self.checks)

    @property
    def closed(self) -> list[Check]:
        return [c for c in self.checks if not c.passed]


def _plan_year(session: Session, year: int | None) -> Check:
    found = None if year is None else session.scalar(select(PlanYear).where(PlanYear.year == year))
    if found is None:
        return Check("plan_year", False, "plan_year_missing", "The plan year is not set up.")
    if found.status != "approved":
        return Check("plan_year", False, "plan_year_not_approved", "The CPO has not approved it.")
    return Check("plan_year", True, "plan_year_approved", "Approved by the CPO.")


def _scorecards(session: Session, year: int | None) -> Check:
    cards = (
        []
        if year is None
        else list(
            session.scalars(
                select(Scorecard).where(
                    Scorecard.plan_year == year, Scorecard.status == "published"
                )
            )
        )
    )
    if not any(c.type == "JW" for c in cards):
        return Check(
            "scorecards", False, "jazzworld_scorecard_missing", "No published JazzWorld scorecard."
        )
    open_cards = [c for c in cards if c.locked_at is None]
    if open_cards:
        count = len(open_cards)
        return Check(
            "scorecards",
            False,
            "scorecards_not_locked",
            f"{count} published scorecard{'s are' if count != 1 else ' is'} not locked yet.",
        )
    return Check("scorecards", True, "scorecards_locked", "Every published scorecard is locked.")


def _ratings(session: Session, year: int | None) -> Check:
    locked = (
        year is not None
        and session.scalar(
            select(RatingYearStep.id).where(
                RatingYearStep.plan_year == year, RatingYearStep.step == "locked"
            )
        )
        is not None
    )
    if not locked:
        return Check("ratings", False, "ratings_not_locked", "The CPO has not locked the ratings.")
    return Check("ratings", True, "ratings_locked", "Locked by the CPO.")


def check(session: Session, year: int | None) -> Gate:
    return Gate(
        year, [_plan_year(session, year), _scorecards(session, year), _ratings(session, year)]
    )
