"""The bonus (docs/api_contract.md, "Bonus"; plan R3-3A; owner's answers
A-201 to A-212).

Money travels as integers in minor units of its currency (paisa, cents);
salaries and percentages are the engine's, to two decimals for showing, and
the calculation record keeps every digit. Every look at someone else's
bonus is logged by the reading module, never here. Every write needs an
Idempotency-Key (T-14); `can_*` says what the caller may do next.
"""

import uuid
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path, Query, Request
from pydantic import BaseModel, Field, StringConstraints

from app.bonus import approval, changes, eligibility, payout, reading
from app.bonus.models import (
    StiException,
    StiLeaver,
    StiResult,
    StiRun,
    StiSnapshot,
    StiSnapshotPerson,
    StiTarget,
)
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.people_source import get_people_directory
from app.platform.problems import ProblemError
from app.platform.units import PersonName, person_name, plain, unit_name
from app.reward import gate, plan_years

router = APIRouter(prefix="/pay/bonus", tags=["bonus"])

Year = Annotated[int, Path(ge=2020, le=2100)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
Code = Literal["EE", "ME", "NI", "U"]
Mode = Literal["final", "what_if", "restatement"]
RunState = Literal["approved", "rejected", "awaiting", "replaced"]
TWO = Decimal("0.01")


def _two(value: Decimal | str | None) -> Decimal | None:
    if value is None:
        return None
    return plain(Decimal(value).quantize(TWO, rounding=ROUND_HALF_UP))


# ---- shapes ---------------------------------------------------------------------------


class BonusReasonOut(BaseModel):
    code: str
    words: str


class BonusGateCheckOut(BaseModel):
    name: str
    passed: bool
    message: str


class BonusSnapshotChangeOut(BaseModel):
    person: PersonName
    before: str | None
    after: str | None


class BonusSnapshotOut(BaseModel):
    snapshot_no: int
    taken_at: datetime
    taken_by: PersonName
    people: int
    eligible: int
    waiting: int
    # Who changed since the snapshot before (A-208): Rewards, the CPO, the Group CEO.
    changes: list[BonusSnapshotChangeOut]


class BonusRunOut(BaseModel):
    run_no: int
    mode: Mode
    run_at: datetime
    run_by: PersonName
    snapshot_no: int
    people: int
    calculated: int
    stopped: int
    # Plan R3-3C (A-247, A-249): a restatement's run in force, and the People
    # Committee's decision (none for a what-if run).
    restates_run_no: int | None
    state: RunState | None
    state_words: str | None


class BonusRowOut(BaseModel):
    person: PersonName
    unit_name: str | None
    seen_as: str
    status: Literal["eligible", "not_eligible", "waiting", "calculated", "stopped"]
    reasons: list[BonusReasonOut]
    tier_code: str | None
    rating: Code | None
    salaries: Decimal | None  # monthly salaries, to two places
    payout_minor: int | None
    currency: Literal["PKR", "USD"] | None
    # A restatement (A-249): the payout in the run it restates, and the difference.
    previous_minor: int | None
    difference_minor: int | None
    # What keeps it from release (A-211): Rewards, the CPO, the Group CEO only.
    blocks: list[BonusReasonOut]


class BonusOverview(BaseModel):
    plan_year: int
    years: list[int]
    sees_runs: bool
    can_run: bool
    gate: list[BonusGateCheckOut] | None
    snapshot: BonusSnapshotOut | None
    runs: list[BonusRunOut]
    shown: BonusRunOut | None
    people: list[BonusRowOut]


class BonusSegmentOut(BaseModel):
    starts_on: date
    ends_on: date
    days: int
    unpaid_leave_days: int
    commission_days: int
    entity_name: str | None
    unit_name: str | None
    unit_kind: Literal["business_unit", "corporate_function"] | None
    grade: str
    tier_code: str | None
    target_tier_code: str | None


class BonusEligibilityOut(BaseModel):
    snapshot_no: int
    status: Literal["eligible", "not_eligible", "waiting"]
    reasons: list[BonusReasonOut]
    joined_on: date | None
    left_on: date | None
    fte: Decimal | None
    leaver_kind: Literal["good_leaver", "resigned"] | None
    exception_effect: Literal["include", "exclude"] | None
    segments: list[BonusSegmentOut]


class BonusPartOut(BaseModel):
    component: str
    weight: Decimal
    score: Decimal


class BonusStepOut(BaseModel):
    starts_on: date
    ends_on: date
    tier_code: str
    basis: Literal["mix", "ni_flat", "u_nothing"]
    days: int
    days_in_year: int
    fte: Decimal
    target_salaries: Decimal | None
    target_from: Literal["tier", "person"] | None
    parts: list[BonusPartOut]
    achievement: Decimal | None  # percent
    ni_salaries: Decimal | None
    salaries: Decimal


class BonusResultOut(BaseModel):
    run_no: int
    mode: Mode
    status: Literal["eligible", "not_eligible", "waiting", "calculated", "stopped"]
    reasons: list[BonusReasonOut]
    rating: Code | None
    salaries: Decimal | None
    payout_minor: int | None
    currency: Literal["PKR", "USD"] | None
    previous_minor: int | None
    difference_minor: int | None
    monthly_base_minor: int | None
    calculation_id: uuid.UUID | None
    steps: list[BonusStepOut]


class BonusChangeOut(BaseModel):
    what: Literal["exception", "leaver", "target"]
    value: str | None
    reason: str
    set_by: PersonName
    set_at: datetime


class BonusPersonOut(BaseModel):
    plan_year: int
    person: PersonName
    unit_name: str | None
    seen_as: str
    eligibility: BonusEligibilityOut | None
    result: BonusResultOut | None
    blocks: list[BonusReasonOut]
    # The current changes and their history, to those who make them and see runs.
    own_target_percent: Decimal | None
    history: list[BonusChangeOut]
    can_set_exception: bool
    can_mark_leaver: bool
    can_set_target: bool


class BonusRunIn(BaseModel):
    mode: Mode


class BonusExceptionIn(BaseModel):
    effect: Literal["include", "exclude", "none"]
    reason: Reason


class BonusLeaverIn(BaseModel):
    kind: Literal["good_leaver", "resigned"]
    reason: Reason


class BonusTargetIn(BaseModel):
    # Percent of annual base, as the tiers' (40 = 4.8 salaries); null: the tier's again.
    target_percent: Decimal | None = Field(default=None, gt=0, le=1000, decimal_places=6)
    reason: Reason


# ---- building them --------------------------------------------------------------------


def _reasons(codes: list[str]) -> list[BonusReasonOut]:
    return [BonusReasonOut(code=c, words=reading.words(c)) for c in codes]


def snapshot_out(row: StiSnapshot, *, with_changes: bool) -> BonusSnapshotOut:
    return BonusSnapshotOut(
        snapshot_no=row.snapshot_no,
        taken_at=row.taken_at,
        taken_by=person_name(row.taken_by),
        people=row.people,
        eligible=row.eligible,
        waiting=row.waiting,
        changes=[
            BonusSnapshotChangeOut(
                person=person_name(c["person_ref"]), before=c["before"], after=c["after"]
            )
            for c in (row.changes if with_changes else [])
        ],
    )


def run_out(policy: AccessMapPolicy, row: StiRun) -> BonusRunOut:
    session = policy.session
    snapshot = session.get(StiSnapshot, row.snapshot_id)
    restated = session.get(StiRun, row.restates_run_id) if row.restates_run_id else None
    state = approval.state_of(session, row)
    return BonusRunOut(
        run_no=row.run_no,
        mode=row.mode,  # type: ignore[arg-type]
        run_at=row.run_at,
        run_by=person_name(row.run_by),
        snapshot_no=snapshot.snapshot_no if snapshot else 0,
        people=row.people,
        calculated=row.calculated,
        stopped=row.stopped,
        restates_run_no=restated.run_no if restated else None,
        state=state,  # type: ignore[arg-type]
        state_words=reading.RUN_STATE_WORDS[state] if state else None,
    )


def _status(eligible: StiSnapshotPerson | None, result: StiResult | None) -> str:
    if result is not None:
        return result.status
    return eligible.status if eligible else "not_eligible"


def _tier(eligible: StiSnapshotPerson | None) -> str | None:
    tiers = [s["tier_code"] for s in (eligible.segments if eligible else []) if s["tier_code"]]
    return tiers[-1] if tiers else None


def _rating(policy: AccessMapPolicy, result: StiResult | None) -> str | None:
    calculation = reading.calculation_of(policy.session, result)
    return calculation.output.get("rating") if calculation else None


def row_out(policy: AccessMapPolicy, row: reading.Row) -> BonusRowOut:
    entry = policy.entry(row.person_ref)
    result = row.result
    return BonusRowOut(
        person=person_name(row.person_ref),
        unit_name=unit_name(entry.unit_ref) if entry else None,
        seen_as=row.seen_as,
        status=_status(row.eligibility, result),  # type: ignore[arg-type]
        reasons=_reasons(
            result.reasons if result else (row.eligibility.reasons if row.eligibility else [])
        ),
        tier_code=_tier(row.eligibility),
        rating=_rating(policy, result),  # type: ignore[arg-type]
        salaries=_two(result.salaries) if result else None,
        payout_minor=result.payout_minor if result else None,
        currency=result.currency if result else None,  # type: ignore[arg-type]
        previous_minor=result.previous_minor if result else None,
        difference_minor=result.difference_minor if result else None,
        blocks=_reasons(row.blocks),
    )


def eligibility_out(snapshot: StiSnapshot, row: StiSnapshotPerson) -> BonusEligibilityOut:
    directory = get_people_directory()
    return BonusEligibilityOut(
        snapshot_no=snapshot.snapshot_no,
        status=row.status,  # type: ignore[arg-type]
        reasons=_reasons(row.reasons),
        joined_on=row.joined_on,
        left_on=row.left_on,
        fte=plain(row.fte),
        leaver_kind=row.leaver_kind,  # type: ignore[arg-type]
        exception_effect=row.exception_effect,  # type: ignore[arg-type]
        segments=[
            BonusSegmentOut(
                starts_on=s["starts_on"],
                ends_on=s["ends_on"],
                days=s["days"],
                unpaid_leave_days=s["days_out"]["unpaid_leave"],
                commission_days=s["days_out"]["commission"],
                entity_name=directory.entity_name(s["entity_ref"]) or s["entity_ref"],
                unit_name=unit_name(s["unit_ref"]),
                unit_kind=s["unit_kind"],
                grade=s["grade"],
                tier_code=s["tier_code"],
                target_tier_code=s["target_tier_code"],
            )
            for s in row.segments
        ],
    )


def _step_out(step: dict) -> BonusStepOut:
    return BonusStepOut(
        starts_on=step["starts_on"],
        ends_on=step["ends_on"],
        tier_code=step["tier_code"],
        basis=step["basis"],
        days=int(step["days"]),
        days_in_year=int(step["days_in_year"]),
        fte=plain(Decimal(step["fte"])),  # type: ignore[arg-type]
        target_salaries=_two(step.get("target_salaries")),
        target_from=step.get("target_from"),
        parts=[
            BonusPartOut(
                component=p["component"],
                weight=plain(Decimal(p["weight"])),  # type: ignore[arg-type]
                score=_two(p["score"]),  # type: ignore[arg-type]
            )
            for p in step.get("parts", [])
        ],
        achievement=_two(step.get("achievement")),
        ni_salaries=_two(step.get("ni_salaries")),
        salaries=_two(step["salaries"]),  # type: ignore[arg-type]
    )


def result_out(policy: AccessMapPolicy, run: StiRun, result: StiResult) -> BonusResultOut:
    calculation = reading.calculation_of(policy.session, result)
    steps = [s for s in (calculation.steps if calculation else []) if s["step"] == "segment"]
    return BonusResultOut(
        run_no=run.run_no,
        mode=run.mode,  # type: ignore[arg-type]
        status=result.status,  # type: ignore[arg-type]
        reasons=_reasons(result.reasons),
        rating=calculation.output.get("rating") if calculation else None,
        salaries=_two(result.salaries),
        payout_minor=result.payout_minor,
        currency=result.currency,  # type: ignore[arg-type]
        previous_minor=result.previous_minor,
        difference_minor=result.difference_minor,
        monthly_base_minor=calculation.inputs["monthly_base_minor"] if calculation else None,
        calculation_id=result.calculation_id,
        steps=[_step_out(s) for s in steps],
    )


def _change_out(row: StiException | StiLeaver | StiTarget) -> BonusChangeOut:
    if isinstance(row, StiException):
        what, value = "exception", row.effect
    elif isinstance(row, StiLeaver):
        what, value = "leaver", row.kind
    else:
        what = "target"
        value = None if row.target_percent is None else str(plain(row.target_percent))
    return BonusChangeOut(
        what=what,  # type: ignore[arg-type]
        value=value,
        reason=row.reason,
        set_by=person_name(row.set_by),
        set_at=row.set_at,
    )


def person_out(
    policy: AccessMapPolicy, actor: Actor, view: reading.View, row: reading.Row
) -> BonusPersonOut:
    session = policy.session
    may = reading.abilities(policy, actor, row.person_ref)
    sees_changes = view.sees_runs or may.set_exception or may.mark_leaver or may.set_target
    history: list = []
    if sees_changes:
        for model in (StiException, StiLeaver, StiTarget):
            history += changes.history(session, model, view.year, row.person_ref)
        history.sort(key=lambda r: r.set_at, reverse=True)
    entry = policy.entry(row.person_ref)
    return BonusPersonOut(
        plan_year=view.year,
        person=person_name(row.person_ref),
        unit_name=unit_name(entry.unit_ref) if entry else None,
        seen_as=row.seen_as,
        eligibility=eligibility_out(view.snapshot, row.eligibility)
        if view.snapshot and row.eligibility
        else None,
        result=result_out(policy, view.shown, row.result) if view.shown and row.result else None,
        blocks=_reasons(row.blocks),
        own_target_percent=plain(changes.own_target(session, view.year, row.person_ref))
        if sees_changes
        else None,
        history=[_change_out(h) for h in history],
        can_set_exception=may.set_exception,
        can_mark_leaver=may.mark_leaver,
        can_set_target=may.set_target,
    )


def _years(policy: AccessMapPolicy) -> list[int]:
    return [py.year for py in plan_years.all_years(policy.session)]


# ---- reading --------------------------------------------------------------------------


@router.get("/{plan_year}", operation_id="getBonus")
def get_bonus(
    plan_year: Year,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    run: Annotated[int | None, Query(ge=1)] = None,
) -> BonusOverview:
    """The year's bonus as this person may see it: Rewards, the CPO and the
    Group CEO every run; anyone else the newest final run (A-211)."""
    session = policy.session
    if plan_years.find(session, plan_year) is None:
        raise ProblemError(404, "not_found")
    view = reading.view(policy, actor, plan_year, page=request.url.path, number=run)
    sees = view.sees_runs
    found_gate = gate.check(session, plan_year) if sees else None
    # Rewards' desk shows the newest snapshot, which the next run uses; the
    # rows keep the snapshot of the run they show.
    shown_snapshot = eligibility.newest(session, plan_year) if sees else view.snapshot
    return BonusOverview(
        plan_year=plan_year,
        years=_years(policy),
        sees_runs=sees,
        can_run=eligibility.may_run(policy, actor),
        gate=[
            BonusGateCheckOut(name=c.name, passed=c.passed, message=c.message)
            for c in found_gate.checks
        ]
        if found_gate
        else None,
        snapshot=snapshot_out(shown_snapshot, with_changes=sees) if shown_snapshot else None,
        runs=[run_out(policy, r) for r in reading.runs(session, plan_year)] if sees else [],
        shown=run_out(policy, view.shown) if view.shown else None,
        people=[row_out(policy, r) for r in view.rows],
    )


@router.get("/{plan_year}/people/{person_ref}", operation_id="getBonusPerson")
def get_person(
    plan_year: Year,
    person_ref: str,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    run: Annotated[int | None, Query(ge=1)] = None,
) -> BonusPersonOut:
    """One person's place in the snapshot and their result, step by step:
    404 unless the caller may see their pay."""
    if plan_years.find(policy.session, plan_year) is None:
        raise ProblemError(404, "not_found")
    view = reading.view(
        policy, actor, plan_year, page=request.url.path, number=run, only={person_ref}
    )
    if not view.rows:
        raise ProblemError(404, "not_found")
    return person_out(policy, actor, view, view.rows[0])


# ---- Rewards' snapshot and runs (A-201, A-211) ----------------------------------------


@router.post("/{plan_year}/snapshots", operation_id="takeBonusSnapshot", status_code=201)
def take_snapshot(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> BonusSnapshotOut:
    """Rewards' eligibility snapshot of the year (A-201)."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    row = eligibility.take(policy, actor, year=plan_year)
    return idem.done(201, snapshot_out(row, with_changes=True))  # type: ignore[return-value]


@router.post("/{plan_year}/runs", operation_id="runBonus", status_code=201)
def run_bonus(
    plan_year: Year,
    body: BonusRunIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> BonusRunOut:
    """Rewards runs the bonus over the newest snapshot: final once the pay
    gate opens, what-if at any time (A-211); once the People Committee has
    approved a final run, a restatement of the run in force (A-249)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = payout.run(policy, actor, year=plan_year, mode=body.mode)
    return idem.done(201, run_out(policy, row))  # type: ignore[return-value]


# ---- one person's changes (A-201, A-206, A-208) ---------------------------------------


@router.post(
    "/{plan_year}/people/{person_ref}/exception",
    operation_id="setBonusException",
    status_code=201,
)
def set_exception(
    plan_year: Year,
    person_ref: str,
    body: BonusExceptionIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> BonusChangeOut:
    """The HRBP brings the person in, leaves them out, or undoes it (A-208)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = changes.set_exception(
        policy, actor, year=plan_year, person_ref=person_ref, effect=body.effect, reason=body.reason
    )
    return idem.done(201, _change_out(row))  # type: ignore[return-value]


@router.post(
    "/{plan_year}/people/{person_ref}/leaver", operation_id="markBonusLeaver", status_code=201
)
def mark_leaver(
    plan_year: Year,
    person_ref: str,
    body: BonusLeaverIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> BonusChangeOut:
    """The HRBP marks a leaver a good leaver or resigned (A-206)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = changes.mark_leaver(
        policy, actor, year=plan_year, person_ref=person_ref, kind=body.kind, reason=body.reason
    )
    return idem.done(201, _change_out(row))  # type: ignore[return-value]


@router.post(
    "/{plan_year}/people/{person_ref}/target", operation_id="setBonusTarget", status_code=201
)
def set_target(
    plan_year: Year,
    person_ref: str,
    body: BonusTargetIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> BonusChangeOut:
    """Rewards sets the person's own target, or puts them back on the tier's (A-201)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = changes.set_target(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        target_percent=body.target_percent,
        reason=body.reason,
    )
    return idem.done(201, _change_out(row))  # type: ignore[return-value]
