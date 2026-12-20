"""Who is in the bonus: the eligibility snapshot (plan R3-3A; plain BRD
sections 4 and 9; Developer BRD eligibility_snapshot and 6.4 *; owner's
answers A-202 and A-204 to A-208).

Rewards takes a snapshot of a plan year. Everyone with a pay record is in
it, as eligible, not eligible or waiting, each with stable reason codes:

- The year is cut into the pay record's segments (a move or promotion starts
  a new one, section 4), each clipped to the year and to the last day of a
  leaver. A segment's days leave out unpaid leave and any quarter whose
  approved sales-commission list names the person (A-207; a quarter with no
  approved list counts as not on it).
- Each segment's tier (A-202): the Group CFO's position is CFO; a business
  unit's CXO, in that unit, is President; a grade the ELT tier lists is the
  rest of the ELT; someone reporting to a business unit's CXO, in that unit,
  is on its leadership team (ENTITY_ELT), their target from their grade;
  anyone else by grade. A grade no tier lists has no tier (A-202). The
  reporting line is today's: the people source keeps no history (X-05).
- The Group CEO is not eligible: section 9 names no tier (A-204).
- Joined after the plan year's cut-off (`sti_eligibility`, D-E): not
  eligible (A-205). Joined is the first day of the first segment.
- A leaver (the record ends) follows the leaver treatment (D-F): with the
  default, the HRBP's mark decides, good leaver pro rata or resigned
  nothing, and until then the person waits (A-206).
- The HRBP's exception brings in someone the rules leave out, or leaves out
  someone they bring in (A-208). It cannot give a tier or days that are not
  there.

No salary is kept in a snapshot (A-175): the run reads it at the time.
Each snapshot lists who changed since the one before, and tells the HRBP
covering each newly waiting leaver (the CPO where no HRBP does).
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.bonus import changes
from app.bonus.models import StiSnapshot, StiSnapshotPerson
from app.paydata import service as paydata
from app.platform import audit, notifications
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import KIND_BONUS_RUN, AccessMapPolicy
from app.platform.people import PayRecord, Person
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError, ProblemError
from app.reward import plan_years, rules

# Nothing an exception can change: no tier or no days to pay.
HARD = ("no_tier_group_ceo", "no_tier", "no_days")
# What the rules decide and an HRBP's "bring in" overrides (A-208).
SOFT = ("joined_after_cutoff", "leaver_not_paid", "resigned")
WAITING = "leaver_unmarked"


@dataclass(frozen=True)
class Facts:
    """What the rules read about one person."""

    person: Person
    record: PayRecord
    roles: frozenset[Role]
    led_units: frozenset[str]  # units the person leads as unit CXO
    manager_led_units: frozenset[str]  # units their manager leads as unit CXO
    commission_quarters: frozenset[int]
    exception: str | None  # include, exclude
    leaver_kind: str | None  # good_leaver, resigned


@dataclass
class Assessment:
    status: str
    reasons: list[str]
    fte: Decimal
    joined_on: date | None
    left_on: date | None
    segments: list[dict[str, Any]] = field(default_factory=list)


def _quarter_days(year: int, quarter: int) -> range:
    first = date(year, 3 * quarter - 2, 1)
    after = date(year + 1, 1, 1) if quarter == 4 else date(year, 3 * quarter + 1, 1)
    return range(first.toordinal(), after.toordinal())


def _tier(
    facts: Facts,
    tiers: rules.StiTiers,
    unit_ref: str,
    grade: str,
    entity_ref: str,
    kind: str | None,
) -> tuple[str | None, str | None]:
    """(tier, the tier whose target applies), A-202."""
    if Role.GROUP_CFO in facts.roles:
        return "CFO", "CFO"
    if kind == "sbu" and unit_ref in facts.led_units:
        return "PRES", "PRES"
    by_grade = tiers.tier_of_grade(grade, entity_ref)
    if by_grade == "ELT":
        return "ELT", "ELT"
    if by_grade and kind == "sbu" and unit_ref in facts.manager_led_units:
        return "ENTITY_ELT", by_grade
    return by_grade, by_grade


def assess(
    year: int,
    facts: Facts,
    eligibility: rules.StiEligibility,
    tiers: rules.StiTiers,
    unit_kind: Callable[[str], str | None],
) -> Assessment:
    """One person's place in the snapshot. Pure: everything comes in."""
    start, end = date(year, 1, 1), date(year, 12, 31)
    record = facts.record
    ordered = sorted(record.segments, key=lambda s: s.starts_on)
    joined_on = ordered[0].starts_on if ordered else None
    left_on = ordered[-1].ends_on if ordered else None
    if left_on is None:
        left_on = facts.person.active_to
    last_day = min(end, left_on) if left_on else end
    unpaid = {
        d
        for leave in record.unpaid_leave
        for d in range(leave.starts_on.toordinal(), leave.ends_on.toordinal() + 1)
    }
    commission = {d for q in facts.commission_quarters for d in _quarter_days(year, q)}
    segments: list[dict[str, Any]] = []
    for seg in ordered:
        first = max(seg.starts_on, start)
        last = min(seg.ends_on or end, last_day)
        if first > last:
            continue
        span = range(first.toordinal(), last.toordinal() + 1)
        unpaid_days = sum(1 for d in span if d in unpaid)
        commission_days = sum(1 for d in span if d in commission and d not in unpaid)
        kind = unit_kind(seg.unit_ref)
        tier, target_tier = _tier(facts, tiers, seg.unit_ref, seg.grade, seg.entity_ref, kind)
        segments.append(
            {
                "starts_on": first.isoformat(),
                "ends_on": last.isoformat(),
                "days": len(span) - unpaid_days - commission_days,
                "days_out": {"unpaid_leave": unpaid_days, "commission": commission_days},
                "entity_ref": seg.entity_ref,
                "unit_ref": seg.unit_ref,
                "unit_kind": {"sbu": "business_unit", "function": "corporate_function"}.get(
                    kind or ""
                ),
                "grade": seg.grade,
                "tier_code": tier,
                "target_tier_code": target_tier,
            }
        )
    reasons: list[str] = []
    paid = [s for s in segments if s["tier_code"] and s["days"] > 0]
    if Role.GROUP_CEO in facts.roles:
        reasons.append("no_tier_group_ceo")
    elif segments and not any(s["tier_code"] for s in segments):
        reasons.append("no_tier")
    if not paid and "no_tier_group_ceo" not in reasons and "no_tier" not in reasons:
        reasons.append("no_days")
    if joined_on is not None and joined_on > eligibility.cutoff(year):
        reasons.append("joined_after_cutoff")
    if left_on is not None:
        if eligibility.leaver_treatment == "none":
            reasons.append("leaver_not_paid")
        elif eligibility.leaver_treatment == "good_leavers_pro_rata":
            if facts.leaver_kind == "resigned":
                reasons.append("resigned")
            elif facts.leaver_kind is None:
                reasons.append(WAITING)
    if "no_days" in reasons and any(s["days_out"]["commission"] for s in segments):
        reasons.append("on_commission")
    status = _status(reasons, facts.exception)
    if facts.exception == "exclude":
        reasons.append("excluded_by_hrbp")
    elif facts.exception == "include" and status == "eligible" and _overridden(reasons):
        reasons.append("included_by_hrbp")
    return Assessment(status, reasons, record.fte, joined_on, left_on, segments)


