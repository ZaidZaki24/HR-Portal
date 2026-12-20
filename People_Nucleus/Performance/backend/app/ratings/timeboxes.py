"""The stages' time-boxes (plan R3-2D slice 3; owner's answer A-319; the
Calibration Authority Matrix, section 4 and P10).

- Each stage has a number of working days, a run-time setting each:
  S1 5, S2 3, S3 3, S4 2, S5 1, S8 15 (the matrix's placeholders until O6).
- A clock starts when its scope is ready: S1 per manager when the rating
  window opens (or a rating goes back to them); S2 per head of department
  when the department's last proposal is in (or a rating comes back to it);
  S3 per unit when its last department is approved (or its last proposal,
  where no head of department; or a rating comes back to it); S4 when the
  last division is approved; S5 at the Group CEO's sign-off; S8 per dispute
  when it is filed. The days are counted from the day after the start, as a
  dispute's are.
- On the first working day past the deadline the owner is told, once; at two
  working days past it, once, the next level and the CPO: manager to head of
  department (the unit CXO where none); head of department to unit CXO; unit
  CXO to Group CEO; the sign-off to the CPO; the lock to the Group CEO; a
  dispute to the CPO. A time-box never blocks.
"""

import hashlib
from dataclasses import dataclass
from datetime import date, datetime, time

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform import notifications, runtime_settings
from app.platform.access import Actor, Role
from app.platform.access_policy import AccessMapPolicy
from app.platform.working_days import PAKISTAN, add_working_days_now, is_working_day
from app.ratings import cycle
from app.ratings.models import DISPUTE_OPEN, Rating, RatingDispute
from app.reward import plan_years

STAGES = ("S1", "S2", "S3", "S4", "S5", "S8")
SETTINGS = {
    "S1": "rating_stage_s1_working_days",
    "S2": "rating_stage_s2_working_days",
    "S3": "rating_stage_s3_working_days",
    "S4": "rating_stage_s4_working_days",
    "S5": "rating_stage_s5_working_days",
    "S8": "rating_stage_s8_working_days",
}
STAGE_WORDS = {
    "S1": "Proposals",
    "S2": "Department calibration",
    "S3": "Division calibration",
    "S4": "Leadership table",
    "S5": "The lock",
    "S8": "Dispute outcome",
}
ESCALATE_AFTER = 2  # working days past the deadline (the matrix, section 4)
STATES = ("on_time", "overdue", "escalated")


@dataclass(frozen=True)
class Clock:
    year: int
    stage: str
    scope: str  # a manager, a head of department, a unit, "org", or the person disputing
    owners: tuple[str, ...]
    next_level: tuple[str, ...]  # told at two working days past, with the CPO
    started_on: date
    due_on: date  # the last working day of the box
    escalate_on: date
    waiting: int  # ratings still waiting at the stage; 1 for a dispute

    def state(self, today: date) -> str:
        if today >= self.escalate_on:
            return "escalated"
        if today > self.due_on:
            return "overdue"
        return "on_time"

    @property
    def subject_id(self) -> str:
        """One clock, for its once-only notices."""
        found = f"{self.year}:{self.stage}:{self.started_on:%Y%m%d}:{self.scope}"
        return found if len(found) <= 64 else hashlib.sha256(found.encode()).hexdigest()


def days(session: Session, stage: str) -> int:
    return int(runtime_settings.get(session, SETTINGS[stage]))


def _after(session: Session, day: date, count: int) -> date:
    start = datetime.combine(day, time(12), PAKISTAN)
    return add_working_days_now(session, start, count).astimezone(PAKISTAN).date()


def _day(moment: datetime) -> date:
    return moment.astimezone(PAKISTAN).date()


def _clock(
    session: Session,
    year: int,
    stage: str,
    scope: str,
    owners: list[str],
    next_level: list[str],
    started_on: date,
    waiting: int,
) -> Clock:
    due = _after(session, started_on, days(session, stage))
    owners_found = tuple(dict.fromkeys(o for o in owners if o))
    return Clock(
        year=year,
        stage=stage,
        scope=scope,
        owners=owners_found,
        next_level=tuple(dict.fromkeys(n for n in next_level if n and n not in owners_found)),
        started_on=started_on,
        due_on=due,
        escalate_on=_after(session, due, ESCALATE_AFTER),
        waiting=waiting,
    )


def _unit_cxos(policy: AccessMapPolicy, unit: str | None) -> list[str]:
    """The unit's CXO; the CPO where no position covers it (as at S3)."""
    found = [
        ref
        for ref in policy.people_with_role(Role.UNIT_CXO)
        if unit in policy.units_covered_as(ref, Role.UNIT_CXO)
    ]
    return found or policy.people_with_role(Role.CPO)


def _proposed_at(state: cycle.PersonState) -> datetime | None:
    found = [v.changed_at for v in state.versions if v.step == "proposal"]
    return max(found) if found else None


