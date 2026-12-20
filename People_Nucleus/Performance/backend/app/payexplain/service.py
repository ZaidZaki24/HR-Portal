"""Asking the Pay Explainer (plan R3-5B; plain BRD sections 11 and 13;
owner's answers A-284 and A-285).

- Who may ask, about whose letters (A-284): a person about their own; a line
  manager also about someone in their line. Both go through the pay record's
  read rule (`pay.records.decision`): a person's own pay shows only after the
  CPO's pay release date, a manager's only while the salary-review window is
  open (A-178). Anything else is "not found", so the answer does not say
  whether the person has a letter. A look at someone else's pay is logged
  with why, as on every other screen (A-180).
- Only letters that show to the person are read (`facts.for_person`).
- A question the rules refuse (`question.refusal`) never reaches a model.
- The agent's off switch is the CPO's (R-07): off, the person is told, and
  the letter's panel still shows every step.
- A provider that cannot answer, or whose answer is withheld because a number
  in it is not one of the facts, leaves the engine's plain steps (kind
  "plain"): the person still gets every figure, from the same facts.
- Every question and the words shown are kept (`pay_query`); the audit log
  keeps a fingerprint of the question, not its words (as A-196).
- At most `MOST_QUESTIONS_A_DAY` questions a person a day.
"""

from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.agents import runtime, stand_in_pay_explainer
from app.agents.pay_explainer_task import EXPLAIN, ExplainRequest, FactLine
from app.pay import records
from app.payexplain import facts as pay_facts
from app.payexplain import question as rules
from app.payexplain.models import PayQuery
from app.platform import audit
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.problems import ProblemError
from app.ratings.service import fingerprint
from app.reward import plan_years

MOST_QUESTIONS_A_DAY = 30
HISTORY_LIMIT = 20


@dataclass(frozen=True)
class Source:
    key: str
    label: str
    value: str


@dataclass(frozen=True)
class Outcome:
    row: PayQuery
    sources: list[Source]


def _not_found() -> ProblemError:
    return ProblemError(404, "not_found")


def _subject(policy: AccessMapPolicy, actor: Actor, about: str | None, year: int) -> str:
    """Whose letters, or "not found". A manager asks only about their line."""
    me = actor.person_ref
    subject = about or me
    if subject != me and subject not in policy.line_of(me):
        raise _not_found()
    if not records.decision(policy, actor, subject, year).allowed:
        raise _not_found()
    return subject


def _asked_today(session: Session, person_ref: str) -> int:
    return (
        session.scalar(
            select(func.count())
            .select_from(PayQuery)
            .where(
                PayQuery.asker_ref == person_ref,
                PayQuery.asked_at > func.now() - text("interval '1 day'"),
            )
        )
        or 0
    )


def _lines(found: pay_facts.Facts) -> tuple[FactLine, ...]:
    return tuple(FactLine(f.key, f.label, f.value) for f in found.all())


def _sources(found: pay_facts.Facts, keys: list[str]) -> list[Source]:
    by_key = found.by_key()
    return [Source(k, by_key[k].label, by_key[k].value) for k in keys if k in by_key]


def ask(
    policy: AccessMapPolicy, actor: Actor, *, year: int, question: str, about: str | None
) -> Outcome:
    session = policy.session
    if plan_years.find(session, year) is None:
        raise _not_found()
    subject = _subject(policy, actor, about, year)
    own = subject == actor.person_ref
    found = pay_facts.for_person(policy, year, subject, own=own)
    if found is None:
        raise _not_found()
    cleaned = rules.clean(question)
    if len(cleaned) < rules.QUESTION_MIN or len(cleaned) > rules.QUESTION_MAX:
        raise ProblemError(422, "question_length", "Ask in a few words, up to 500 characters.")
    if _asked_today(session, actor.person_ref) >= MOST_QUESTIONS_A_DAY:
        raise ProblemError(
            429,
            "too_many_questions",
            "That is enough questions for today. Rewards can answer the rest.",
        )

    decision = records.decision(policy, actor, subject, year)
    kind, answer, refusal_code = "answered", "", None
    used: list[str] = []
    confidence: tuple[str, str] | None = None
    called: runtime.Called | None = None

    refused = rules.refusal(cleaned, own=own)
    if refused is not None:
        kind, answer, refusal_code = "refused", refused.words, refused.code
    else:
        runtime.require_on(policy, actor, EXPLAIN)
        request = ExplainRequest(year, own, cleaned, _lines(found))
        called = runtime.try_call(policy, actor, EXPLAIN, request)
        if called is None:
            plain = stand_in_pay_explainer.answer(request)
            kind, answer, used = "plain", plain["answer"], plain["uses"]
        elif called.answer.result["refused"]:
            kind, refusal_code = "refused", "model"
            answer = "The letter's steps don't answer that, so I can't. " + rules.WHERE_TO_GO
        else:
            result: dict[str, Any] = called.answer.result
            answer, used = result["answer"], result["uses"]
            level = called.answer.confidence
            confidence = (level.level, level.reason)

    sources = _sources(found, used)
    row = PayQuery(
        plan_year=year,
        asker_ref=actor.person_ref,
        subject_ref=subject,
        question=cleaned,
        kind=kind,
        answer=answer,
        refusal_code=refusal_code,
        sources=[{"key": s.key, "label": s.label, "value": s.value} for s in sources],
        confidence_level=confidence[0] if confidence else None,
        confidence_reason=confidence[1] if confidence else None,
        provider=called.answer.provider if called else None,
        model=called.answer.model if called else None,
        calculation_ids=found.calculation_ids(),
        agent_call_id=called.call.id if called else None,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="pay_query",
        subject_id=str(row.id),
        detail={
            "person": subject,
            "own": own,
            "kind": kind,
            "refusal": refusal_code,
            "question_fingerprint": fingerprint(cleaned),
            "calculations": found.calculation_ids(),
        },
    )
    records.log_read(policy, actor, subject, decision, "pay_explainer")
    return Outcome(row, sources)


def mine(session: Session, actor: Actor, year: int) -> list[PayQuery]:
    """The person's own questions about their own letters, newest first. A
    manager's questions about someone else are logged but not listed again:
    their access to that pay may have ended."""
    return list(
        session.scalars(
            select(PayQuery)
            .where(
                PayQuery.plan_year == year,
                PayQuery.asker_ref == actor.person_ref,
                PayQuery.subject_ref == actor.person_ref,
            )
            .order_by(PayQuery.asked_at.desc())
            .limit(HISTORY_LIMIT)
        )
    )
