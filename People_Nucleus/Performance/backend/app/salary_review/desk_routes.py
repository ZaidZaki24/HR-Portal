"""The pay review desk through the API (docs/api_contract.md, "Salary review:
the pay review desk"; plan R3-4B; owner's answers A-254 to A-258).

Money travels as integers in minor units (paisa, cents); an increase as a
percentage to one decimal, the engine's own. Each person's row is read under
the pay record's own rule (section 12), every look at someone else's logged.
Every write needs an Idempotency-Key (T-14).
"""

import uuid
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Path, Request
from pydantic import BaseModel, Field, StringConstraints

from app.pay import records, release
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.people_source import get_people_directory
from app.platform.problems import ProblemError
from app.platform.units import PersonName, person_name
from app.platform.working_days import PAKISTAN
from app.reward import engine, plan_years, rules
from app.reward.models import Calculation
from app.salary_review import builds, letters, promotions
from app.salary_review import desk as desks
from app.salary_review.models import SalaryReviewBuild, SalaryReviewDesk

router = APIRouter(prefix="/pay/salary-review", tags=["salary review"])

Year = Annotated[int, Path(ge=2020, le=2100)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
Ref = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
# No upper bound here: the limit is the range the desk gives each person (the
# recommendation +/- matrix_design.adjustment_points, A-254), checked in
# desk.adjust, and a recommendation has no ceiling of its own.
Percent = Annotated[Decimal, Field(ge=0, max_digits=7, decimal_places=1)]
Currency = Literal["PKR", "USD"]
Next = Literal["manager", "skip_level", "unit", "rewards", "done"]
ONE = Decimal("0.1")
NEXT_WORDS = desks.NEXT_WORDS
LEFT_OUT_WORDS = {
    "no_manager": "No manager to review them",
    "cell_blank": "No cell for them in the approved matrix",
    "no_grade_band": "Their grade is outside the matrix",
}
FLAG_WORDS = {
    "rating": "gets less than someone with a lower rating in the same compa-ratio band",
    "compa_ratio": "gets less than someone with the same rating and a higher compa-ratio",
}


def shown(value: Any) -> str:
    return str(Decimal(str(value)).quantize(ONE, rounding=ROUND_HALF_UP))


def _one(value: Any) -> Decimal:
    return Decimal(str(value)).quantize(ONE, rounding=ROUND_HALF_UP)


# ---- shapes ---------------------------------------------------------------------------


class PayReviewBar(BaseModel):
    currency: Currency
    budget_minor: int  # the cost of the recommendations (A-256)
    spend_minor: int  # the cost of the final increases
    people: int
    over: bool
    used_percent: Decimal | None  # the spend as a share of the budget, one decimal


class PayReviewBandBar(PayReviewBar):
    entity_ref: str
    entity_name: str
    grade_band: str  # its budget is the approved matrix's share


class PayReviewStep(BaseModel):
    step: Literal["submitted", "skip_level_approved", "unit_approved", "checked", "sent_back"]
    step_words: str
    by: PersonName
    reason: str | None
    at: datetime


class PayReviewSheetSummary(BaseModel):
    id: uuid.UUID
    manager: PersonName
    unit_ref: str | None
    unit_name: str
    people: int
    next: Next
    next_words: str
    waiting_for: list[PersonName]
    sent_back_reason: str | None  # while it is open again
    bars: list[PayReviewBar]  # empty when the caller may not read its people's pay
    can_approve: bool
    can_send_back: bool


class PayReviewPerson(BaseModel):
    person: PersonName
    grade: str  # after any promotion
    grade_band: str
    rating: str
    promotion_percent: Decimal | None
    cr: Decimal  # one decimal
    cr_band: str
    cell_percent: Decimal | None  # one decimal
    floor_percent: Decimal | None  # the minimum, where it applies
    recommended_percent: Decimal
    low_percent: Decimal
    high_percent: Decimal
    final_percent: Decimal
    changed: bool
    reason: str | None
    changed_by: PersonName | None
    changed_at: datetime | None
    currency: Currency
    monthly_base_minor: int
    new_monthly_base_minor: int
    calculation_id: uuid.UUID


class PayReviewSheetOut(PayReviewSheetSummary):
    plan_year: int
    adjustment_points: Decimal
    window_open: bool
    rows: list[PayReviewPerson]  # the people whose pay the caller may read
    hidden: int  # people on it whose pay the caller may not read now
    steps: list[PayReviewStep]  # oldest first
    can_edit: bool
    can_submit: bool


class PayReviewFlag(BaseModel):
    lower: PersonName
    higher: PersonName
    why: Literal["rating", "compa_ratio"]
    words: str


class PayReviewUnit(BaseModel):
    unit_ref: str | None
    unit_name: str
    sheets: int
    waiting: int  # sheets not yet approved for Rewards' check
    ready: bool  # every sheet waits for Rewards' check
    checked: bool
    bars: list[PayReviewBar]
    flags: list[PayReviewFlag]
    can_check: bool


class PayReviewLeftOut(BaseModel):
    reason: str
    words: str
    people: int


class PayReviewDeskOut(BaseModel):
    desk_no: int
    build_no: int
    opened_by: PersonName
    opened_at: datetime
    people: int
    sheets: int
    left_out: list[PayReviewLeftOut]
    adjustment_points: Decimal


class PayReviewSignOff(BaseModel):
    scope: Literal["year", "elt"]
    signed_by: PersonName
    signed_at: datetime
    reason: str | None


class PayReviewPromotion(BaseModel):
    person: PersonName
    new_grade: str
    increase_percent: Decimal
    reason: str
    recorded_by: PersonName
    recorded_at: datetime
    in_newest_build: bool  # False: it counts from the next final build


class PayReviewLetterCounts(BaseModel):
    released: bool
    letters: int
    shown: int
    kept_back: int
    acknowledged: int


class PayReviewLetterPanel(BaseModel):
    """How it was worked out (plain BRD section 10)."""

    rating: str
    cr: Decimal
    cr_band: str
    cell_percent: Decimal | None
    floor_percent: Decimal | None
    recommended_percent: Decimal
    changed: bool
    change_reason: str | None
    final_percent: Decimal
    calculation_id: uuid.UUID
    # A-295: the figures were corrected after a pay dispute, approved by the CPO.
    corrected_on: date | None = None


class PayReviewLetter(BaseModel):
    plan_year: int
    person: PersonName
    currency: Currency
    monthly_base_minor: int
    promotion_grade: str | None
    promotion_percent: Decimal | None
    promotion_minor: int
    merit_percent: Decimal
    merit_minor: int
    new_monthly_base_minor: int
    effective_on: date | None
    panel: PayReviewLetterPanel
    acknowledged_at: datetime | None
    response: str | None


class PayReviewOut(BaseModel):
    plan_year: int
    years: list[int]
    window_open: bool
    desk: PayReviewDeskOut | None
    sees_all: bool
    can_open: bool
    open_problems: list[str]  # why the desk cannot open yet (for Rewards)
    my_sheets: list[PayReviewSheetSummary]
    waiting_for_me: list[PayReviewSheetSummary]
    other_sheets: list[PayReviewSheetSummary]
    units: list[PayReviewUnit]  # for those who read the whole desk
    bands: list[PayReviewBandBar]
    totals: list[PayReviewBar]
    sign_offs: list[PayReviewSignOff]
    needs_elt: bool
    signed_off: bool
    can_sign_off_year: bool
    can_sign_off_elt: bool
    promotions: list[PayReviewPromotion]
    can_record_promotions: bool
    letter_counts: PayReviewLetterCounts | None
    my_letter: PayReviewLetter | None


class PayReviewAdjustIn(BaseModel):
    percent: Percent
    reason: Text


class PayReviewReasonIn(BaseModel):
    reason: Text | None = None


class PayReviewSendBackIn(BaseModel):
    reason: Text


class PayReviewCheckIn(BaseModel):
    unit_ref: Ref | None = None  # None: the sheets with no unit


class PayReviewSignOffIn(BaseModel):
    scope: Literal["year", "elt"]
    reason: Text | None = None


class PayReviewPromotionIn(BaseModel):
    person_ref: Ref
    new_grade: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16)]
    increase_percent: Annotated[Decimal, Field(gt=0, le=100, max_digits=4, decimal_places=1)]
    reason: Text


