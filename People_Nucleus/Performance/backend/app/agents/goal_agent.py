"""The Goal Agent (plain BRD sections 5 and 11; plan 2C): a person's goal in
plain words becomes a KPI draft, with three suggested parents and checks. It
drafts and flags; it decides nothing. The person accepts, edits or rejects,
and each of those is recorded.

- It acts as the person using it: parents come only from what that person may
  see (`goals/parents.py`), through the same access policy.
- The draft comes from the model gateway, which is given the person's words,
  the plan year and, under the manager rule (A-105), the text of their
  direct manager's goals, and nothing else. Parents are ranked here, inside
  the backend: the manager's goal the draft says it supports first, then by
  the words they share with the goal (T-12 is open).
- The weights check is the rules', not the model's: it reads the person's
  weights and the limits in force. "Not easier than last year" needs ENABLE
  history (I-12) and says so until it arrives.
- The switches, the call log, keeping the suggestion and recording its
  outcome are the shared agent runtime's (`runtime.py`, plan R2-1B): the CPO
  switches the agent off per entity or everywhere (R-07, A-45): `agent_off`;
  every suggestion is kept in `agent_suggestion` with its sources, confidence
  and outcome, and audited as the agent acting for the person. The monthly
  acceptance report (R-09, plan 3C) reads that table.
"""

import re
import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agents import registry, runtime
from app.agents.goal_task import GOAL_DRAFT, Check, GoalDraft, GoalDraftRequest, as_draft
from app.agents.models import AgentSuggestion
from app.config import get_settings
from app.goals import kpis, parents
from app.goals.content import CONTENT_FIELDS, KpiContent
from app.goals.models import Kpi
from app.goals.parents import Parent
from app.history import reading as history_reading
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.problems import ProblemError
from app.platform.units import percent_text

AGENT = "goal"
SUGGESTED_PARENTS = 3

OFF_MESSAGE = registry.spec(AGENT).off_message


# ---- the switch (R-07, A-45) ------------------------------------------------------------


def enabled(policy: AccessMapPolicy, actor: Actor) -> bool:
    return runtime.enabled(policy.session, AGENT, runtime.entity_of(policy, actor))


# ---- ranking parents (inside the backend; T-12) ---------------------------------------

_WORD = re.compile(r"[^\W\d_]{3,}")
COMMON_WORDS = {
    "the", "and", "for", "our", "with", "from", "that", "this", "new", "all", "per", "end",
    "year", "more", "less", "than", "will", "have", "into", "over", "under", "each", "every",
    "increase", "reduce", "improve", "grow", "achieve", "ensure", "target", "kpi",
}  # fmt: skip


def words(text: str) -> set[str]:
    found = {w.casefold() for w in _WORD.findall(text)}
    # "merchants" and "merchant" count as the same word.
    return {w[:-1] if w.endswith("s") and len(w) > 4 else w for w in found} - COMMON_WORDS


@dataclass(frozen=True)
class SuggestedParent:
    parent: Parent
    reason: str
    sources: list[str]


def _closeness(parent: Parent) -> int:
    """With nothing else to go on, the nearest to the person comes first:
    a manager's goal or a team KPI, then their unit's scorecard, then JazzWorld's."""
    if parent.type in ("team_kpi", "kpi"):
        return 0
    return 2 if parent.scorecard_type == "JW" else 1


def _source(parent: Parent) -> str:
    if parent.type == "kpi":
        return f"Your manager's goal: {parent.name}"
    kind = "Team KPI" if parent.type == "team_kpi" else "Scorecard line"
    return f"{kind}: {' › '.join(parent.path)}"


ABOVE_MAX, ABOVE_CHARS = 10, 300  # the manager's goals sent with a draft (A-105)
HISTORY_MAX, HISTORY_CHARS = 10, 600  # the person's own goals last year (A-106)


