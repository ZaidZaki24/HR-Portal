"""The monthly AI acceptance report (plain BRD section 11: "Acceptance rates
are reported monthly per agent and per manager"; section 15; R-09; owner's
answers A-23 to A-26 and A-29, 9 Oct 2026).

Worked out on demand from `agent_suggestion` (A-25): a draft counts in the
month it was made, in Pakistan time, and its outcome counts whenever it was
recorded, so a late outcome still lands in its month.

- Counts: drafts; accepted (used unchanged), edited (used with changes) and
  rejected, as shares of the drafts with an outcome; drafts with no outcome
  apart. The headline acceptance rate is accepted + edited, as section 11's
  go-live test reads it ("accept ... with little or no editing", A-23).
- Per agent (plan R2-1B): every agent that is built, and only the outputs a
  person acts on (A-43, `registry.Output.counted`).
- Per manager: by each output's rule (A-42): the line manager of the person
  who decided on it (A-24; the Goal Agent), or that person themselves (a
  manager editing a check-in summary), from the access map on the day the
  report is read. Drafts with no one to count under are in the totals only.
- Could not answer (A-44): calls whose provider failed or whose answer could
  not be shown, from `agent_call`, counted apart from the drafts.
- Who sees what (A-26): the People Committee, the CPO, the Group CEO and
  HRBPs see the summary; the CPO and the Group CEO every manager; an HRBP the
  managers in the units they cover. Checked by the access policy.
- A monthly notice tells the readers last month's figures are ready (A-29),
  from the reminders job.
"""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Literal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.agents import registry
from app.agents.gateway import registered_tasks
from app.agents.models import AgentCall, AgentSuggestion
from app.platform import notifications, runtime_settings
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import (
    ACCEPTANCE_SUMMARY_READERS,
    KIND_ACCEPTANCE_MANAGERS,
    KIND_ACCEPTANCE_SUMMARY,
    AccessMapPolicy,
)
from app.platform.models import AccessMapEntry, Notification, RoleMapping
from app.platform.working_days import PAKISTAN

Scope = Literal["summary", "all_managers", "unit_managers"]
NOTICE_SUBJECT = "acceptance_report"


@dataclass
class Counts:
    drafts: int = 0
    accepted: int = 0
    edited: int = 0
    rejected: int = 0
    no_outcome: int = 0
    could_not_answer: int = 0

    def add(self, outcome: str | None) -> None:
        self.drafts += 1
        if outcome == "accepted":
            self.accepted += 1
        elif outcome == "edited":
            self.edited += 1
        elif outcome == "rejected":
            self.rejected += 1
        else:
            self.no_outcome += 1

    @property
    def with_outcome(self) -> int:
        return self.accepted + self.edited + self.rejected

    def share(self, part: int) -> Decimal | None:
        """A share of the drafts with an outcome, to one decimal; None if none."""
        if self.with_outcome == 0:
            return None
        return (Decimal(part) * 100 / Decimal(self.with_outcome)).quantize(Decimal("0.1"))


@dataclass(frozen=True)
class Row:
    month: date
    agent: str
    counts: Counts
    entity_ref: str | None = None
    manager_ref: str | None = None
    manager_unit_ref: str | None = None


@dataclass
class Report:
    scope: Scope
    months: list[Row] = field(default_factory=list)
    entities: list[Row] = field(default_factory=list)
    managers: list[Row] | None = None


def month_of(moment: datetime) -> date:
    local = moment.astimezone(PAKISTAN)
    return date(local.year, local.month, 1)


def month_start(month: date) -> datetime:
    return datetime.combine(month, time(0), tzinfo=PAKISTAN).astimezone(UTC)


def previous_month(month: date) -> date:
    return (month - timedelta(days=1)).replace(day=1)


def next_month(month: date) -> date:
    return (month + timedelta(days=32)).replace(day=1)


def _summary_resource() -> Resource:
    return Resource(DataClass.AGENT_REPORT, None, None, KIND_ACCEPTANCE_SUMMARY)


def _manager_resource(unit_ref: str | None) -> Resource:
    return Resource(DataClass.AGENT_REPORT, None, unit_ref, KIND_ACCEPTANCE_MANAGERS)


def may_read(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, _summary_resource()).allowed


