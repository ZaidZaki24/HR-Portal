"""Year-end lock, restatement and the underpin penalty (plan R2-3B; plain BRD
sections 4 and 7; F37, F38; owner's answers A-128 to A-136 of 26 Oct 2026;
docs/domain_model.md, "Lock, restatement and underpin").

- The Group CFO locks each scorecard's results once (A-128), when every line
  has an approved full-year `closed` number and its levels, and nothing on
  the scorecard waits for a check (A-129, A-136). The lock adds a `locked`
  copy of each line's closed year result and makes score version 1.
- After the lock the results and the lines are frozen (A-130): the only
  change is a restatement of a line's year result, entered by Finance with
  a reason and counting once the Group CFO approves it (another Finance
  person if the CFO made it; never the maker; A-131). Each approved
  restatement makes the next score version; the original is kept.
- The underpin penalty (0-100%, JazzWorld scorecard only) is recorded with
  its reason, approver and reference (A-133), by nobody until I-19 is
  answered (A-132). The final score is the score after it (A-134); one
  recorded after the lock makes a new score version.

Release 3 applies the underpin and recalculates pay; this module only
records them. Every change is audited in the caller's transaction.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.platform import audit, notifications, workflow
from app.platform.access import Action, Actor, Role
from app.platform.access_policy import (
    KIND_RESTATEMENT,
    KIND_SCORECARD_LOCK,
    KIND_UNDERPIN,
    AccessMapPolicy,
)
from app.platform.problems import FieldError, ProblemError
from app.platform.workflow import SCORECARD_LOCK_MACHINE
from app.reward import engine
from app.scorecards import results, scoring, service
from app.scorecards.models import (
    Scorecard,
    ScorecardActual,
    ScorecardLine,
    ScorecardScoreVersion,
    ScorecardUnderpin,
)

HUNDRED = Decimal(100)


# ---- access ---------------------------------------------------------------------------


def may_lock(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> bool:
    return policy.check(actor, Action.APPROVE, results._resource(card, KIND_SCORECARD_LOCK)).allowed


def may_restate(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> bool:
    return policy.check(actor, Action.CREATE, results._resource(card, KIND_RESTATEMENT)).allowed


def may_record_underpin(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> bool:
    return policy.check(actor, Action.CREATE, results._resource(card, KIND_UNDERPIN)).allowed


is_locked = service.is_locked


# ---- what stands in the way of the lock -----------------------------------------------


@dataclass(frozen=True)
class Blockers:
    """Why a scorecard cannot be locked yet (A-129, A-136): line positions
    with no approved closed full-year number, line positions without levels,
    and how many numbers wait for a check."""

    without_closed_year: list[int]
    without_levels: list[int]
    waiting: int

    @property
    def ready(self) -> bool:
        return not (self.without_closed_year or self.without_levels or self.waiting)


def blockers(session: Session, card: Scorecard) -> Blockers:
    rows = results._rows(session, [line.id for line in card.lines])
    without_year, without_levels = [], []
    waiting = 0
    for line in card.lines:
        mine = rows.get(line.id, [])
        waiting += sum(r.check_state == "waiting" for r in mine)
        year = results.year_result(mine, card.plan_year)
        if year is None or year.tier != "closed":
            without_year.append(line.position)
        if results.line_levels(line) is None:
            without_levels.append(line.position)
    return Blockers(without_year, without_levels, waiting)


def _blocker_errors(card: Scorecard, found: Blockers) -> list[FieldError]:
    index = {line.position: i for i, line in enumerate(card.lines)}
    errors = [
        FieldError(
            field=f"lines[{index[p]}]",
            code="no_closed_year_result",
            message="Needs an approved closed number for the whole year.",
        )
        for p in found.without_closed_year
    ]
    errors += [
        FieldError(
            field=f"lines[{index[p]}]",
            code="levels_missing",
            message="Needs its target value, threshold, target and stretch.",
        )
        for p in found.without_levels
    ]
    if found.waiting:
        noun = "number waits" if found.waiting == 1 else "numbers wait"
        errors.append(
            FieldError(
                field="results",
                code="waiting_results",
                message=f"{found.waiting} {noun} for a check.",
            )
        )
    return errors


# ---- the score as it stands -----------------------------------------------------------


@dataclass(frozen=True)
class Standing:
    score: Decimal
    curve_version: int
    penalty: Decimal | None
    final: Decimal
    lines: list[dict[str, str | None]]


def standing(session: Session, card: Scorecard) -> Standing:
    """Every line's year result and credit, the score and the final score
    after the underpin in force, for a version. Only called once every line
    is scored (the lock checks it, and the lines are frozen after it)."""
    curve = results.curve_for(session, card)
    rows = results._rows(session, [line.id for line in card.lines])
    per_line: list[tuple[Decimal, scoring.LineScore]] = []
    lines: list[dict[str, str | None]] = []
    for line in card.lines:
        year = results.year_result(rows.get(line.id, []), card.plan_year)
        score = scoring.score_line(
            results.line_levels(line), year.value if year else None, year is not None, curve
        )
        per_line.append((line.weight, score))
        lines.append(
            {
                "line_id": str(line.id),
                "result_id": str(year.id) if year else None,
                "value": str(year.value) if year else None,
                "weight": str(line.weight),
                "achievement": None if score.achievement is None else str(score.achievement),
                "credit": None if score.credit is None else str(score.credit),
            }
        )
    total = scoring.scorecard_score(per_line)
    if total is None:
        raise LookupError("A locked scorecard has a line that is not scored.")
    underpin = current_underpin(session, card)
    penalty = underpin.penalty if underpin else None
    return Standing(total, curve.version, penalty, scoring.final_score(total, penalty), lines)


def _record_calculation(
    session: Session, card: Scorecard, now: Standing, version: ScorecardScoreVersion, by: str
) -> None:
    """The score version as the engine's calculation (plan R3-1A; A-163), so
    the nightly check replays it. It must give the same score as `standing`."""
    by_id = {str(line.id): line for line in card.lines}
    inputs_lines = []
    for kept in now.lines:
        line = by_id[kept["line_id"]]  # type: ignore[index]
        levels = results.line_levels(line)
        inputs_lines.append(
            {
                "line_id": kept["line_id"],
                "value": kept["value"],
                "target_value": None if levels is None else levels.target_value,
                "threshold": None if levels is None else levels.threshold,
                "target": None if levels is None else levels.target,
                "stretch": None if levels is None else levels.stretch,
                "better": line.better,
                "weight": line.weight,
            }
        )
    record = engine.run(
        session,
        "scorecard_score",
        {"lines": inputs_lines, "underpin_penalty": now.penalty},
        rule_versions={"payout_curve": now.curve_version},
        plan_year=card.plan_year,
        mode="final",
        subject_type="scorecard_score_version",
        subject_id=str(version.id),
        by=by,
    )
    if Decimal(record.output["final_score"]) != now.final:
        raise LookupError("The engine's score differs from the scorecard's: nothing is kept.")


def _new_version(
    session: Session,
    card: Scorecard,
    *,
    kind: str,
    by: str,
    cause_id: uuid.UUID | None = None,
    reason: str | None = None,
) -> ScorecardScoreVersion:
    now = standing(session, card)
    number = (
        session.scalar(
            select(func.max(ScorecardScoreVersion.version_no)).where(
                ScorecardScoreVersion.scorecard_id == card.id
            )
        )
        or 0
    ) + 1
    version = ScorecardScoreVersion(
        scorecard_id=card.id,
        version_no=number,
        kind=kind,
        score=now.score,
        curve_version=now.curve_version,
        underpin_penalty=now.penalty,
        final_score=now.final,
        lines=now.lines,
        cause_id=cause_id,
        reason=reason,
        created_by=by,
    )
    session.add(version)
    session.flush()
    _record_calculation(session, card, now, version, by)
    audit.record(
        session,
        who=audit.person(by),
        action="create",
        subject_type="scorecard_score_version",
        subject_id=str(version.id),
        reason=reason,
        detail={
            "scorecard_id": str(card.id),
            "version_no": number,
            "kind": kind,
            "score": now.score,
            "final_score": now.final,
            "curve_version": now.curve_version,
        },
    )
    return version


def versions(session: Session, card: Scorecard) -> list[ScorecardScoreVersion]:
    """The score versions, newest first."""
    return list(
        session.scalars(
            select(ScorecardScoreVersion)
            .where(ScorecardScoreVersion.scorecard_id == card.id)
            .order_by(ScorecardScoreVersion.version_no.desc())
        )
    )


def latest_version_no(session: Session, card: Scorecard) -> int | None:
    return session.scalar(
        select(func.max(ScorecardScoreVersion.version_no)).where(
            ScorecardScoreVersion.scorecard_id == card.id
        )
    )


# ---- notices (A-135) ------------------------------------------------------------------


def _who_runs_pay_and_enters(policy: AccessMapPolicy, card: Scorecard) -> list[str]:
    """Finance, whoever enters the scorecard (the Group CEO, or the unit's
    CXO; Finance itself for the VEON Group scorecard), Rewards and the CPO."""
    people = policy.people_with_role(Role.FINANCE)
    if card.type == "JW":
        people += policy.people_with_role(Role.GROUP_CEO)
    elif card.type == "VEON_HQ":
        pass  # Finance loads it from VEON's file (A-169)
    else:
        people += [
            p
            for p in policy.people_with_role(Role.UNIT_CXO)
            if card.owner_unit_ref in policy.units_covered_as(p, Role.UNIT_CXO)
        ]
    people += policy.people_with_role(Role.REWARDS) + policy.people_with_role(Role.CPO)
    return list(dict.fromkeys(people))


def _tell(
    policy: AccessMapPolicy,
    people: list[str],
    *,
    skip: str | None,
    kind: str,
    title: str,
    body: str,
    card: Scorecard,
) -> None:
    for person in people:
        if person == skip:
            continue
        notifications.notify(
            policy.session,
            recipient=person,
            kind=kind,
            title=title,
            body=body,
            link_path=f"/scorecards/{card.id}",
            subject_type="scorecard",
            subject_id=str(card.id),
        )


def _percent(value: Decimal) -> str:
    return f"{value.quantize(Decimal('0.01')).normalize():f}%"


# ---- locking --------------------------------------------------------------------------


def lock(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> ScorecardScoreVersion:
    """The Group CFO's year-end lock (A-128 to A-130, A-136): a `locked` copy
    of each line's closed year result, the lock recorded, version 1."""
    session = policy.session
    if not may_lock(policy, actor, card):
        raise ProblemError(403, "forbidden", "Only the Group CFO locks scorecard results.")
    if is_locked(card):
        raise ProblemError(409, "already_locked", "This scorecard's results are already locked.")
    if card.status != "published":
        raise ProblemError(
            422, "scorecard_not_published", "Only a published scorecard's results are locked."
        )
    found = blockers(session, card)
    if not found.ready:
        raise ProblemError(
            422,
            "lock_not_ready",
            "This scorecard can't be locked yet.",
            _blocker_errors(card, found),
        )
    workflow.apply(
        session,
        policy,
        SCORECARD_LOCK_MACHINE,
        subject_id=card.id,
        state=None,
        name="lock",
        actor=actor,
        resource=results._resource(card, KIND_SCORECARD_LOCK),
    )
    rows = results._rows(session, [line.id for line in card.lines])
    for line in card.lines:
        closed = results.year_result(rows.get(line.id, []), card.plan_year)
        if closed is None:  # blockers() checked it
            raise LookupError("A line has no closed year result to lock.")
        results._add(
            session,
            card,
            results.NewResult(
                line, closed.period_start, closed.period_end, closed.basis, closed.value, "locked"
            ),
            source=closed.source,
            maker=actor.person_ref,
            check_state="not_needed",  # the lock is the Group CFO's approval
            source_ref="lock",
            based_on_id=closed.id,
        )
    card.locked_at = datetime.now(UTC)
    card.locked_by = actor.person_ref
    session.flush()
    version = _new_version(session, card, kind="lock", by=actor.person_ref)
    _tell(
        policy,
        _who_runs_pay_and_enters(policy, card),
        skip=actor.person_ref,
        kind="scorecard_locked",
        title=f"{card.name}: results locked",
        body=f"Final score {_percent(version.final_score)}. A change now is a restatement.",
        card=card,
    )
    return version


