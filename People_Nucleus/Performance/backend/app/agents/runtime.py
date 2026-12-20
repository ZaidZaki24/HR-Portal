"""The agent runtime (plan R2-1B; the Developer BRD's "agent runtime" `*`):
the pieces every agent uses, so each is built once.

- The off switches (R-07, A-45): an agent works for an entity only when its
  "every entity" switch and that entity's switch are both on. If one is off,
  the work goes to people (section 11): the caller says so and the person
  carries on by hand.
- The call log (A-44; NFR-08 `*`): every call is an `agent_call` row, with its
  provider, model, latency, tokens and how it ended. A call that is switched
  off or cannot answer fails its request, so its row is queued in
  session.info["keep_on_failure"] and written after the rollback
  (`app.db.finish_request`). A call the request can do without (`try_call`;
  A-74) is logged the same way but fails nothing: the caller carries on by
  rules.
- What was shown (section 11; AGT-12 `*`): each output a person sees is kept
  as an `agent_suggestion` with its sources and confidence, and audited as the
  agent acting for the person; what the person did with it (accepted, edited,
  rejected) is audited as the person's own.
"""

import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.orm import Session

from app.agents import gateway, registry
from app.agents.gateway import Answer, Task
from app.agents.models import AgentCall, AgentSuggestion
from app.platform import audit, runtime_settings
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.problems import ProblemError

logger = logging.getLogger(__name__)


# ---- the switches (R-07, A-45) -----------------------------------------------------------


def entity_of(policy: AccessMapPolicy, actor: Actor) -> str | None:
    entry = policy.entry(actor.person_ref)
    return entry.entity_ref if entry else None


def enabled(session: Session, agent: str, entity_ref: str | None) -> bool:
    """On for this entity: both its "every entity" switch and the entity's own."""
    spec = registry.spec(agent)
    return (
        spec.live
        and entity_ref is not None
        and bool(runtime_settings.get(session, f"agent_enabled_everywhere.{agent}"))
        and bool(runtime_settings.get(session, f"agent_enabled.{agent}", entity_ref))
    )


# ---- calling an agent ----------------------------------------------------------------------


@dataclass(frozen=True)
class Called:
    answer: Answer
    call: AgentCall
    entity_ref: str | None


def _keep_on_failure(session: Session, row: AgentCall) -> None:
    session.info.setdefault("keep_on_failure", []).append(row)


def call(policy: AccessMapPolicy, actor: Actor, task: Task, request: Any) -> Called:
    """Ask the agent that owns `task`, acting for `actor`. `409 agent_off`
    when it is switched off for their entity; `502 agent_unavailable` when the
    provider cannot answer or its answer cannot be shown. Either way nothing
    about the fault reaches the person, and the call is logged."""
    called = _call(policy, actor, task, request, required=True)
    if called is None:  # never: a required call raises instead
        raise ProblemError(502, "agent_unavailable", registry.spec(task.agent).unavailable_message)
    return called


def require_on(policy: AccessMapPolicy, actor: Actor, task: Task) -> None:
    """`409 agent_off`, logged as a switched-off call, before the caller reads
    anything on the agent's behalf (a transcript is not opened for an agent
    that is off)."""
    spec = registry.spec(task.agent)
    entity = entity_of(policy, actor)
    if not enabled(policy.session, spec.name, entity):
        _keep_on_failure(
            policy.session,
            AgentCall(
                agent=spec.name,
                task=task.name,
                acting_person_ref=actor.person_ref,
                entity_ref=entity,
                result="switched_off",
            ),
        )
        raise ProblemError(409, "agent_off", spec.off_message)


def try_call(policy: AccessMapPolicy, actor: Actor, task: Task, request: Any) -> Called | None:
    """As `call`, for work that goes on without the agent (A-74): None when
    it is switched off or cannot answer. The call is logged all the same."""
    return _call(policy, actor, task, request, required=False)