class PayReviewWithdrawIn(BaseModel):
    reason: Text


class PayReviewAcknowledgeIn(BaseModel):
    response: Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)] | None = (
        None
    )


# ---- shaping --------------------------------------------------------------------------


def _bars(found: list[desks.Bar]) -> list[PayReviewBar]:
    return [
        PayReviewBar(
            currency=b.currency,  # type: ignore[arg-type]
            budget_minor=b.budget_minor,
            spend_minor=b.spend_minor,
            people=b.people,
            over=b.over,
            used_percent=used(b),
        )
        for b in found
    ]


def used(bar: desks.Bar) -> Decimal | None:
    if bar.budget_minor <= 0:
        return None
    return _one(Decimal(bar.spend_minor) * 100 / Decimal(bar.budget_minor))


def _readable(
    policy: AccessMapPolicy, actor: Actor, year: int, rows: list[desks.Row]
) -> list[tuple[desks.Row, Any]]:
    """The rows whose pay the caller may read, each with the rule that allows it."""
    found = []
    for row in rows:
        decision = records.decision(policy, actor, row.rec.person_ref, year)
        if decision.allowed:
            found.append((row, decision))
    return found


def _summary(
    policy: AccessMapPolicy,
    actor: Actor,
    year: int,
    state: desks.SheetState,
    rows: list[desks.Row],
    locked: bool,
) -> PayReviewSheetSummary:
    readable = _readable(policy, actor, year, rows)
    approver = desks._approver_step(policy, actor, state) is not None
    rewards_back = state.next in ("rewards", "done") and desks.may_check(policy, actor)
    return PayReviewSheetSummary(
        id=state.sheet.id,
        manager=person_name(state.sheet.manager_person_ref),
        unit_ref=state.sheet.unit_ref,
        unit_name=desks._unit_name(state.sheet.unit_ref),
        people=len(rows),
        next=state.next,  # type: ignore[arg-type]
        next_words=NEXT_WORDS[state.next],
        waiting_for=[person_name(r) for r in state.waiting_for],
        sent_back_reason=state.sent_back.reason if state.sent_back else None,
        bars=_bars(desks.bars(rows)) if rows and len(readable) == len(rows) else [],
        can_approve=approver and not locked,
        can_send_back=(approver or rewards_back) and not locked,
    )