def _overridden(reasons: list[str]) -> bool:
    return any(r in SOFT or r == WAITING for r in reasons)


def _status(reasons: list[str], exception: str | None) -> str:
    if exception == "exclude" or any(r in HARD for r in reasons):
        return "not_eligible"
    if exception == "include":
        return "eligible"
    if any(r in SOFT for r in reasons):
        return "not_eligible"
    if WAITING in reasons:
        return "waiting"
    return "eligible"


# ---- the snapshot ------------------------------------------------------------------


def run_resource() -> Resource:
    return Resource(DataClass.PAY, subject_person_ref=None, unit_ref=None, kind=KIND_BONUS_RUN)


def may_run(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, run_resource()).allowed


def may_read_runs(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, run_resource()).allowed


def refuse(policy: AccessMapPolicy, actor: Actor, message: str) -> ProblemError:
    """403 for someone who reads the runs; 404 for anyone else."""
    if may_read_runs(policy, actor):
        return ProblemError(403, "forbidden", message)
    return ProblemError(404, "not_found")


def year_rules(session: Session, year: int) -> tuple[dict[str, int], dict[str, Any]]:
    """The versions in force of the kinds the bonus reads, and the rules."""
    if plan_years.find(session, year) is None:
        raise ProblemError(404, "not_found")
    in_force = plan_years.rules_in_force(session, year)
    needed = ("rating_scale", "sti_tiers", "sti_mix", "sti_eligibility", "rounding")
    missing = [k for k in needed if k not in in_force]
    if missing:
        raise ProblemError(
            409,
            "bonus_rules_missing",
            "The plan year does not have every bonus rule yet.",
            [
                FieldError(field=k, code="rule_missing", message=plan_years.KIND_LABELS[k])
                for k in missing
            ],
        )
    versions = {k: in_force[k].version_no for k in needed}
    loaded = {k: rules.SCHEMAS[k].model_validate(in_force[k].content) for k in needed}
    return versions, loaded


def newest(session: Session, year: int) -> StiSnapshot | None:
    return session.scalar(
        select(StiSnapshot)
        .where(StiSnapshot.plan_year == year)
        .order_by(StiSnapshot.snapshot_no.desc())
        .limit(1)
    )


def people_of(session: Session, snapshot: StiSnapshot) -> dict[str, StiSnapshotPerson]:
    rows = session.scalars(
        select(StiSnapshotPerson).where(StiSnapshotPerson.snapshot_id == snapshot.id)
    )
    return {row.person_ref: row for row in rows}


