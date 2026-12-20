"""Reference files for pay (plan R3-1C): loading, checking and what is in
force (docs/domain_model.md, "Reference files"; owner's answers A-165 to
A-173 of 26 Oct 2026).

- Rewards loads a checked file; it counts only once a second Rewards person
  approves it, never the one who loaded it. A rejection needs a reason, and
  the maker is told (A-167).
- Rewards, the CPO and the Group CEO read them (A-168). Nothing here is a
  person's own pay, and nothing is exported: only blank templates download.
- In force: among approved files, the newest loaded. For the benchmark, the
  highest version number; for the commission population, per plan year and
  quarter (A-170, A-171). Release 3's engine reads them through
  `benchmark_in_force` and `commission_in_force` (R3-3A, R3-4A).

Every load, approval and rejection is audited in the caller's transaction.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.paydata.models import BenchmarkRate, CommissionMember, PayDataUpload
from app.paydata.templates import CheckedBenchmark, CheckedCommission
from app.platform import audit, notifications
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import KIND_BENCHMARK, KIND_COMMISSION_POPULATION, AccessMapPolicy
from app.platform.problems import FieldError, ProblemError
from app.reward.models import PlanRuleVersion

# Section 15, risks: "recommendations are blocked if the benchmark is older
# than 18 months". The figure is the plan year's matrix_design rule
# (benchmark_max_age_months, default 18); a build uses its own year's, and the
# Pay data screen and Alex the newest year that sets it (A-333). 18 where none does.
BENCHMARK_MAX_AGE_MONTHS = 18
SURVEY_NAME_MAX = 200
# One lock for numbering benchmark versions, so two loads never take one number.
_VERSION_LOCK = 0x5241_4931  # "RAI1"


# ---- access -----------------------------------------------------------------------------


def resource(kind: str, maker: str | None = None) -> Resource:
    return Resource(
        DataClass.PAY_DATA,
        subject_person_ref=None,
        unit_ref=None,
        kind=kind,
        author_person_ref=maker,
    )


def may(policy: AccessMapPolicy, actor: Actor, action: Action, kind: str) -> bool:
    return policy.check(actor, action, resource(kind)).allowed


def require_read(policy: AccessMapPolicy, actor: Actor, kind: str) -> None:
    if not may(policy, actor, Action.READ, kind):
        raise ProblemError(403, "forbidden", "Only Rewards, the CPO and the Group CEO see this.")


def require_load(policy: AccessMapPolicy, actor: Actor, kind: str) -> None:
    if not may(policy, actor, Action.CREATE, kind):
        raise ProblemError(403, "forbidden", "Only Rewards loads these files.")


def may_check(policy: AccessMapPolicy, actor: Actor, upload: PayDataUpload) -> bool:
    return (
        upload.check_state == "waiting"
        and policy.check(
            actor, Action.APPROVE, resource(upload.kind, upload.maker_person_ref)
        ).allowed
    )


def allowed_actions(policy: AccessMapPolicy, actor: Actor, upload: PayDataUpload) -> list[str]:
    return ["approve", "reject"] if may_check(policy, actor, upload) else []


# ---- reading ----------------------------------------------------------------------------


def get(policy: AccessMapPolicy, actor: Actor, upload_id: uuid.UUID, kind: str | None = None):
    """The upload, or 404 if there is none of that kind; 403 for non-readers."""
    upload = policy.session.get(PayDataUpload, upload_id)
    if upload is None or (kind is not None and upload.kind != kind):
        raise ProblemError(404, "not_found")
    require_read(policy, actor, upload.kind)
    return upload


def benchmarks(session: Session) -> list[PayDataUpload]:
    return list(
        session.scalars(
            select(PayDataUpload)
            .where(PayDataUpload.kind == KIND_BENCHMARK)
            .order_by(PayDataUpload.version_no.desc())
        )
    )


def benchmark_in_force(session: Session) -> PayDataUpload | None:
    """The approved benchmark with the highest version number (A-170)."""
    return session.scalar(
        select(PayDataUpload)
        .where(PayDataUpload.kind == KIND_BENCHMARK, PayDataUpload.check_state == "approved")
        .order_by(PayDataUpload.version_no.desc())
        .limit(1)
    )


def rates(session: Session, upload: PayDataUpload) -> list[BenchmarkRate]:
    return list(
        session.scalars(
            select(BenchmarkRate)
            .where(BenchmarkRate.upload_id == upload.id)
            .order_by(BenchmarkRate.job_code, BenchmarkRate.job_grade)
        )
    )


def commission_lists(session: Session, plan_year: int) -> list[PayDataUpload]:
    return list(
        session.scalars(
            select(PayDataUpload)
            .where(
                PayDataUpload.kind == KIND_COMMISSION_POPULATION,
                PayDataUpload.plan_year == plan_year,
            )
            .order_by(PayDataUpload.quarter, PayDataUpload.uploaded_at.desc())
        )
    )


def commission_in_force(session: Session, plan_year: int, quarter: int) -> PayDataUpload | None:
    """The quarter's newest approved list (A-171)."""
    return session.scalar(
        select(PayDataUpload)
        .where(
            PayDataUpload.kind == KIND_COMMISSION_POPULATION,
            PayDataUpload.plan_year == plan_year,
            PayDataUpload.quarter == quarter,
            PayDataUpload.check_state == "approved",
        )
        .order_by(PayDataUpload.uploaded_at.desc())
        .limit(1)
    )