def _person_row(row: desks.Row, out: dict[str, Any], grade: str) -> PayReviewPerson:
    adjustment = row.adjustment
    return PayReviewPerson(
        person=person_name(row.rec.person_ref),
        grade=grade,
        grade_band=row.rec.grade_band,
        rating=row.rec.rating,
        promotion_percent=None
        if out["promotion_percent"] is None
        else _one(out["promotion_percent"]),
        cr=_one(out["cr"]),
        cr_band=row.rec.cr_band,
        cell_percent=None if out["cell_percent"] is None else _one(out["cell_percent"]),
        floor_percent=_one(out["floor_percent"]) if out["floor_applies"] else None,
        recommended_percent=_one(row.rec.recommended_percent),
        low_percent=_one(row.rec.low_percent),
        high_percent=_one(row.rec.high_percent),
        final_percent=_one(row.final_percent),
        changed=adjustment is not None,
        reason=adjustment.reason if adjustment else None,
        changed_by=person_name(adjustment.adjusted_by) if adjustment else None,
        changed_at=adjustment.adjusted_at if adjustment else None,
        currency=row.rec.currency,  # type: ignore[arg-type]
        monthly_base_minor=int(out["monthly_base_minor"]),
        new_monthly_base_minor=int(out["new_monthly_base_minor"]),
        calculation_id=row.calculation_id,
    )


