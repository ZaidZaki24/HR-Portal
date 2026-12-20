"""Pay access and holds on the made-up organisation, for trying plan R3-1B
locally (`python -m app.platform.stand_in try-pay PLAN_YEAR`). Development
only; the salaries are the stand-in's made-up ones (A-175).

It sets up, through the same services as the screens:
- the plan year, if it is not there yet, started by Rewards' made-up head
  (P032), with no rules (use `load-plan-year` first for the 2025 rules);
- the salary-review window, open from yesterday for 30 days, set by the CPO
  (P002), so line managers see their line's pay;
- the plan year's ratings and pay release dates, today, set by the CPO, so
  each person sees their own;
- an open pay hold on Saad Ahmed's (P016) bonus, raised by Compliance
  (Tahir Butt, P050), unless one is open already.
Run again, it moves the window and the dates to today again and leaves an
open hold as it is.
"""

from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.pay import holds, release
from app.pay.models import PayHold
from app.platform import runtime_settings
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.reward import plan_years

REWARDS_HEAD, CPO, COMPLIANCE, HELD = "P032", "P002", "P050", "P016"
WHY = "Trying plan R3-1B on the made-up organisation (development only)."


@dataclass(frozen=True)
class Tried:
    window: str
    released_on: str
    hold_raised: bool


def load(session: Session, year: int) -> Tried:
    policy = AccessMapPolicy(session)

    def actor(ref: str) -> Actor:
        return Actor(ref, policy.roles_of(ref))

    if plan_years.find(session, year) is None:
        plan_years.create(policy, actor(REWARDS_HEAD), year)
    today = release.today()
    opens, closes = today - timedelta(days=1), today + timedelta(days=30)
    runtime_settings.change(
        session,
        key="salary_review_window",
        value={"opens": opens.isoformat(), "closes": closes.isoformat()},
        scope_ref=None,
        reason=WHY,
        changed_by=CPO,
    )
    for kind in ("ratings", "pay"):
        release.set_date(policy, actor(CPO), year=year, kind=kind, release_on=today, reason=WHY)
    open_hold = session.scalar(
        select(PayHold.id).where(PayHold.person_ref == HELD, PayHold.status == "raised")
    )
    if open_hold is None:
        holds.raise_hold(
            policy,
            actor(COMPLIANCE),
            person_ref=HELD,
            hold_type="compliance",
            applies_to="bonus",
            case_reference="TRY-R3-1B",
            reason=WHY,
        )
    return Tried(f"{opens:%d %b %Y} to {closes:%d %b %Y}", f"{today:%d %b %Y}", open_hold is None)
