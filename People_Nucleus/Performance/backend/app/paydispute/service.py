"""Pay disputes (plan R3-5B, second half; F70; plain BRD section 13; owner's
answers A-282, A-283, A-288 to A-291).

- A person disputes one element of their released pay letters (the bonus,
  the merit increase or the promotion increase) within
  `pay_dispute_working_days` working days of the year's pay release date
  (A-290), with a reason; one dispute per element and year. Only a letter
  that shows to them can be disputed.
- Rewards checks the calculation's inputs against the record and writes what
  it found (A-282). Only then does the HRBP covering the person (the CPO where
  no HRBP covers the unit) decide with them: the figure stands, or it is
  recalculated, with a reason (A-291).
- The person may take the decision to the CPO within the same number of
  working days; the CPO's decision is final (A-282).
- While a dispute is open (`is_open`) only that element's line is kept out of
  the payroll file, and the CPO cannot close the plan year (A-283). The
  letter stays visible. A "recalculated" decision keeps the dispute open until
  the element's own correction settles it (A-288; `corrections`).

Moves go through PAY_DISPUTE_MACHINE (who, when, why, audited).
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime, time

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.paydispute.models import PAY_DISPUTE_ELEMENTS, PAY_DISPUTE_OUTCOMES, PayDispute
from app.platform import notifications, runtime_settings, workflow
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import (
    KIND_PAY_DISPUTE,
    KIND_PAY_DISPUTE_ESCALATION,
    AccessMapPolicy,
)
from app.platform.problems import FieldError, ProblemError
from app.platform.workflow import PAY_DISPUTE_MACHINE
from app.platform.working_days import PAKISTAN, add_working_days_now

ELEMENT_WORDS = {
    "bonus": "bonus",
    "merit": "merit increase",
    "promotion": "promotion increase",
}
OUTCOME_WORDS = {
    "stands": "the figure stands",
    "recalculated": "the figure is recalculated",
}


def today() -> date:
    return datetime.now(PAKISTAN).date()


def resource(kind: str, person_ref: str) -> Resource:
    return Resource(DataClass.PAY, subject_person_ref=person_ref, unit_ref=None, kind=kind)


def may(policy: AccessMapPolicy, actor: Actor, action: Action, kind: str, person_ref: str) -> bool:
    return policy.check(actor, action, resource(kind, person_ref)).allowed


def days(session: Session) -> int:
    return int(runtime_settings.get(session, "pay_dispute_working_days"))


def _deadline_after(session: Session, day: date) -> date:
    """The last of the working days counted from the day after `day`."""
    start = datetime.combine(day, time(12), PAKISTAN)
    return add_working_days_now(session, start, days(session)).astimezone(PAKISTAN).date()


def dispute_by(session: Session, year: int) -> date | None:
    """The last day a released pay letter of the year may be disputed."""
    from app.pay import release

    found = release.dates(session, year).pay
    return None if found is None else _deadline_after(session, found.release_on)


def escalate_by(session: Session, dispute: PayDispute) -> date | None:
    if dispute.decided_at is None:
        return None
    return _deadline_after(session, dispute.decided_at.astimezone(PAKISTAN).date())


def final_outcome(session: Session, dispute: PayDispute) -> str | None:
    """The outcome that stands: the CPO's, or the HRBP's once the days to
    escalate have passed. None while it may still change."""
    if dispute.status == "closed":
        return dispute.final_outcome
    if dispute.status == "decided":
        deadline = escalate_by(session, dispute)
        if deadline is not None and today() > deadline:
            return dispute.outcome
    return None


def dispute_is_open(session: Session, dispute: PayDispute) -> bool:
    """Raised, checked, escalated, decided with days left to escalate, or
    recalculated and not yet corrected (A-283, A-288)."""
    if dispute.status in ("raised", "checked", "escalated"):
        return True
    outcome = final_outcome(session, dispute)
    if outcome is None:
        return True  # decided, and the person may still escalate
    # A recalculated figure waits for its element's correction (A-288).
    return outcome == "recalculated" and dispute.settled_at is None


def of(session: Session, year: int, person_ref: str, element: str) -> PayDispute | None:
    return session.scalar(
        select(PayDispute).where(
            PayDispute.plan_year == year,
            PayDispute.person_ref == person_ref,
            PayDispute.element == element,
        )
    )


def of_person(session: Session, year: int, person_ref: str) -> list[PayDispute]:
    return list(
        session.scalars(
            select(PayDispute)
            .where(PayDispute.plan_year == year, PayDispute.person_ref == person_ref)
            .order_by(PayDispute.raised_at)
        )
    )


def is_open(session: Session, year: int, person_ref: str, element: str) -> bool:
    """Whether a dispute keeps the person's line of the element out of the
    payroll file (A-283)."""
    found = of(session, year, person_ref, element)
    return found is not None and dispute_is_open(session, found)


def open_count(session: Session, year: int) -> int:
    """Open disputes of the year: while any is open the year is not closed."""
    rows = session.scalars(select(PayDispute).where(PayDispute.plan_year == year))
    return sum(1 for d in rows if dispute_is_open(session, d))


# ---- what a person may dispute --------------------------------------------------------


@dataclass(frozen=True)
class Disputable:
    element: str
    calculation_id: str | None


def disputable(session: Session, year: int, person_ref: str) -> list[Disputable]:
    """The elements of the person's letters that show to them now (A-283: a
    pay dispute keeps no letter back, so this asks the letters directly)."""
    from app.bonus import letters as bonus_letters
    from app.reward.models import Calculation
    from app.salary_review import letters as salary_letters

    found: list[Disputable] = []
    bonus = bonus_letters.shown_to_them(session, year, person_ref)
    if bonus is not None:
        calc = bonus.result.calculation_id
        found.append(Disputable("bonus", str(calc) if calc else None))
    salary = salary_letters.shown_to_them(session, year, person_ref)
    if salary is not None:
        calc_id = salary.calculation_id
        found.append(Disputable("merit", str(calc_id)))
        calc = session.get(Calculation, calc_id)
        if calc is not None and int(calc.output.get("promotion_minor") or 0) > 0:
            found.append(Disputable("promotion", str(calc_id)))
    return found


def may_raise_until(session: Session, year: int, person_ref: str) -> date | None:
    """The deadline, while it has not passed and something can be disputed."""
    deadline = dispute_by(session, year)
    if deadline is None or today() > deadline:
        return None
    return deadline


def has_something_to_see(policy: AccessMapPolicy, actor: Actor, year: int) -> bool:
    """The Disputes tab: Rewards, the CPO and HRBPs handle disputes; anyone
    else who has one, or a released letter they may still dispute."""
    if actor.roles & {Role.REWARDS, Role.CPO, Role.HRBP}:
        return True
    session = policy.session
    me = actor.person_ref
    if of_person(session, year, me):
        return True
    return may_raise_until(session, year, me) is not None and bool(disputable(session, year, me))


# ---- notices --------------------------------------------------------------------------


def _hrbps(policy: AccessMapPolicy, person_ref: str) -> list[str]:
    """Who decides: the HRBPs covering the person's unit, else the CPO."""
    entry = policy.entry(person_ref)
    unit = entry.unit_ref if entry else None
    found = [
        ref
        for ref in policy.people_with_role(Role.HRBP)
        if unit in policy.units_covered_as(ref, Role.HRBP)
    ]
    return found or policy.people_with_role(Role.CPO)


