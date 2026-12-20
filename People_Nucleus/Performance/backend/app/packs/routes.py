"""Committee packs through the API (docs/api_contract.md, "Pay: committee
packs"; plan R3-5C; owner's answers A-298 to A-306).

Money travels as integers in minor units (paisa, cents); percentages as text
to one decimal, as the screens show them. Rewards and the CPO make packs;
Rewards, the CPO and the Group CEO read every pack, the People Committee its
own; anyone else is answered 404 (section 12: Finance sees nothing). A look
at a pack naming ELT members is logged; a download asks a reason and is
logged as an export. Every write needs an Idempotency-Key (T-14).
"""

import uuid
from datetime import datetime
from typing import Annotated, Any, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, Path, Response
from pydantic import BaseModel, StringConstraints

from app.packs import access, service
from app.packs.models import COMMITTEE_WORDS, PURPOSE_MAX, CommitteePack
from app.platform import xlsx
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.units import PersonName, person_name

router = APIRouter(prefix="/pay/packs", tags=["packs"])

Year = Annotated[int, Path(ge=2020, le=2100)]
Committee = Literal["board", "people_committee", "veon_remco"]
SectionStatus = Literal["final", "not_final", "missing"]
Purpose = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=PURPOSE_MAX)
]
Reason = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=service.REASON_MAX)
]


# ---- the figures ---------------------------------------------------------------------------


class PackSection(BaseModel):
    status: SectionStatus
    words: str


class PackPoolDecision(BaseModel):
    decision: str
    reason: str
    decided_by: str | None
    decided_on: str


class PackPool(BaseModel):
    currency: str
    people: int
    without_target: int
    calculated: int
    pool_at_target_minor: int
    jw_score_percent: str | None
    funded_minor: int | None
    used_minor: int
    remaining_minor: int | None
    decision: PackPoolDecision | None


class PackPaid(BaseModel):
    currency: str
    people: int
    payout_minor: int


class PackBonusPool(PackSection):
    run_no: int | None
    pools: list[PackPool]
    paid: list[PackPaid]


class PackShare(BaseModel):
    code: str
    count: int
    percent: str | None
    target: str | None
    difference: str | None
    flag: Literal["on", "above", "below"] | None


class PackDistribution(BaseModel):
    rated: int
    with_rating: int
    not_proposed: int
    applies: bool
    shares: list[PackShare]


class PackUnit(PackDistribution):
    unit_ref: str
    unit_name: str | None


class PackEltRating(BaseModel):
    person_ref: str
    name: str
    unit_name: str | None
    code: str


class PackRatings(PackSection):
    scale_version: int | None = None
    order: list[str] = []
    targets_set: bool = False
    tolerance: str | None = None
    min_people: int | None = None
    overall: PackDistribution | None = None
    units: list[PackUnit]
    elt: list[PackEltRating]


class PackCell(BaseModel):
    grade_band: str
    rating: str
    cr_band: str
    percent: str | None
    zero: bool
    people: int
    cost_minor: int


class PackOption(BaseModel):
    option: str
    spend_minor: int
    people: int
    lifted_by_floor: int
    within_tolerance: bool


class PackBudget(BaseModel):
    entity_ref: str
    entity_name: str
    currency: str
    status: Literal["approved", "waiting"]
    build_no: int
    option: str | None
    approved_by: str | None
    approved_on: str | None
    budget_minor: int
    spend_minor: int | None
    people: int | None
    lifted_by_floor: int | None
    within_tolerance: bool | None
    cells: list[PackCell]
    options: list[PackOption]


class PackMeritMatrix(PackSection):
    budgets: list[PackBudget]


class PackFairnessGroup(BaseModel):
    label: str
    people: int
    top: int
    rate: str | None
    ratio: str | None
    status: Literal["pass", "fail", "too_few"]


class PackFairnessDimension(BaseModel):
    dimension: str
    not_recorded: int
    failed: bool
    groups: list[PackFairnessGroup]


