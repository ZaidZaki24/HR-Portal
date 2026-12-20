"""Pay access, exports, holds and release dates (docs/api_contract.md, "Pay";
plan R3-1B; owner's answers A-174 to A-188).

Money travels as integers in minor units of its currency (paisa, cents) and
is formatted only for showing. Every look at someone else's pay record is
logged by the service, never here. Every write needs an Idempotency-Key
(T-14); `allowed_actions` says what the caller may do next.
"""

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel, StringConstraints

from app.bonus import pool as bonus_pool
from app.bonus import reading as bonus_reading
from app.packs import access as pack_access
from app.pay import exports, holds, records, release
from app.pay.models import PayHold, PayReleaseDate
from app.paydispute import service as pay_disputes
from app.payroll import service as payroll
from app.platform import runtime_settings, xlsx
from app.platform.access import Actor, DataClass
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.people_source import get_people_directory
from app.platform.units import PersonName, person_name, unit_name
from app.reward import plan_years
from app.salary_review import builds as asr_builds
from app.salary_review import desk_routes as pay_review

router = APIRouter(prefix="/pay", tags=["pay"])

Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
Short = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
PersonRef = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]


# ---- shapes ---------------------------------------------------------------------------


class Window(BaseModel):
    opens: date
    closes: date


class PayOverview(BaseModel):
    """What the Pay destination shows this person (the backend decides)."""

    sees_people: bool  # anyone's pay record, their own included
    sees_totals: bool
    sees_holds: bool
    # The Bonus tab (plan R3-3A): the runs, or anyone's pay record; it opens on
    # the newest plan year.
    sees_bonus: bool
    bonus_year: int | None
    # The Salary review tab (plan R3-4A, A-244): the merit matrix's builds and
    # approved options; Finance the approved totals only.
    sees_salary_review: bool
    # The Pay review tab (plan R3-4B): the whole desk, one's own sheet, a step
    # in one, or one's own salary letter.
    sees_pay_review: bool
    # The Payroll tab (plan R3-5A): Rewards, the CPO and the Group CEO; Finance
    # the files' control totals (A-276).
    sees_payroll: bool
    # The Disputes tab (plan R3-5B, A-282): one's own pay disputes and what one
    # may still dispute; the disputes Rewards, the HRBP or the CPO handle.
    sees_disputes: bool
    # The Committee packs tab (plan R3-5C, A-302, A-306): Rewards, the CPO
    # and the Group CEO every pack, the People Committee its own.
    sees_packs: bool
    can_raise_holds: bool
    can_export: bool
    review_window: Window | None
    review_window_open: bool
    own_pay_released: bool


class SegmentOut(BaseModel):
    starts_on: date
    ends_on: date | None
    entity_name: str | None
    unit_name: str | None
    grade: str


class LeaveOut(BaseModel):
    starts_on: date
    ends_on: date


class PayPersonOut(BaseModel):
    person: PersonName
    unit_name: str | None
    grade: str
    currency: Literal["PKR", "USD"]
    monthly_base: int  # minor units
    fte: Decimal
    segments: int
    # Why this person may see it (A-180), e.g. "HRBP of the person's unit".
    seen_as: str


class PayRecordOut(PayPersonOut):
    segment_list: list[SegmentOut]
    unpaid_leave: list[LeaveOut]


class PayPeople(BaseModel):
    people: list[PayPersonOut]


class TotalOut(BaseModel):
    unit_name: str | None
    currency: Literal["PKR", "USD"]
    people: int
    monthly_base: int  # sum, minor units


class PayTotals(BaseModel):
    totals: list[TotalOut]


class ExportIn(BaseModel):
    reason: Reason


class ExportOut(BaseModel):
    id: uuid.UUID
    at: datetime
    rows: int
    file_name: str


class HoldIn(BaseModel):
    person_ref: PersonRef
    hold_type: Literal["compliance", "disciplinary", "other"]
    applies_to: Literal["bonus", "increment", "both"]
    case_reference: Short
    reason: Reason


class LiftIn(BaseModel):
    reason: Reason


class HoldOut(BaseModel):
    id: uuid.UUID
    person: PersonName
    unit_name: str | None
    hold_type: Literal["compliance", "disciplinary", "other"]
    applies_to: Literal["bonus", "increment", "both"]
    case_reference: str
    reason: str
    status: Literal["raised", "lifted"]
    raised_by: PersonName
    raised_at: datetime
    lifted_by: PersonName | None
    lifted_at: datetime | None
    lift_reason: str | None
    allowed_actions: list[str]  # lift


class HoldList(BaseModel):
    holds: list[HoldOut]
    can_raise: bool


class HoldCandidate(BaseModel):
    person_ref: str
    display_name: str
    unit_name: str | None


class ReleaseDateOut(BaseModel):
    kind: Literal["ratings", "pay"]
    release_on: date
    reason: str
    set_by: PersonName
    set_at: datetime


