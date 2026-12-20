"""What settles a recalculated pay dispute (plan R3-5B, second half; owner's
answers A-288, A-289, A-293 to A-295).

- The bonus: Rewards corrects the wrong input on the existing screens and
  runs a restatement for the People Committee (A-249); once it is approved,
  Rewards names it on the dispute, which settles it. The restatement's
  differences reach the payroll file as A-274 says.
- A merit or promotion increase: Rewards asks the engine to recalculate that
  one person against the signed-off desk's approved matrix. Nobody types a
  figure: everything is re-read from the records (the pay record, the rating,
  the benchmark the build used); for a promotion Rewards corrects the
  promotion line (new grade, %), and the manager's change, in points, carries
  over within the new limits (A-293). The CPO approves or rejects it, and on
  a lower figure says recover or waive (A-294). An approved correction is the
  person's increase from then on: the letter shows it (A-295) and the payroll
  file pays the difference (A-289). The signed-off desk never changes (A-255).
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.paydispute import service
from app.paydispute.models import (
    OVERPAID_DECISIONS,
    PayCorrection,
    PayDispute,
)
from app.platform import audit
from app.platform.access import Action, Actor, Role
from app.platform.access_policy import (
    KIND_PAY_DISPUTE,
    KIND_PAY_DISPUTE_ESCALATION,
    AccessMapPolicy,
)
from app.platform.problems import FieldError, ProblemError
from app.reward import engine
from app.reward.calculators import asr_increment
from app.reward.models import Calculation

PERCENT_MAX = Decimal(100)
TENTH = Decimal("0.1")


def _invalid(field: str, code: str, message: str) -> ProblemError:
    return ProblemError(
        422,
        code,
        "Some answers need changing.",
        [FieldError(field=field, code=code, message=message)],
    )


def _text(value: str | None, field: str = "reason") -> str:
    text = (value or "").strip()
    if not text:
        raise _invalid(field, "reason_required", "Required.")
    return text


def settled_time(dispute: PayDispute) -> datetime | None:
    """When the outcome that stands was decided."""
    return dispute.final_at or dispute.decided_at


def _needs_correction(session: Session, dispute: PayDispute) -> None:
    if service.final_outcome(session, dispute) != "recalculated":
        raise ProblemError(
            409,
            "not_recalculated",
            "Only a dispute whose figure is to be recalculated, once that decision is final, "
            "is corrected.",
        )
    if dispute.settled_at is not None:
        raise ProblemError(409, "settled_already", "This dispute is settled already.")


def _case(
    policy: AccessMapPolicy, actor: Actor, year: int, person_ref: str, element: str
) -> PayDispute:
    found = service.of(policy.session, year, person_ref, element)
    if found is None or not service.may(policy, actor, Action.READ, KIND_PAY_DISPUTE, person_ref):
        raise ProblemError(404, "not_found")
    return found


def _rewards(policy: AccessMapPolicy, actor: Actor, person_ref: str) -> None:
    if not service.may(policy, actor, Action.EDIT, KIND_PAY_DISPUTE, person_ref):
        raise ProblemError(403, "forbidden", "Rewards corrects the figure.")


def _tell(
    session: Session, people: list[str], *, kind: str, title: str, body: str, dispute: PayDispute
) -> None:
    service._tell(session, people, kind=kind, title=title, body=body, dispute=dispute)


# ---- the bonus: settled by an approved restatement (A-288) -----------------------------


def settle_bonus(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    run_no: int,
    note: str,
) -> PayDispute:
    from app.bonus import approval
    from app.bonus.models import StiRun

    session = policy.session
    dispute = _case(policy, actor, year, person_ref, "bonus")
    _rewards(policy, actor, person_ref)
    _needs_correction(session, dispute)
    text = _text(note, "note")
    run = session.scalar(
        select(StiRun).where(
            StiRun.plan_year == year, StiRun.run_no == run_no, StiRun.mode == "restatement"
        )
    )
    decided = approval.decision_of(session, run) if run is not None else None
    since = settled_time(dispute)
    if (
        run is None
        or decided is None
        or decided.decision != "approved"
        or (since is not None and decided.decided_at < since)
    ):
        raise _invalid(
            "run_no",
            "no_restatement",
            "Name a bonus restatement the People Committee approved after the decision.",
        )
    dispute.settled_by = actor.person_ref
    dispute.settled_at = datetime.now(UTC)
    dispute.settled_run_id = run.id
    dispute.settlement_note = text
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="pay_dispute",
        subject_id=str(dispute.id),
        reason=text,
        detail={"settled_by": "restatement", "run_no": run_no, "person_ref": person_ref},
    )
    _tell(
        session,
        [person_ref, dispute.decided_by or ""],
        kind="pay_dispute_closed",
        title=f"{year} bonus dispute settled by restatement {run_no}",
        body="The bonus letter shows the restated figure; any difference is paid in a "
        "supplementary file.",
        dispute=dispute,
    )
    return dispute


# ---- the increases: what is in force ---------------------------------------------------


def approved_of(session: Session, year: int, person_ref: str) -> PayCorrection | None:
    """The person's newest approved correction of the year, if any."""
    return session.scalar(
        select(PayCorrection)
        .where(
            PayCorrection.plan_year == year,
            PayCorrection.person_ref == person_ref,
            PayCorrection.status == "approved",
        )
        .order_by(PayCorrection.decided_at.desc())
        .limit(1)
    )