def _back_to(state: cycle.PersonState, stage: str) -> datetime | None:
    found = [b.sent_at for b in state.send_backs if b.to_stage == stage]
    return max(found) if found else None


def _latest(*moments: datetime | None) -> datetime | None:
    found = [m for m in moments if m is not None]
    return max(found) if found else None


def stage_clocks(policy: AccessMapPolicy, year: int, today: date) -> list[Clock]:
    """S1 to S5 for a year not yet locked: the clocks of every scope still waiting."""
    session = policy.session
    if cycle.is_locked(session, year):
        return []
    board = cycle.Board(policy, year)
    rated = [st for st in board.states.values() if st.rated]
    where = {st.person_ref: board.sits(st) for st in rated}
    found: list[Clock] = []

    # S1: per manager, from the window's opening or the oldest return still waiting.
    window = runtime_settings.get(session, "rating_window")
    lines: dict[str, list[tuple[date, cycle.PersonState]]] = {}
    for st in rated:
        if where[st.person_ref] != cycle.SITS_PROPOSAL or st.entry is None:
            continue
        back = st.open_return
        if back is not None:
            start = _day(back.sent_at)
        elif window is not None:
            start = window.opens
        else:
            continue
        lines.setdefault(st.entry.manager_ref, []).append((start, st))  # type: ignore[arg-type]
    for manager, items in lines.items():
        start = min(day for day, _ in items)
        if start > today:
            continue
        first = items[0][1]
        hod = policy.hod_of(first.person_ref)
        unit = first.entry.unit_ref if first.entry else None
        if first.elt:
            above: list[str] = []
        elif hod and hod != manager:
            above = [hod]
        else:
            above = [ref for ref in _unit_cxos(policy, unit) if ref != manager]
        found.append(_clock(session, year, "S1", manager, [manager], above, start, len(items)))

    # S2: per head of department, once the department is open.
    for hod in sorted({board.hod(st.person_ref) for st in rated} - {None}):
        people = board.department(hod)  # type: ignore[arg-type]
        here = [st for st in people if where[st.person_ref] == cycle.SITS_DEPARTMENT]
        if not here or not board.department_open(hod):  # type: ignore[arg-type]
            continue
        start = _latest(*(_latest(_proposed_at(st), _back_to(st, "department")) for st in people))
        if start is None:
            continue
        head: str = hod  # type: ignore[assignment]
        entry = policy.entry(head)
        above = _unit_cxos(policy, entry.unit_ref if entry else None)
        found.append(_clock(session, year, "S2", head, [head], above, _day(start), len(here)))

    # S3: per unit, once nobody in it waits at S1 or S2.
    dept_marks = cycle.department_marks(session, year)
    units = sorted({st.entry.unit_ref for st in rated if st.entry is not None and not st.elt})
    for unit in units:
        people = board.unit(unit)
        here = [st for st in people if where[st.person_ref] == cycle.SITS_UNIT]
        if not here or not board.unit_open(unit):
            continue
        moments = []
        for st in people:
            hod = board.hod(st.person_ref)
            marked = dept_marks.get(hod, [None])[0] if hod else None
            moments.append(
                _latest(
                    marked.marked_at if marked is not None else None,
                    None if hod else _proposed_at(st),
                    _back_to(st, "unit"),
                )
            )
        start = _latest(*moments)
        if start is None:
            continue
        owners = _unit_cxos(policy, unit)
        found.append(
            _clock(
                session,
                year,
                "S3",
                unit,
                owners,
                policy.people_with_role(Role.GROUP_CEO),
                _day(start),
                len(here),
            )
        )

    # S4: once no rating waits below the leadership table.
    here = [st for st in rated if where[st.person_ref] == cycle.SITS_LEADERSHIP]
    if here and board.leadership_open():
        unit_marks = cycle.unit_marks(session, year)
        moments = []
        for st in rated:
            if st.elt:
                moments.append(_proposed_at(st))
                continue
            rows = unit_marks.get(st.entry.unit_ref) if st.entry is not None else None
            moments.append(rows[0].marked_at if rows else None)
        start = _latest(*moments)
        if start is not None:
            found.append(
                _clock(
                    session,
                    year,
                    "S4",
                    "org",
                    policy.people_with_role(Role.GROUP_CEO),
                    policy.people_with_role(Role.CPO),
                    _day(start),
                    len(here),
                )
            )

    # S5: once everyone rated is signed off.
    signed = [st for st in rated if where[st.person_ref] == cycle.SITS_SIGNED_OFF]
    marks = cycle.elt_marks(session, year)
    if signed and len(signed) == len(rated) and marks:
        found.append(
            _clock(
                session,
                year,
                "S5",
                "org",
                policy.people_with_role(Role.CPO),
                policy.people_with_role(Role.GROUP_CEO),
                _day(marks[0].marked_at),
                len(signed),
            )
        )
    return [c for c in found if c.started_on <= today]