class PackFairnessReport(BaseModel):
    report_id: uuid.UUID
    basis: str
    run_on: str
    people: int
    failed: bool
    median_percent: str | None
    dimensions: list[PackFairnessDimension]


class PackFairnessItem(BaseModel):
    kind: Literal["ratings", "increments"]
    status: SectionStatus
    words: str
    report: PackFairnessReport | None


class PackFairness(PackSection):
    reports: list[PackFairnessItem]


class PackRatingCounts(BaseModel):
    in_scope: int
    left_out: int
    rated: int
    acknowledged: int
    disputes_raised: int
    disputes_decided: int
    disputes_open: int


class PackBonusCounts(BaseModel):
    run_no: int
    in_force: bool
    eligible: int
    calculated: int
    not_calculated: int
    kept_back: int | None
    paid: int
    totals: list[PackPaid]


class PackIncrementCurrency(BaseModel):
    currency: str
    people: int
    budget_minor: int
    spend_minor: int
    promoted: int
    promotion_monthly_minor: int


class PackIncrementCounts(BaseModel):
    desk_no: int
    signed_off: bool
    people: int
    promoted: int
    by_currency: list[PackIncrementCurrency]


class PackLetterCounts(BaseModel):
    released: bool
    letters: int
    shown: int
    kept_back: int
    acknowledged: int


class PackPayrollCounts(BaseModel):
    element: Literal["bonus", "merit", "promotion"]
    files: int
    approved: int
    reconciled: int


class PackCycle(PackSection):
    ratings: PackRatingCounts
    bonus: PackBonusCounts | None
    increments: PackIncrementCounts | None
    bonus_letters: PackLetterCounts | None
    salary_letters: PackLetterCounts | None
    payroll: list[PackPayrollCounts]


class PackCompSum(BaseModel):
    people: int
    in_review: int
    with_bonus: int
    annual_base_minor: int
    new_annual_base_minor: int
    bonus_minor: int
    total_minor: int


class PackCompGroup(PackCompSum):
    entity_ref: str
    entity_name: str
    grade_band: str | None


class PackCompPerson(BaseModel):
    person_ref: str
    name: str
    entity_ref: str
    entity_name: str
    grade_band: str | None
    in_review: bool
    increase_percent: str | None
    promotion_percent: str | None
    annual_base_minor: int
    new_annual_base_minor: int
    bonus_minor: int | None
    total_minor: int


class PackCompCurrency(BaseModel):
    currency: str
    calculation_id: uuid.UUID
    elt: list[PackCompPerson]
    groups: list[PackCompGroup]
    total: PackCompSum


class PackTotalCompensation(PackSection):
    currencies: list[PackCompCurrency]
    pay_review: bool = False  # none yet: nobody has a grade band


class PackFigures(BaseModel):
    bonus_pool: PackBonusPool
    ratings: PackRatings
    merit_matrix: PackMeritMatrix
    fairness: PackFairness
    cycle: PackCycle
    total_compensation: PackTotalCompensation


# ---- packs ----------------------------------------------------------------------------------


class PackSummary(BaseModel):
    id: uuid.UUID
    plan_year: int
    committee: Committee
    committee_words: str
    pack_no: int
    purpose: str
    named: bool
    made_by: PersonName
    made_at: datetime
    figures_sha256: str
    statuses: dict[str, SectionStatus]


class PackDetail(PackSummary):
    intact: bool  # the figures still match their SHA-256 (A-301)
    figures: PackFigures


class PackBlocker(BaseModel):
    check: str
    message: str


class PacksOut(BaseModel):
    plan_year: int
    years: list[int]
    can_make: bool
    committees: list[Committee]  # whose packs this person reads
    not_ready: list[PackBlocker]  # for a maker: what keeps a pack from being made
    packs: list[PackSummary]


class PackMakeIn(BaseModel):
    committee: Committee
    purpose: Purpose


class PackDownloadIn(BaseModel):
    reason: Reason


class PackDownloadOut(BaseModel):
    download_id: uuid.UUID
    at: datetime
    file_name: str


