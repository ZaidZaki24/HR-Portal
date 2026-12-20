"""The People Committee's approval of the bonus, and the CPO's decisions about
overpaid amounts after a restatement (plan R3-3C; plain BRD section 9: "The
calculated result goes to the People Committee for approval, then to payroll
... Nothing is paid without that approval"; Developer BRD 6.9 and STI-11 *;
owner's answers A-247 and A-249 of 6 Nov 2026).

- A People Committee member approves or rejects the run that waits: the
  newest final run until one is approved; after that, the newest
  restatement. An older undecided run is replaced by the newer one; a
  rejected run is never approved later (Rewards runs again).
- The run in force is the newest approved run: the final run, or a
  restatement of it. Letters, and what the person and their managers see,
  come from it.
- After an approved restatement, each person whose bonus went down is
  listed for the CPO, who decides to recover the overpaid amount or not,
  with a reason (D-I: "CPO decision under policy"). The decision is a
  record; it moves no money (the payroll file is plan R3-5A).

Rewards and the CPO are told of every decision; the People Committee of
every run that waits for them.
"""

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.bonus.models import (
    APPROVAL_DECISIONS,
    REASON_MAX,
    RECOVERY_DECISIONS,
    StiApproval,
    StiRecovery,
    StiResult,
    StiRun,
)
from app.platform import audit, notifications
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import (
    KIND_BONUS_APPROVAL,
    KIND_BONUS_RECOVERY,
    AccessMapPolicy,
)
from app.platform.problems import FieldError, ProblemError
from app.reward import gate

RUN_STATES = ("approved", "rejected", "awaiting", "replaced")


def _resource(kind: str) -> Resource:
    return Resource(DataClass.PAY, subject_person_ref=None, unit_ref=None, kind=kind)


def may_read(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, _resource(KIND_BONUS_APPROVAL)).allowed


def may_decide(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.APPROVE, _resource(KIND_BONUS_APPROVAL)).allowed


def may_read_recoveries(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, _resource(KIND_BONUS_RECOVERY)).allowed


def may_decide_recovery(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, _resource(KIND_BONUS_RECOVERY)).allowed


def _invalid(field: str, code: str, message: str) -> ProblemError:
    return ProblemError(
        422,
        "bonus_decision_invalid",
        "Some answers need changing.",
        [FieldError(field=field, code=code, message=message)],
    )


def _reason(text: str) -> str:
    found = (text or "").strip()
    if not found:
        raise _invalid("reason", "reason_required", "Required.")
    if len(found) > REASON_MAX:
        raise _invalid("reason", "too_long", f"At most {REASON_MAX} characters.")
    return found


# ---- reading ----------------------------------------------------------------------------


def _paid_runs(session: Session, year: int) -> list[StiRun]:
    """The year's final and restatement runs, newest first."""
    return list(
        session.scalars(
            select(StiRun)
            .where(StiRun.plan_year == year, StiRun.mode.in_(("final", "restatement")))
            .order_by(StiRun.run_no.desc())
        )
    )


def decisions(session: Session, year: int) -> dict[object, StiApproval]:
    """Each decided run's decision, by run id."""
    return {
        a.run_id: a
        for a in session.scalars(select(StiApproval).where(StiApproval.plan_year == year))
    }


def decision_of(session: Session, run: StiRun) -> StiApproval | None:
    return session.scalar(select(StiApproval).where(StiApproval.run_id == run.id))


def in_force(session: Session, year: int) -> StiRun | None:
    """The newest approved run: the one the letters and the payroll come from."""
    decided = decisions(session, year)
    return next(
        (
            r
            for r in _paid_runs(session, year)
            if r.id in decided and decided[r.id].decision == "approved"
        ),
        None,
    )


def approved_final(session: Session, year: int) -> StiRun | None:
    decided = decisions(session, year)
    return next(
        (
            r
            for r in _paid_runs(session, year)
            if r.mode == "final" and r.id in decided and decided[r.id].decision == "approved"
        ),
        None,
    )