def _facts(
    policy: AccessMapPolicy, year: int, person: Person, record: PayRecord, quarters: dict
) -> Facts:
    session = policy.session
    manager = policy.manager_of(person.ref)
    return Facts(
        person=person,
        record=record,
        roles=policy.roles_of(person.ref),
        led_units=frozenset(policy.units_covered_as(person.ref, Role.UNIT_CXO)),
        manager_led_units=frozenset(
            policy.units_covered_as(manager, Role.UNIT_CXO) if manager else ()
        ),
        commission_quarters=frozenset(q for q, refs in quarters.items() if person.ref in refs),
        exception=changes.exception_effect(session, year, person.ref),
        leaver_kind=changes.leaver_kind(session, year, person.ref),
    )


def _commission(session: Session, year: int) -> dict[int, set[str]]:
    found: dict[int, set[str]] = {}
    for quarter in (1, 2, 3, 4):
        upload = paydata.commission_in_force(session, year, quarter)
        found[quarter] = (
            {m.person_ref for m in paydata.members(session, upload)} if upload else set()
        )
    return found


def take(policy: AccessMapPolicy, actor: Actor, *, year: int) -> StiSnapshot:
    """Rewards' snapshot of the year (A-201)."""
    session = policy.session
    if not may_run(policy, actor):
        raise refuse(policy, actor, "Rewards takes the eligibility snapshot.")
    versions, loaded = year_rules(session, year)
    directory = get_people_directory()
    quarters = _commission(session, year)
    before = newest(session, year)
    was = people_of(session, before) if before else {}
    found: list[tuple[str, Assessment]] = []
    facts_of: dict[str, Facts] = {}
    for person in directory.all():
        record = directory.pay_record(person.ref)
        if record is None:
            continue
        facts = facts_of[person.ref] = _facts(policy, year, person, record, quarters)
        found.append(
            (
                person.ref,
                assess(
                    year, facts, loaded["sti_eligibility"], loaded["sti_tiers"], directory.unit_kind
                ),
            )
        )
    number = (
        session.scalar(
            select(func.max(StiSnapshot.snapshot_no)).where(StiSnapshot.plan_year == year)
        )
        or 0
    ) + 1
    moved = [
        {"person_ref": ref, "before": was[ref].status if ref in was else None, "after": a.status}
        for ref, a in found
        if ref not in was or was[ref].status != a.status
    ]
    now_refs = {ref for ref, _ in found}
    moved += [
        {"person_ref": ref, "before": row.status, "after": None}
        for ref, row in was.items()
        if ref not in now_refs
    ]
    snapshot = StiSnapshot(
        plan_year=year,
        snapshot_no=number,
        rule_versions={k: versions[k] for k in ("sti_eligibility", "sti_tiers")},
        people=len(found),
        eligible=sum(1 for _, a in found if a.status == "eligible"),
        waiting=sum(1 for _, a in found if a.status == "waiting"),
        changes=sorted(moved, key=lambda c: c["person_ref"]) if before else [],
        taken_by=actor.person_ref,
    )
    session.add(snapshot)
    session.flush()
    for ref, a in found:
        session.add(
            StiSnapshotPerson(
                snapshot_id=snapshot.id,
                person_ref=ref,
                status=a.status,
                reasons=a.reasons,
                fte=a.fte,
                joined_on=a.joined_on,
                left_on=a.left_on,
                leaver_kind=facts_of[ref].leaver_kind if a.left_on else None,
                exception_effect=facts_of[ref].exception,
                segments=a.segments,
            )
        )
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="sti_snapshot",
        subject_id=str(snapshot.id),
        reason=None,
        detail={
            "plan_year": year,
            "snapshot_no": number,
            "people": snapshot.people,
            "eligible": snapshot.eligible,
            "waiting": snapshot.waiting,
            "changed": len(snapshot.changes),
        },
    )
    newly_waiting = [
        ref
        for ref, a in found
        if a.status == "waiting" and (ref not in was or was[ref].status != "waiting")
    ]
    _tell_hrbps(policy, year, snapshot, newly_waiting)
    return snapshot


def hrbps_of(policy: AccessMapPolicy, person_ref: str) -> list[str]:
    """The HRBPs covering the person's unit, else the CPO (as disputes)."""
    entry = policy.entry(person_ref)
    unit = entry.unit_ref if entry else None
    found = [
        ref
        for ref in policy.people_with_role(Role.HRBP)
        if unit in policy.units_covered_as(ref, Role.HRBP)
    ]
    return found or policy.people_with_role(Role.CPO)


def _tell_hrbps(
    policy: AccessMapPolicy, year: int, snapshot: StiSnapshot, waiting: list[str]
) -> None:
    directory = get_people_directory()
    for ref in waiting:
        person = directory.get(ref)
        name = person.display_name if person else ref
        for hrbp in hrbps_of(policy, ref):
            if hrbp == ref:
                continue
            notifications.notify(
                policy.session,
                recipient=hrbp,
                kind="bonus_leaver_waiting",
                title="A leaver waits for your mark",
                body=(
                    f"{name} left in {year}. Mark them a good leaver or resigned so their "
                    "bonus can be worked out."
                ),
                link_path=f"/pay?tab=bonus&year={year}&person={ref}",
                subject_type="sti_snapshot",
                subject_id=str(snapshot.id),
            )


def days_in_year(year: int) -> int:
    return (date(year + 1, 1, 1) - timedelta(days=1)).timetuple().tm_yday
