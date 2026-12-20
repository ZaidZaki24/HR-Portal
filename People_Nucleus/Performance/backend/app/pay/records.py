"""People's pay records, as section 12 lets each person see them (plan R3-1B;
owner's answers A-175 to A-180, A-186).

- The record (monthly base salary, currency, FTE, segments, unpaid leave) is
  read from the people source through `PeopleDirectory.pay_record`, never
  stored here (A-175).
- Who sees whose: `AccessMapPolicy`'s P4 rules, never filtered anywhere else.
- Every look by anyone other than the person is written to the audit log:
  who, whose, when and why, where "why" is the rule that allowed it and the
  screen or channel it was for (A-180). Once per person and page per request;
  a look under break-glass is logged against the grant instead (A-22).
- Totals (counts and sums by unit and currency) never name anyone (A-186).

Screens, exports and the voice assistant all read through this module.
"""

from collections import defaultdict
from dataclasses import dataclass

from app.platform import audit
from app.platform.access import Action, Actor, DataClass, Decision, Resource
from app.platform.access_policy import (
    COMMIT_READS,
    KIND_PAY_RECORD,
    KIND_PAY_TOTALS,
    AccessMapPolicy,
)
from app.platform.people import PayRecord, Person
from app.platform.people_source import get_people_directory
from app.platform.problems import ProblemError

# Session key: the (viewer, person, page) looks this request has already logged.
_LOGGED = "pay_reads_logged"

# The access rule behind a look, in words for the audit log's "why" (A-180).
RULE_WORDS = {
    "pay_all": "Section 12: sees everyone's pay",
    "pay_hrbp_unit": "HRBP of the person's unit",
    "pay_unit_cxo_unit": "Unit CXO of the person's unit",
    "pay_line_review_window": "In their line, during the salary-review window",
    "pay_people_committee_named_elt": "People Committee: ELT named",
    "pay_own_after_release": "Their own, after release",
}


def resource(person_ref: str, plan_year: int | None = None) -> Resource:
    return Resource(
        DataClass.PAY,
        subject_person_ref=person_ref,
        unit_ref=None,
        kind=KIND_PAY_RECORD,
        plan_year=plan_year,
    )


def decision(
    policy: AccessMapPolicy, actor: Actor, person_ref: str, plan_year: int | None = None
) -> Decision:
    """With a plan year (a year's bonus or increment), the person sees their
    own only after that year's pay release date; without, the current record
    after any year's (A-179)."""
    return policy.check(actor, Action.READ, resource(person_ref, plan_year))


def log_read(
    policy: AccessMapPolicy, actor: Actor, person_ref: str, allowed: Decision, page: str
) -> None:
    """Section 12: every look at someone else's salary, logged with why."""
    if person_ref == actor.person_ref or allowed.via_break_glass:
        return
    session = policy.session
    logged: set[tuple[str, str, str]] = session.info.setdefault(_LOGGED, set())
    look = (actor.person_ref, person_ref, page)
    if look in logged:
        return
    logged.add(look)
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="read",
        subject_type="pay_record",
        subject_id=person_ref,
        reason=RULE_WORDS.get(allowed.reason, allowed.reason),
        detail={"rule": allowed.reason, "page": page},
    )
    session.info[COMMIT_READS] = True


@dataclass(frozen=True)
class PayRow:
    person: Person
    record: PayRecord
    rule: str  # the access rule that allowed it


def people(policy: AccessMapPolicy, actor: Actor, page: str, *, log: bool = True) -> list[PayRow]:
    """Everyone whose pay record the actor may see, by name. Break-glass
    never adds anyone to a list (A-19)."""
    directory = get_people_directory()
    seen = policy.visible(actor, DataClass.PAY)
    rows: list[PayRow] = []
    for ref in sorted(policy.people_in(seen)):
        person = directory.get(ref)
        record = directory.pay_record(ref)
        if person is None or record is None:
            continue
        allowed = decision(policy, actor, ref)
        if not allowed.allowed:
            continue
        if log:
            log_read(policy, actor, ref, allowed, page)
        rows.append(PayRow(person, record, allowed.reason))
    return sorted(rows, key=lambda r: r.person.display_name.casefold())


def one(policy: AccessMapPolicy, actor: Actor, person_ref: str, page: str) -> PayRow:
    """One person's record; 404 when it may not be seen or there is none."""
    directory = get_people_directory()
    person = directory.get(person_ref)
    if person is None:
        raise ProblemError(404, "not_found")
    allowed = decision(policy, actor, person_ref)
    if not allowed.allowed:
        raise ProblemError(404, "not_found")
    record = directory.pay_record(person_ref)
    if record is None:
        raise ProblemError(404, "not_found", "There is no pay record for this person.")
    log_read(policy, actor, person_ref, allowed, page)
    return PayRow(person, record, allowed.reason)


@dataclass(frozen=True)
class Total:
    unit_ref: str
    currency: str
    people: int
    monthly_base: int  # sum, in minor units


def may_total(policy: AccessMapPolicy, actor: Actor, unit_ref: str | None) -> bool:
    found = Resource(
        DataClass.PAY, subject_person_ref=None, unit_ref=unit_ref, kind=KIND_PAY_TOTALS
    )
    return policy.check(actor, Action.READ, found).allowed


def totals(policy: AccessMapPolicy, actor: Actor) -> list[Total]:
    """Counts and sums of monthly base salary by unit and currency, for the
    units the actor may total (A-186): every unit for the all-seeing roles
    and the People Committee, their own units for HRBPs and unit CXOs."""
    directory = get_people_directory()
    everyone = may_total(policy, actor, None)
    sums: dict[tuple[str, str], list[int]] = defaultdict(lambda: [0, 0])
    for person in directory.all():
        if not (everyone or may_total(policy, actor, person.unit_ref)):
            continue
        record = directory.pay_record(person.ref)
        if record is None:
            continue
        found = sums[(person.unit_ref, record.currency)]
        found[0] += 1
        found[1] += record.monthly_base
    return [
        Total(unit, currency, count, amount)
        for (unit, currency), (count, amount) in sorted(sums.items())
    ]
