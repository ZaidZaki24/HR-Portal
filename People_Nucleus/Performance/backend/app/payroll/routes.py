"""The payroll file and its reconciliation through the API (docs/api_contract.md,
"Pay: the payroll file"; plan R3-5A; owner's answers A-270 to A-281).

Money travels as integers in minor units (paisa, cents). Rewards, the CPO and
the Group CEO read each person's line, every look at someone else's pay
logged; Finance reads each file's control totals only (A-276). Every write
needs an Idempotency-Key (T-14).
"""

import uuid
from datetime import date, datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Header, Path, Response
from pydantic import BaseModel, StringConstraints

from app.pay import records
from app.paydata.routes import XLSX_BODY, file_name_of, template_response
from app.payroll import service
from app.payroll.models import PayrollFile, PayrollFileCheck
from app.platform import xlsx
from app.platform.access import Action, Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.people_source import get_people_directory
from app.platform.problems import ProblemError
from app.platform.units import PersonName, person_name
from app.reward import plan_years

router = APIRouter(prefix="/pay/payroll", tags=["payroll"])

Year = Annotated[int, Path(ge=2020, le=2100)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
Element = Literal["bonus", "merit", "promotion"]
Currency = Literal["PKR", "USD"]
FileState = Literal["waiting", "approved", "rejected"]
WaitReason = Literal["pay_hold", "rating_dispute", "pay_dispute", "recovery_undecided"]
WAIT_WORDS = {
    "pay_hold": "A pay hold",
    "rating_dispute": "An open rating dispute",
    "pay_dispute": "An open pay dispute of this element",
    "recovery_undecided": "The CPO has not decided about the overpaid amount",
}
BLOCKED_WORDS = {
    "bonus_not_approved": "The People Committee has not approved a bonus run yet.",
    "increases_not_signed_off": "The pay review is not signed off yet.",
}


# ---- shapes ---------------------------------------------------------------------------


class PayrollFileOut(BaseModel):
    """A file's control totals (what Finance reads too, A-276)."""

    id: uuid.UUID
    plan_year: int
    element: Element
    currency: Currency
    file_no: int
    kind: Literal["main", "supplementary", "restatement"]
    headcount: int
    total_minor: int
    lines_sha256: str
    approvals: list[str]
    made_by: PersonName
    made_at: datetime
    state: FileState
    checked_by: PersonName | None
    checked_at: datetime | None
    check_reason: str | None
    returns: int
    breaks: int  # in the newest return
    unexplained: int
    reconciled: bool
    can_check: bool
    can_download: bool
    can_upload_return: bool


class PayrollOwedTotal(BaseModel):
    currency: Currency
    people: int
    total_minor: int


class PayrollWaitingOut(BaseModel):
    person: PersonName
    currency: Currency
    amount_minor: int
    reasons: list[WaitReason]
    words: list[str]


class PayrollElementOut(BaseModel):
    element: Element
    blocked: Literal["bonus_not_approved", "increases_not_signed_off"] | None
    blocked_words: str | None
    approvals: list[str]
    owed: list[PayrollOwedTotal]
    waiting: list[PayrollWaitingOut]
    not_calculated: int
    can_make: bool


class PayrollBlocker(BaseModel):
    code: str
    message: str


class PayrollOut(BaseModel):
    plan_year: int
    years: list[int]
    status: Literal["draft", "approved", "closed"]
    closed_by: PersonName | None
    closed_at: datetime | None
    sees_lines: bool  # Rewards, the CPO and the Group CEO; Finance sees the files only
    elements: list[PayrollElementOut]
    files: list[PayrollFileOut]
    blockers: list[PayrollBlocker]
    can_close: bool


class PayrollLineOut(BaseModel):
    person: PersonName
    basis: Literal["payment", "top_up", "recovery"]
    amount_minor: int
    effective_on: date | None
    old_base_minor: int | None
    new_base_minor: int | None


class PayrollBreakOut(BaseModel):
    id: uuid.UUID
    person: PersonName  # as the return gives it: an extra line may name no one known
    kind: Literal["missing", "extra", "amount_differs"]
    expected_minor: int | None
    paid_minor: int | None
    paid_on: date | None
    explanation: str | None
    explained_by: PersonName | None
    explained_at: datetime | None


class PayrollReturnOut(BaseModel):
    return_no: int
    file_name: str
    rows: int
    matched: int
    paid_minor: int
    uploaded_by: PersonName
    uploaded_at: datetime
    breaks: list[PayrollBreakOut]


class PayrollFileDetail(BaseModel):
    file: PayrollFileOut
    lines: list[PayrollLineOut]
    newest_return: PayrollReturnOut | None
    can_explain: bool


class PayrollMakeIn(BaseModel):
    element: Element


class PayrollMadeOut(BaseModel):
    files: list[PayrollFileOut]


class PayrollCheckIn(BaseModel):
    decision: Literal["approved", "rejected"]
    reason: Text | None = None


class PayrollExplainIn(BaseModel):
    reason: Text


class PayrollCloseIn(BaseModel):
    reason: Text | None = None


# ---- building the answers ---------------------------------------------------------------


def _require_read(policy: AccessMapPolicy, actor: Actor) -> None:
    if not service.may_read_totals(policy, actor):
        raise ProblemError(404, "not_found")


def _look(policy: AccessMapPolicy, actor: Actor, year: int, ref: str, page: str) -> PersonName:
    """A person whose pay is shown: the look logged (section 12, A-180)."""
    allowed = records.decision(policy, actor, ref, year)
    if allowed.allowed:
        records.log_read(policy, actor, ref, allowed, page)
    return person_name(ref)


def file_out(
    policy: AccessMapPolicy, actor: Actor, file: PayrollFile, check: PayrollFileCheck | None
) -> PayrollFileOut:
    session = policy.session
    state = service.state_of(check)
    done = service.reconciliation(session, file)
    returns = len(service.returns_of(session, file))
    is_rewards = service.may(policy, actor, Action.EDIT)
    year_open = (
        found := plan_years.find(session, file.plan_year)
    ) is not None and found.status == "approved"
    return PayrollFileOut(
        id=file.id,
        plan_year=file.plan_year,
        element=file.element,  # type: ignore[arg-type]
        currency=file.currency,  # type: ignore[arg-type]
        file_no=file.file_no,
        kind=file.kind,  # type: ignore[arg-type]
        headcount=file.headcount,
        total_minor=file.total_minor,
        lines_sha256=file.lines_sha256,
        approvals=list(file.approvals),
        made_by=person_name(file.made_by),
        made_at=file.made_at,
        state=state,  # type: ignore[arg-type]
        checked_by=person_name(check.checked_by) if check else None,
        checked_at=check.checked_at if check else None,
        check_reason=check.reason if check else None,
        returns=returns,
        breaks=done.breaks,
        unexplained=done.unexplained,
        reconciled=state == "approved" and done.reconciled,
        can_check=(
            state == "waiting"
            and service.may(policy, actor, Action.APPROVE)
            and file.made_by != actor.person_ref
        ),
        can_download=state == "approved"
        and service.may(policy, actor, Action.READ, service.KIND_PAYROLL_DOWNLOAD),
        can_upload_return=state == "approved" and is_rewards and year_open,
    )


def files_out(policy: AccessMapPolicy, actor: Actor, year: int) -> list[PayrollFileOut]:
    found = service.files_of(policy.session, year)
    checks = service.checks_of(policy.session, found)
    return [file_out(policy, actor, f, checks.get(f.id)) for f in found]


def element_out(
    policy: AccessMapPolicy, actor: Actor, year: int, element: str, page: str
) -> PayrollElementOut:
    position = service.position_of(policy.session, year, element)
    totals: dict[str, list[int]] = {}
    for item in position.owed:
        row = totals.setdefault(item.currency, [0, 0])
        row[0] += 1
        row[1] += item.amount_minor
    found = plan_years.find(policy.session, year)
    return PayrollElementOut(
        element=element,  # type: ignore[arg-type]
        blocked=position.blocked,  # type: ignore[arg-type]
        blocked_words=BLOCKED_WORDS.get(position.blocked) if position.blocked else None,
        approvals=position.approvals,
        owed=[
            PayrollOwedTotal(currency=c, people=v[0], total_minor=v[1])  # type: ignore[arg-type]
            for c, v in sorted(totals.items())
        ],
        waiting=[
            PayrollWaitingOut(
                person=_look(policy, actor, year, w.person_ref, page),
                currency=w.currency,  # type: ignore[arg-type]
                amount_minor=w.amount_minor,
                reasons=list(w.reasons),  # type: ignore[arg-type]
                words=[WAIT_WORDS[r] for r in w.reasons],
            )
            for w in position.waiting
        ],
        not_calculated=position.not_calculated,
        can_make=bool(position.owed)
        and service.may(policy, actor, Action.CREATE)
        and found is not None
        and found.status == "approved",
    )


def overview(policy: AccessMapPolicy, actor: Actor, year: int, page: str) -> PayrollOut:
    _require_read(policy, actor)
    session = policy.session
    found = service.plan_year(session, year)
    sees_lines = service.may_read(policy, actor)
    blockers = service.blockers(session, year) if sees_lines and found.status == "approved" else []
    return PayrollOut(
        plan_year=year,
        years=[py.year for py in plan_years.all_years(session)],
        status=found.status,  # type: ignore[arg-type]
        closed_by=person_name(found.closed_by) if found.closed_by else None,
        closed_at=found.closed_at,
        sees_lines=sees_lines,
        elements=(
            [element_out(policy, actor, year, e, page) for e in service.ELEMENTS]
            if sees_lines and found.status != "draft"
            else []
        ),
        files=files_out(policy, actor, year),
        blockers=[PayrollBlocker(code=e.code, message=e.message) for e in blockers],
        can_close=(
            found.status == "approved" and not blockers and service.may_close(policy, actor)
        ),
    )


def _known(ref: str) -> PersonName:
    """A reference from a return: named when the people record knows it."""
    return (
        person_name(ref)
        if get_people_directory().get(ref)
        else PersonName(person_ref=ref, display_name=ref)
    )


def detail(
    policy: AccessMapPolicy, actor: Actor, year: int, file_id: uuid.UUID, page: str
) -> PayrollFileDetail:
    if not service.may_read(policy, actor):
        _require_read(policy, actor)
        raise ProblemError(403, "forbidden", "Finance reads each file's control totals only.")
    session = policy.session
    file = service.get_file(session, year, file_id)
    check = service.checks_of(session, [file]).get(file.id)
    lines = service.lines_of(session, file)
    newest = next(iter(service.returns_of(session, file)), None)
    returned = None
    if newest is not None:
        breaks = []
        for found, explained in service.breaks_of(session, newest):
            person = (
                _look(policy, actor, year, found.person_ref, page)
                if found.kind != "extra"
                else _known(found.person_ref)
            )
            breaks.append(
                PayrollBreakOut(
                    id=found.id,
                    person=person,
                    kind=found.kind,  # type: ignore[arg-type]
                    expected_minor=found.expected_minor,
                    paid_minor=found.paid_minor,
                    paid_on=found.paid_on,
                    explanation=explained.reason if explained else None,
                    explained_by=person_name(explained.explained_by) if explained else None,
                    explained_at=explained.explained_at if explained else None,
                )
            )
        returned = PayrollReturnOut(
            return_no=newest.return_no,
            file_name=newest.file_name,
            rows=newest.rows,
            matched=newest.matched,
            paid_minor=newest.paid_minor,
            uploaded_by=person_name(newest.uploaded_by),
            uploaded_at=newest.uploaded_at,
            breaks=breaks,
        )
    out = file_out(policy, actor, file, check)
    return PayrollFileDetail(
        file=out,
        lines=[
            PayrollLineOut(
                person=_look(policy, actor, year, x.person_ref, page),
                basis=x.basis,  # type: ignore[arg-type]
                amount_minor=x.amount_minor,
                effective_on=x.effective_on,
                old_base_minor=x.old_base_minor,
                new_base_minor=x.new_base_minor,
            )
            for x in lines
        ],
        newest_return=returned,
        can_explain=out.can_upload_return,
    )


def _done(idem: Idempotency, status: int, out: BaseModel) -> Any:
    return idem.done(status, out)


# ---- reading --------------------------------------------------------------------------


@router.get(
    "/return-template",
    operation_id="getPayrollReturnTemplate",
    response_class=Response,
    responses={200: {"content": {xlsx.MEDIA_TYPE: {}}, "description": "The template"}},
)
def get_return_template(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> Response:
    """The blank payroll return (made up until X-01 to X-03), for Rewards."""
    if not service.may(policy, actor, Action.EDIT):
        _require_read(policy, actor)
        raise ProblemError(403, "forbidden", "Rewards uploads the payroll return.")
    return template_response(service.return_template(), "Payroll return.xlsx")


@router.get("/{plan_year}", operation_id="getPayroll")
def get_payroll(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PayrollOut:
    """The year's payroll: for Rewards, the CPO and the Group CEO what each
    element owes and who waits (each look logged), every file and what keeps
    the year open; for Finance each file's control totals."""
    return overview(policy, actor, plan_year, f"/pay/payroll/{plan_year}")


@router.get("/{plan_year}/files/{file_id}", operation_id="getPayrollFile")
def get_file(
    plan_year: Year,
    file_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PayrollFileDetail:
    """One file: its control totals, each person's line (each look logged) and
    the newest return with its breaks."""
    return detail(policy, actor, plan_year, file_id, f"/pay/payroll/{plan_year}/files/{file_id}")


@router.get(
    "/{plan_year}/files/{file_id}/download",
    operation_id="downloadPayrollFile",
    response_class=Response,
    responses={200: {"content": {xlsx.MEDIA_TYPE: {}}, "description": "The payroll file"}},
)
def download_file(
    plan_year: Year,
    file_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> Response:
    """An approved file as .xlsx (A-275), for Rewards; each download logged."""
    content, name = service.download(policy, actor, year=plan_year, file_id=file_id)
    return template_response(content, name)


# ---- writing --------------------------------------------------------------------------


@router.post("/{plan_year}/files", operation_id="makePayrollFiles", status_code=201)
def make_files(
    plan_year: Year,
    body: PayrollMakeIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayrollMadeOut:
    """Rewards makes an element's files from what is owed now (A-270 to A-272)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    made = service.make(policy, actor, year=plan_year, element=body.element)
    return _done(idem, 201, PayrollMadeOut(files=[file_out(policy, actor, f, None) for f in made]))


@router.post("/{plan_year}/files/{file_id}/check", operation_id="checkPayrollFile")
def check_file(
    plan_year: Year,
    file_id: uuid.UUID,
    body: PayrollCheckIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayrollFileOut:
    """A second Rewards person approves the file, or rejects it with a reason (A-271)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = service.check(
        policy,
        actor,
        year=plan_year,
        file_id=file_id,
        decision=body.decision,
        reason=body.reason,
    )
    file = service.get_file(policy.session, plan_year, file_id)
    return _done(idem, 200, file_out(policy, actor, file, row))


@router.post(
    "/{plan_year}/files/{file_id}/returns",
    operation_id="uploadPayrollReturn",
    status_code=201,
    openapi_extra=XLSX_BODY,
)
def upload_return(
    plan_year: Year,
    file_id: uuid.UUID,
    data: Annotated[bytes, Depends(xlsx.body)],
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
    x_file_name: Annotated[str | None, Header()] = None,
) -> PayrollFileDetail:
    """Rewards uploads the payroll return against an approved file; the system
    matches each person exactly and lists the breaks (A-280)."""
    request = {"file_name": x_file_name, "sha256": xlsx.sha256(data)}
    if (replay := idem.begin(request)) is not None:
        return replay  # type: ignore[return-value]
    name = file_name_of(x_file_name)
    service.upload_return(policy, actor, year=plan_year, file_id=file_id, data=data, name=name)
    out = detail(policy, actor, plan_year, file_id, f"/pay/payroll/{plan_year}/files/{file_id}")
    return _done(idem, 201, out)


@router.post("/{plan_year}/breaks/{break_id}/explain", operation_id="explainPayrollBreak")
def explain_break(
    plan_year: Year,
    break_id: uuid.UUID,
    body: PayrollExplainIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayrollFileDetail:
    """Rewards explains a break with a reason (A-273)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    service.explain(policy, actor, year=plan_year, break_id=break_id, reason=body.reason)
    file_id = service.file_of_break(policy.session, break_id)
    out = detail(policy, actor, plan_year, file_id, f"/pay/payroll/{plan_year}/files/{file_id}")
    return _done(idem, 200, out)


@router.post("/{plan_year}/close", operation_id="closePlanYear")
def close_year(
    plan_year: Year,
    body: PayrollCloseIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> PayrollOut:
    """The CPO closes the plan year once everyone is settled (A-281)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    service.close(policy, actor, year=plan_year, reason=body.reason)
    return _done(idem, 200, overview(policy, actor, plan_year, f"/pay/payroll/{plan_year}"))