def sheet_out(
    policy: AccessMapPolicy, actor: Actor, year: int, sheet_id: uuid.UUID, page: str
) -> PayReviewSheetOut:
    session = policy.session
    desk, state = desks._sheet(policy, year, sheet_id)
    if not desks.sees_sheet(policy, actor, state):
        raise ProblemError(404, "not_found")
    rows = desks.rows_of(session, desk, [state.sheet.id])
    locked = bool(desks.sign_offs(session, desk))
    shown_rows = []
    for row, decision in _readable(policy, actor, year, rows):
        records.log_read(policy, actor, row.rec.person_ref, decision, page)
        calc = session.get(Calculation, row.calculation_id)
        shown_rows.append(_person_row(row, calc.output, calc.inputs["grade"]))  # type: ignore[union-attr]
    window = release.review_window_open(session)
    mine = state.sheet.manager_person_ref == actor.person_ref
    design = engine.load_rules(
        session, year, {"matrix_design": desk.rule_versions["matrix_design"]}
    )["matrix_design"]
    return PayReviewSheetOut(
        **_summary(policy, actor, year, state, rows, locked).model_dump(),
        plan_year=year,
        adjustment_points=_one(design.adjustment_points),
        window_open=window,
        rows=shown_rows,
        hidden=len(rows) - len(shown_rows),
        steps=[
            PayReviewStep(
                step=s.step,  # type: ignore[arg-type]
                step_words=desks.STEP_WORDS[s.step],
                by=person_name(s.by_ref),
                reason=s.reason,
                at=s.at,
            )
            for s in state.steps
        ],
        can_edit=mine and window and state.next == "manager" and not locked,
        can_submit=mine and window and state.next == "manager" and not locked,
    )


def _open_problems(policy: AccessMapPolicy, year: int) -> list[str]:
    session = policy.session
    the_build = builds.newest_final(session, year)
    if the_build is None:
        return ["Build the year's merit matrix (a final build) first."]
    approved = {(a.matrix.entity_ref, a.matrix.currency): a for a in builds.approved(session, year)}
    names = get_people_directory()
    return [
        f"The CPO approves an option for {names.entity_name(m.entity_ref) or m.entity_ref}, "
        f"{m.currency}."
        for m in builds.matrices_of(session, the_build)
        if m.option == "A"
        and (
            (m.entity_ref, m.currency) not in approved
            or approved[(m.entity_ref, m.currency)].build.id != the_build.id
        )
    ]


def _desk_out(session: Any, desk: SalaryReviewDesk) -> PayReviewDeskOut:
    the_build = session.get(SalaryReviewBuild, desk.build_id)
    design = engine.load_rules(
        session, desk.plan_year, {"matrix_design": desk.rule_versions["matrix_design"]}
    )["matrix_design"]
    return PayReviewDeskOut(
        desk_no=desk.desk_no,
        build_no=the_build.build_no,
        opened_by=person_name(desk.opened_by),
        opened_at=desk.opened_at,
        people=desk.people,
        sheets=desk.sheets,
        left_out=[
            PayReviewLeftOut(reason=k, words=LEFT_OUT_WORDS.get(k, k), people=v)
            for k, v in desk.left_out.items()
        ],
        adjustment_points=_one(design.adjustment_points),
    )


def letter_out(session: Any, year: int, letter: letters.Letter) -> PayReviewLetter:
    row = letter.row
    calc = session.get(Calculation, letter.calculation_id)
    out, given = calc.output, calc.inputs
    corrected = letter.correction
    rules_in_force = plan_years.rules_in_force(session, year)
    eligibility = rules_in_force.get("asr_eligibility")
    effective = (
        rules.SCHEMAS["asr_eligibility"].model_validate(eligibility.content).effective_on(year)
        if eligibility
        else None
    )
    promoted = out["promotion_percent"] is not None
    return PayReviewLetter(
        plan_year=year,
        person=person_name(row.rec.person_ref),
        currency=row.rec.currency,  # type: ignore[arg-type]
        monthly_base_minor=int(out["monthly_base_minor"]),
        promotion_grade=given["grade"] if promoted else None,
        promotion_percent=_one(out["promotion_percent"]) if promoted else None,
        promotion_minor=int(out["promotion_minor"]),
        merit_percent=_one(out["final_percent"]),
        merit_minor=int(out["merit_minor"]),
        new_monthly_base_minor=int(out["new_monthly_base_minor"]),
        effective_on=effective,
        panel=PayReviewLetterPanel(
            rating=given["rating"] if corrected else row.rec.rating,
            cr=_one(out["cr"]),
            cr_band=out["cr_band"] if corrected else row.rec.cr_band,
            cell_percent=None if out["cell_percent"] is None else _one(out["cell_percent"]),
            floor_percent=_one(out["floor_percent"]) if out["floor_applies"] else None,
            recommended_percent=_one(
                out["recommended_percent"] if corrected else row.rec.recommended_percent
            ),
            changed=row.adjustment is not None,
            change_reason=row.adjustment.reason if row.adjustment else None,
            final_percent=_one(out["final_percent"] if corrected else row.final_percent),
            calculation_id=letter.calculation_id,
            corrected_on=corrected.decided_at.astimezone(PAKISTAN).date() if corrected else None,
        ),
        acknowledged_at=letter.acknowledgement.acknowledged_at if letter.acknowledgement else None,
        response=letter.acknowledgement.response if letter.acknowledgement else None,
    )


