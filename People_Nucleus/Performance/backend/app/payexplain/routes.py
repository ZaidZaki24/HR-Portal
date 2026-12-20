"""The Pay Explainer (docs/api_contract.md, "Pay Explainer"; plan R3-5B;
owner's answers A-282 to A-286).

A question is a write (it is logged), so it needs an Idempotency-Key (T-14).
Nothing here computes a figure: every number in an answer is written in one of
the sources it lists, copied from the letter's own calculation.
"""

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path
from pydantic import BaseModel, StringConstraints

from app.payexplain import service
from app.payexplain.models import PayQuery
from app.payexplain.question import QUESTION_MAX, QUESTION_MIN
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency

router = APIRouter(prefix="/pay/explain", tags=["pay"])

Year = Annotated[int, Path(ge=2020, le=2100)]
Question = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=QUESTION_MIN, max_length=QUESTION_MAX)
]


class ExplainIn(BaseModel):
    question: Question
    # A line manager asking about someone in their line; empty: the caller's own.
    about: str | None = None


class ExplainSourceOut(BaseModel):
    key: str
    label: str
    value: str


class ExplainConfidenceOut(BaseModel):
    level: Literal["high", "medium", "low"]
    reason: str


class ExplainOut(BaseModel):
    id: str
    plan_year: int
    question: str
    # answered: the provider's checked answer; plain: the letter's own steps (the
    # provider could not answer); refused: not answered, with where to go.
    kind: Literal["answered", "plain", "refused"]
    answer: str
    sources: list[ExplainSourceOut]
    confidence: ExplainConfidenceOut | None
    # Who worded it: the written rules or a model (never a key or a prompt).
    worded_by: Literal["written_rules", "ai_model", "none"]
    asked_at: datetime


class ExplainHistoryOut(BaseModel):
    plan_year: int
    questions: list[ExplainOut]


def _worded_by(row: PayQuery) -> Literal["written_rules", "ai_model", "none"]:
    if row.kind == "refused":
        return "none"  # the words are the backend's, whoever refused
    if row.provider is None or row.provider == "stand-in":
        return "written_rules"
    return "ai_model"


def _out(row: PayQuery, sources: list[service.Source] | None = None) -> ExplainOut:
    kept = (
        [ExplainSourceOut(key=s.key, label=s.label, value=s.value) for s in sources]
        if sources is not None
        else [ExplainSourceOut(**s) for s in row.sources]
    )
    return ExplainOut(
        id=str(row.id),
        plan_year=row.plan_year,
        question=row.question,
        kind=row.kind,  # type: ignore[arg-type]
        answer=row.answer,
        sources=kept,
        confidence=ExplainConfidenceOut(
            level=row.confidence_level,  # type: ignore[arg-type]
            reason=row.confidence_reason or "",
        )
        if row.confidence_level
        else None,
        worded_by=_worded_by(row),
        asked_at=row.asked_at,
    )


@router.post("/{plan_year}", operation_id="askPayExplainer", status_code=201)
def ask(
    plan_year: Year,
    body: ExplainIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> ExplainOut:
    """Ask about a released letter: 404 when there is no letter the caller may
    ask about (before the CPO's pay release date, held back, or not theirs);
    409 when the CPO has switched the agent off; 429 after 30 questions a day.
    A question the explainer does not answer comes back with `kind: refused`."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    outcome = service.ask(policy, actor, year=plan_year, question=body.question, about=body.about)
    return idem.done(201, _out(outcome.row, outcome.sources))  # type: ignore[return-value]


@router.get("/{plan_year}/mine", operation_id="listMyPayQuestions")
def mine(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> ExplainHistoryOut:
    """The caller's own questions about their own letters, newest first."""
    rows = service.mine(policy.session, actor, plan_year)
    return ExplainHistoryOut(plan_year=plan_year, questions=[_out(r) for r in rows])