def members(session: Session, upload: PayDataUpload) -> list[CommissionMember]:
    return list(
        session.scalars(
            select(CommissionMember)
            .where(CommissionMember.upload_id == upload.id)
            .order_by(CommissionMember.person_ref)
        )
    )


def in_force_ids(session: Session, uploads: list[PayDataUpload]) -> set[uuid.UUID]:
    """Which of these uploads are in force now."""
    ids: set[uuid.UUID] = set()
    benchmark = benchmark_in_force(session)
    if benchmark is not None:
        ids.add(benchmark.id)
    for year, quarter in {
        (u.plan_year, u.quarter) for u in uploads if u.kind == KIND_COMMISSION_POPULATION
    }:
        found = commission_in_force(session, year, quarter)  # type: ignore[arg-type]
        if found is not None:
            ids.add(found.id)
    return ids


def age_in_months(survey_date: date, today: date) -> int:
    """Whole months from the survey date to today."""
    months = (today.year - survey_date.year) * 12 + (today.month - survey_date.month)
    return months - (1 if today.day < survey_date.day else 0)


def too_old(survey_date: date, today: date, limit: int = BENCHMARK_MAX_AGE_MONTHS) -> bool:
    """Older than the limit (section 15): the day after so many whole months."""
    months = age_in_months(survey_date, today)
    return months > limit or (months == limit and today.day != survey_date.day)


@dataclass(frozen=True)
class AgeLimit:
    months: int
    plan_year: int | None  # whose matrix_design set it; None: the BRD's 18


def age_limit(session: Session) -> AgeLimit:
    """The benchmark's age limit outside a build (A-333): the newest plan year
    whose matrix_design is set, else section 15's 18 months."""
    row = session.scalars(
        select(PlanRuleVersion)
        .where(PlanRuleVersion.kind == "matrix_design")
        .order_by(PlanRuleVersion.plan_year.desc(), PlanRuleVersion.version_no.desc())
        .limit(1)
    ).first()
    if row is None:
        return AgeLimit(BENCHMARK_MAX_AGE_MONTHS, None)
    months = row.content.get("benchmark_max_age_months", BENCHMARK_MAX_AGE_MONTHS)
    return AgeLimit(int(months), row.plan_year)


def quarter_of(day: date) -> int:
    return (day.month - 1) // 3 + 1


# ---- loading ----------------------------------------------------------------------------


def _refuse_repeat(session: Session, kind: str, sha256: str) -> None:
    loaded = session.scalar(
        select(PayDataUpload.id).where(PayDataUpload.kind == kind, PayDataUpload.sha256 == sha256)
    )
    if loaded is not None:
        raise ProblemError(409, "already_loaded", "This file was already loaded.")