def overview(policy: AccessMapPolicy, actor: Actor, year: int) -> PayReviewOut:
    session = policy.session
    if plan_years.find(session, year) is None:
        raise ProblemError(404, "not_found")
    me = actor.person_ref
    sees_all = desks.may_read_all(policy, actor)
    desk = desks.newest(session, year)
    can_open_role = desks.may_open(policy, actor)
    problems = _open_problems(policy, year) if can_open_role else []
    done = desks.sign_offs(session, desk) if desk else {}
    locked = bool(done)
    mine: list[PayReviewSheetSummary] = []
    waiting: list[PayReviewSheetSummary] = []
    others: list[PayReviewSheetSummary] = []
    units: list[PayReviewUnit] = []
    bands: list[PayReviewBandBar] = []
    totals: list[PayReviewBar] = []
    needs_elt = False
    if desk is not None:
        needs_elt = desks.has_elt(session, desk)
        every = desks.states(policy, desk)
        all_rows = desks.rows_of(session, desk)
        by_sheet: dict[Any, list[desks.Row]] = {}
        for row in all_rows:
            by_sheet.setdefault(row.rec.sheet_id, []).append(row)
        for state in every:
            if not desks.sees_sheet(policy, actor, state):
                continue
            summary = _summary(policy, actor, year, state, by_sheet.get(state.sheet.id, []), locked)
            if state.sheet.manager_person_ref == me:
                mine.append(summary)
            elif summary.can_approve:
                waiting.append(summary)
            else:
                others.append(summary)
        if sees_all:
            ratings, crs = desks.orders(session, desk)
            for unit_ref in sorted({s.sheet.unit_ref or "" for s in every}):
                ref = unit_ref or None
                in_unit = [s for s in every if s.sheet.unit_ref == ref]
                rows = [r for s in in_unit for r in by_sheet.get(s.sheet.id, [])]
                ready = all(s.next == "rewards" for s in in_unit)
                units.append(
                    PayReviewUnit(
                        unit_ref=ref,
                        unit_name=desks._unit_name(ref),
                        sheets=len(in_unit),
                        waiting=sum(1 for s in in_unit if s.next not in ("rewards", "done")),
                        ready=ready,
                        checked=all(s.next == "done" for s in in_unit),
                        bars=_bars(desks.bars(rows)),
                        flags=[
                            PayReviewFlag(
                                lower=person_name(f.lower.rec.person_ref),
                                higher=person_name(f.higher.rec.person_ref),
                                why=f.why,  # type: ignore[arg-type]
                                words=FLAG_WORDS[f.why],
                            )
                            for f in desks.ordering_flags(rows, ratings, crs)
                        ],
                        can_check=ready and desks.may_check(policy, actor) and not locked,
                    )
                )
            names = get_people_directory()
            bands = [
                PayReviewBandBar(
                    currency=b.currency,  # type: ignore[arg-type]
                    budget_minor=b.budget_minor,
                    spend_minor=b.spend_minor,
                    people=b.people,
                    over=b.over,
                    used_percent=used(b),
                    entity_ref=b.entity_ref,
                    entity_name=names.entity_name(b.entity_ref) or b.entity_ref,
                    grade_band=b.grade_band,
                )
                for b in desks.band_bars(session, year, all_rows)
            ]
            totals = _bars(desks.bars(all_rows))
    all_checked = desk is not None and all(s.next == "done" for s in desks.states(policy, desk))
    in_newest = set()
    newest_build = builds.newest_final(session, year)
    if newest_build is not None:
        in_newest = set(newest_build.promotion_ids)
    shown_promotions = (
        [
            PayReviewPromotion(
                person=person_name(p.person_ref),
                new_grade=p.new_grade or "",
                increase_percent=_one(p.increase_percent),
                reason=p.reason,
                recorded_by=person_name(p.recorded_by),
                recorded_at=p.recorded_at,
                in_newest_build=str(p.id) in in_newest,
            )
            for p in sorted(promotions.in_force(session, year).values(), key=lambda p: p.person_ref)
        ]
        if promotions.may_read(policy, actor)
        else []
    )
    counts = letters.counts(session, year) if sees_all else None
    own = letters.shown_to_them(session, year, me)
    return PayReviewOut(
        plan_year=year,
        years=[py.year for py in plan_years.all_years(session)],
        window_open=release.review_window_open(session),
        desk=_desk_out(session, desk) if desk else None,
        sees_all=sees_all,
        can_open=can_open_role and not problems and not locked,
        open_problems=problems,
        my_sheets=mine,
        waiting_for_me=waiting,
        other_sheets=others,
        units=units,
        bands=bands,
        totals=totals,
        sign_offs=[
            PayReviewSignOff(
                scope=s.scope,  # type: ignore[arg-type]
                signed_by=person_name(s.signed_by),
                signed_at=s.signed_at,
                reason=s.reason,
            )
            for s in sorted(done.values(), key=lambda s: s.signed_at)
        ],
        needs_elt=needs_elt,
        signed_off=desk is not None and desks.complete(session, desk),
        can_sign_off_year=all_checked
        and "year" not in done
        and desks.may_sign_off(policy, actor, "year"),
        can_sign_off_elt=all_checked
        and needs_elt
        and "elt" not in done
        and desks.may_sign_off(policy, actor, "elt"),
        promotions=shown_promotions,
        can_record_promotions=promotions.may_record(policy, actor) and not locked,
        letter_counts=PayReviewLetterCounts(**counts.__dict__) if counts else None,
        my_letter=letter_out(session, year, own) if own else None,
    )