def _name(ref: str | None) -> str:
    from app.platform.people_source import get_people_directory

    person = get_people_directory().get(ref) if ref else None
    return person.display_name if person else (ref or "")


def _tell(
    session: Session,
    people: list[str],
    *,
    kind: str,
    title: str,
    body: str,
    dispute: PayDispute,
) -> None:
    year, person_ref = dispute.plan_year, dispute.person_ref
    for ref in dict.fromkeys(p for p in people if p):
        link = (
            f"/pay?tab=disputes&year={year}"
            if ref == person_ref
            else f"/pay?tab=disputes&year={year}&person={person_ref}"
        )
        notifications.notify(
            session,
            recipient=ref,
            kind=kind,  # type: ignore[arg-type]
            title=title,
            body=body,
            link_path=link,
            subject_type="pay_dispute",
            subject_id=str(dispute.id),
        )


def _invalid(field: str, code: str, message: str) -> ProblemError:
    return ProblemError(
        422,
        code,
        "Some answers need changing.",
        [FieldError(field=field, code=code, message=message)],
    )


def _text(value: str | None, field: str = "reason") -> str:
    text = (value or "").strip()
    if not text:
        raise _invalid(field, "reason_required", "Required.")
    return text


def _move(
    policy: AccessMapPolicy,
    actor: Actor,
    dispute: PayDispute,
    *,
    name: str,
    kind: str,
    reason: str,
) -> str:
    return workflow.apply(
        policy.session,
        policy,
        PAY_DISPUTE_MACHINE,
        subject_id=dispute.id,
        state=dispute.status if name != "raise" else None,
        name=name,
        actor=actor,
        resource=resource(kind, dispute.person_ref),
        reason=reason,
    )