def history_for(session: Session, person_ref: str, plan_year: int) -> tuple[str, ...]:
    """The text of the person's own goals for the plan year before: those
    that were agreed (in force, or closed at the year's end), never drafts or
    discarded ones. Each is its name and, when given, how it was measured.
    With none in this system, their goals approved in ENABLE that year
    (A-220): title and description."""
    found = session.scalars(
        select(Kpi)
        .where(
            Kpi.owner_person_ref == person_ref,
            Kpi.plan_year == plan_year - 1,
            Kpi.status.in_(("agreed", "active", "closed")),
        )
        .order_by(Kpi.created_at, Kpi.id)
    )
    goals: list[str] = []
    for kpi in found:
        version = kpis.in_force(kpi)
        if version is None:
            continue  # never agreed: a discarded draft or a declined KPI
        text = version.name
        if version.evidence_source:
            text = f"{text}: {version.evidence_source}"
        goals.append(text[:HISTORY_CHARS])
    if not goals:
        # Before this system: the goals their manager approved in ENABLE (A-220).
        for goal in history_reading.own_goals(session, person_ref, plan_year - 1):
            text = f"{goal.title}: {goal.description}" if goal.description else goal.title
            goals.append(text[:HISTORY_CHARS])
    return tuple(goals[:HISTORY_MAX])


def above_for(candidates: list[Parent]) -> tuple[str, ...]:
    """Under the manager rule, the text of the manager's goals (their parent
    options), never names or ids; nothing under DM-05."""
    if get_settings().goal_parent_rule != "manager":
        return ()
    return tuple(p.name[:ABOVE_CHARS] for p in candidates[:ABOVE_MAX])


def suggest_parents(
    text: str, candidates: list[Parent], aligned: int | None = None
) -> list[SuggestedParent]:
    """Up to three parents: the one the draft says it supports first (A-105),
    then by the words each shares with the goal."""
    goal = words(text)
    ranked = sorted(
        enumerate(candidates),
        key=lambda item: (
            item[0] != aligned,
            -len(goal & words(" ".join(item[1].path[1:]))),
            _closeness(item[1]),
            item[0],
        ),
    )
    suggested = []
    for index, parent in ranked[:SUGGESTED_PARENTS]:
        shared = sorted(goal & words(" ".join(parent.path[1:])))
        if index == aligned and parent.type == "scorecard_line":
            # The JazzWorld scorecard is nobody's personal goal (A-107).
            reason = f"The draft was written to support this line of {parent.path[0]}."
        elif index == aligned:
            reason = "The draft was written to support this goal of your manager's."
        elif shared:
            quoted = ", ".join(f"“{w}”" for w in shared[:4])
            reason = f"Shares {quoted} with your goal."
        elif parent.type == "kpi":
            reason = "No words in common. Shown because it is one of your manager's goals."
        elif parent.type == "team_kpi":
            reason = "No words in common. Shown because it is a team KPI given in your line."
        else:
            reason = f"No words in common. Shown because it is on {parent.path[0]}."
        suggested.append(SuggestedParent(parent, reason, [_source(parent)]))
    return suggested


# ---- the checks -----------------------------------------------------------------------


def weights_check(session: Session, person_ref: str, plan_year: int) -> Check:
    """By the rules, never the model (section 11)."""
    found = kpis.weights(session, person_ref, plan_year)
    limits = (
        f"Each KPI takes between {percent_text(found.min_each)} and {percent_text(found.max_each)}."
    )
    if found.unallocated < found.min_each:
        return Check(
            "flag",
            f"Only {percent_text(found.unallocated)} of your weight is unallocated. {limits}",
        )
    return Check(
        "pass", f"{percent_text(found.unallocated)} of your weight is unallocated. {limits}"
    )


# ---- drafting -------------------------------------------------------------------------


@dataclass(frozen=True)
class Drafted:
    suggestion: AgentSuggestion
    draft: GoalDraft
    parents: list[SuggestedParent]
    checks: list[tuple[str, str, str]]  # name, result, detail
    sources: list[tuple[str, str]]  # what, where it came from