# ---- restatement ----------------------------------------------------------------------


def restate(
    policy: AccessMapPolicy,
    actor: Actor,
    card: Scorecard,
    line: ScorecardLine,
    value: Decimal,
    reason: str,
) -> ScorecardActual:
    """Finance restates a locked line's year result with a reason (section 4;
    A-131). It waits for the Group CFO, or another Finance person if the CFO
    made it, and counts only once approved."""
    session = policy.session
    if not may_restate(policy, actor, card):
        raise ProblemError(403, "forbidden", "Only Finance restates a scorecard result.")
    if not is_locked(card):
        raise ProblemError(
            409,
            "scorecard_not_locked",
            "Only locked results are restated. Until the lock, enter a new number instead.",
        )
    rows = results._rows(session, [line.id])[line.id]
    if any(r.tier == "restated" and r.check_state == "waiting" for r in rows):
        raise ProblemError(
            409,
            "restatement_waiting",
            "A restatement of this line already waits for approval.",
        )
    current = results.year_result(rows, card.plan_year)
    if current is None:  # every line was locked with one
        raise LookupError("A locked line has no year result.")
    row = results._add(
        session,
        card,
        results.NewResult(
            line,
            date(card.plan_year, 1, 1),
            date(card.plan_year, 12, 31),
            current.basis,
            value,
            "restated",
        ),
        source="finance",
        maker=actor.person_ref,
        check_state="waiting",
        source_ref="restatement",
        based_on_id=current.id,
        restatement_reason=reason,
    )
    maker_is_cfo = Role.GROUP_CFO in actor.roles
    approvers = policy.people_with_role(Role.FINANCE if maker_is_cfo else Role.GROUP_CFO)
    _tell(
        policy,
        approvers,
        skip=actor.person_ref,
        kind="restatement_waiting",
        title="A restatement waits for your approval",
        body=f"{line.kpi_name} ({card.name}): {reason}",
        card=card,
    )
    return row