def _call(
    policy: AccessMapPolicy, actor: Actor, task: Task, request: Any, *, required: bool
) -> Called | None:
    session = policy.session
    spec = registry.spec(task.agent)
    entity = entity_of(policy, actor)

    def row(result: str, answer: Answer | None = None, provider: str | None = None) -> AgentCall:
        return AgentCall(
            agent=spec.name,
            task=task.name,
            acting_person_ref=actor.person_ref,
            entity_ref=entity,
            provider=answer.provider if answer else provider,
            model=answer.model if answer else None,
            latency_ms=answer.latency_ms if answer else None,
            result=result,
            tokens_in=answer.tokens_in if answer else None,
            tokens_out=answer.tokens_out if answer else None,
        )

    def failed(logged: AgentCall, problem: ProblemError) -> None:
        if required:
            _keep_on_failure(session, logged)
            raise problem from None
        session.add(logged)
        session.flush()

    if not enabled(session, spec.name, entity):
        failed(row("switched_off"), ProblemError(409, "agent_off", spec.off_message))
        return None

    provider = gateway.get_provider(task)
    unavailable = ProblemError(502, "agent_unavailable", spec.unavailable_message)
    try:
        answer = gateway.ask(task, request, provider)
    except gateway.CitationError as failure:
        logger.warning("%s: the answer could not be shown: %s", spec.label, failure)
        failed(row("citation_failure", failure.answer, provider.name), unavailable)
        return None
    except gateway.GatewayError as error:
        # The log gets the gateway's own words (a status or a short reason,
        # never the key or the person's text), so the fault can be found.
        logger.warning("%s: the provider could not answer: %s", spec.label, error)
        failed(row("provider_failed", provider=provider.name), unavailable)
        return None

    answered = row("answered", answer)
    session.add(answered)
    session.flush()
    return Called(answer, answered, entity)


# ---- what was shown ------------------------------------------------------------------------


def keep(
    session: Session,
    actor: Actor,
    called: Called,
    *,
    output: dict[str, Any],
    sources: dict[str, Any],
    input_text: str | None = None,
    input_ref: tuple[str, str] | None = None,
    detail: dict[str, Any] | None = None,
) -> AgentSuggestion:
    """Keep one output shown to the person, with its sources and confidence,
    and audit it as the agent acting for them. Give `input_ref` (type, id)
    instead of `input_text` for an input that must not be copied here."""
    answer = called.answer
    confidence = answer.confidence
    suggestion = AgentSuggestion(
        agent=answer.task.agent,
        output_kind=answer.task.output_kind,
        acting_person_ref=actor.person_ref,
        entity_ref=called.entity_ref,
        input_text=input_text,
        input_ref_type=input_ref[0] if input_ref else None,
        input_ref_id=input_ref[1] if input_ref else None,
        output={
            **output,
            "confidence": {"level": confidence.level, "reason": confidence.reason},
            "dropped": answer.dropped,
        },
        sources=sources,
        provider=answer.provider,
        model=answer.model,
        latency_ms=answer.latency_ms,
        agent_call_id=called.call.id,
    )
    session.add(suggestion)
    session.flush()
    audit.record(
        session,
        who=audit.agent(actor.person_ref),
        action="create",
        subject_type="agent_suggestion",
        subject_id=str(suggestion.id),
        detail={
            "agent": answer.task.agent,
            "provider": answer.provider,
            "model": answer.model,
            **(detail or {}),
        },
    )
    return suggestion


def own(session: Session, actor: Actor, agent: str, suggestion_id: uuid.UUID) -> AgentSuggestion:
    """A person's own suggestion from this agent; anyone else's does not exist for them."""
    suggestion = session.get(AgentSuggestion, suggestion_id)
    if (
        suggestion is None
        or suggestion.agent != agent
        or suggestion.acting_person_ref != actor.person_ref
    ):
        raise ProblemError(404, "not_found")
    return suggestion


def record_outcome(
    session: Session, actor: Actor, suggestion: AgentSuggestion, outcome: str
) -> None:
    """What the person did with it (AGT-12 `*`): accepted, edited or rejected."""
    suggestion.outcome = outcome
    suggestion.outcome_at = datetime.now(UTC)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="agent_suggestion",
        subject_id=str(suggestion.id),
        detail={"agent": suggestion.agent, "outcome": outcome},
    )