def _audit_load(session: Session, actor: Actor, upload: PayDataUpload) -> None:
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="pay_data_upload",
        subject_id=str(upload.id),
        detail={
            "kind": upload.kind,
            "file_name": upload.file_name,
            "sha256": upload.sha256,
            "row_count": upload.row_count,
            "plan_year": upload.plan_year,
            "quarter": upload.quarter,
            "version_no": upload.version_no,
            "survey_name": upload.survey_name,
            "survey_date": upload.survey_date,
        },
    )


def _tell_checkers(policy: AccessMapPolicy, upload: PayDataUpload) -> None:
    """Every other Rewards person: a file waits for a check (A-167)."""
    what = describe(upload)
    for person in policy.people_with_role(Role.REWARDS):
        if person == upload.maker_person_ref:
            continue
        notifications.notify(
            policy.session,
            recipient=person,
            kind="pay_data_waiting",
            title=f"The {what} waits for your check",
            body="A second Rewards person approves each file before it is in force.",
            link_path="/pay-data",
            subject_type="pay_data_upload",
            subject_id=str(upload.id),
        )


def describe(upload: PayDataUpload) -> str:
    if upload.kind == KIND_BENCHMARK:
        return f"benchmark version {upload.version_no} ({upload.survey_name})"
    return f"commission list for Q{upload.quarter} {upload.plan_year}"


def survey_errors(survey_name: str, survey_date: date | None, today: date) -> list[FieldError]:
    errors: list[FieldError] = []
    if not survey_name:
        errors.append(FieldError(field="survey_name", code="missing", message="Required."))
    elif len(survey_name) > SURVEY_NAME_MAX:
        errors.append(
            FieldError(
                field="survey_name",
                code="too_long",
                message=f"At most {SURVEY_NAME_MAX} characters.",
            )
        )
    if survey_date is None:
        errors.append(FieldError(field="survey_date", code="invalid_date", message="Enter a date."))
    elif survey_date > today:
        errors.append(
            FieldError(
                field="survey_date",
                code="future_date",
                message="The survey date can't be in the future.",
            )
        )
    return errors


def load_benchmark(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    file_name: str,
    survey_name: str,
    survey_date: date,
    checked: CheckedBenchmark,
) -> PayDataUpload:
    """A new benchmark version, waiting for a second Rewards person."""
    session = policy.session
    require_load(policy, actor, KIND_BENCHMARK)
    _refuse_repeat(session, KIND_BENCHMARK, checked.sha256)
    session.execute(text("SELECT pg_advisory_xact_lock(:lock)"), {"lock": _VERSION_LOCK})
    last = session.scalar(
        select(func.max(PayDataUpload.version_no)).where(PayDataUpload.kind == KIND_BENCHMARK)
    )
    upload = PayDataUpload(
        kind=KIND_BENCHMARK,
        file_name=file_name,
        sha256=checked.sha256,
        row_count=len(checked.rates),
        version_no=(last or 0) + 1,
        survey_name=survey_name,
        survey_date=survey_date,
        maker_person_ref=actor.person_ref,
        # The moment of this insert, so files loaded together keep their order.
        uploaded_at=datetime.now(UTC),
    )
    session.add(upload)
    session.flush()
    session.add_all(BenchmarkRate(upload_id=upload.id, **vars(rate)) for rate in checked.rates)
    session.flush()
    session.refresh(upload)
    _audit_load(session, actor, upload)
    _tell_checkers(policy, upload)
    return upload