def restatement_approved(
    policy: AccessMapPolicy, actor: Actor, card: Scorecard, row: ScorecardActual
) -> ScorecardScoreVersion:
    """Called by `results.approve` once a restatement counts: the next score
    version, and the notices (A-135)."""
    version = _new_version(
        policy.session,
        card,
        kind="restatement",
        by=actor.person_ref,
        cause_id=row.id,
        reason=row.restatement_reason,
    )
    line = policy.session.get(ScorecardLine, row.line_id)
    _tell(
        policy,
        _who_runs_pay_and_enters(policy, card),
        skip=actor.person_ref,
        kind="scorecard_restated",
        title=f"{card.name}: a result was restated",
        body=f"{line.kpi_name if line else 'A line'}: {row.restatement_reason}. "
        f"Version {version.version_no}, final score {_percent(version.final_score)}.",
        card=card,
    )
    return version


def restatement_rejected(
    policy: AccessMapPolicy, card: Scorecard, row: ScorecardActual, reason: str
) -> None:
    """The maker of a rejected restatement is told why (A-135)."""
    if row.maker_person_ref is None:
        return
    line = policy.session.get(ScorecardLine, row.line_id)
    notifications.notify(
        policy.session,
        recipient=row.maker_person_ref,
        kind="restatement_rejected",
        title="A restatement you entered was rejected",
        body=f"{line.kpi_name if line else 'A line'} ({card.name}): {reason}",
        link_path=f"/scorecards/{card.id}",
        subject_type="scorecard_actual",
        subject_id=str(row.id),
    )


