"""Scorecard results (docs/api_contract.md, "Scorecard results", plan R2-3A).

Values travel as decimal strings in the line's unit; achievement, credit and
the score as percentages ("80" is 80%), rounded to two places for showing,
worked out at full precision by `scoring.py`. Every result shows its kind,
its source and when it arrived (section 7). Numbers waiting for a check, or
rejected, are shown to Finance only (A-119). Every write needs an
Idempotency-Key (T-14); `allowed_actions` says what the caller may do next.

Plan R2-3B adds the Group CFO's lock, restatements, the underpin penalty and
the score versions (`locks.py`; A-128 to A-136).
"""

import hashlib
import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from urllib.parse import quote, unquote

from fastapi import APIRouter, Depends, Header, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy.orm import Session

from app.platform import xlsx
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.problems import ProblemError
from app.platform.units import PersonName, default_plan_year, person_name, plain, unit_name
from app.scorecards import locks, results, scoring, service, template
from app.scorecards.models import (
    Scorecard,
    ScorecardActual,
    ScorecardScoreVersion,
    ScorecardUnderpin,
)

router = APIRouter(prefix="/scorecards", tags=["scorecard results"])

Value = Annotated[Decimal, Field(max_digits=20, decimal_places=6)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
PlanYear = Annotated[int, Field(ge=2020, le=2100)]
TWO_PLACES = Decimal("0.01")


# ---- shapes ---------------------------------------------------------------------------


class ResultOut(BaseModel):
    id: uuid.UUID
    line_id: uuid.UUID
    period_start: date
    period_end: date
    basis: Literal["period", "ytd"]
    value: Decimal
    tier: Literal["provisional", "closed", "locked", "restated"]
    source: Literal["data_warehouse", "finance", "manual_template"]
    source_ref: str | None
    arrived_at: datetime
    maker: PersonName | None
    check_state: Literal["not_needed", "waiting", "approved", "rejected"]
    checker: PersonName | None
    checked_at: datetime | None
    check_reason: str | None
    # A locked number points at the closed one it locks; a restated one at
    # the number it replaces, with its reason (plan R2-3B).
    based_on_id: uuid.UUID | None
    restatement_reason: str | None
    allowed_actions: list[str]  # approve, reject


class LineResultsOut(BaseModel):
    line_id: uuid.UUID
    # scored; levels_missing ("Not scored: levels missing", A-70);
    # no_full_year (results, but none for the whole year yet); no_result.
    status: Literal["scored", "levels_missing", "no_full_year", "no_result"]
    year_result: ResultOut | None  # the number the line is scored from (A-118)
    latest: ResultOut | None  # the newest counting number
    reached_percent: Decimal | None  # share of the year's target so far (A-70)
    reached_as_of: date | None  # the end of the year-to-date number it comes from
    achievement_percent: Decimal | None
    credit_percent: Decimal | None
    history: list[ResultOut]  # newest first; unchecked and rejected for Finance only
    allowed_actions: list[str]  # restate: Finance, once the scorecard is locked (A-131)


class ScoreOut(BaseModel):
    score_percent: Decimal | None  # only once every line is scored (A-121)
    scored_lines: int
    line_count: int
    rule_version: int  # the payout curve used (A-126)
    # The underpin penalty in force and the score after it (A-134); the
    # final score equals the score when there is no penalty.
    underpin_percent: Decimal | None
    final_percent: Decimal | None


class LockOut(BaseModel):
    locked_at: datetime
    locked_by: PersonName
    version_no: int  # the score version now in force (1 is the lock)


class LockBlockers(BaseModel):
    """Why the scorecard can't be locked yet (A-129, A-136); the Group CFO only."""

    lines_without_closed_year: int
    lines_without_levels: int
    waiting: int


class UnderpinOut(BaseModel):
    id: uuid.UUID
    penalty_percent: Decimal
    reason: str
    approved_by: str  # the body or person who approved it (A-133)
    approval_reference: str
    entered_by: PersonName
    entered_at: datetime


class ScorecardResults(BaseModel):
    scorecard_id: uuid.UUID
    plan_year: int
    score: ScoreOut
    waiting_count: int | None  # Finance only
    latest_arrived_at: datetime | None
    lock: LockOut | None  # plan R2-3B
    lock_blockers: LockBlockers | None  # the Group CFO only, until the lock
    underpin: UnderpinOut | None  # the one in force
    underpin_history: list[UnderpinOut]  # newest first
    allowed_actions: list[str]  # enter, upload, lock, record_underpin
    lines: list[LineResultsOut]


class ResultIn(BaseModel):
    period_start: date
    period_end: date
    basis: Literal["period", "ytd"]
    value: Value
    tier: Literal["provisional", "closed"]


class ApproveMany(BaseModel):
    result_ids: Annotated[list[uuid.UUID], Field(min_length=1, max_length=200)]


class RejectIn(BaseModel):
    reason: Reason


class RestateIn(BaseModel):
    value: Value
    reason: Reason


ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class UnderpinIn(BaseModel):
    penalty_percent: Annotated[Decimal, Field(max_digits=9, decimal_places=4)]  # 0 to 100
    reason: Reason
    approved_by: ShortText
    approval_reference: ShortText


class VersionLineOut(BaseModel):
    line_id: uuid.UUID
    kpi_name: str
    value: Decimal | None
    achievement_percent: Decimal | None
    credit_percent: Decimal | None
    # The same line in the version before, and whether it changed.
    previous_value: Decimal | None
    previous_credit_percent: Decimal | None
    changed: bool


class ScoreVersionOut(BaseModel):
    version_no: int
    kind: Literal["lock", "restatement", "underpin"]
    score_percent: Decimal
    underpin_percent: Decimal | None
    final_percent: Decimal
    previous_final_percent: Decimal | None
    rule_version: int
    reason: str | None
    created_by: PersonName
    created_at: datetime
    lines: list[VersionLineOut]


class UploadSummary(BaseModel):
    id: uuid.UUID
    file_name: str
    row_count: int
    uploaded_at: datetime


class UploadOut(BaseModel):
    upload: UploadSummary
    results: list[ResultOut]


class SummaryCard(BaseModel):
    scorecard_id: uuid.UUID
    name: str
    unit_name: str | None
    score_percent: Decimal | None
    final_percent: Decimal | None  # after the underpin (A-134)
    scored_lines: int
    line_count: int
    latest_arrived_at: datetime | None
    locked_at: datetime | None  # plan R2-3B


class ScorecardSummary(BaseModel):
    plan_year: int
    jazzworld: SummaryCard | None
    own_unit: SummaryCard | None


# ---- building answers -----------------------------------------------------------------


def shown(value: Decimal | None) -> Decimal | None:
    """A percentage for showing: two places, no padding (126.67, 80)."""
    if value is None or not value.is_finite():
        return None
    return plain(value.quantize(TWO_PLACES))


def result_out(
    policy: AccessMapPolicy, actor: Actor, card: Scorecard, row: ScorecardActual
) -> ResultOut:
    actions = (
        ["approve", "reject"]
        if row.check_state == "waiting" and results.may_approve(policy, actor, card, row)
        else []
    )
    return ResultOut(
        id=row.id,
        line_id=row.line_id,
        period_start=row.period_start,
        period_end=row.period_end,
        basis=row.basis,  # type: ignore[arg-type]
        value=plain(row.value),  # type: ignore[arg-type]
        tier=row.tier,  # type: ignore[arg-type]
        source=row.source,  # type: ignore[arg-type]
        source_ref=row.source_ref,
        arrived_at=row.arrived_at,
        maker=person_name(row.maker_person_ref) if row.maker_person_ref else None,
        check_state=row.check_state,  # type: ignore[arg-type]
        checker=person_name(row.checker_person_ref) if row.checker_person_ref else None,
        checked_at=row.checked_at,
        check_reason=row.check_reason,
        based_on_id=row.based_on_id,
        restatement_reason=row.restatement_reason,
        allowed_actions=actions,
    )


def underpin_out(row: ScorecardUnderpin) -> UnderpinOut:
    return UnderpinOut(
        id=row.id,
        penalty_percent=plain(row.penalty * scoring.HUNDRED),  # type: ignore[arg-type]
        reason=row.reason,
        approved_by=row.approved_by,
        approval_reference=row.approval_reference,
        entered_by=person_name(row.entered_by),
        entered_at=row.entered_at,
    )


def final_of(score: Decimal | None, underpin: ScorecardUnderpin | None) -> Decimal | None:
    if score is None:
        return None
    return scoring.final_score(score, underpin.penalty if underpin else None)


def card_out(policy: AccessMapPolicy, actor: Actor, found: results.CardResults) -> ScorecardResults:
    card = found.card
    session = policy.session
    locked = locks.is_locked(card)
    history = locks.underpins(session, card)
    underpin = history[0] if history else None

    def out(row: ScorecardActual | None) -> ResultOut | None:
        return result_out(policy, actor, card, row) if row else None

    actions: list[str] = []
    if found.may_enter and card.status == "published" and not locked:
        actions += ["enter", "upload"]
    blockers = None
    if card.status == "published" and not locked and locks.may_lock(policy, actor, card):
        found_blockers = locks.blockers(session, card)
        if found_blockers.ready:
            actions.append("lock")
        else:
            blockers = LockBlockers(
                lines_without_closed_year=len(found_blockers.without_closed_year),
                lines_without_levels=len(found_blockers.without_levels),
                waiting=found_blockers.waiting,
            )
    if card.type == "JW" and locks.may_record_underpin(policy, actor, card):
        actions.append("record_underpin")
    may_restate = locked and locks.may_restate(policy, actor, card)
    lock = (
        LockOut(
            locked_at=card.locked_at,  # type: ignore[arg-type]
            locked_by=person_name(card.locked_by),  # type: ignore[arg-type]
            version_no=locks.latest_version_no(session, card) or 1,
        )
        if locked
        else None
    )

    return ScorecardResults(
        scorecard_id=card.id,
        plan_year=card.plan_year,
        score=ScoreOut(
            score_percent=shown(found.score_percent),
            scored_lines=found.scored_lines,
            line_count=len(found.lines),
            rule_version=found.curve_version,
            underpin_percent=underpin_out(underpin).penalty_percent if underpin else None,
            final_percent=shown(final_of(found.score_percent, underpin)),
        ),
        waiting_count=found.waiting if found.unchecked_shown else None,
        latest_arrived_at=found.latest_arrived_at,
        lock=lock,
        lock_blockers=blockers,
        underpin=underpin_out(underpin) if underpin else None,
        underpin_history=[underpin_out(u) for u in history],
        allowed_actions=actions,
        lines=[
            LineResultsOut(
                line_id=lr.line.id,
                status=lr.score.status,
                year_result=out(lr.year),
                latest=out(lr.latest),
                reached_percent=shown(lr.reached_percent),
                reached_as_of=lr.latest_ytd.period_end if lr.latest_ytd else None,
                achievement_percent=shown(lr.score.achievement),
                credit_percent=shown(lr.score.credit),
                history=[result_out(policy, actor, card, r) for r in lr.shown],
                allowed_actions=["restate"] if may_restate else [],
            )
            for lr in found.lines
        ],
    )


def summary_card(session: Session, found: results.CardResults | None) -> SummaryCard | None:
    if found is None:
        return None
    underpin = locks.current_underpin(session, found.card)
    return SummaryCard(
        scorecard_id=found.card.id,
        name=found.card.name,
        unit_name=unit_name(found.card.owner_unit_ref),
        score_percent=shown(found.score_percent),
        final_percent=shown(final_of(found.score_percent, underpin)),
        scored_lines=found.scored_lines,
        line_count=len(found.lines),
        latest_arrived_at=found.latest_arrived_at,
        locked_at=found.card.locked_at,
    )


def version_out(
    version: ScorecardScoreVersion,
    before: ScorecardScoreVersion | None,
    names: dict[str, str],
) -> ScoreVersionOut:
    """One score version, each line beside the same line in the version before."""
    earlier = {line["line_id"]: line for line in (before.lines if before else [])}

    def number(value: str | None) -> Decimal | None:
        return None if value is None else Decimal(value)

    lines = []
    for line in version.lines:
        prior = earlier.get(line["line_id"])
        lines.append(
            VersionLineOut(
                line_id=uuid.UUID(line["line_id"]),
                kpi_name=names.get(line["line_id"], ""),
                value=plain(number(line["value"])),
                achievement_percent=shown(number(line["achievement"])),
                credit_percent=shown(number(line["credit"])),
                previous_value=plain(number(prior["value"])) if prior else None,
                previous_credit_percent=shown(number(prior["credit"])) if prior else None,
                changed=prior is not None
                and (prior["value"], prior["credit"]) != (line["value"], line["credit"]),
            )
        )
    return ScoreVersionOut(
        version_no=version.version_no,
        kind=version.kind,  # type: ignore[arg-type]
        score_percent=shown(version.score),  # type: ignore[arg-type]
        underpin_percent=plain(version.underpin_penalty * scoring.HUNDRED)
        if version.underpin_penalty is not None
        else None,
        final_percent=shown(version.final_score),  # type: ignore[arg-type]
        previous_final_percent=shown(before.final_score) if before else None,
        rule_version=version.curve_version,
        reason=version.reason,
        created_by=person_name(version.created_by),
        created_at=version.created_at,
        lines=lines,
    )


# ---- reading --------------------------------------------------------------------------


@router.get("/summary", operation_id="getScorecardSummary")
def get_summary(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    plan_year: Annotated[PlanYear | None, Query()] = None,
) -> ScorecardSummary:
    """The JazzWorld scorecard and the caller's own unit's (A-122; SCR-07 *),
    each only if the caller may open it (A-239): the score, or how many lines
    are scored, and when the latest result arrived. None where none is
    published or it is not the caller's to see."""
    session = policy.session
    year = plan_year or default_plan_year(session)
    jazzworld, own = results.summary(policy, actor, year)
    return ScorecardSummary(
        plan_year=year,
        jazzworld=summary_card(session, jazzworld),
        own_unit=summary_card(session, own),
    )


@router.get("/{scorecard_id}/results", operation_id="getScorecardResults")
def get_results(
    scorecard_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> ScorecardResults:
    """Every line's results and score, for whoever may see the scorecard
    (section 12)."""
    card = service.get_visible(policy, actor, scorecard_id)
    return card_out(policy, actor, results.card_results(policy, actor, card))


@router.get("/{scorecard_id}/score-versions", operation_id="getScoreVersions")
def get_score_versions(
    scorecard_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> list[ScoreVersionOut]:
    """The locked score's versions, newest first: version 1 is the lock, then
    each approved restatement or underpin after it (plan R2-3B; section 4:
    "a new version", "keeps the original"). Each line is shown beside the
    version before. Read as the scorecard (section 12)."""
    card = service.get_visible(policy, actor, scorecard_id)
    found = locks.versions(policy.session, card)
    names = {str(line.id): line.kpi_name for line in card.lines}
    return [
        version_out(v, found[i + 1] if i + 1 < len(found) else None, names)
        for i, v in enumerate(found)
    ]


@router.get(
    "/{scorecard_id}/results/template",
    operation_id="getResultsTemplate",
    response_class=Response,
    responses={200: {"content": {template.MEDIA_TYPE: {}}, "description": "The template"}},
)
def get_template(
    scorecard_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> Response:
    """The blank Excel template for a published scorecard, with its lines
    filled in (Finance; T-16, A-120)."""
    card = service.get_visible(policy, actor, scorecard_id)
    results.require_enter(policy, actor, card)
    name = template.file_name_for(card)
    return Response(
        content=template.build(card),
        media_type=template.MEDIA_TYPE,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"},
    )


# ---- changing -------------------------------------------------------------------------


@router.post(
    "/{scorecard_id}/lines/{line_id}/results",
    operation_id="enterScorecardResult",
    status_code=201,
)
def enter_result(
    scorecard_id: uuid.UUID,
    line_id: uuid.UUID,
    body: ResultIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ResultOut:
    """One number typed by Finance (A-127): it waits for a second Finance person."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    card = service.get_visible(policy, actor, scorecard_id)
    line = service.get_line(card, line_id)
    row = results.enter(
        policy,
        actor,
        card,
        results.NewResult(
            line, body.period_start, body.period_end, body.basis, body.value, body.tier
        ),
    )
    return idem.done(201, result_out(policy, actor, card, row))  # type: ignore[return-value]


@router.post(
    "/{scorecard_id}/results/upload",
    operation_id="uploadScorecardResults",
    status_code=201,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {template.MEDIA_TYPE: {"schema": {"type": "string", "format": "binary"}}},
        }
    },
)
def upload_results(
    scorecard_id: uuid.UUID,
    data: Annotated[bytes, Depends(xlsx.body)],
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
    x_file_name: Annotated[str | None, Header()] = None,
) -> UploadOut:
    """Load a filled-in template (A-120, A-124): the file is the request body,
    its name (URL-encoded) in X-File-Name. Every row waits for a second
    Finance person; one wrong row refuses the whole file."""
    file_name = unquote(x_file_name or "").strip()
    sha256 = hashlib.sha256(data).hexdigest()
    if (replay := idem.begin({"file_name": file_name, "sha256": sha256})) is not None:
        return replay  # type: ignore[return-value]
    card = service.get_visible(policy, actor, scorecard_id)
    results.require_enter(policy, actor, card)
    if (problem := template.invalid_file_name(file_name)) is not None:
        raise problem
    checked = template.read(data, card)
    upload, rows = results.add_upload(
        policy, actor, card, file_name=file_name, sha256=checked.sha256, rows=checked.rows
    )
    answer = UploadOut(
        upload=UploadSummary(
            id=upload.id,
            file_name=upload.file_name,
            row_count=upload.row_count,
            uploaded_at=upload.uploaded_at,
        ),
        results=[result_out(policy, actor, card, r) for r in rows],
    )
    return idem.done(201, answer)  # type: ignore[return-value]


@router.post("/{scorecard_id}/results/approve", operation_id="approveScorecardResults")
def approve_many(
    scorecard_id: uuid.UUID,
    body: ApproveMany,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> list[ResultOut]:
    """Approve several numbers of one scorecard at once: all of them or none."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    card = service.get_visible(policy, actor, scorecard_id)
    line_ids = {line.id for line in card.lines}
    for result_id in body.result_ids:
        row = policy.session.get(ScorecardActual, result_id)
        if row is None or row.line_id not in line_ids:
            raise ProblemError(404, "not_found")
    done = results.approve(policy, actor, body.result_ids)
    return idem.done(200, [result_out(policy, actor, card, r) for r in done])  # type: ignore[return-value]


@router.post("/results/{result_id}/approve", operation_id="approveScorecardResult")
def approve_one(
    result_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ResultOut:
    """Approve one number: a second Finance person, never its maker (403)."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    (row,) = results.approve(policy, actor, [result_id])
    card, _, _ = results.get_result(policy, actor, row.id)
    return idem.done(200, result_out(policy, actor, card, row))  # type: ignore[return-value]


@router.post("/results/{result_id}/reject", operation_id="rejectScorecardResult")
def reject_one(
    result_id: uuid.UUID,
    body: RejectIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ResultOut:
    """Reject one number with a reason; it never counts and its maker is told."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    row = results.reject(policy, actor, result_id, body.reason)
    card, _, _ = results.get_result(policy, actor, row.id)
    return idem.done(200, result_out(policy, actor, card, row))  # type: ignore[return-value]


# ---- lock, restatement and underpin (plan R2-3B) --------------------------------------


@router.post("/{scorecard_id}/lock", operation_id="lockScorecard")
def lock_scorecard(
    scorecard_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ScorecardResults:
    """The Group CFO's year-end lock (A-128 to A-130, A-136): every line needs
    an approved closed number for the year and its levels, and nothing may
    wait for a check (422 lock_not_ready, naming each line). No unlock."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    card = service.get_visible(policy, actor, scorecard_id)
    locks.lock(policy, actor, card)
    answer = card_out(policy, actor, results.card_results(policy, actor, card))
    return idem.done(200, answer)  # type: ignore[return-value]


@router.post(
    "/{scorecard_id}/lines/{line_id}/restatements",
    operation_id="restateScorecardResult",
    status_code=201,
)
def restate_result(
    scorecard_id: uuid.UUID,
    line_id: uuid.UUID,
    body: RestateIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ResultOut:
    """Finance restates a locked line's year result with a reason (A-131). It
    waits for the Group CFO (another Finance person if the CFO made it)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    card = service.get_visible(policy, actor, scorecard_id)
    line = service.get_line(card, line_id)
    row = locks.restate(policy, actor, card, line, body.value, body.reason)
    return idem.done(201, result_out(policy, actor, card, row))  # type: ignore[return-value]


@router.post("/{scorecard_id}/underpin", operation_id="recordUnderpin", status_code=201)
def record_underpin(
    scorecard_id: uuid.UUID,
    body: UnderpinIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> UnderpinOut:
    """Record the underpin penalty in force from now (F38; A-132, A-133):
    JazzWorld only, 0 to 100%. Nobody may until I-19 is answered (403
    underpin_not_assigned)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    card = service.get_visible(policy, actor, scorecard_id)
    row = locks.record_underpin(
        policy,
        actor,
        card,
        penalty_percent=body.penalty_percent,
        reason=body.reason,
        approved_by=body.approved_by,
        approval_reference=body.approval_reference,
    )
    return idem.done(201, underpin_out(row))  # type: ignore[return-value]