FIELD_LABELS = {
    "kpi_type": "Kind of KPI",
    "name": "KPI",
    "unit": "Unit",
    "baseline": "Baseline",
    "threshold": "Threshold",
    "target": "Target",
    "stretch": "Stretch",
    "due_date": "Due date",
    "evidence_source": "Evidence",
}


def _content_json(content: KpiContent) -> dict[str, Any]:
    return content.model_dump(mode="json")


def draft(policy: AccessMapPolicy, actor: Actor, *, plan_year: int, text: str) -> Drafted:
    session = policy.session
    candidates = parents.options(policy, actor, plan_year)
    above = above_for(candidates)
    history = history_for(session, actor.person_ref, plan_year)
    called = runtime.call(
        policy,
        actor,
        GOAL_DRAFT,
        GoalDraftRequest(text=text, plan_year=plan_year, above=above, history=history),
    )
    drafted = as_draft(called.answer)

    suggested = suggest_parents(
        f"{text} {drafted.content.name}", candidates, aligned=drafted.aligned_with
    )
    weights = weights_check(session, actor.person_ref, plan_year)
    checks = [
        ("specific", drafted.specific.result, drafted.specific.detail),
        ("measurable", drafted.measurable.result, drafted.measurable.detail),
        ("weights", weights.result, weights.detail),
        (
            "not_easier_than_last_year",
            "not_available",
            "Needs last year's results; ENABLE's goals carry no figures to compare.",
        ),
    ]
    sources = [(FIELD_LABELS[name], source) for name, source in drafted.sources.items()]
    sources.append(
        (
            "Suggested parents",
            "Your manager's goals."
            if get_settings().goal_parent_rule == "manager"
            else "Published scorecard lines and team KPIs you can see.",
        )
    )
    if history:
        sources.append(("Last year's goals", f"Your {plan_year - 1} goals, as context."))
    sources.append(("Weights check", "Your KPIs for the plan year and the weight limits in force."))

    suggestion = runtime.keep(
        session,
        actor,
        called,
        input_text=text,
        output={
            "draft": _content_json(drafted.content),
            "parents": [
                {"type": s.parent.type, "id": str(s.parent.id), "reason": s.reason}
                for s in suggested
            ],
            "checks": [{"name": n, "result": r, "detail": d} for n, r, d in checks],
        },
        sources={
            "fields": drafted.sources,
            "parents": {str(s.parent.id): s.sources for s in suggested},
        },
        detail={
            "plan_year": plan_year,
            "manager_goals_sent": len(above),
            "last_year_goals_sent": len(history),
        },
    )
    return Drafted(suggestion, drafted, suggested, checks, sources)


# ---- what the person did with it (AGT-12 *) --------------------------------------------


def reject(policy: AccessMapPolicy, actor: Actor, suggestion_id: uuid.UUID) -> AgentSuggestion:
    suggestion = runtime.own(policy.session, actor, AGENT, suggestion_id)
    if suggestion.outcome == "rejected":
        return suggestion
    if suggestion.outcome is not None:
        raise ProblemError(409, "outcome_recorded", "This draft was already used for a KPI.")
    runtime.record_outcome(policy.session, actor, suggestion, "rejected")
    return suggestion


def used_for_kpi(
    policy: AccessMapPolicy, actor: Actor, suggestion_id: uuid.UUID, content: KpiContent
) -> AgentSuggestion:
    """The person made a KPI from the draft: "accepted" if they kept every
    drafted field as it was, "edited" otherwise. The weight and the parent are
    the person's own choices and do not count as edits."""
    suggestion = runtime.own(policy.session, actor, AGENT, suggestion_id)
    if suggestion.outcome is not None:
        raise ProblemError(
            422,
            "outcome_recorded",
            "This draft was already used or rejected. Draft again, or enter the KPI yourself.",
        )
    drafted = KpiContent(**suggestion.output["draft"])
    same = all(getattr(drafted, name) == getattr(content, name) for name in CONTENT_FIELDS)
    runtime.record_outcome(policy.session, actor, suggestion, "accepted" if same else "edited")
    return suggestion