def approved_by_person(session: Session, year: int) -> dict[str, PayCorrection]:
    found: dict[str, PayCorrection] = {}
    rows = session.scalars(
        select(PayCorrection)
        .where(PayCorrection.plan_year == year, PayCorrection.status == "approved")
        .order_by(PayCorrection.decided_at)
    )
    for row in rows:
        found[row.person_ref] = row  # the newest wins
    return found


def of_dispute(session: Session, dispute: PayDispute) -> list[PayCorrection]:
    return list(
        session.scalars(
            select(PayCorrection)
            .where(PayCorrection.dispute_id == dispute.id)
            .order_by(PayCorrection.made_at)
        )
    )


# ---- the increases: recalculating one person (A-293) -----------------------------------


@dataclass(frozen=True)
class _Row:
    desk: Any
    row: Any  # salary_review.desk.Row


def _desk_row(session: Session, year: int, person_ref: str) -> _Row:
    from app.salary_review import desk as desks
    from app.salary_review.models import SalaryReviewRecommendation

    desk = desks.newest(session, year)
    if desk is None or not desks.complete(session, desk):
        raise ProblemError(409, "increases_not_signed_off", "The pay review is not signed off.")
    rec = session.scalar(
        select(SalaryReviewRecommendation).where(
            SalaryReviewRecommendation.desk_id == desk.id,
            SalaryReviewRecommendation.person_ref == person_ref,
        )
    )
    if rec is None:
        raise ProblemError(409, "not_on_desk", "The person has no increase on the signed-off desk.")
    row = next(r for r in desks.rows_of(session, desk, [rec.sheet_id]) if r.rec.id == rec.id)
    return _Row(desk, row)