# ---- raising and escalating (the person) ----------------------------------------------


def raise_dispute(
    policy: AccessMapPolicy, actor: Actor, *, year: int, element: str, reason: str
) -> PayDispute:
    session = policy.session
    me = actor.person_ref
    if not may(policy, actor, Action.CREATE, KIND_PAY_DISPUTE, me):
        raise ProblemError(404, "not_found")
    if element not in PAY_DISPUTE_ELEMENTS:
        raise _invalid("element", "element_unknown", "Choose the bonus, merit or promotion.")
    if element not in {d.element for d in disputable(session, year, me)}:
        raise ProblemError(
            409, "no_letter", f"You have no released {ELEMENT_WORDS[element]} letter to dispute."
        )
    if of(session, year, me, element) is not None:
        raise ProblemError(
            409, "disputed_already", f"You have disputed this {ELEMENT_WORDS[element]} already."
        )
    if may_raise_until(session, year, me) is None:
        raise ProblemError(
            409,
            "dispute_too_late",
            f"A pay letter may be disputed within {days(session)} working days of its release.",
        )
    text = _text(reason)
    dispute = PayDispute(
        plan_year=year, person_ref=me, element=element, status="raised", reason=text
    )
    session.add(dispute)
    session.flush()
    _move(policy, actor, dispute, name="raise", kind=KIND_PAY_DISPUTE, reason=text)
    _tell(
        session,
        [*policy.people_with_role(Role.REWARDS), *_hrbps(policy, me)],
        kind="pay_dispute_raised",
        title=f"{_name(me)} disputes their {year} {ELEMENT_WORDS[element]}",
        body="Rewards checks the calculation's inputs first; then the HRBP decides. "
        "That line stays out of the payroll file until the dispute ends.",
        dispute=dispute,
    )
    return dispute


def escalate(
    policy: AccessMapPolicy, actor: Actor, *, year: int, element: str, reason: str
) -> PayDispute:
    session = policy.session
    me = actor.person_ref
    dispute = of(session, year, me, element)
    if dispute is None or not may(policy, actor, Action.CREATE, KIND_PAY_DISPUTE_ESCALATION, me):
        raise ProblemError(404, "not_found")
    if dispute.status != "decided":
        raise ProblemError(409, "invalid_transition", "Only a decided dispute is taken to the CPO.")
    deadline = escalate_by(session, dispute)
    if deadline is None or today() > deadline:
        raise ProblemError(
            409,
            "escalation_too_late",
            f"A decision may be taken to the CPO within {days(session)} working days.",
        )
    text = _text(reason)
    dispute.status = _move(
        policy, actor, dispute, name="escalate", kind=KIND_PAY_DISPUTE_ESCALATION, reason=text
    )
    dispute.escalation_reason = text
    dispute.escalated_at = datetime.now(UTC)
    session.flush()
    _tell(
        session,
        policy.people_with_role(Role.CPO),
        kind="pay_dispute_escalated",
        title=f"{_name(me)} takes their {year} {ELEMENT_WORDS[element]} dispute to you",
        body="Your decision on it is final.",
        dispute=dispute,
    )
    return dispute


# ---- the check (Rewards), the decision (the HRBP), the final decision (the CPO) --------


def _case(
    policy: AccessMapPolicy, actor: Actor, year: int, person_ref: str, element: str
) -> PayDispute:
    dispute = of(policy.session, year, person_ref, element)
    if dispute is None or not may(policy, actor, Action.READ, KIND_PAY_DISPUTE, person_ref):
        raise ProblemError(404, "not_found")
    return dispute


def check(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    element: str,
    note: str,
) -> PayDispute:
    """Rewards writes what it found when it checked the inputs (A-282)."""
    session = policy.session
    dispute = _case(policy, actor, year, person_ref, element)
    if not may(policy, actor, Action.EDIT, KIND_PAY_DISPUTE, person_ref):
        raise ProblemError(403, "forbidden", "Rewards checks the calculation's inputs.")
    if dispute.status != "raised":
        raise ProblemError(409, "invalid_transition", "This dispute is checked already.")
    text = _text(note, "note")
    dispute.status = _move(policy, actor, dispute, name="check", kind=KIND_PAY_DISPUTE, reason=text)
    dispute.checked_by = actor.person_ref
    dispute.check_note = text
    dispute.checked_at = datetime.now(UTC)
    session.flush()
    _tell(
        session,
        _hrbps(policy, person_ref),
        kind="pay_dispute_checked",
        title=f"Rewards has checked {_name(person_ref)}'s {year} {ELEMENT_WORDS[element]}",
        body="Decide with them whether the figure stands or is recalculated.",
        dispute=dispute,
    )
    return dispute