class ReleaseDates(BaseModel):
    plan_year: int
    ratings: ReleaseDateOut | None
    pay: ReleaseDateOut | None
    ratings_released: bool
    pay_released: bool
    history: list[ReleaseDateOut]
    can_set: bool


class ReleaseDateIn(BaseModel):
    kind: Literal["ratings", "pay"]
    release_on: date
    reason: Reason


def person_out(row: records.PayRow) -> PayPersonOut:
    rec = row.record
    return PayPersonOut(
        person=person_name(row.person.ref),
        unit_name=unit_name(row.person.unit_ref),
        grade=row.person.grade,
        currency=rec.currency,
        monthly_base=rec.monthly_base,
        fte=rec.fte,
        segments=len(rec.segments),
        seen_as=records.RULE_WORDS.get(row.rule, row.rule),
    )


def hold_out(policy: AccessMapPolicy, actor: Actor, hold: PayHold) -> HoldOut:
    entry = policy.entry(hold.person_ref)
    return HoldOut(
        id=hold.id,
        person=person_name(hold.person_ref),
        unit_name=unit_name(entry.unit_ref) if entry else None,
        hold_type=hold.hold_type,  # type: ignore[arg-type]
        applies_to=hold.applies_to,  # type: ignore[arg-type]
        case_reference=hold.case_reference,
        reason=hold.reason,
        status=hold.status,  # type: ignore[arg-type]
        raised_by=person_name(hold.raised_by),
        raised_at=hold.raised_at,
        lifted_by=person_name(hold.lifted_by) if hold.lifted_by else None,
        lifted_at=hold.lifted_at,
        lift_reason=hold.lift_reason,
        allowed_actions=holds.allowed_actions(policy, actor, hold),
    )


def date_out(row: PayReleaseDate | None) -> ReleaseDateOut | None:
    if row is None:
        return None
    return ReleaseDateOut(
        kind=row.kind,  # type: ignore[arg-type]
        release_on=row.release_on,
        reason=row.reason,
        set_by=person_name(row.set_by),
        set_at=row.set_at,
    )


def release_out(policy: AccessMapPolicy, actor: Actor, year: int) -> ReleaseDates:
    found = release.dates(policy.session, year)
    return ReleaseDates(
        plan_year=year,
        ratings=date_out(found.ratings),
        pay=date_out(found.pay),
        ratings_released=release.released(policy.session, "ratings", year),
        pay_released=release.released(policy.session, "pay", year),
        history=[d for d in (date_out(r) for r in found.history) if d is not None],
        can_set=release.may_set(policy, actor),
    )


# ---- the destination ------------------------------------------------------------------


