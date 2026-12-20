"""Plan years and their rules (F53; plan R3-1A; owner's answers R-03 and
A-155 to A-160 of 26 Oct 2026; docs/domain_model.md, "Release 3: plan
years, rules and calculations").

- Rewards starts a plan year, optionally copying the rules in force from
  another year (not its approvals), and changes its rules: every change is a
  new version of that kind, with a reason (A-155, A-158).
- Rewards records the three approvals (the bonus framework, the scorecards,
  the salary-review budget), each with the body that gave it, its reference
  and date as written (R-03). An approval keeps the versions of the kinds it
  covers; a newer version of one of them puts it out of date.
- The CPO approves the year once every kind is set with nothing missing and
  the three approvals are recorded and up to date (R-03). An approved year's
  rules are frozen; Rewards may reopen it with a reason, back to draft, and
  the approvals are needed again (A-156).

Every change is audited in the caller's transaction; the year's status moves
only through PLAN_YEAR_MACHINE.
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.platform import audit, notifications, workflow
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import (
    KIND_PLAN_APPROVAL,
    KIND_PLAN_BUDGET,
    KIND_PLAN_RULE,
    KIND_PLAN_YEAR,
    AccessMapPolicy,
)
from app.platform.problems import FieldError, ProblemError
from app.platform.workflow import PLAN_YEAR_MACHINE
from app.reward import rules
from app.reward.models import (
    APPROVAL_ITEMS,
    OPTIONAL_RULE_KINDS,
    RULE_KINDS,
    PlanApproval,
    PlanRuleVersion,
    PlanYear,
)
from app.scorecards.models import PayoutCurve

ITEM_LABELS = {
    "bonus_framework": "Bonus framework",
    "scorecards": "Scorecards",
    "salary_review_budget": "Salary-review budget",
}
KIND_LABELS = {
    "rating_scale": "Rating scale",
    "sti_tiers": "Bonus targets by tier",
    "sti_mix": "Bonus mix",
    "payout_curve": "Slider",
    "matrix_design": "Merit matrix design",
    "budgets": "Budgets",
    "rounding": "Rounding",
    "manifesto_criteria": "Manifesto criteria",
    "sti_eligibility": "Who is in the bonus",
    "asr_eligibility": "Who is in the salary review",
    "calibration_flags": "Calibration flags",
    "increment_flags": "Increment flags",
}


# ---- access ---------------------------------------------------------------------------


def resource(kind: str) -> Resource:
    return Resource(DataClass.REWARD_RULES, subject_person_ref=None, unit_ref=None, kind=kind)


def rule_resource(rule_kind: str) -> Resource:
    """Budgets are a kind of their own: Finance reads them (A-155)."""
    return resource(KIND_PLAN_BUDGET if rule_kind == "budgets" else KIND_PLAN_RULE)


def may(policy: AccessMapPolicy, actor: Actor, action: Action, kind: str) -> bool:
    return policy.check(actor, action, resource(kind)).allowed


def may_read_rule(policy: AccessMapPolicy, actor: Actor, rule_kind: str) -> bool:
    return policy.check(actor, Action.READ, rule_resource(rule_kind)).allowed


def _refuse(policy: AccessMapPolicy, actor: Actor, message: str) -> ProblemError:
    """403 for someone who may see plan years; 404 for anyone else."""
    if may(policy, actor, Action.READ, KIND_PLAN_YEAR):
        return ProblemError(403, "forbidden", message)
    return ProblemError(404, "not_found")


# ---- reading --------------------------------------------------------------------------


def get(session: Session, year: int) -> PlanYear:
    found = session.scalar(select(PlanYear).where(PlanYear.year == year))
    if found is None:
        raise ProblemError(404, "not_found")
    return found


def find(session: Session, year: int) -> PlanYear | None:
    return session.scalar(select(PlanYear).where(PlanYear.year == year))


def all_years(session: Session) -> list[PlanYear]:
    return list(session.scalars(select(PlanYear).order_by(PlanYear.year.desc())))


def rules_in_force(session: Session, year: int) -> dict[str, PlanRuleVersion]:
    """The newest version of each kind the year has."""
    newest = (
        select(PlanRuleVersion.kind, func.max(PlanRuleVersion.version_no).label("v"))
        .where(PlanRuleVersion.plan_year == year)
        .group_by(PlanRuleVersion.kind)
        .subquery()
    )
    rows = session.scalars(
        select(PlanRuleVersion)
        .join(
            newest,
            (PlanRuleVersion.kind == newest.c.kind) & (PlanRuleVersion.version_no == newest.c.v),
        )
        .where(PlanRuleVersion.plan_year == year)
    )
    found = {row.kind: row for row in rows}
    return {kind: found[kind] for kind in RULE_KINDS if kind in found}


def versions(session: Session, year: int, kind: str) -> list[PlanRuleVersion]:
    return list(
        session.scalars(
            select(PlanRuleVersion)
            .where(PlanRuleVersion.plan_year == year, PlanRuleVersion.kind == kind)
            .order_by(PlanRuleVersion.version_no.desc())
        )
    )


def etag(row: PlanRuleVersion | None) -> str:
    return f'"{row.id}"' if row is not None else '"none"'


def curve_version_for(session: Session, year: int) -> int | None:
    """The payout curve the year's rules name, if the year has one (the
    scorecards of that year are scored with it)."""
    row = rules_in_force(session, year).get("payout_curve")
    return None if row is None else row.content.get("curve_version")


@dataclass(frozen=True)
class ApprovalState:
    item: str
    record: PlanApproval | None
    # Kinds it covers that have a newer version than the one it approved.
    out_of_date: list[str]

    @property
    def done(self) -> bool:
        return self.record is not None and not self.out_of_date


def approval_states(session: Session, py: PlanYear) -> list[ApprovalState]:
    """Each item's newest approval in the year's round, and whether it still
    covers the versions in force."""
    in_force = {kind: row.version_no for kind, row in rules_in_force(session, py.year).items()}
    records = session.scalars(
        select(PlanApproval)
        .where(PlanApproval.plan_year == py.year, PlanApproval.round == py.approval_round)
        .order_by(PlanApproval.recorded_at.desc(), PlanApproval.id)
    )
    newest: dict[str, PlanApproval] = {}
    for record in records:
        newest.setdefault(record.item, record)
    states = []
    for item in APPROVAL_ITEMS:
        record = newest.get(item)
        stale = (
            []
            if record is None
            else [
                kind for kind in rules.COVERS[item] if in_force.get(kind) != record.covers.get(kind)
            ]
        )
        states.append(ApprovalState(item, record, stale))
    return states


def readiness(session: Session, py: PlanYear) -> list[FieldError]:
    """Why the CPO cannot approve the year yet; empty when it is ready."""
    in_force = rules_in_force(session, py.year)
    errors: list[FieldError] = []
    for kind in RULE_KINDS:
        row = in_force.get(kind)
        if row is None and kind in OPTIONAL_RULE_KINDS:
            continue  # A-263: not needed for the year's approval
        if row is None:
            errors.append(
                FieldError(
                    field=f"rules.{kind}",
                    code="rule_missing",
                    message=f"{KIND_LABELS[kind]}: not set yet.",
                )
            )
            continue
        errors += [
            FieldError(
                field=f"rules.{kind}.{e.field}",
                code=e.code,
                message=f"{KIND_LABELS[kind]}: {e.message}",
            )
            for e in rules.missing(kind, row.content)
        ]
    errors += [
        FieldError(field=f"rules.{e.field}", code=e.code, message=e.message)
        for e in rules.cross_missing({k: r.content for k, r in in_force.items()})
    ]
    for state in approval_states(session, py):
        label = ITEM_LABELS[state.item]
        if state.record is None:
            errors.append(
                FieldError(
                    field=f"approvals.{state.item}",
                    code="approval_missing",
                    message=f"{label}: no approval recorded.",
                )
            )
        elif state.out_of_date:
            changed = ", ".join(KIND_LABELS[k].lower() for k in state.out_of_date)
            errors.append(
                FieldError(
                    field=f"approvals.{state.item}",
                    code="approval_out_of_date",
                    message=f"{label}: approved before the {changed} changed.",
                )
            )
    return errors


# ---- notices --------------------------------------------------------------------------


def _tell(
    policy: AccessMapPolicy,
    role: Role,
    *,
    kind: notifications.NotificationKind,
    title: str,
    body: str,
    py: PlanYear,
    skip: str | None,
) -> None:
    for person in policy.people_with_role(role):
        if person == skip:
            continue
        notifications.notify(
            policy.session,
            recipient=person,
            kind=kind,
            title=title,
            body=body,
            link_path=f"/reward-rules/{py.year}",
            subject_type="plan_year",
            subject_id=str(py.id),
        )


# ---- changing -------------------------------------------------------------------------


def _draft_only(py: PlanYear) -> None:
    if py.status == "approved":
        raise ProblemError(
            409,
            "plan_year_approved",
            "An approved plan year's rules can't change. Reopen it first.",
        )
    if py.status != "draft":
        raise ProblemError(409, "plan_year_closed", "This plan year is closed.")


def create(
    policy: AccessMapPolicy, actor: Actor, year: int, copy_from: int | None = None
) -> PlanYear:
    session = policy.session
    if not may(policy, actor, Action.CREATE, KIND_PLAN_YEAR):
        raise _refuse(policy, actor, "Only Rewards starts a plan year.")
    if find(session, year) is not None:
        raise ProblemError(409, "plan_year_exists", f"Plan year {year} is set up already.")
    source = None
    if copy_from is not None:
        source = find(session, copy_from)
        if source is None:
            raise ProblemError(
                422,
                "validation_failed",
                "Some answers need changing.",
                [FieldError(field="copy_from", code="unknown_plan_year", message="No such year.")],
            )
    py = PlanYear(year=year, created_by=actor.person_ref)
    session.add(py)
    session.flush()
    py.status = workflow.apply(
        session,
        policy,
        PLAN_YEAR_MACHINE,
        subject_id=py.id,
        state=None,
        name="create",
        actor=actor,
        resource=resource(KIND_PLAN_YEAR),
    )
    if source is not None:
        for kind, row in rules_in_force(session, source.year).items():
            _store(
                session,
                py,
                kind,
                dict(row.content),
                f"Copied from plan year {source.year}, version {row.version_no}.",
                actor.person_ref,
            )
    session.flush()
    return py


def _curve_row(session: Session, rule: rules.PayoutCurveRule, year: int) -> int:
    """The payout_curve version with these credits, added if none has them
    (the curve table is append-only, A-126)."""
    found = session.scalar(
        select(PayoutCurve.version).where(
            PayoutCurve.below_threshold == rule.below_threshold,
            PayoutCurve.at_threshold == rule.at_threshold,
            PayoutCurve.at_target == rule.at_target,
            PayoutCurve.at_stretch == rule.at_stretch,
        )
    )
    if found is not None:
        return found
    version = (session.scalar(select(func.max(PayoutCurve.version))) or 0) + 1
    session.add(
        PayoutCurve(
            version=version,
            below_threshold=rule.below_threshold,
            at_threshold=rule.at_threshold,
            at_target=rule.at_target,
            at_stretch=rule.at_stretch,
            basis=f"Plan year {year}'s slider, set by Rewards (A-158)",
        )
    )
    session.flush()
    return version


def _store(
    session: Session, py: PlanYear, kind: str, content: Any, reason: str, by: str
) -> PlanRuleVersion:
    rule = rules.parse(kind, content)
    if isinstance(rule, rules.PayoutCurveRule):
        rule = rule.model_copy(update={"curve_version": _curve_row(session, rule, py.year)})
    previous = session.scalar(
        select(func.max(PlanRuleVersion.version_no)).where(
            PlanRuleVersion.plan_year == py.year, PlanRuleVersion.kind == kind
        )
    )
    row = PlanRuleVersion(
        plan_year=py.year,
        kind=kind,
        version_no=(previous or 0) + 1,
        schema_version=rules.SCHEMA_VERSION,
        content=rules.stored(rule),
        reason=reason,
        created_by=by,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(by),
        action="create" if previous is None else "change",
        subject_type="plan_rule_version",
        subject_id=str(row.id),
        reason=reason,
        detail={
            "plan_year": py.year,
            "kind": kind,
            "version_no": row.version_no,
            "previous_version_no": previous,
        },
    )
    return row


def change_rule(
    policy: AccessMapPolicy,
    actor: Actor,
    py: PlanYear,
    kind: str,
    content: Any,
    reason: str,
    if_match: str,
) -> PlanRuleVersion:
    """A new version of one kind (Rewards, with a reason, A-155), in draft only (A-156)."""
    session = policy.session
    if kind not in RULE_KINDS:
        raise ProblemError(404, "not_found")
    if not policy.check(actor, Action.CREATE, rule_resource(kind)).allowed:
        raise _refuse(policy, actor, "Only Rewards changes the rules.")
    _draft_only(py)
    current = rules_in_force(session, py.year).get(kind)
    if if_match != etag(current):
        raise ProblemError(
            412,
            "stale_version",
            "Someone changed this rule after you opened it. Reopen it to see the version in force.",
        )
    return _store(session, py, kind, content, reason, actor.person_ref)


def record_approval(
    policy: AccessMapPolicy,
    actor: Actor,
    py: PlanYear,
    *,
    item: str,
    body: str,
    reference: str,
    approved_on: date,
) -> PlanApproval:
    """Rewards records who approved an item, as written (R-03)."""
    session = policy.session
    if not may(policy, actor, Action.CREATE, KIND_PLAN_APPROVAL):
        raise _refuse(policy, actor, "Only Rewards records approvals.")
    _draft_only(py)
    in_force = rules_in_force(session, py.year)
    before = sum(s.done for s in approval_states(session, py))
    record = PlanApproval(
        plan_year=py.year,
        round=py.approval_round,
        item=item,
        body=body,
        reference=reference,
        approved_on=approved_on,
        covers={k: in_force[k].version_no for k in rules.COVERS[item] if k in in_force},
        recorded_by=actor.person_ref,
    )
    session.add(record)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="plan_approval",
        subject_id=str(record.id),
        detail={
            "plan_year": py.year,
            "round": py.approval_round,
            "item": item,
            "body": body,
            "reference": reference,
            "approved_on": approved_on.isoformat(),
            "covers": record.covers,
        },
    )
    states = approval_states(session, py)
    if before < len(states) and all(s.done for s in states):
        _tell(
            policy,
            Role.CPO,
            kind="plan_year_awaiting_approval",
            title=f"Plan year {py.year}: ready for your approval",
            body="The bonus framework, the scorecards and the salary-review budget are approved.",
            py=py,
            skip=actor.person_ref,
        )
    return record


def approve(policy: AccessMapPolicy, actor: Actor, py: PlanYear) -> PlanYear:
    """The CPO approves the year (R-03), once it is ready."""
    session = policy.session
    if not may(policy, actor, Action.APPROVE, KIND_PLAN_YEAR):
        raise _refuse(policy, actor, "Only the CPO approves a plan year.")
    if py.status != "draft":
        raise ProblemError(
            409, "invalid_transition", f"This can't be done while it is {py.status}."
        )
    errors = readiness(session, py)
    if errors:
        raise ProblemError(
            422, "plan_year_not_ready", f"Plan year {py.year} can't be approved yet.", errors
        )
    py.status = workflow.apply(
        session,
        policy,
        PLAN_YEAR_MACHINE,
        subject_id=py.id,
        state=py.status,
        name="approve",
        actor=actor,
        resource=resource(KIND_PLAN_YEAR),
    )
    py.approved_by = actor.person_ref
    py.approved_at = datetime.now(UTC)
    session.flush()
    _tell(
        policy,
        Role.REWARDS,
        kind="plan_year_approved",
        title=f"Plan year {py.year}: approved",
        body="Its rules are now frozen. Reopen it to change them.",
        py=py,
        skip=actor.person_ref,
    )
    return py


def reopen(policy: AccessMapPolicy, actor: Actor, py: PlanYear, reason: str) -> PlanYear:
    """Back to draft with a reason (A-156); the approvals are needed again."""
    session = policy.session
    if not may(policy, actor, Action.EDIT, KIND_PLAN_YEAR):
        raise _refuse(policy, actor, "Only Rewards reopens a plan year.")
    py.status = workflow.apply(
        session,
        policy,
        PLAN_YEAR_MACHINE,
        subject_id=py.id,
        state=py.status,
        name="reopen",
        actor=actor,
        resource=resource(KIND_PLAN_YEAR),
        reason=reason,
    )
    py.approval_round += 1
    py.approved_by = None
    py.approved_at = None
    session.flush()
    _tell(
        policy,
        Role.CPO,
        kind="plan_year_reopened",
        title=f"Plan year {py.year}: reopened",
        body=f"Rewards reopened it: {reason.strip()} It needs your approval again.",
        py=py,
        skip=actor.person_ref,
    )
    return py