def load_commission(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    file_name: str,
    plan_year: int,
    quarter: int,
    checked: CheckedCommission,
) -> PayDataUpload:
    """A quarter's full list, waiting for a second Rewards person."""
    session = policy.session
    require_load(policy, actor, KIND_COMMISSION_POPULATION)
    _refuse_repeat(session, KIND_COMMISSION_POPULATION, checked.sha256)
    upload = PayDataUpload(
        kind=KIND_COMMISSION_POPULATION,
        file_name=file_name,
        sha256=checked.sha256,
        row_count=len(checked.members),
        plan_year=plan_year,
        quarter=quarter,
        maker_person_ref=actor.person_ref,
        # The moment of this insert, so files loaded together keep their order.
        uploaded_at=datetime.now(UTC),
    )
    session.add(upload)
    session.flush()
    session.add_all(
        CommissionMember(upload_id=upload.id, person_ref=m.person_ref, plan_name=m.plan_name)
        for m in checked.members
    )
    session.flush()
    session.refresh(upload)
    _audit_load(session, actor, upload)
    _tell_checkers(policy, upload)
    return upload


# ---- checking ---------------------------------------------------------------------------


def _for_check(policy: AccessMapPolicy, actor: Actor, upload_id: uuid.UUID) -> PayDataUpload:
    upload = policy.session.get(PayDataUpload, upload_id, with_for_update=True)
    if upload is None:
        raise ProblemError(404, "not_found")
    require_read(policy, actor, upload.kind)
    if upload.check_state != "waiting":
        raise ProblemError(409, "already_checked", "This file has already been checked.")
    if not may_check(policy, actor, upload):
        if upload.maker_person_ref == actor.person_ref:
            raise ProblemError(
                403,
                "own_upload",
                "You loaded this file, so a second Rewards person checks it.",
            )
        raise ProblemError(403, "forbidden", "Only Rewards checks these files.")
    return upload


def _record_check(
    policy: AccessMapPolicy, actor: Actor, upload: PayDataUpload, state: str, reason: str | None
) -> None:
    upload.check_state = state
    upload.checker_person_ref = actor.person_ref
    upload.checked_at = datetime.now(UTC)
    upload.check_reason = reason
    policy.session.flush()
    audit.record(
        policy.session,
        who=audit.person(actor.person_ref),
        action="approve",
        subject_type="pay_data_upload",
        subject_id=str(upload.id),
        reason=reason,
        detail={"kind": upload.kind, "decision": state},
    )


def approve(policy: AccessMapPolicy, actor: Actor, upload_id: uuid.UUID) -> PayDataUpload:
    """The file is in force from now, unless a newer one is (A-170, A-171)."""
    upload = _for_check(policy, actor, upload_id)
    _record_check(policy, actor, upload, "approved", None)
    return upload


def reject(
    policy: AccessMapPolicy, actor: Actor, upload_id: uuid.UUID, reason: str
) -> PayDataUpload:
    """The file never counts; its maker is told why."""
    upload = _for_check(policy, actor, upload_id)
    _record_check(policy, actor, upload, "rejected", reason)
    notifications.notify(
        policy.session,
        recipient=upload.maker_person_ref,
        kind="pay_data_rejected",
        title=f"The {describe(upload)} was rejected",
        body=f"Reason: {reason}",
        link_path="/pay-data",
        subject_type="pay_data_upload",
        subject_id=str(upload.id),
    )
    return upload


# ---- the state of things, for the voice assistant (A-173) --------------------------------


@dataclass(frozen=True)
class Status:
    benchmark: PayDataUpload | None
    benchmarks_waiting: int
    commission: PayDataUpload | None
    commission_quarter: tuple[int, int]
    commission_waiting: int


def status(session: Session, today: date) -> Status:
    """What is in force and what waits: dates and counts only, never the
    figures or names the files hold."""
    year, quarter = today.year, quarter_of(today)

    def waiting(kind: str) -> int:
        return (
            session.scalar(
                select(func.count())
                .select_from(PayDataUpload)
                .where(PayDataUpload.kind == kind, PayDataUpload.check_state == "waiting")
            )
            or 0
        )

    return Status(
        benchmark=benchmark_in_force(session),
        benchmarks_waiting=waiting(KIND_BENCHMARK),
        commission=commission_in_force(session, year, quarter),
        commission_quarter=(year, quarter),
        commission_waiting=waiting(KIND_COMMISSION_POPULATION),
    )
