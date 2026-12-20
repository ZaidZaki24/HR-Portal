"""Agent resources (docs/api_contract.md, "Agents" and "Goal Agent"; plans 2C
and R2-1B).

The agent drafts; the person decides. Every answer is marked with the
provider that produced it and carries its sources and confidence. Every write
needs an Idempotency-Key (T-14).
"""

import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, StringConstraints

from app.agents import gateway, goal_agent, registry, runtime
from app.goals.content import KpiContent
from app.goals.routes import ParentOption, PlanYear
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.units import plain
from app.scorecards import results
from app.scorecards.models import ScorecardLine
from app.scorecards.results_routes import shown

agents_router = APIRouter(prefix="/agents", tags=["agents"])
router = APIRouter(prefix="/agents/goal", tags=["agents"])

GoalText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class AgentStatus(BaseModel):
    # Off when the CPO has switched the agent off for the caller's entity (R-07).
    enabled: bool
    # "stand-in" is written rules, not a model.
    provider: str
    message: str | None


class DraftRequest(BaseModel):
    plan_year: PlanYear
    text: GoalText


class ParentProgress(BaseModel):
    """How a scorecard line parent is doing right now (section 5; plan
    R2-3A): its newest number that counts, and the share of the year's
    target its newest year-to-date number has reached (A-70)."""

    value: Decimal
    unit: str | None
    tier: Literal["provisional", "closed", "locked", "restated"]
    period_end: date
    reached_percent: Decimal | None
    reached_as_of: date | None


class SuggestedParent(ParentOption):
    reason: str
    sources: list[str]
    # Scorecard lines with a result that counts; empty otherwise.
    progress: ParentProgress | None = None


def parent_progress(policy: AccessMapPolicy, parent: object) -> ParentProgress | None:
    if getattr(parent, "type", None) != "scorecard_line":
        return None
    line = policy.session.get(ScorecardLine, parent.id)  # type: ignore[attr-defined]
    found = results.line_progress(policy.session, line) if line else None
    if found is None:
        return None
    return ParentProgress(
        value=plain(found.latest.value),  # type: ignore[arg-type]
        unit=line.unit,  # type: ignore[union-attr]
        tier=found.latest.tier,  # type: ignore[arg-type]
        period_end=found.latest.period_end,
        reached_percent=shown(found.reached_percent),
        reached_as_of=found.reached_as_of,
    )


class AgentCheck(BaseModel):
    name: Literal["specific", "measurable", "weights", "not_easier_than_last_year"]
    result: Literal["pass", "flag", "not_available"]
    detail: str


class Source(BaseModel):
    part: str
    source: str
    # The version of the written rule a figure came from (AGT-11 *); none of
    # the Goal Agent's parts come from a versioned rule, so it is null there.
    rule_version: str | None = None


class AgentConfidence(BaseModel):
    """Worked out by the backend's written rules, never the model (A-38)."""

    level: Literal["high", "medium", "low"]
    reason: str


class AgentRow(BaseModel):
    agent: Literal[
        "goal", "feedback", "voice", "forecast", "calibration", "increment", "pay_explainer"
    ]
    label: str
    live: bool  # false until the agent's own plan builds it (A-41)
    enabled: bool  # on for the caller's entity: both of its switches on (A-45)
    provider: str
    message: str | None


class DraftOut(BaseModel):
    suggestion_id: uuid.UUID
    draft: KpiContent
    parents: list[SuggestedParent]
    checks: list[AgentCheck]
    sources: list[Source]
    confidence: AgentConfidence
    provider: str
    model: str | None


class OutcomeOut(BaseModel):
    suggestion_id: uuid.UUID
    outcome: Literal["accepted", "edited", "rejected"]


@agents_router.get("", operation_id="listAgents")
def list_agents(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> list[AgentRow]:
    """Every registered agent and whether it is on for the caller's own
    entity (R-07, A-41, A-45). Nothing about any other entity."""
    entity = runtime.entity_of(policy, actor)
    tasks = gateway.registered_tasks().values()
    rows = []
    for spec in registry.AGENT_SPECS.values():
        on = runtime.enabled(policy.session, spec.name, entity)
        message = None if on else ("Not built yet." if not spec.live else spec.off_message)
        rows.append(
            AgentRow(
                agent=spec.name,  # type: ignore[arg-type]
                label=spec.label,
                live=spec.live,
                enabled=on,
                # An agent whose tasks are all local-only is answered by the
                # stand-in whatever provider is configured (A-65).
                provider=gateway.get_provider(
                    next((t for t in tasks if t.agent == spec.name), None)
                ).name,
                message=message,
            )
        )
    return rows


@router.get("", operation_id="getGoalAgent")
def get_goal_agent(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> AgentStatus:
    """Whether the Goal Agent is on for the caller's entity, and which provider answers."""
    on = goal_agent.enabled(policy, actor)
    return AgentStatus(
        enabled=on,
        provider=gateway.get_provider().name,
        message=None if on else goal_agent.OFF_MESSAGE,
    )


@router.post("/drafts", operation_id="draftGoal", status_code=201)
def draft_goal(
    body: DraftRequest,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> DraftOut:
    """Turn the caller's goal, in plain English or Urdu, into a KPI draft for
    themselves, with up to three parents they may see and the checks. `409
    agent_off` when the CPO has switched the agent off for their entity; `502
    agent_unavailable` when the provider cannot answer."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    made = goal_agent.draft(policy, actor, plan_year=body.plan_year, text=body.text)
    content = made.draft.content
    numbers = {
        name: plain(getattr(content, name))
        for name in ("baseline", "threshold", "target", "stretch")
    }
    result = DraftOut(
        suggestion_id=made.suggestion.id,
        draft=content.model_copy(update=numbers),
        parents=[
            SuggestedParent(
                **s.parent.__dict__,
                reason=s.reason,
                sources=s.sources,
                progress=parent_progress(policy, s.parent),
            )
            for s in made.parents
        ],
        checks=[AgentCheck(name=n, result=r, detail=d) for n, r, d in made.checks],  # type: ignore[arg-type]
        sources=[Source(part=part, source=source) for part, source in made.sources],
        confidence=AgentConfidence(
            level=made.draft.confidence.level, reason=made.draft.confidence.reason
        ),
        provider=made.draft.provider,
        model=made.draft.model,
    )
    return idem.done(201, result)  # type: ignore[return-value]


@router.post("/drafts/{suggestion_id}/reject", operation_id="rejectGoalDraft")
def reject_goal_draft(
    suggestion_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> OutcomeOut:
    """The caller rejects their draft; recorded for the acceptance report (R-09)."""
    if (replay := idem.begin()) is not None:
        return replay  # type: ignore[return-value]
    suggestion = goal_agent.reject(policy, actor, suggestion_id)
    return idem.done(200, OutcomeOut(suggestion_id=suggestion.id, outcome="rejected"))  # type: ignore[return-value]