def _outcome(outcome: str) -> str:
    if outcome not in PAY_DISPUTE_OUTCOMES:
        raise _invalid(
            "outcome", "outcome_unknown", "Choose whether the figure stands or is recalculated."
        )
    return outcome


def _tell_rewards_to_correct(
    policy: AccessMapPolicy, dispute: PayDispute, outcome: str, people: list[str]
) -> list[str]:
    """A recalculated figure is Rewards' to correct (A-288)."""
    if outcome == "recalculated":
        return [*people, *policy.people_with_role(Role.REWARDS)]
    return people


def decide(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    element: str,
    outcome: str,
    reason: str,
) -> PayDispute:
    """The HRBP covering the person decides with them, after Rewards' check (A-291)."""
    session = policy.session
    dispute = _case(policy, actor, year, person_ref, element)
    if not may(policy, actor, Action.APPROVE, KIND_PAY_DISPUTE, person_ref):
        raise ProblemError(403, "forbidden", "The HRBP covering the person decides.")
    if dispute.status == "raised":
        raise ProblemError(409, "not_checked", "Rewards checks the inputs before the decision.")
    if dispute.status != "checked":
        raise ProblemError(409, "invalid_transition", "This dispute is decided already.")
    chosen = _outcome(outcome)
    text = _text(reason)
    dispute.status = _move(
        policy, actor, dispute, name="decide", kind=KIND_PAY_DISPUTE, reason=text
    )
    dispute.decided_by = actor.person_ref
    dispute.outcome = chosen
    dispute.decision_reason = text
    dispute.decided_at = datetime.now(UTC)
    session.flush()
    _tell(
        session,
        _tell_rewards_to_correct(policy, dispute, chosen, [person_ref]),
        kind="pay_dispute_decided",
        title=f"{year} {ELEMENT_WORDS[element]} dispute decided: {OUTCOME_WORDS[chosen]}",
        body=f"The person may take it to the CPO within {days(session)} working days.",
        dispute=dispute,
    )
    return dispute


def decide_escalation(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    element: str,
    outcome: str,
    reason: str,
) -> PayDispute:
    """The CPO's final decision (A-282)."""
    session = policy.session
    dispute = _case(policy, actor, year, person_ref, element)
    if not may(policy, actor, Action.APPROVE, KIND_PAY_DISPUTE_ESCALATION, person_ref):
        raise ProblemError(403, "forbidden", "The CPO decides an escalation.")
    if dispute.status != "escalated":
        raise ProblemError(409, "invalid_transition", "This dispute is not waiting for the CPO.")
    chosen = _outcome(outcome)
    text = _text(reason)
    dispute.status = _move(
        policy,
        actor,
        dispute,
        name="decide_escalation",
        kind=KIND_PAY_DISPUTE_ESCALATION,
        reason=text,
    )
    dispute.final_by = actor.person_ref
    dispute.final_outcome = chosen
    dispute.final_reason = text
    dispute.final_at = datetime.now(UTC)
    session.flush()
    _tell(
        session,
        _tell_rewards_to_correct(policy, dispute, chosen, [person_ref, dispute.decided_by or ""]),
        kind="pay_dispute_closed",
        title=f"{year} {ELEMENT_WORDS[element]} dispute closed by the CPO: {OUTCOME_WORDS[chosen]}",
        body="The CPO's decision is final.",
        dispute=dispute,
    )
    return dispute


# ---- the lists --------------------------------------------------------------------------


def visible(policy: AccessMapPolicy, actor: Actor, year: int) -> list[PayDispute]:
    """Disputes of the year the actor may read, other than their own, newest first."""
    rows = policy.session.scalars(
        select(PayDispute).where(PayDispute.plan_year == year).order_by(PayDispute.raised_at.desc())
    )
    return [
        d
        for d in rows
        if d.person_ref != actor.person_ref
        and may(policy, actor, Action.READ, KIND_PAY_DISPUTE, d.person_ref)
    ]