def has_something_to_see(policy: AccessMapPolicy, actor: Actor) -> bool:
    """Whether Pay shows the Pay review tab: to those who read the whole desk,
    and to anyone with a sheet, a step in one, or a letter, in any year."""
    session = policy.session
    if desks.may_read_all(policy, actor):
        return True
    for py in plan_years.all_years(session):
        found = desks.newest(session, py.year)
        if found is None:
            continue
        if letters.letter_of(session, py.year, actor.person_ref) is not None:
            return True
        if any(desks.sees_sheet(policy, actor, s) for s in desks.states(policy, found)):
            return True
    return False


# ---- reading --------------------------------------------------------------------------


@router.get("/{plan_year}/desk", operation_id="getPayReview")
def get_desk(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PayReviewOut:
    """The pay review desk as the caller sees it: their own sheet, the sheets
    waiting for them, and, for Rewards, the CPO and the Group CEO, every unit,
    band and the sign-offs; their own salary letter once it shows."""
    return overview(policy, actor, plan_year)


@router.get("/{plan_year}/desk/sheets/{sheet_id}", operation_id="getPayReviewSheet")
def get_sheet(
    plan_year: Year,
    sheet_id: uuid.UUID,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PayReviewSheetOut:
    """One manager's sheet: each person's rating, compa-ratio, cell, minimum,
    recommendation, the range the manager may set, the final and its reason
    (UX-06 *), each look at someone's pay logged."""
    return sheet_out(policy, actor, plan_year, sheet_id, request.url.path)


# ---- writing --------------------------------------------------------------------------


def _done(idem: Idempotency, status: int, out: BaseModel) -> Any:
    return idem.done(status, out)


@router.post("/{plan_year}/desk", operation_id="openPayReview", status_code=201)
def open_desk(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayReviewOut:
    """Rewards applies the approved matrices person by person (ASR-05 *)."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    desks.open_desk(policy, actor, year=plan_year)
    return _done(idem, 201, overview(policy, actor, plan_year))


@router.put(
    "/{plan_year}/desk/people/{person_ref}/increase", operation_id="adjustPayReviewIncrease"
)
def adjust(
    plan_year: Year,
    person_ref: str,
    body: PayReviewAdjustIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayReviewSheetOut:
    """The manager sets a person's final increase within the limit, with a reason (A-254)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = desks.adjust(
        policy,
        actor,
        year=plan_year,
        person_ref=person_ref,
        percent=body.percent,
        reason=body.reason,
    )
    out = sheet_out(policy, actor, plan_year, row.rec.sheet_id, request.url.path)
    return _done(idem, 200, out)


@router.post("/{plan_year}/desk/sheets/{sheet_id}/submit", operation_id="submitPayReviewSheet")
def submit(
    plan_year: Year,
    sheet_id: uuid.UUID,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayReviewSheetOut:
    """The manager submits their sheet, in the salary-review window (A-255)."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    desks.submit(policy, actor, year=plan_year, sheet_id=sheet_id)
    return _done(idem, 200, sheet_out(policy, actor, plan_year, sheet_id, request.url.path))


@router.post("/{plan_year}/desk/sheets/{sheet_id}/approve", operation_id="approvePayReviewSheet")
def approve(
    plan_year: Year,
    sheet_id: uuid.UUID,
    body: PayReviewReasonIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayReviewSheetOut:
    """The skip-level, then the unit CXO, approve a sheet (A-255)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    desks.approve(policy, actor, year=plan_year, sheet_id=sheet_id, reason=body.reason)
    return _done(idem, 200, sheet_out(policy, actor, plan_year, sheet_id, request.url.path))


@router.post("/{plan_year}/desk/sheets/{sheet_id}/send-back", operation_id="sendBackPayReviewSheet")
def send_back(
    plan_year: Year,
    sheet_id: uuid.UUID,
    body: PayReviewSendBackIn,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayReviewSheetOut:
    """Whoever's step it is, or Rewards after the unit's approval, sends a
    sheet back to its manager with a reason (A-255)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    desks.send_back(policy, actor, year=plan_year, sheet_id=sheet_id, reason=body.reason)
    return _done(idem, 200, sheet_out(policy, actor, plan_year, sheet_id, request.url.path))


@router.post("/{plan_year}/desk/check", operation_id="checkPayReviewUnit")
def check_unit(
    plan_year: Year,
    body: PayReviewCheckIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayReviewOut:
    """Rewards checks a unit whose sheets are all approved (A-255)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    desks.check_unit(policy, actor, year=plan_year, unit_ref=body.unit_ref)
    return _done(idem, 200, overview(policy, actor, plan_year))


@router.post("/{plan_year}/desk/sign-off", operation_id="signOffPayReview", status_code=201)
def sign_off(
    plan_year: Year,
    body: PayReviewSignOffIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayReviewOut:
    """The CPO signs off the year; the Group CEO the ELT members' increases (A-255)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    desks.sign_off(policy, actor, year=plan_year, scope=body.scope, reason=body.reason)
    return _done(idem, 201, overview(policy, actor, plan_year))


@router.post("/{plan_year}/promotions", operation_id="recordPromotion", status_code=201)
def record_promotion(
    plan_year: Year,
    body: PayReviewPromotionIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayReviewOut:
    """Rewards records a promotion before the final build (A-257)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    promotions.record(
        policy,
        actor,
        year=plan_year,
        person_ref=body.person_ref,
        new_grade=body.new_grade,
        increase_percent=body.increase_percent,
        reason=body.reason,
    )
    return _done(idem, 201, overview(policy, actor, plan_year))


@router.post("/{plan_year}/promotions/{person_ref}/withdraw", operation_id="withdrawPromotion")
def withdraw_promotion(
    plan_year: Year,
    person_ref: str,
    body: PayReviewWithdrawIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayReviewOut:
    """Rewards withdraws a promotion, with a reason."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    promotions.withdraw(policy, actor, year=plan_year, person_ref=person_ref, reason=body.reason)
    return _done(idem, 200, overview(policy, actor, plan_year))


@router.post(
    "/{plan_year}/letter/acknowledge",
    operation_id="acknowledgeSalaryLetter",
    status_code=201,
)
def acknowledge(
    plan_year: Year,
    body: PayReviewAcknowledgeIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayReviewLetter:
    """The person acknowledges their salary letter once (A-258)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    letters.acknowledge(policy, actor, year=plan_year, response=body.response)
    found = letters.shown_to_them(policy.session, plan_year, actor.person_ref)
    return _done(idem, 201, letter_out(policy.session, plan_year, found))  # type: ignore[arg-type]