def dispute_clocks(policy: AccessMapPolicy, year: int) -> list[Clock]:
    """S8: one per open dispute, from its filing."""
    from app.ratings import disputes

    session = policy.session
    found = []
    rows = session.execute(
        select(Rating.person_ref, RatingDispute)
        .join(Rating, Rating.id == RatingDispute.rating_id)
        .where(Rating.plan_year == year, RatingDispute.status.in_(DISPUTE_OPEN))
        .order_by(RatingDispute.raised_at)
    )
    for ref, dispute in rows:
        if dispute.panel_hrbp_person_ref:
            owners = [dispute.panel_hrbp_person_ref]
        elif disputes.decided_by_group_ceo(policy, dispute, ref):
            owners = policy.people_with_role(Role.GROUP_CEO)
        else:
            owners = policy.people_with_role(Role.CPO)  # to appoint the panel
        found.append(
            _clock(
                session,
                year,
                "S8",
                ref,
                owners,
                policy.people_with_role(Role.CPO),
                _day(dispute.raised_at),
                1,
            )
        )
    return found


def clocks(policy: AccessMapPolicy, year: int, today: date | None = None) -> list[Clock]:
    """Every running clock of the year, S1 to S5 and S8."""
    if plan_years.find(policy.session, year) is None:
        return []
    today = today or cycle.today()
    return stage_clocks(policy, year, today) + dispute_clocks(policy, year)


def visible(policy: AccessMapPolicy, actor: Actor, year: int) -> list[Clock]:
    """The clocks the actor sees: the CPO and the Group CEO every stage's;
    anyone else those they own or are the next level for. A dispute's only to
    who may read its file."""
    from app.ratings import disputes

    me = actor.person_ref
    everyone = bool(actor.roles & {Role.CPO, Role.GROUP_CEO})
    found = []
    for clock in clocks(policy, year):
        if clock.stage == "S8":
            if disputes.read_rule(policy, actor, clock.scope, year) is None or clock.scope == me:
                continue
        elif not everyone and me not in clock.owners and me not in clock.next_level:
            continue
        found.append(clock)
    return found


def _years(session: Session) -> list[int]:
    """Years with a rating, and the year the Ratings screen opens on (the one
    being rated, whose S1 runs before anyone has proposed)."""
    found = set(session.scalars(select(Rating.plan_year).distinct()))
    current = cycle.default_year(session)
    if plan_years.find(session, current) is not None:
        found.add(current)
    return sorted(found)


def send(session: Session, today: date | None = None) -> int:
    """The day's notices, each once (A-319); returns how many were sent. Only
    on a working day, so the first is on the first working day past."""
    today = today or cycle.today()
    weekend = runtime_settings.get(session, "working_week_weekend_days")
    holidays = set(runtime_settings.get(session, "holidays"))
    if not is_working_day(today, weekend, holidays):
        return 0
    policy = AccessMapPolicy(session)
    sent = 0
    for year in _years(session):
        for clock in clocks(policy, year, today):
            state = clock.state(today)
            if state == "on_time":
                continue
            words = STAGE_WORDS[clock.stage].lower()
            tab = {"S1": "people", "S8": "disputes"}.get(clock.stage, "cycle")
            link = f"/ratings?tab={tab}&year={year}"
            for ref in clock.owners:
                if notifications.already_sent(
                    session, ref, "rating_stage_overdue", "rating_stage", clock.subject_id
                ):
                    continue
                notifications.notify(
                    session,
                    recipient=ref,
                    kind="rating_stage_overdue",
                    title=f"{STAGE_WORDS[clock.stage]} ({year}) is past its time-box",
                    body=f"It was due by {clock.due_on:%d %b %Y}; {clock.waiting} still "
                    f"{'waits' if clock.waiting == 1 else 'wait'}. Nothing is blocked; at two "
                    "working days past it the next level and the CPO are told.",
                    link_path=link,
                    subject_type="rating_stage",
                    subject_id=clock.subject_id,
                )
                sent += 1
            if state != "escalated":
                continue
            told = [*clock.next_level, *policy.people_with_role(Role.CPO)]
            for ref in dict.fromkeys(told):
                if notifications.already_sent(
                    session, ref, "rating_stage_escalated", "rating_stage", clock.subject_id
                ):
                    continue
                notifications.notify(
                    session,
                    recipient=ref,
                    kind="rating_stage_escalated",
                    title=f"{STAGE_WORDS[clock.stage]} ({year}) is two working days past "
                    "its time-box",
                    body=f"The {words} was due by {clock.due_on:%d %b %Y} and "
                    f"{clock.waiting} still {'waits' if clock.waiting == 1 else 'wait'}. "
                    "Nothing is blocked.",
                    link_path=link,
                    subject_type="rating_stage",
                    subject_id=clock.subject_id,
                )
                sent += 1
    return sent
