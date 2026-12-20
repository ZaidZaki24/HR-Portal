"""Reference files for pay (docs/api_contract.md, "Reference files", plan
R3-1C): the market benchmark and the sales-commission population.

A file is the request body (the .xlsx itself), its name URL-encoded in
X-File-Name, as for scorecard results (A-124). Amounts travel as integers in
minor units of their currency (paisa, cents) and are formatted only for
showing. Every write needs an Idempotency-Key (T-14); `allowed_actions` says
what the caller may do next.
"""

import uuid
from datetime import date, datetime
from typing import Annotated, Literal
from urllib.parse import quote, unquote

from fastapi import APIRouter, Depends, Header, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field, StringConstraints

from app.paydata import service, templates
from app.paydata.models import PayDataUpload
from app.platform import xlsx
from app.platform.access import Action, Actor
from app.platform.access_policy import KIND_BENCHMARK, KIND_COMMISSION_POPULATION, AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.problems import FieldError, ProblemError
from app.platform.units import PersonName, default_plan_year, person_name, unit_name
from app.platform.working_days import PAKISTAN

router = APIRouter(prefix="/pay-data", tags=["reference files"])

PlanYear = Annotated[int, Field(ge=2020, le=2100)]
Quarter = Annotated[int, Field(ge=1, le=4)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
XLSX_BODY = {
    "requestBody": {
        "required": True,
        "content": {xlsx.MEDIA_TYPE: {"schema": {"type": "string", "format": "binary"}}},
    }
}


# ---- shapes ---------------------------------------------------------------------------


class PayDataUploadOut(BaseModel):
    id: uuid.UUID
    kind: Literal["benchmark", "commission_population"]
    file_name: str
    row_count: int
    plan_year: int | None
    quarter: int | None
    version_no: int | None
    survey_name: str | None
    survey_date: date | None
    # Section 15: a benchmark older than 18 months blocks pay recommendations
    # (R3-4); here it is only shown.
    age_months: int | None
    # Older than the age limit in force (section 15, A-333); benchmarks only.
    older_than_limit: bool | None
    uploaded_at: datetime
    maker: PersonName
    check_state: Literal["waiting", "approved", "rejected"]
    checker: PersonName | None
    checked_at: datetime | None
    check_reason: str | None
    in_force: bool
    allowed_actions: list[str]  # approve, reject


class BenchmarkList(BaseModel):
    max_age_months: int
    # The plan year whose matrix_design sets the limit; None: the BRD's 18 (A-333).
    max_age_plan_year: int | None
    can_load: bool
    versions: list[PayDataUploadOut]


class RateOut(BaseModel):
    job_code: str
    job_title: str
    grade: str
    currency: Literal["PKR", "USD"]
    # Annual base salary in minor units (paisa, cents).
    p25: int
    p50: int
    p75: int
    range_min: int | None
    range_mid: int | None
    range_max: int | None


class BenchmarkDetail(BaseModel):
    upload: PayDataUploadOut
    rates: list[RateOut]


class CommissionList(BaseModel):
    plan_year: int
    can_load: bool
    lists: list[PayDataUploadOut]


class MemberOut(BaseModel):
    person: PersonName
    unit_name: str | None
    plan_name: str


class CommissionDetail(BaseModel):
    upload: PayDataUploadOut
    members: list[MemberOut]


class PayDataRejectIn(BaseModel):
    reason: Reason


def today() -> date:
    return datetime.now(PAKISTAN).date()


def upload_out(
    policy: AccessMapPolicy, actor: Actor, upload: PayDataUpload, in_force: set[uuid.UUID]
) -> PayDataUploadOut:
    survey = upload.survey_date
    limit = service.age_limit(policy.session).months if survey else None
    return PayDataUploadOut(
        id=upload.id,
        kind=upload.kind,  # type: ignore[arg-type]
        file_name=upload.file_name,
        row_count=upload.row_count,
        plan_year=upload.plan_year,
        quarter=upload.quarter,
        version_no=upload.version_no,
        survey_name=upload.survey_name,
        survey_date=survey,
        age_months=service.age_in_months(survey, today()) if survey else None,
        older_than_limit=service.too_old(survey, today(), limit) if survey and limit else None,
        uploaded_at=upload.uploaded_at,
        maker=person_name(upload.maker_person_ref),
        check_state=upload.check_state,  # type: ignore[arg-type]
        checker=person_name(upload.checker_person_ref) if upload.checker_person_ref else None,
        checked_at=upload.checked_at,
        check_reason=upload.check_reason,
        in_force=upload.id in in_force,
        allowed_actions=service.allowed_actions(policy, actor, upload),
    )


def one_out(policy: AccessMapPolicy, actor: Actor, upload: PayDataUpload) -> PayDataUploadOut:
    return upload_out(policy, actor, upload, service.in_force_ids(policy.session, [upload]))


def template_response(content: bytes, name: str) -> Response:
    return Response(
        content=content,
        media_type=xlsx.MEDIA_TYPE,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"},
    )


def invalid(errors: list[FieldError]) -> ProblemError:
    code = errors[0].code if len({e.code for e in errors}) == 1 else "validation_failed"
    return ProblemError(422, code, "Some answers need changing.", errors)


def file_name_of(header: str | None) -> str:
    name = unquote(header or "").strip()
    if (error := xlsx.invalid_file_name(name, ".xlsx file")) is not None:
        raise invalid([error])
    return name


# ---- the benchmark --------------------------------------------------------------------


@router.get("/benchmarks", operation_id="listBenchmarks")
def list_benchmarks(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> BenchmarkList:
    """Every benchmark version, newest first, and which one is in force."""
    service.require_read(policy, actor, KIND_BENCHMARK)
    found = service.benchmarks(policy.session)
    in_force = service.in_force_ids(policy.session, found)
    limit = service.age_limit(policy.session)
    return BenchmarkList(
        max_age_months=limit.months,
        max_age_plan_year=limit.plan_year,
        can_load=service.may(policy, actor, Action.CREATE, KIND_BENCHMARK),
        versions=[upload_out(policy, actor, u, in_force) for u in found],
    )


@router.get(
    "/benchmarks/template",
    operation_id="getBenchmarkTemplate",
    response_class=Response,
    responses={200: {"content": {xlsx.MEDIA_TYPE: {}}, "description": "The template"}},
)
def get_benchmark_template(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> Response:
    """The blank benchmark file (A-170)."""
    service.require_load(policy, actor, KIND_BENCHMARK)
    return template_response(templates.benchmark_template(), "Benchmark template.xlsx")


@router.get("/benchmarks/{upload_id}", operation_id="getBenchmark")
def get_benchmark(
    upload_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> BenchmarkDetail:
    """One version and its rows."""
    upload = service.get(policy, actor, upload_id, KIND_BENCHMARK)
    return BenchmarkDetail(
        upload=one_out(policy, actor, upload),
        rates=[
            RateOut(
                job_code=r.job_code,
                job_title=r.job_title,
                grade=r.job_grade,
                currency=r.currency,  # type: ignore[arg-type]
                p25=r.p25,
                p50=r.p50,
                p75=r.p75,
                range_min=r.range_min,
                range_mid=r.range_mid,
                range_max=r.range_max,
            )
            for r in service.rates(policy.session, upload)
        ],
    )


@router.post(
    "/benchmarks/upload",
    operation_id="uploadBenchmark",
    status_code=201,
    openapi_extra=XLSX_BODY,
)
def upload_benchmark(
    data: Annotated[bytes, Depends(xlsx.body)],
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
    x_file_name: Annotated[str | None, Header()] = None,
    x_survey_name: Annotated[str | None, Header()] = None,
    x_survey_date: Annotated[str | None, Header()] = None,
) -> PayDataUploadOut:
    """Load a filled-in benchmark file as a new version (A-170). The survey's
    name and date (YYYY-MM-DD) come URL-encoded in their headers. It waits
    for a second Rewards person (A-167); one wrong row refuses the file."""
    survey_name = unquote(x_survey_name or "").strip()
    raw_date = unquote(x_survey_date or "").strip()
    sha256 = xlsx.sha256(data)
    request = {"file_name": x_file_name, "sha256": sha256, "survey": [survey_name, raw_date]}
    if (replay := idem.begin(request)) is not None:
        return replay  # type: ignore[return-value]
    service.require_load(policy, actor, KIND_BENCHMARK)
    try:
        survey_date: date | None = date.fromisoformat(raw_date)
    except ValueError:
        survey_date = None
    file_name = unquote(x_file_name or "").strip()
    errors = service.survey_errors(survey_name, survey_date, today())
    if (file_error := xlsx.invalid_file_name(file_name, ".xlsx file")) is not None:
        errors.insert(0, file_error)
    if errors:
        raise invalid(errors)
    checked = templates.read_benchmark(data)
    upload = service.load_benchmark(
        policy,
        actor,
        file_name=file_name,
        survey_name=survey_name,
        survey_date=survey_date,  # type: ignore[arg-type]
        checked=checked,
    )
    return idem.done(201, one_out(policy, actor, upload))  # type: ignore[return-value]


# ---- the commission population --------------------------------------------------------


@router.get("/commission", operation_id="listCommissionLists")
def list_commission(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    plan_year: Annotated[PlanYear | None, Query()] = None,
) -> CommissionList:
    """Every list of the plan year, by quarter, newest first in each, and
    which is in force."""
    service.require_read(policy, actor, KIND_COMMISSION_POPULATION)
    year = plan_year or default_plan_year(policy.session)
    found = service.commission_lists(policy.session, year)
    in_force = service.in_force_ids(policy.session, found)
    return CommissionList(
        plan_year=year,
        can_load=service.may(policy, actor, Action.CREATE, KIND_COMMISSION_POPULATION),
        lists=[upload_out(policy, actor, u, in_force) for u in found],
    )


@router.get(
    "/commission/template",
    operation_id="getCommissionTemplate",
    response_class=Response,
    responses={200: {"content": {xlsx.MEDIA_TYPE: {}}, "description": "The template"}},
)
def get_commission_template(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    plan_year: Annotated[PlanYear, Query()],
    quarter: Annotated[Quarter, Query()],
) -> Response:
    """The blank commission-population file for a quarter (A-171)."""
    service.require_load(policy, actor, KIND_COMMISSION_POPULATION)
    return template_response(
        templates.commission_template(plan_year, quarter),
        f"Commission population Q{quarter} {plan_year}.xlsx",
    )


@router.get("/commission/{upload_id}", operation_id="getCommissionList")
def get_commission(
    upload_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> CommissionDetail:
    """One list and the people on it."""
    upload = service.get(policy, actor, upload_id, KIND_COMMISSION_POPULATION)
    entries = {
        m.person_ref: policy.entry(m.person_ref) for m in service.members(policy.session, upload)
    }
    return CommissionDetail(
        upload=one_out(policy, actor, upload),
        members=[
            MemberOut(
                person=person_name(m.person_ref),
                unit_name=unit_name(entries[m.person_ref].unit_ref)
                if entries[m.person_ref]
                else None,
                plan_name=m.plan_name,
            )
            for m in service.members(policy.session, upload)
        ],
    )


@router.post(
    "/commission/upload",
    operation_id="uploadCommissionList",
    status_code=201,
    openapi_extra=XLSX_BODY,
)
def upload_commission(
    data: Annotated[bytes, Depends(xlsx.body)],
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
    plan_year: Annotated[PlanYear, Query()],
    quarter: Annotated[Quarter, Query()],
    x_file_name: Annotated[str | None, Header()] = None,
) -> PayDataUploadOut:
    """Load a quarter's full list (A-171). It waits for a second Rewards
    person (A-167); one wrong row refuses the file."""
    request = {
        "file_name": x_file_name,
        "sha256": xlsx.sha256(data),
        "plan_year": plan_year,
        "quarter": quarter,
    }
    if (replay := idem.begin(request)) is not None:
        return replay  # type: ignore[return-value]
    service.require_load(policy, actor, KIND_COMMISSION_POPULATION)
    file_name = file_name_of(x_file_name)
    checked = templates.read_commission(policy, data)
    upload = service.load_commission(
        policy, actor, file_name=file_name, plan_year=plan_year, quarter=quarter, checked=checked
    )
    return idem.done(201, one_out(policy, actor, upload))  # type: ignore[return-value]


# ---- checking ---------------------------------------------------------------------------


@router.post("/uploads/{upload_id}/approve", operation_id="approvePayDataUpload")
def approve_upload(
    upload_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayDataUploadOut:
    """A second Rewards person approves the file; it is in force unless a
    newer one is (A-167, A-170, A-171)."""
    if (replay := idem.begin({"upload_id": str(upload_id)})) is not None:
        return replay  # type: ignore[return-value]
    upload = service.approve(policy, actor, upload_id)
    return idem.done(200, one_out(policy, actor, upload))  # type: ignore[return-value]


@router.post("/uploads/{upload_id}/reject", operation_id="rejectPayDataUpload")
def reject_upload(
    upload_id: uuid.UUID,
    body: PayDataRejectIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayDataUploadOut:
    """A second Rewards person rejects the file, with a reason; it never
    counts and its maker is told."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    upload = service.reject(policy, actor, upload_id, body.reason)
    return idem.done(200, one_out(policy, actor, upload))  # type: ignore[return-value]
