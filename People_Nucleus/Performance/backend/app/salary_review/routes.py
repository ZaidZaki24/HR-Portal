"""The merit matrix through the API (docs/api_contract.md, "Salary review";
plan R3-4A; owner's answers A-241 to A-245).

Money travels as integers in minor units of its currency (paisa, cents); an
increase as a percentage with up to six decimals, the engine's own. A cell
carries how many people sit in it and what they cost, never who they are.
Every write needs an Idempotency-Key (T-14).
"""

import uuid
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Path
from pydantic import BaseModel, Field, StringConstraints

from app.paydata.models import PayDataUpload
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.people_source import get_people_directory
from app.platform.problems import ProblemError
from app.platform.units import PersonName, person_name
from app.reward import gate, plan_years
from app.salary_review import builds
from app.salary_review.models import SalaryReviewBuild, SalaryReviewMatrix

router = APIRouter(prefix="/pay/salary-review", tags=["salary review"])

Year = Annotated[int, Path(ge=2020, le=2100)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
Code = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
Currency = Literal["PKR", "USD"]
Option = Literal["A", "B", "C"]
Weight = Annotated[Decimal, Field(gt=0, le=100, max_digits=12, decimal_places=6)]

REASON_WORDS = {
    "entity_not_in_review": "Their entity runs its own review",
    "not_active_on_effective_date": "Leaving before the increases start",
    "joined_after_cutoff": "Joined after the cut-off",
    "no_rating": "No rating this year",
    "rating_not_in_review": "Their rating takes no increase",
    "no_grade_band": "Their grade is outside the matrix",
    "no_job_code": "No job on their pay record",
    "no_reference": "No market reference for their job and grade",
    "no_budget": "No salary-review budget covers them",
}
PROBLEM_WORDS = {
    "band_empty": "A grade band with budget has nobody in it",
    "minimums_exceed_budget": "The minimum increases alone cost more than the band's budget",
    "band_cannot_spend": "The band cannot spend its budget: every cell is 'no increase'",
}


# ---- shapes ---------------------------------------------------------------------------


class SalaryReviewOptionIn(BaseModel):
    option: Option
    rating_weights: dict[Code, Weight]
    cr_weights: dict[Code, Weight]


class SalaryReviewZeroCell(BaseModel):
    grade_band: Code
    rating: Code
    cr_band: Code


class SalaryReviewBandShare(BaseModel):
    grade_band: Code
    share_percent: Annotated[Decimal, Field(ge=0, le=100, max_digits=9, decimal_places=4)]


class SalaryReviewBuildIn(BaseModel):
    mode: Literal["final", "what_if"]
    # Empty: A-241's three default options.
    options: list[SalaryReviewOptionIn] = Field(default_factory=list, max_length=3)
    zero_cells: list[SalaryReviewZeroCell] = Field(default_factory=list, max_length=200)
    # What-if only (ASR-04 *): the budget as a percentage of the pay of the
    # people in each matrix, and another split between grade bands.
    budget_percent: (
        Annotated[Decimal, Field(gt=0, le=100, max_digits=9, decimal_places=4)] | None
    ) = None
    band_split: list[SalaryReviewBandShare] | None = Field(default=None, max_length=20)


class SalaryReviewApproveIn(BaseModel):
    reason: Text | None = None


class SalaryReviewLeftOut(BaseModel):
    reason: str
    words: str
    people: int


class SalaryReviewBenchmark(BaseModel):
    upload_id: uuid.UUID
    version_no: int | None
    survey_name: str | None
    survey_date: date | None


class SalaryReviewBuildSummary(BaseModel):
    id: uuid.UUID
    build_no: int
    mode: Literal["final", "what_if"]
    built_by: PersonName
    built_at: datetime
    people: int
    in_matrix: int
    left_out: list[SalaryReviewLeftOut]
    newest_final: bool


class SalaryReviewCell(BaseModel):
    grade_band: str
    rating: str
    cr_band: str
    percent: Decimal | None  # None: the band has no matrix (see its problem)
    percent_shown: str | None  # the same to one decimal, half up, for showing
    zero: bool
    people: int
    cost_minor: int


class SalaryReviewBand(BaseModel):
    grade_band: str
    share_percent: Decimal
    budget_minor: int
    spend_minor: int
    people: int
    lifted_by_floor: int
    problem: str | None
    problem_words: str | None


class SalaryReviewSpread(BaseModel):
    """The lowest, highest and average increase of the people in the matrix,
    to one decimal, half up, for showing."""

    min: str
    max: str
    average: str


class SalaryReviewMatrixOut(BaseModel):
    id: uuid.UUID
    entity_ref: str
    entity_name: str
    currency: Currency
    option: Option
    budget_minor: int
    spend_minor: int
    difference_minor: int
    within_tolerance: bool
    people: int
    lifted_by_floor: int
    rating_order: bool
    cr_order: bool
    spread: SalaryReviewSpread | None
    rating_weights: dict[str, Decimal]
    cr_weights: dict[str, Decimal]
    ratings: list[str]
    cr_bands: list[str]
    bands: list[SalaryReviewBand]
    cells: list[SalaryReviewCell]
    problems: list[str]
    calculation_id: uuid.UUID
    in_force: bool  # the CPO's approval for its budget points at it
    can_approve: bool


class SalaryReviewBuildOut(SalaryReviewBuildSummary):
    plan_year: int
    rule_versions: dict[str, int]
    benchmark: SalaryReviewBenchmark
    zero_cells: list[SalaryReviewZeroCell]
    budget_percent: Decimal | None
    matrices: list[SalaryReviewMatrixOut]


class SalaryReviewApproved(BaseModel):
    entity_ref: str
    entity_name: str
    currency: Currency
    option: Option
    build_no: int
    budget_minor: int
    spend_minor: int
    people: int
    approved_by: PersonName
    approved_at: datetime
    reason: str | None  # for those who read every build


class SalaryReviewGateCheck(BaseModel):
    name: str
    passed: bool
    message: str


class SalaryReviewDefaultOption(BaseModel):
    option: Option
    rating_weights: dict[str, Decimal]
    cr_weights: dict[str, Decimal]


class SalaryReviewOut(BaseModel):
    plan_year: int
    years: list[int]
    full: bool  # False: the approved totals only (Finance)
    can_build: bool
    can_approve: bool
    rules_ready: bool
    rules_problems: list[str]
    gate: list[SalaryReviewGateCheck]
    default_options: list[SalaryReviewDefaultOption]
    builds: list[SalaryReviewBuildSummary]
    approved: list[SalaryReviewApproved]


# ---- shaping --------------------------------------------------------------------------


def _entity(ref: str) -> str:
    return get_people_directory().entity_name(ref) or ref


def _left_out(found: dict[str, int]) -> list[SalaryReviewLeftOut]:
    return [
        SalaryReviewLeftOut(reason=k, words=REASON_WORDS.get(k, k), people=v)
        for k, v in found.items()
    ]


def _summary(row: SalaryReviewBuild, newest: SalaryReviewBuild | None) -> dict[str, Any]:
    return {
        "id": row.id,
        "build_no": row.build_no,
        "mode": row.mode,
        "built_by": person_name(row.built_by),
        "built_at": row.built_at,
        "people": row.people,
        "in_matrix": row.in_matrix,
        "left_out": _left_out(row.left_out),
        "newest_final": newest is not None and newest.id == row.id,
    }


def shown(percent: Any) -> str:
    """A percentage to one decimal, half up, as the screen and Alex show it."""
    return str(Decimal(str(percent)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def _cell(cell: dict[str, Any]) -> SalaryReviewCell:
    percent = cell["percent"]
    return SalaryReviewCell(**cell, percent_shown=None if percent is None else shown(percent))


def _matrix_out(
    policy: AccessMapPolicy,
    matrix: SalaryReviewMatrix,
    *,
    in_force: bool,
    can_approve: bool,
) -> SalaryReviewMatrixOut:
    calculation = builds.calculation_of(policy.session, matrix)
    out, given = calculation.output, calculation.inputs
    spread = out["spread"]
    return SalaryReviewMatrixOut(
        id=matrix.id,
        entity_ref=matrix.entity_ref,
        entity_name=_entity(matrix.entity_ref),
        currency=matrix.currency,  # type: ignore[arg-type]
        option=matrix.option,  # type: ignore[arg-type]
        budget_minor=matrix.budget_minor,
        spend_minor=matrix.spend_minor,
        difference_minor=out["difference_minor"],
        within_tolerance=matrix.within_tolerance,
        people=matrix.people,
        lifted_by_floor=matrix.lifted_by_floor,
        rating_order=out["checks"]["rating_order"],
        cr_order=out["checks"]["cr_order"],
        spread=SalaryReviewSpread(**{k: shown(spread[k]) for k in ("min", "max", "average")})
        if spread
        else None,
        rating_weights=given["rating_weights"],
        cr_weights=given["cr_weights"],
        ratings=given["ratings"],
        cr_bands=given["cr_bands"],
        bands=[
            SalaryReviewBand(
                grade_band=b["grade_band"],
                share_percent=b["share_percent"],
                budget_minor=b["budget_minor"],
                spend_minor=b["spend_minor"],
                people=b["people"],
                lifted_by_floor=b["lifted_by_floor"],
                problem=b["problem"],
                problem_words=PROBLEM_WORDS.get(b["problem"]) if b["problem"] else None,
            )
            for b in out["bands"]
        ],
        cells=[_cell(c) for c in out["cells"]],
        problems=list(matrix.problems),
        calculation_id=matrix.calculation_id,
        in_force=in_force,
        can_approve=can_approve,
    )


def _build_out(
    policy: AccessMapPolicy, actor: Actor, row: SalaryReviewBuild
) -> SalaryReviewBuildOut:
    session = policy.session
    newest = builds.newest_final(session, row.plan_year)
    in_force = {a.matrix.id for a in builds.approved(session, row.plan_year)}
    approver = builds.may_approve(policy, actor) and newest is not None and newest.id == row.id
    upload = session.get(PayDataUpload, row.benchmark_upload_id)
    if upload is None:  # the foreign key keeps it
        raise ProblemError(404, "not_found")
    settings = row.settings
    return SalaryReviewBuildOut(
        **_summary(row, newest),
        plan_year=row.plan_year,
        rule_versions=row.rule_versions,
        benchmark=SalaryReviewBenchmark(
            upload_id=upload.id,
            version_no=upload.version_no,
            survey_name=upload.survey_name,
            survey_date=upload.survey_date,
        ),
        zero_cells=[SalaryReviewZeroCell(**z) for z in settings.get("zero_cells", [])],
        budget_percent=settings.get("budget_percent"),
        matrices=[
            _matrix_out(
                policy,
                m,
                in_force=m.id in in_force,
                can_approve=approver and m.within_tolerance and not m.problems,
            )
            for m in builds.matrices_of(session, row)
        ],
    )


# ---- reading --------------------------------------------------------------------------


@router.get("/{plan_year}", operation_id="getSalaryReview")
def get_salary_review(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> SalaryReviewOut:
    """The year's merit matrix builds and the options the CPO approved
    (A-244). Finance sees the approved matrices' totals only."""
    session = policy.session
    full = builds.read_year(policy, actor, plan_year)
    problems: list[str] = []
    defaults: list[SalaryReviewDefaultOption] = []
    try:
        _, loaded = builds.year_rules(session, plan_year)
    except ProblemError as refused:
        problems = [e.message for e in refused.errors] if refused.errors else [str(refused)]
    else:
        defaults = [
            SalaryReviewDefaultOption(**o)
            for o in builds.default_options(
                builds.review_ratings(loaded["rating_scale"]),
                [b.code for b in loaded["matrix_design"].cr_bands],
            )
        ]
    newest = builds.newest_final(session, plan_year)
    return SalaryReviewOut(
        plan_year=plan_year,
        years=[py.year for py in plan_years.all_years(session)],
        full=full,
        can_build=builds.may_build(policy, actor),
        can_approve=builds.may_approve(policy, actor),
        rules_ready=not problems,
        rules_problems=problems if full else [],
        gate=[
            SalaryReviewGateCheck(name=c.name, passed=c.passed, message=c.message)
            for c in gate.check(session, plan_year).checks
        ],
        default_options=defaults if full else [],
        builds=(
            [
                SalaryReviewBuildSummary(**_summary(b, newest))
                for b in builds.builds_of(session, plan_year)
            ]
            if full
            else []
        ),
        approved=[
            SalaryReviewApproved(
                entity_ref=a.matrix.entity_ref,
                entity_name=_entity(a.matrix.entity_ref),
                currency=a.matrix.currency,  # type: ignore[arg-type]
                option=a.matrix.option,  # type: ignore[arg-type]
                build_no=a.build.build_no,
                budget_minor=a.matrix.budget_minor,
                spend_minor=a.matrix.spend_minor,
                people=a.matrix.people,
                approved_by=person_name(a.approval.approved_by),
                approved_at=a.approval.approved_at,
                reason=a.approval.reason if full else None,
            )
            for a in builds.approved(session, plan_year)
        ],
    )


@router.get("/{plan_year}/builds/{build_id}", operation_id="getSalaryReviewBuild")
def get_build(
    plan_year: Year,
    build_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> SalaryReviewBuildOut:
    """One build: each budget's options, their cells, the people and cost
    counted in each, spend against budget and the order checks."""
    return _build_out(policy, actor, builds.get_build(policy, actor, plan_year, build_id))


# ---- writing --------------------------------------------------------------------------


@router.post("/{plan_year}/builds", operation_id="buildSalaryReview", status_code=201)
def build(
    plan_year: Year,
    body: SalaryReviewBuildIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> SalaryReviewBuildOut:
    """Rewards builds the year's merit matrices: final through the pay gate,
    what-if at any time (A-241)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = builds.build(
        policy,
        actor,
        year=plan_year,
        settings=builds.Settings(
            mode=body.mode,
            options=[o.model_dump() for o in body.options],
            zero_cells=[z.model_dump() for z in body.zero_cells],
            budget_percent=body.budget_percent,
            band_split=[s.model_dump() for s in body.band_split] if body.band_split else None,
        ),
    )
    return idem.done(201, _build_out(policy, actor, row))  # type: ignore[return-value]


@router.post(
    "/{plan_year}/matrices/{matrix_id}/approve",
    operation_id="approveSalaryReviewMatrix",
    status_code=201,
)
def approve(
    plan_year: Year,
    matrix_id: uuid.UUID,
    body: SalaryReviewApproveIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> SalaryReviewApproved:
    """The CPO approves one option of a budget's matrix (A-244)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = builds.approve(policy, actor, year=plan_year, matrix_id=matrix_id, reason=body.reason)
    matrix = policy.session.get(SalaryReviewMatrix, row.matrix_id)
    the_build = policy.session.get(SalaryReviewBuild, matrix.build_id)  # type: ignore[union-attr]
    out = SalaryReviewApproved(
        entity_ref=row.entity_ref,
        entity_name=_entity(row.entity_ref),
        currency=row.currency,  # type: ignore[arg-type]
        option=matrix.option,  # type: ignore[union-attr, arg-type]
        build_no=the_build.build_no,  # type: ignore[union-attr]
        budget_minor=matrix.budget_minor,  # type: ignore[union-attr]
        spend_minor=matrix.spend_minor,  # type: ignore[union-attr]
        people=matrix.people,  # type: ignore[union-attr]
        approved_by=person_name(row.approved_by),
        approved_at=row.approved_at,
        reason=row.reason,
    )
    return idem.done(201, out)  # type: ignore[return-value]