def report(
    policy: AccessMapPolicy, actor: Actor, months: int, now: datetime | None = None
) -> Report | None:
    """The last `months` months, newest first; None if the caller may not read it."""
    if not may_read(policy, actor):
        return None
    session = policy.session
    newest = month_of(now or datetime.now(UTC))
    window = [newest]
    while len(window) < months:
        window.append(previous_month(window[-1]))
    since = month_start(window[-1])

    counted = {
        (spec.name, output.kind): output
        for spec in registry.live()
        for output in spec.outputs
        if output.counted
    }
    drafts = [
        d
        for d in session.execute(
            select(
                AgentSuggestion.agent,
                AgentSuggestion.output_kind,
                AgentSuggestion.created_at,
                AgentSuggestion.outcome,
                AgentSuggestion.entity_ref,
                AgentSuggestion.acting_person_ref,
            ).where(AgentSuggestion.created_at >= since)
        ).all()
        if (d.agent, d.output_kind) in counted
    ]
    tasks = registered_tasks()
    failures = []
    for c in session.execute(
        select(
            AgentCall.agent,
            AgentCall.task,
            AgentCall.called_at,
            AgentCall.entity_ref,
            AgentCall.acting_person_ref,
        ).where(
            AgentCall.called_at >= since,
            AgentCall.result.in_(("provider_failed", "citation_failure")),
        )
    ).all():
        task = tasks.get(c.task)
        if task is not None and (c.agent, task.output_kind) in counted:
            failures.append((c, counted[(c.agent, task.output_kind)]))

    people = {d.acting_person_ref for d in drafts} | {c.acting_person_ref for c, _ in failures}
    managers = dict(
        session.execute(
            select(AccessMapEntry.person_ref, AccessMapEntry.manager_ref).where(
                AccessMapEntry.person_ref.in_(people)
            )
        ).all()
    )

    def counts_under(output: registry.Output, person: str) -> str | None:
        if output.counts_under == "acting_person":
            return person
        return managers.get(person)

    draft_under = [
        counts_under(counted[(d.agent, d.output_kind)], d.acting_person_ref) for d in drafts
    ]
    failure_under = [counts_under(output, c.acting_person_ref) for c, output in failures]
    units = dict(
        session.execute(
            select(AccessMapEntry.person_ref, AccessMapEntry.unit_ref).where(
                AccessMapEntry.person_ref.in_({m for m in draft_under + failure_under if m})
            )
        ).all()
    )

    by_month: dict[tuple[date, str], Counts] = defaultdict(Counts)
    by_entity: dict[tuple[date, str, str | None], Counts] = defaultdict(Counts)
    by_manager: dict[tuple[date, str, str], Counts] = defaultdict(Counts)
    for d, manager in zip(drafts, draft_under, strict=True):
        month = month_of(d.created_at)
        by_month[(month, d.agent)].add(d.outcome)
        by_entity[(month, d.agent, d.entity_ref)].add(d.outcome)
        if manager:
            by_manager[(month, d.agent, manager)].add(d.outcome)
    for (c, _), manager in zip(failures, failure_under, strict=True):
        month = month_of(c.called_at)
        by_month[(month, c.agent)].could_not_answer += 1
        by_entity[(month, c.agent, c.entity_ref)].could_not_answer += 1
        if manager:
            by_manager[(month, c.agent, manager)].could_not_answer += 1

    sees_all = policy.check(actor, Action.READ, _manager_resource(None)).allowed
    hrbp_units = policy.hrbp_units(actor)
    scope: Scope = "all_managers" if sees_all else "unit_managers" if hrbp_units else "summary"
    out = Report(scope=scope)
    for month in window:
        for spec in registry.reported():
            out.months.append(Row(month, spec.name, by_month.get((month, spec.name), Counts())))
    out.entities = [
        Row(month, agent, counts, entity_ref=entity)
        for (month, agent, entity), counts in sorted(
            by_entity.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2] or ""), reverse=True
        )
    ]
    if scope != "summary":
        out.managers = [
            Row(month, agent, counts, manager_ref=manager, manager_unit_ref=units.get(manager))
            for (month, agent, manager), counts in sorted(
                by_manager.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2]), reverse=True
            )
            if policy.check(actor, Action.READ, _manager_resource(units.get(manager))).allowed
        ]
    return out


# ---- the monthly notice (A-29) ------------------------------------------------------------


def readers(session: Session) -> list[str]:
    """Everyone who reads the summary (A-26): all are roles from position."""
    stmt = (
        select(AccessMapEntry.person_ref)
        .join(RoleMapping, RoleMapping.position_ref == AccessMapEntry.position_ref)
        .where(RoleMapping.role.in_([r.value for r in ACCEPTANCE_SUMMARY_READERS]))
        .order_by(AccessMapEntry.person_ref)
    )
    return list(dict.fromkeys(session.scalars(stmt)))


def notify_report_ready(session: Session, today: date, nth_working_day) -> int:
    """From the set working day of each month, tell each reader once that last
    month's figures are ready. Nothing when last month had no drafts.
    `nth_working_day(year, month, n)` is the reminders job's calendar."""
    n = runtime_settings.get(session, "acceptance_report_working_day")
    day = nth_working_day(today.year, today.month, n)
    if day is None or today < day:
        return 0
    month = previous_month(today.replace(day=1))
    per_agent = dict(
        session.execute(
            select(AgentSuggestion.agent, func.count())
            .where(
                AgentSuggestion.created_at >= month_start(month),
                AgentSuggestion.created_at < month_start(next_month(month)),
            )
            .group_by(AgentSuggestion.agent)
        ).all()
    )
    lines = []
    for spec in registry.live():
        count = per_agent.get(spec.name, 0)
        if count:
            lines.append(f"{spec.label}: {count} draft{'s' if count != 1 else ''}")
    if not lines:
        return 0
    key = f"{month:%Y-%m}"
    already = set(
        session.scalars(
            select(Notification.recipient_person_ref).where(
                Notification.kind == "acceptance_report_ready",
                Notification.subject_type == NOTICE_SUBJECT,
                Notification.subject_id == key,
            )
        )
    )
    sent = 0
    for person in readers(session):
        if person in already:
            continue
        notifications.notify(
            session,
            recipient=person,
            kind="acceptance_report_ready",
            title=f"AI acceptance figures for {month:%B %Y}",
            body=(
                f"The AI agents' acceptance figures for {month:%B %Y} are ready. "
                f"{'. '.join(lines)}."
            ),
            link_path="/oversight/acceptance",
            subject_type=NOTICE_SUBJECT,
            subject_id=key,
        )
        sent += 1
    return sent