def _recalculate(
    session: Session,
    year: int,
    found: _Row,
    *,
    promotion: tuple[str, Decimal] | None,
    by: str,
) -> Calculation:
    """The engine's increase for one person, re-read from the records against
    the signed-off desk's approved matrix, the manager's change in points kept
    within the new limits."""
    from app.paydata.models import PayDataUpload
    from app.platform.people_source import get_people_directory
    from app.salary_review import builds, population
    from app.salary_review.models import SalaryReviewBuild

    desk, row = found.desk, found.row
    the_build = session.get(SalaryReviewBuild, desk.build_id)
    approved = {
        (a.matrix.entity_ref, a.matrix.currency): a
        for a in builds.approved(session, year)
        if a.build.id == desk.build_id
    }
    _, loaded = builds.year_rules(session, year)
    upload = session.get(PayDataUpload, the_build.benchmark_upload_id)
    references = builds._references(session, upload)
    rating = builds._ratings(session, year, "final").get(row.rec.person_ref)
    directory = get_people_directory()
    person = directory.get(row.rec.person_ref)
    record = directory.pay_record(row.rec.person_ref)
    if person is None or record is None:
        raise ProblemError(409, "no_pay_record", "The person has no pay record to re-read.")
    placed = population.assess(
        year,
        person,
        record,
        rating,
        rule=loaded["asr_eligibility"],
        design=loaded["matrix_design"],
        scale=loaded["rating_scale"],
        references=references,
        promotion=promotion,
    )
    key = population.budget_key(placed, builds.asr_budgets(loaded["budgets"]))
    if not placed.in_matrix or key is None or key not in approved:
        raise ProblemError(
            409,
            "not_in_matrix",
            "Re-read from the records, the person is not in the approved matrix: fix the "
            "record first.",
        )
    cells: dict[str, Any] = {}
    for cell in builds.calculation_of(session, approved[key].matrix).output["cells"]:
        if cell["grade_band"] == placed.grade_band:
            cells[f"{cell['rating']}|{cell['cr_band']}"] = cell["percent"]
    given = {
        "currency": placed.currency,
        "monthly_base_minor": record.monthly_base,
        "fte": record.fte,
        "reference_minor": placed.reference_minor,
        "grade": placed.grade,
        "rating": placed.rating,
        "promotion_percent": placed.promotion_percent,
        "floor_exempt": placed.floor_exempt,
        "cells": cells,
        "manager_percent": None,
    }
    versions = {k: desk.rule_versions[k] for k in ("matrix_design", "rounding")}

    def run(inputs: dict[str, Any]) -> Calculation:
        return engine.run(
            session,
            asr_increment.KIND,
            inputs,
            rule_versions=versions,
            plan_year=year,
            mode="final",
            subject_type="pay_correction",
            subject_id=f"{desk.id}:{row.rec.person_ref}",
            by=by,
        )

    first = run(given)
    out = first.output
    if out["recommended_percent"] is None:
        raise ProblemError(409, "not_in_matrix", "The engine finds no cell for the person.")
    if row.adjustment is None:
        return first
    # The manager's change, in points, within the new limits (A-293).
    points = row.adjustment.percent - row.rec.recommended_percent
    low, high = Decimal(out["low_percent"]), Decimal(out["high_percent"])
    wanted = (Decimal(out["recommended_percent"]) + points).quantize(TENTH, ROUND_HALF_UP)
    return run({**given, "manager_percent": min(max(wanted, low), high)})


def _amounts(calc: Calculation) -> tuple[int, int]:
    return int(calc.output["merit_minor"]), int(calc.output["promotion_minor"])


def propose(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    element: str,
    reason: str,
    promotion_grade: str | None = None,
    promotion_percent: Decimal | None = None,
) -> PayCorrection:
    """Rewards asks the engine to recalculate the person's increase (A-293)."""
    session = policy.session
    if element not in ("merit", "promotion"):
        raise ProblemError(404, "not_found")
    dispute = _case(policy, actor, year, person_ref, element)
    _rewards(policy, actor, person_ref)
    _needs_correction(session, dispute)
    if any(c.status == "waiting" for c in of_dispute(session, dispute)):
        raise ProblemError(409, "correction_waiting", "A correction waits for the CPO already.")
    text = _text(reason)
    found = _desk_row(session, year, person_ref)
    before = approved_of(session, year, person_ref)
    was = session.get(Calculation, before.calculation_id if before else found.row.calculation_id)
    # The promotion line: corrected (a promotion dispute), or as it stands.
    if element == "promotion":
        grade = (promotion_grade or "").strip()
        if not grade:
            raise _invalid("promotion_grade", "required", "Give the new grade.")
        if (
            promotion_percent is None
            or not Decimal(0) < promotion_percent <= PERCENT_MAX
            or promotion_percent != round(promotion_percent, 1)
        ):
            raise _invalid(
                "promotion_percent", "percent", "Above 0% and at most 100%, to one decimal."
            )
        promotion: tuple[str, Decimal] | None = (grade, promotion_percent)
    else:
        grade, promotion_percent = None, None
        promotion = _promotion_in_force(session, year, found, before)
    calc = _recalculate(session, year, found, promotion=promotion, by=actor.person_ref)
    merit_was, promotion_was = _amounts(was)  # type: ignore[arg-type]
    merit, promoted = _amounts(calc)
    correction = PayCorrection(
        plan_year=year,
        person_ref=person_ref,
        dispute_id=dispute.id,
        element=element,
        desk_id=found.desk.id,
        was_calculation_id=was.id,  # type: ignore[union-attr]
        calculation_id=calc.id,
        promotion_grade=grade,
        promotion_percent=promotion_percent,
        merit_was_minor=merit_was,
        merit_minor=merit,
        promotion_was_minor=promotion_was,
        promotion_minor=promoted,
        reason=text,
        made_by=actor.person_ref,
        status="waiting",
    )
    session.add(correction)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="pay_correction",
        subject_id=str(correction.id),
        reason=text,
        detail={
            "plan_year": year,
            "person_ref": person_ref,
            "element": element,
            "calculation": str(calc.id),
            "was_calculation": str(was.id),  # type: ignore[union-attr]
        },
    )
    _tell(
        session,
        policy.people_with_role(Role.CPO),
        kind="pay_correction_waiting",
        title=f"A {year} {service.ELEMENT_WORDS[element]} correction waits for you",
        body="Approve or reject it with a reason; where the figure is lower, say whether the "
        "overpaid amount is recovered or waived.",
        dispute=dispute,
    )
    return correction