@router.get("", operation_id="getPayOverview")
def get_overview(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PayOverview:
    """Which parts of Pay this person may use, and the window and release state."""
    window = runtime_settings.get(policy.session, "salary_review_window")
    seen = policy.visible(actor, DataClass.PAY)
    years = plan_years.all_years(policy.session)
    return PayOverview(
        sees_people=seen.everyone or bool(seen.person_refs) or bool(seen.unit_refs),
        sees_totals=records.may_total(policy, actor, None)
        or any(records.may_total(policy, actor, u) for u in seen.unit_refs),
        sees_holds=holds.may_read(policy, actor),
        sees_bonus=bool(years)
        and (
            bonus_reading.tab_shown(policy, actor)
            or bonus_pool.has_something_to_see(policy, actor)  # plan R3-3B
        ),
        bonus_year=years[0].year if years else None,
        sees_salary_review=bool(years)
        and (asr_builds.may_read(policy, actor) or asr_builds.may_read_totals(policy, actor)),
        sees_pay_review=bool(years) and pay_review.has_something_to_see(policy, actor),
        sees_payroll=bool(years) and payroll.may_read_totals(policy, actor),
        sees_disputes=bool(years)
        and pay_disputes.has_something_to_see(policy, actor, years[0].year),
        sees_packs=bool(years) and pack_access.sees_packs(policy, actor),
        can_raise_holds=holds.may_raise(policy, actor),
        can_export=exports.may_export(policy, actor),
        review_window=Window(opens=window.opens, closes=window.closes) if window else None,
        review_window_open=release.review_window_open(policy.session),
        own_pay_released=release.released(policy.session, "pay", None),
    )


@router.get("/people", operation_id="listPayPeople")
def list_people(
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PayPeople:
    """Everyone whose pay the caller may see (section 12), each look logged."""
    rows = records.people(policy, actor, request.url.path)
    return PayPeople(people=[person_out(r) for r in rows])


@router.get("/people/{person_ref}", operation_id="getPayRecord")
def get_record(
    person_ref: str,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PayRecordOut:
    """One person's pay record: 404 unless the caller may see it."""
    row = records.one(policy, actor, person_ref, request.url.path)
    directory = get_people_directory()
    return PayRecordOut(
        **person_out(row).model_dump(),
        segment_list=[
            SegmentOut(
                starts_on=s.starts_on,
                ends_on=s.ends_on,
                entity_name=directory.entity_name(s.entity_ref),
                unit_name=unit_name(s.unit_ref),
                grade=s.grade,
            )
            for s in row.record.segments
        ],
        unpaid_leave=[
            LeaveOut(starts_on=u.starts_on, ends_on=u.ends_on) for u in row.record.unpaid_leave
        ],
    )


@router.get("/totals", operation_id="getPayTotals")
def get_totals(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PayTotals:
    """Counts and sums of monthly base salary by unit and currency, never a name (A-186)."""
    return PayTotals(
        totals=[
            TotalOut(
                unit_name=unit_name(t.unit_ref),
                currency=t.currency,  # type: ignore[arg-type]
                people=t.people,
                monthly_base=t.monthly_base,
            )
            for t in records.totals(policy, actor)
        ]
    )


# ---- exports (R-06, A-181) ------------------------------------------------------------


@router.post("/exports", operation_id="exportPay", status_code=201)
def export_pay(
    body: ExportIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ExportOut:
    """Record an export with its reason; fetch its file within ten minutes."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    made = exports.record(policy, actor, body.reason)
    out = ExportOut(id=made.id, at=made.at, rows=made.rows, file_name=made.file_name)
    return idem.done(201, out)  # type: ignore[return-value]


@router.get(
    "/exports/{export_id}/file",
    operation_id="getPayExportFile",
    response_class=Response,
    responses={200: {"content": {xlsx.MEDIA_TYPE: {}}, "description": "The export"}},
)
def get_export_file(
    export_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> Response:
    """The export's Excel file, headed with who, when and why; for its maker only."""
    content, name = exports.build(policy, actor, export_id)
    return Response(
        content=content,
        media_type=xlsx.MEDIA_TYPE,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}",
            "Cache-Control": "no-store",
        },
    )


# ---- holds (F58; A-182 to A-184) ------------------------------------------------------


@router.get("/holds", operation_id="listPayHolds")
def list_holds(
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> HoldList:
    """Every hold, open ones first; every look audited."""
    found = holds.list_holds(policy, actor, request.url.path)
    return HoldList(
        holds=[hold_out(policy, actor, h) for h in found], can_raise=holds.may_raise(policy, actor)
    )


@router.get("/holds/candidates", operation_id="searchPayHoldPeople")
def hold_candidates(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    q: Annotated[str, Query(max_length=100)] = "",
) -> list[HoldCandidate]:
    """People Compliance may put a hold on, by name or reference."""
    return [
        HoldCandidate(
            person_ref=p.ref, display_name=p.display_name, unit_name=unit_name(p.unit_ref)
        )
        for p in holds.candidates(policy, actor, q)
    ]


@router.get("/holds/{hold_id}", operation_id="getPayHold")
def get_hold(
    hold_id: uuid.UUID,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> HoldOut:
    return hold_out(policy, actor, holds.get(policy, actor, hold_id, request.url.path))


@router.post("/holds", operation_id="raisePayHold", status_code=201)
def raise_hold(
    body: HoldIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> HoldOut:
    """Compliance puts a person's bonus, increment or both on hold (A-182)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    hold = holds.raise_hold(
        policy,
        actor,
        person_ref=body.person_ref,
        hold_type=body.hold_type,
        applies_to=body.applies_to,
        case_reference=body.case_reference,
        reason=body.reason,
    )
    return idem.done(201, hold_out(policy, actor, hold))  # type: ignore[return-value]


@router.post("/holds/{hold_id}/lift", operation_id="liftPayHold")
def lift_hold(
    hold_id: uuid.UUID,
    body: LiftIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> HoldOut:
    """Compliance lifts a hold, with a reason (A-183)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    hold = holds.lift(policy, actor, hold_id, reason=body.reason)
    return idem.done(200, hold_out(policy, actor, hold))  # type: ignore[return-value]


# ---- release dates (A-179) ------------------------------------------------------------


@router.get("/release-dates/{plan_year}", operation_id="getReleaseDates")
def get_release_dates(
    plan_year: int,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> ReleaseDates:
    """The plan year's ratings and pay release dates; everyone signed in reads them."""
    return release_out(policy, actor, plan_year)


@router.post("/release-dates/{plan_year}", operation_id="setReleaseDate")
def set_release_date(
    plan_year: int,
    body: ReleaseDateIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ReleaseDates:
    """The CPO sets or moves one release date, with a reason; a new row each time."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    release.set_date(
        policy,
        actor,
        year=plan_year,
        kind=body.kind,
        release_on=body.release_on,
        reason=body.reason,
    )
    return idem.done(200, release_out(policy, actor, plan_year))  # type: ignore[return-value]