def summary(pack: CommitteePack) -> PackSummary:
    stored = pack.figures.get("sections", {})
    return PackSummary(
        id=pack.id,
        plan_year=pack.plan_year,
        committee=pack.committee,  # type: ignore[arg-type]
        committee_words=COMMITTEE_WORDS[pack.committee],
        pack_no=pack.pack_no,
        purpose=pack.purpose,
        named=pack.named,
        made_by=person_name(pack.made_by),
        made_at=pack.made_at,
        figures_sha256=pack.figures_sha256,
        statuses={k: v["status"] for k, v in stored.items()},
    )


def detail(pack: CommitteePack) -> PackDetail:
    return PackDetail(
        **summary(pack).model_dump(),
        intact=service.intact(pack),
        figures=PackFigures.model_validate(pack.figures["sections"]),
    )


def overview(policy: AccessMapPolicy, actor: Actor, year: int) -> PacksOut:
    service.require_reader(policy, actor)
    can_make = access.may_make(policy, actor)
    return PacksOut(
        plan_year=year,
        years=service.years_of(policy, actor),
        can_make=can_make,
        committees=access.readable(policy, actor),  # type: ignore[arg-type]
        not_ready=[
            PackBlocker(check=c.name, message=c.message)
            for c in access.blockers(policy.session, year)
        ]
        if can_make
        else [],
        packs=[summary(p) for p in service.packs_of(policy, actor, year)],
    )


def _done(idem: Idempotency, status: int, out: BaseModel) -> Any:
    return idem.done(status, out)


# ---- reading --------------------------------------------------------------------------------


@router.get(
    "/downloads/{download_id}",
    operation_id="getCommitteePackFile",
    response_class=Response,
    responses={200: {"content": {xlsx.MEDIA_TYPE: {}}, "description": "The pack"}},
)
def get_pack_file(
    download_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> Response:
    """The pack's workbook, built from its stored figures and headed with who
    downloads it, when and why; for that person, within ten minutes."""
    content, name = service.download(policy, actor, download_id)
    return Response(
        content=content,
        media_type=xlsx.MEDIA_TYPE,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}",
            "Cache-Control": "no-store",
        },
    )


@router.get("/{plan_year}", operation_id="getCommitteePacks")
def get_packs(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PacksOut:
    """The year's packs this person reads and, for a maker, what keeps one
    from being made."""
    return overview(policy, actor, plan_year)


@router.get("/{plan_year}/{pack_id}", operation_id="getCommitteePack")
def get_pack(
    plan_year: Year,
    pack_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PackDetail:
    """One pack with its figures as they stood when it was made; a look at a
    pack naming ELT members is logged."""
    pack = service.get_pack(policy, actor, plan_year, pack_id, f"/pay/packs/{plan_year}/{pack_id}")
    return detail(pack)


# ---- writing --------------------------------------------------------------------------------


@router.post("/{plan_year}", operation_id="makeCommitteePack", status_code=201)
def make_pack(
    plan_year: Year,
    body: PackMakeIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PackSummary:
    """Rewards or the CPO makes a pack for a committee, saying what it is for,
    once the year's ratings and published scorecards are locked (A-300). The
    answer is the pack's summary: no figure is kept with the idempotency key,
    as with pay exports; read the pack for its figures."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    pack = service.make(
        policy, actor, year=plan_year, committee=body.committee, purpose=body.purpose
    )
    return _done(idem, 201, summary(pack))


@router.post(
    "/{plan_year}/{pack_id}/downloads", operation_id="downloadCommitteePack", status_code=201
)
def download_pack(
    plan_year: Year,
    pack_id: uuid.UUID,
    body: PackDownloadIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PackDownloadOut:
    """Record a download with its reason (logged as an export); fetch its file
    within ten minutes."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    made = service.record_download(policy, actor, plan_year, pack_id, body.reason)
    return _done(
        idem, 201, PackDownloadOut(download_id=made.id, at=made.at, file_name=made.file_name)
    )