# ---- the underpin ---------------------------------------------------------------------


def underpins(session: Session, card: Scorecard) -> list[ScorecardUnderpin]:
    """Every underpin recorded on the scorecard, newest first."""
    return list(
        session.scalars(
            select(ScorecardUnderpin)
            .where(ScorecardUnderpin.scorecard_id == card.id)
            .order_by(ScorecardUnderpin.entered_at.desc(), ScorecardUnderpin.id)
        )
    )


def current_underpin(session: Session, card: Scorecard) -> ScorecardUnderpin | None:
    found = underpins(session, card)
    return found[0] if found else None


def record_underpin(
    policy: AccessMapPolicy,
    actor: Actor,
    card: Scorecard,
    *,
    penalty_percent: Decimal,
    reason: str,
    approved_by: str,
    approval_reference: str,
) -> ScorecardUnderpin:
    """Record the penalty in force from now (F38; A-132, A-133). 0 removes it.
    After the lock it makes a new score version."""
    session = policy.session
    if not may_record_underpin(policy, actor, card):
        raise ProblemError(
            403,
            "underpin_not_assigned",
            "No role records the underpin penalty yet: who sets it is still to be decided.",
        )
    errors: list[FieldError] = []
    if card.type != "JW":
        errors.append(
            FieldError(
                field="penalty_percent",
                code="underpin_jazzworld_only",
                message="The underpin applies to the JazzWorld scorecard.",
            )
        )
    if not Decimal(0) <= penalty_percent <= HUNDRED:
        errors.append(
            FieldError(
                field="penalty_percent",
                code="underpin_out_of_range",
                message="Enter a penalty from 0 to 100%.",
            )
        )
    if errors:
        raise service.invalid(errors)
    row = ScorecardUnderpin(
        scorecard_id=card.id,
        penalty=penalty_percent / HUNDRED,
        reason=reason,
        approved_by=approved_by,
        approval_reference=approval_reference,
        entered_by=actor.person_ref,
        # The moment of this insert, so two in one transaction keep their order.
        entered_at=datetime.now(UTC),
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="scorecard_underpin",
        subject_id=str(row.id),
        reason=reason,
        detail={
            "scorecard_id": str(card.id),
            "penalty": row.penalty,
            "approved_by": approved_by,
            "approval_reference": approval_reference,
        },
    )
    if is_locked(card):
        _new_version(
            session, card, kind="underpin", by=actor.person_ref, cause_id=row.id, reason=reason
        )
    return row