def awaiting(session: Session, year: int) -> StiRun | None:
    """The run waiting for the People Committee: the newest final or
    restatement run, if it is undecided."""
    newest = next(iter(_paid_runs(session, year)), None)
    if newest is None or decision_of(session, newest) is not None:
        return None
    return newest


def state_of(session: Session, run: StiRun) -> str | None:
    """approved, rejected, awaiting or replaced; None for a what-if run."""
    if run.mode == "what_if":
        return None
    found = decision_of(session, run)
    if found is not None:
        return found.decision
    waiting = awaiting(session, run.plan_year)
    return "awaiting" if waiting is not None and waiting.id == run.id else "replaced"


@dataclass(frozen=True)
class Totals:
    currency: str
    people: int  # calculated, in this currency
    payout_minor: int
    difference_minor: int | None  # a restatement's net difference
    up: int  # a restatement: people whose bonus went up
    down: int  # and down


def totals(session: Session, run: StiRun) -> list[Totals]:
    """Per currency, what the run pays, and for a restatement its differences:
    counts and sums, never a name (A-186)."""
    found: dict[str, dict[str, int]] = {}
    for result in session.scalars(select(StiResult).where(StiResult.run_id == run.id)):
        currency = result.currency
        if currency is None:
            continue
        row = found.setdefault(
            currency, {"people": 0, "payout": 0, "difference": 0, "up": 0, "down": 0}
        )
        if result.status == "calculated":
            row["people"] += 1
            row["payout"] += result.payout_minor or 0
        difference = result.difference_minor or 0
        row["difference"] += difference
        row["up"] += difference > 0
        row["down"] += difference < 0
    restated = run.mode == "restatement"
    return [
        Totals(
            currency,
            v["people"],
            v["payout"],
            v["difference"] if restated else None,
            v["up"] if restated else 0,
            v["down"] if restated else 0,
        )
        for currency, v in sorted(found.items())
    ]


# ---- the People Committee's decision (A-247) --------------------------------------------


def decide(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    run_no: int,
    decision: str,
    reason: str,
) -> StiApproval:
    session = policy.session
    if not may_decide(policy, actor):
        if may_read(policy, actor):
            raise ProblemError(403, "forbidden", "A People Committee member decides the bonus.")
        raise ProblemError(404, "not_found")
    if decision not in APPROVAL_DECISIONS:
        raise _invalid("decision", "decision_unknown", "Choose approve or reject.")
    reason = _reason(reason)
    run = session.scalar(select(StiRun).where(StiRun.plan_year == year, StiRun.run_no == run_no))
    if run is None:
        raise ProblemError(404, "not_found")
    if run.mode == "what_if":
        raise ProblemError(409, "not_approvable", "A what-if run is never approved.")
    if decision_of(session, run) is not None:
        raise ProblemError(409, "decided_already", "The People Committee has decided this run.")
    waiting = awaiting(session, year)
    if waiting is None or waiting.id != run.id:
        raise ProblemError(
            409,
            "replaced",
            f"Run {run_no} has been replaced by a newer run: only the newest waits for "
            "the People Committee.",
        )
    if decision == "approved":
        found = gate.check(session, year)
        if not found.ready:
            raise ProblemError(
                409,
                "pay_gate_closed",
                "The pay gate has closed since the run: run the bonus again once it opens.",
                [FieldError(field=c.name, code=c.reason, message=c.message) for c in found.closed],
            )
    row = StiApproval(
        plan_year=year,
        run_id=run.id,
        decision=decision,
        reason=reason,
        decided_by=actor.person_ref,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="approve",
        subject_type="sti_run",
        subject_id=str(run.id),
        reason=reason,
        detail={"plan_year": year, "run_no": run_no, "mode": run.mode, "decision": decision},
    )
    kind = "restatement" if run.mode == "restatement" else "bonus"
    words = "approved" if decision == "approved" else "rejected"
    for recipient in sorted(
        set(policy.people_with_role(Role.REWARDS)) | set(policy.people_with_role(Role.CPO))
    ):
        notifications.notify(
            session,
            recipient=recipient,
            kind="bonus_decided",
            title=f"The People Committee {words} the {year} {kind} (run {run_no})",
            body=reason
            if decision == "rejected"
            else (
                "Letters show on the CPO's pay release date, except where a hold or an open "
                "dispute keeps one back."
            ),
            link_path=f"/pay?tab=bonus&year={year}&run={run_no}",
            subject_type="sti_run",
            subject_id=str(run.id),
        )
    if decision == "approved":
        from app.bonus import letters  # letters read the approval

        letters.send(session)
    return row