def _promotion_in_force(
    session: Session, year: int, found: _Row, before: PayCorrection | None
) -> tuple[str, Decimal] | None:
    """The promotion as it stands: the newest approved correction's, else the
    one the desk's build used."""
    if before is not None and before.promotion_grade is not None:
        return before.promotion_grade, Decimal(before.promotion_percent)  # type: ignore[arg-type]
    from app.salary_review import promotions
    from app.salary_review.models import SalaryReviewBuild

    the_build = session.get(SalaryReviewBuild, found.desk.build_id)
    row = promotions.of_build(session, the_build.promotion_ids).get(found.row.rec.person_ref)
    return None if row is None else (row.new_grade, Decimal(row.increase_percent))


def decide(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    element: str,
    decision: str,
    reason: str,
    overpaid: str | None,
) -> PayCorrection:
    """The CPO approves or rejects the waiting correction (A-288, A-294)."""
    session = policy.session
    dispute = _case(policy, actor, year, person_ref, element)
    if not service.may(policy, actor, Action.APPROVE, KIND_PAY_DISPUTE_ESCALATION, person_ref):
        raise ProblemError(403, "forbidden", "The CPO approves a correction.")
    waiting = next((c for c in of_dispute(session, dispute) if c.status == "waiting"), None)
    if waiting is None:
        raise ProblemError(409, "no_correction_waiting", "No correction waits for a decision.")
    if decision not in ("approved", "rejected"):
        raise _invalid("decision", "decision_unknown", "Approve or reject it.")
    text = _text(reason)
    if decision == "approved" and waiting.lowered:
        if overpaid not in OVERPAID_DECISIONS:
            raise _invalid(
                "overpaid",
                "overpaid_required",
                "The figure is lower: say whether any overpaid amount is recovered or waived.",
            )
    else:
        overpaid = None
    waiting.status = decision
    waiting.decided_by = actor.person_ref
    waiting.decided_at = datetime.now(UTC)
    waiting.decision_reason = text
    waiting.overpaid = overpaid
    if decision == "approved":
        dispute.settled_by = actor.person_ref
        dispute.settled_at = waiting.decided_at
        dispute.settled_correction_id = waiting.id
        dispute.settlement_note = text
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="approve" if decision == "approved" else "change",
        subject_type="pay_correction",
        subject_id=str(waiting.id),
        reason=text,
        detail={
            "plan_year": year,
            "person_ref": person_ref,
            "decision": decision,
            "overpaid": overpaid,
        },
    )
    people = [*policy.people_with_role(Role.REWARDS)]
    if decision == "approved":
        people.append(person_ref)
    _tell(
        session,
        people,
        kind="pay_correction_decided",
        title=f"{year} {service.ELEMENT_WORDS[element]} correction "
        f"{'approved' if decision == 'approved' else 'rejected'} by the CPO",
        body="The salary letter shows the corrected figure; any difference is paid in a "
        "supplementary file."
        if decision == "approved"
        else "Rewards may make another correction.",
        dispute=dispute,
    )
    return waiting
