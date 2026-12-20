"""The CPO's release dates and the salary-review window (plan R3-1B; plain
BRD section 12: "Ratings and pay are hidden from employees until the release
date the CPO sets"; A-178, A-179).

- Two dates per plan year, ratings and pay; they may be the same (U-02 open).
  The CPO sets them on the plan year's page, with a reason, at any time:
  a date is not a pay rule, so an approved year's freeze does not cover it.
  Each change is a new row; the newest of each kind is in force.
- Before a year's date the person sees none of that year's own rating or
  pay. Their current pay record (salary, FTE, segments) shows to them once
  any plan year's pay date has passed.
- The salary-review window is the run-time setting `salary_review_window`:
  while it is open, line managers and skip-levels see their Line's pay.

Everyone signed in reads the dates and the window, as settings are.
"""

from dataclasses import dataclass
from datetime import date, datetime

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session

from app.pay.models import RELEASE_KINDS, PayReleaseDate
from app.platform import audit, runtime_settings
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_RELEASE_DATES, AccessMapPolicy
from app.platform.problems import FieldError, ProblemError
from app.platform.working_days import PAKISTAN
from app.reward.models import PlanYear

REASON_MAX = 1000


def today() -> date:
    return datetime.now(PAKISTAN).date()


def resource() -> Resource:
    return Resource(DataClass.PAY, subject_person_ref=None, unit_ref=None, kind=KIND_RELEASE_DATES)


# ---- reading ----------------------------------------------------------------------------


def _newest(session: Session, kind: str, plan_year: int | None) -> list[PayReleaseDate]:
    """The date in force of this kind, per plan year (or for one)."""
    stmt = (
        select(PayReleaseDate)
        .join(PlanYear, PlanYear.id == PayReleaseDate.plan_year_id)
        .where(PayReleaseDate.kind == kind)
        .order_by(PayReleaseDate.plan_year_id, PayReleaseDate.set_at.desc())
        .ext(distinct_on(PayReleaseDate.plan_year_id))
    )
    if plan_year is not None:
        stmt = stmt.where(PlanYear.year == plan_year)
    return list(session.scalars(stmt))


def released(session: Session, kind: str, plan_year: int | None, on: date | None = None) -> bool:
    """Whether the release date of `kind` has passed for the plan year; with
    None, for any plan year (A-179). Unset means not released."""
    on = on or today()
    return any(row.release_on <= on for row in _newest(session, kind, plan_year))


def review_window_open(session: Session, on: date | None = None) -> bool:
    window = runtime_settings.get(session, "salary_review_window")
    on = on or today()
    return window is not None and window.opens <= on <= window.closes


@dataclass(frozen=True)
class ReleaseDates:
    plan_year: int
    ratings: PayReleaseDate | None
    pay: PayReleaseDate | None
    history: list[PayReleaseDate]  # every change, newest first


def plan_year_row(session: Session, year: int) -> PlanYear:
    found = session.scalar(select(PlanYear).where(PlanYear.year == year))
    if found is None:
        raise ProblemError(404, "not_found", f"Plan year {year} is not set up.")
    return found


def dates(session: Session, year: int) -> ReleaseDates:
    found = plan_year_row(session, year)
    history = list(
        session.scalars(
            select(PayReleaseDate)
            .where(PayReleaseDate.plan_year_id == found.id)
            .order_by(PayReleaseDate.set_at.desc())
        )
    )
    in_force = {kind: next((r for r in history if r.kind == kind), None) for kind in RELEASE_KINDS}
    return ReleaseDates(year, in_force["ratings"], in_force["pay"], history)


def may_set(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, resource()).allowed


# ---- changing ---------------------------------------------------------------------------


def set_date(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    kind: str,
    release_on: date,
    reason: str,
) -> PayReleaseDate:
    """The CPO sets (or moves) a plan year's ratings or pay release date."""
    if not may_set(policy, actor):
        raise ProblemError(403, "forbidden", "Only the CPO sets the release dates.")
    if kind not in RELEASE_KINDS:
        raise ProblemError(
            422,
            "kind_unknown",
            "Some answers need changing.",
            [FieldError(field="kind", code="kind_unknown", message="Choose ratings or pay.")],
        )
    reason = reason.strip()
    if not reason:
        raise ProblemError(
            422,
            "reason_required",
            "Some answers need changing.",
            [FieldError(field="reason", code="reason_required", message="Required.")],
        )
    found = plan_year_row(policy.session, year)
    row = PayReleaseDate(
        plan_year_id=found.id,
        kind=kind,
        release_on=release_on,
        reason=reason,
        set_by=actor.person_ref,
    )
    policy.session.add(row)
    policy.session.flush()
    audit.record(
        policy.session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="pay_release_date",
        subject_id=str(row.id),
        reason=reason,
        detail={"plan_year": year, "kind": kind, "release_on": release_on.isoformat()},
    )
    if kind == "ratings":
        # A date already passed releases locked ratings now (A-196).
        from app.ratings import release_notices

        release_notices.send(policy.session)
    if kind == "pay":
        # A date already passed shows the approved bonus letters now (A-248),
        # and the signed-off salary letters (A-258).
        from app.bonus import letters
        from app.salary_review import letters as salary_letters

        letters.send(policy.session)
        salary_letters.send(policy.session)
    return row