def tell_committee(policy: AccessMapPolicy, run: StiRun) -> None:
    """A final or restatement run waits for the People Committee."""
    if run.mode == "what_if":
        return
    kind = "restatement" if run.mode == "restatement" else "bonus"
    for recipient in policy.people_with_role(Role.PEOPLE_COMMITTEE):
        notifications.notify(
            policy.session,
            recipient=recipient,
            kind="bonus_awaiting_approval",
            title=f"The {run.plan_year} {kind} (run {run.run_no}) waits for your approval",
            body="Approve it or reject it, with a reason, under Pay, Bonus.",
            link_path=f"/pay?tab=bonus&year={run.plan_year}",
            subject_type="sti_run",
            subject_id=str(run.id),
        )


# ---- overpaid amounts after a restatement (A-249, D-I) ----------------------------------


@dataclass(frozen=True)
class Overpaid:
    result: StiResult
    decision: StiRecovery | None  # the newest; None: not decided yet


def overpaid(session: Session, run: StiRun) -> list[Overpaid]:
    """Everyone whose bonus an approved restatement lowered, by person."""
    if run.mode != "restatement":
        return []
    found = session.scalars(
        select(StiResult)
        .where(StiResult.run_id == run.id, StiResult.difference_minor < 0)
        .order_by(StiResult.person_ref)
    )
    return [Overpaid(r, recovery_of(session, run, r.person_ref)) for r in found]


def recovery_of(session: Session, run: StiRun, person_ref: str) -> StiRecovery | None:
    return session.scalar(
        select(StiRecovery)
        .where(StiRecovery.run_id == run.id, StiRecovery.person_ref == person_ref)
        .order_by(StiRecovery.decided_at.desc())
        .limit(1)
    )


def decide_recovery(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    run_no: int,
    person_ref: str,
    decision: str,
    reason: str,
) -> StiRecovery:
    session = policy.session
    if not may_decide_recovery(policy, actor):
        if may_read_recoveries(policy, actor):
            raise ProblemError(403, "forbidden", "The CPO decides about an overpaid bonus.")
        raise ProblemError(404, "not_found")
    if decision not in RECOVERY_DECISIONS:
        raise _invalid("decision", "decision_unknown", "Choose recover or not recover.")
    reason = _reason(reason)
    run = session.scalar(select(StiRun).where(StiRun.plan_year == year, StiRun.run_no == run_no))
    if run is None or run.mode != "restatement":
        raise ProblemError(404, "not_found")
    approved = decision_of(session, run)
    if approved is None or approved.decision != "approved":
        raise ProblemError(
            409,
            "not_approved",
            "An overpaid amount is decided once the People Committee approves the restatement.",
        )
    result = session.scalar(
        select(StiResult).where(StiResult.run_id == run.id, StiResult.person_ref == person_ref)
    )
    if result is None or (result.difference_minor or 0) >= 0 or result.currency is None:
        raise ProblemError(404, "not_found")
    row = StiRecovery(
        plan_year=year,
        run_id=run.id,
        person_ref=person_ref,
        currency=result.currency,
        overpaid_minor=-(result.difference_minor or 0),
        decision=decision,
        reason=reason,
        decided_by=actor.person_ref,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="sti_recovery",
        subject_id=str(row.id),
        reason=reason,
        detail={
            "plan_year": year,
            "run_no": run_no,
            "person_ref": person_ref,
            "decision": decision,
            "overpaid_minor": row.overpaid_minor,
            "currency": row.currency,
        },
    )
    return row
