"""The sections of a committee pack (plan R3-5C; Developer BRD UX-08 *: "STI
pool, rating distribution, matrix, equity check, cycle stats ... from the
locked data"; ASR-11 *; owner's answers A-299, A-300, A-303, A-304, A-306).

Each section is read through its own plan's records and readers, never worked
out again: the bonus pool (R3-3B), the ratings and the curve (R3-2A, R3-2B),
the merit matrix (R3-4A), the fairness test (R3-2C, R3-4B), the cycle's
counts (R3-2A to R3-5A) and the total-compensation view, the one new figure,
an engine calculation (`total_compensation`, A-304). Each takes the newest
final record and says its status (A-300):

- "final": nothing in it will change (an approved run, a locked rating, a
  signed-off review, a closed year);
- "not_final": the newest record so far, with what it still waits for;
- "missing": nothing to show yet, and why.

Named ELT members appear only when the pack names them (A-299). Nothing here
is a model's: no agent and no AI provider (tests/test_data_boundaries.py).
"""

import uuid
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.bonus import approval, pool
from app.bonus import letters as bonus_letters
from app.bonus.models import StiPool, StiResult, StiRun, StiSnapshotPerson
from app.fairness import service as fairness
from app.payroll import service as payroll
from app.payroll.models import ELEMENTS as PAYROLL_ELEMENTS
from app.payroll.models import PayrollLine
from app.platform.access_policy import ELT_GRADE
from app.platform.models import AccessMapEntry
from app.platform.people_source import get_people_directory
from app.platform.units import person_name, unit_name
from app.platform.working_days import PAKISTAN
from app.ratings import calibration, cycle
from app.ratings.models import DISPUTE_OPEN, Rating, RatingAcknowledgement, RatingDispute
from app.reward import engine, plan_years
from app.reward.models import Calculation, PlanYear
from app.salary_review import builds, desk
from app.salary_review import letters as salary_letters
from app.salary_review.models import SalaryReviewMatrix

ONE_PLACE = Decimal("0.1")


@dataclass
class Made:
    """The figures of a pack and the records they came from."""

    sections: dict[str, Any] = field(default_factory=dict)
    sources: dict[str, Any] = field(default_factory=dict)


def _day(at: datetime) -> str:
    return f"{at.astimezone(PAKISTAN):%d %b %Y}"


def _name(ref: str | None) -> str | None:
    return None if ref is None else person_name(ref).display_name


def _entity(ref: str) -> str:
    return get_people_directory().entity_name(ref) or ref


def _shown(value: Any) -> str | None:
    """A percentage to one decimal, half up, as the screens show it."""
    if value is None:
        return None
    return str(Decimal(str(value)).quantize(ONE_PLACE, rounding=ROUND_HALF_UP))


def _section(status: str, words: str, **rest: Any) -> dict[str, Any]:
    return {"status": status, "words": words, **rest}


# ---- the bonus run a pack reads ----------------------------------------------------------


def bonus_run(session: Session, year: int) -> tuple[StiRun | None, bool]:
    """The run in force (True), else the run waiting for the People Committee
    (False), else none."""
    found = approval.in_force(session, year)
    if found is not None:
        return found, True
    return approval.awaiting(session, year), False


def _run_words(session: Session, run: StiRun | None, in_force: bool) -> str:
    if run is None:
        return "No final bonus run is waiting or approved."
    what = "Restatement" if run.mode == "restatement" else "Final run"
    if in_force:
        decided = approval.decision_of(session, run)
        by = f" ({_name(decided.decided_by)}) on {_day(decided.decided_at)}" if decided else ""
        return f"{what} {run.run_no}, approved by the People Committee{by}."
    return f"{what} {run.run_no}, waiting for the People Committee's approval."


# ---- the bonus pool (R3-3B; A-228, A-231) ------------------------------------------------


def bonus_pool(session: Session, year: int, made: Made) -> None:
    run, in_force = bonus_run(session, year)
    words = _run_words(session, run, in_force)
    if run is None:
        made.sections["bonus_pool"] = _section("missing", words, run_no=None, pools=[], paid=[])
        return
    standing: dict[str, Any] = {}
    for decision in pool.decisions_of(session, year):  # newest first
        if decision.run_id == run.id and decision.currency not in standing:
            standing[decision.currency] = decision
    pools = []
    for row in session.scalars(
        select(StiPool).where(StiPool.run_id == run.id).order_by(StiPool.currency)
    ):
        decided = standing.get(row.currency)
        pools.append(
            {
                "currency": row.currency,
                "people": row.people,
                "without_target": row.without_target,
                "calculated": row.calculated,
                "pool_at_target_minor": row.pool_at_target_minor,
                "jw_score_percent": _shown(row.jw_score_percent),
                "funded_minor": row.funded_minor,
                "used_minor": row.utilised_minor,
                "remaining_minor": None
                if row.funded_minor is None
                else row.funded_minor - row.utilised_minor,
                "decision": None
                if decided is None
                else {
                    "decision": decided.decision,
                    "reason": decided.reason,
                    "decided_by": _name(decided.decided_by),
                    "decided_on": _day(decided.decided_at),
                },
            }
        )
    made.sources["bonus_run_id"] = str(run.id)
    made.sources["pool_ids"] = [
        str(p) for p in session.scalars(select(StiPool.id).where(StiPool.run_id == run.id))
    ]
    made.sections["bonus_pool"] = _section(
        "final" if in_force else "not_final",
        words,
        run_no=run.run_no,
        pools=pools,
        paid=[
            {"currency": t.currency, "people": t.people, "payout_minor": t.payout_minor}
            for t in approval.totals(session, run)
        ],
    )


# ---- the ratings against the curve (R3-2A, R3-2B; A-246) ----------------------------------


def _distribution(counts: Counter, curve: calibration.Curve) -> dict[str, Any]:
    shape = calibration.distribution(counts, curve)
    return {
        "rated": shape.rated,
        "with_rating": shape.with_rating,
        "applies": shape.applies,
        "not_proposed": shape.not_proposed,
        "shares": [
            {
                "code": s.code,
                "count": s.count,
                "percent": None if s.percent is None else str(calibration.shown(s.percent)),
                "target": None if s.target is None else calibration.rules_plain(s.target),
                "difference": None
                if s.difference is None
                else str(calibration.shown(s.difference)),
                "flag": s.flag,
            }
            for s in shape.shares
        ],
    }


def ratings(session: Session, year: int, named: bool, made: Made) -> None:
    curve = calibration.curve(session, year)
    lock = cycle.lock_row(session, year)
    if curve is None or lock is None:
        made.sections["ratings"] = _section(
            "missing", "The CPO has not locked the year's ratings.", units=[], elt=[]
        )
        return
    rated = [s for s in cycle.states(session, year).values() if s.rated and s.entry]
    by_unit: dict[str, list[cycle.PersonState]] = {}
    for state in rated:
        by_unit.setdefault(state.entry.unit_ref, []).append(state)  # type: ignore[union-attr]
    units = sorted(
        (
            {
                "unit_ref": ref,
                "unit_name": unit_name(ref),
                **_distribution(calibration.counts_of(states), curve),
            }
            for ref, states in by_unit.items()
        ),
        key=lambda u: (u["unit_name"] or u["unit_ref"]).lower(),
    )
    elt = (
        sorted(
            (
                {
                    "person_ref": s.person_ref,
                    "name": _name(s.person_ref),
                    "unit_name": unit_name(s.entry.unit_ref),  # type: ignore[union-attr]
                    "code": s.current.code,
                }
                for s in rated
                if s.current is not None and s.entry.grade == ELT_GRADE  # type: ignore[union-attr]
            ),
            key=lambda r: r["name"].lower(),
        )
        if named
        else []
    )
    made.sources["rating_lock_id"] = str(lock.id)
    made.sections["ratings"] = _section(
        "final",
        f"Locked by the CPO on {_day(lock.marked_at)}.",
        scale_version=curve.version,
        order=curve.order,
        targets_set=curve.targets is not None,
        tolerance=calibration.rules_plain(curve.tolerance),
        min_people=curve.min_people,
        overall=_distribution(calibration.counts_of(rated), curve),
        units=units,
        elt=elt,
    )


# ---- the merit matrix (R3-4A; A-241 to A-244) --------------------------------------------


def _budget_head(matrix: SalaryReviewMatrix) -> dict[str, Any]:
    return {
        "entity_ref": matrix.entity_ref,
        "entity_name": _entity(matrix.entity_ref),
        "currency": matrix.currency,
    }


def merit_matrix(session: Session, year: int, made: Made) -> None:
    approved = {(a.matrix.entity_ref, a.matrix.currency): a for a in builds.approved(session, year)}
    newest = builds.newest_final(session, year)
    waiting: dict[tuple[str, str], list[SalaryReviewMatrix]] = {}
    if newest is not None:
        for matrix in builds.matrices_of(session, newest):
            key = (matrix.entity_ref, matrix.currency)
            if key not in approved:
                waiting.setdefault(key, []).append(matrix)
    budgets: list[dict[str, Any]] = []
    for key in sorted(set(approved) | set(waiting)):
        if key in approved:
            found = approved[key]
            matrix, the_build = found.matrix, found.build
            out = builds.calculation_of(session, matrix).output
            budgets.append(
                {
                    **_budget_head(matrix),
                    "status": "approved",
                    "build_no": the_build.build_no,
                    "option": matrix.option,
                    "approved_by": _name(found.approval.approved_by),
                    "approved_on": _day(found.approval.approved_at),
                    "budget_minor": matrix.budget_minor,
                    "spend_minor": matrix.spend_minor,
                    "people": matrix.people,
                    "lifted_by_floor": matrix.lifted_by_floor,
                    "within_tolerance": matrix.within_tolerance,
                    "cells": [
                        {
                            "grade_band": c["grade_band"],
                            "rating": c["rating"],
                            "cr_band": c["cr_band"],
                            "percent": _shown(c["percent"]),
                            "zero": bool(c["zero"]),
                            "people": c["people"],
                            "cost_minor": c["cost_minor"],
                        }
                        for c in out["cells"]
                    ],
                    "options": [],
                }
            )
        else:
            options = waiting[key]
            budgets.append(
                {
                    **_budget_head(options[0]),
                    "status": "waiting",
                    "build_no": newest.build_no,  # type: ignore[union-attr]
                    "option": None,
                    "approved_by": None,
                    "approved_on": None,
                    "budget_minor": options[0].budget_minor,
                    "spend_minor": None,
                    "people": None,
                    "lifted_by_floor": None,
                    "within_tolerance": None,
                    "cells": [],
                    "options": [
                        {
                            "option": m.option,
                            "spend_minor": m.spend_minor,
                            "people": m.people,
                            "lifted_by_floor": m.lifted_by_floor,
                            "within_tolerance": m.within_tolerance,
                        }
                        for m in options
                    ],
                }
            )
    if not budgets:
        made.sections["merit_matrix"] = _section(
            "missing", "No final merit matrix is built yet.", budgets=[]
        )
        return
    made.sources["matrix_approval_ids"] = [str(a.approval.id) for a in approved.values()]
    if newest is not None:
        made.sources["build_id"] = str(newest.id)
    done = sum(1 for b in budgets if b["status"] == "approved")
    if done == len(budgets):
        status, words = "final", "The CPO approved an option for every budget."
    else:
        status = "not_final"
        words = f"{done} of {len(budgets)} budgets approved; the rest wait for the CPO's approval."
    made.sections["merit_matrix"] = _section(status, words, budgets=budgets)


# ---- the fairness test (R3-2C, R3-4B; A-253, A-259) ----------------------------------------

FINAL_BASES = {"ratings": "locked", "increments": "signed_off"}
REPORT_WORDS = {"ratings": "Ratings", "increments": "Increases"}


def _report(row: Any) -> dict[str, Any]:
    return {
        "report_id": str(row.id),
        "basis": row.basis,
        "run_on": _day(row.run_at),
        "people": row.people,
        "failed": row.failed,
        "median_percent": _shown(row.median_percent),
        "dimensions": [
            {
                "dimension": d["dimension"],
                "not_recorded": d["not_recorded"],
                "failed": d["failed"],
                "groups": [
                    {
                        "label": g["label"],
                        "people": g["people"],
                        "top": g["top"],
                        "rate": g["rate"],
                        "ratio": g["ratio"],
                        "status": g["status"],
                    }
                    for g in d["groups"]
                ],
            }
            for d in row.results
        ],
    }


def fairness_test(session: Session, year: int, made: Made) -> None:
    found = fairness.reports(session, year)  # newest first
    reports = []
    for kind in ("ratings", "increments"):
        mine = [r for r in found if r.kind == kind]
        final = next((r for r in mine if r.basis == FINAL_BASES[kind]), None)
        chosen = final or next(iter(mine), None)
        what = REPORT_WORDS[kind]
        if chosen is None:
            reports.append(
                {
                    "kind": kind,
                    "status": "missing",
                    "words": f"{what}: not tested yet.",
                    "report": None,
                }
            )
            continue
        if final is not None:
            when = "the CPO's lock" if kind == "ratings" else "the pay review's sign-off"
            words = f"{what}: tested at {when}, {_day(chosen.run_at)}."
        else:
            words = f"{what}: tested on {_day(chosen.run_at)} as they stood, not final."
        reports.append(
            {
                "kind": kind,
                "status": "final" if final is not None else "not_final",
                "words": words,
                "report": _report(chosen),
            }
        )
    made.sources["fairness_report_ids"] = [
        r["report"]["report_id"] for r in reports if r["report"] is not None
    ]
    statuses = {r["status"] for r in reports}
    if statuses == {"final"}:
        status, words = "final", "Ratings and increases tested on their final figures."
    elif statuses == {"missing"}:
        status, words = "missing", "The four-fifths test has not run for this year."
    else:
        status = "not_final"
        words = " ".join(r["words"] for r in reports)
    made.sections["fairness"] = _section(status, words, reports=reports)


# ---- the cycle's counts (A-303) -------------------------------------------------------------


def _rating_counts(session: Session, year: int) -> dict[str, int]:
    states = [s for s in cycle.states(session, year).values() if s.entry is not None]
    with_manager = [s for s in states if s.entry.manager_ref is not None]  # type: ignore[union-attr]
    found = list(
        session.scalars(
            select(RatingDispute)
            .join(Rating, Rating.id == RatingDispute.rating_id)
            .where(Rating.plan_year == year)
        )
    )
    return {
        "in_scope": len(with_manager),
        "left_out": sum(1 for s in with_manager if s.excluded),
        "rated": sum(1 for s in with_manager if s.rated and s.current is not None),
        "acknowledged": session.scalar(
            select(func.count())
            .select_from(RatingAcknowledgement)
            .join(Rating, Rating.id == RatingAcknowledgement.rating_id)
            .where(Rating.plan_year == year)
        )
        or 0,
        "disputes_raised": len(found),
        # A-321: a case has its outcome once decided (A-197's HRBP) or closed.
        "disputes_decided": sum(1 for d in found if d.status in ("decided", "closed")),
        "disputes_open": sum(1 for d in found if d.status in DISPUTE_OPEN),
    }


def _paid(session: Session, year: int, element: str) -> int:
    """People in an approved payroll file of the element (R3-5A)."""
    files = payroll.files_of(session, year, element)
    checks = payroll.checks_of(session, files)
    approved = [f.id for f in files if payroll.state_of(checks.get(f.id)) == "approved"]
    if not approved:
        return 0
    return (
        session.scalar(
            select(func.count(func.distinct(PayrollLine.person_ref))).where(
                PayrollLine.file_id.in_(approved)
            )
        )
        or 0
    )


def _bonus_counts(session: Session, year: int) -> dict[str, Any] | None:
    run, in_force = bonus_run(session, year)
    if run is None:
        return None
    eligible = (
        session.scalar(
            select(func.count())
            .select_from(StiSnapshotPerson)
            .where(
                StiSnapshotPerson.snapshot_id == run.snapshot_id,
                StiSnapshotPerson.status == "eligible",
            )
        )
        or 0
    )
    kept_back = bonus_letters.counts(session, year).kept_back if in_force else None
    return {
        "run_no": run.run_no,
        "in_force": in_force,
        "eligible": eligible,
        "calculated": run.calculated,
        "not_calculated": run.people - run.calculated,
        "kept_back": kept_back,
        "paid": _paid(session, year, "bonus"),
        "totals": [
            {"currency": t.currency, "people": t.people, "payout_minor": t.payout_minor}
            for t in approval.totals(session, run)
        ],
    }


def _increment_counts(session: Session, year: int) -> dict[str, Any] | None:
    found = desk.newest(session, year)
    if found is None:
        return None
    rows = desk.rows_of(session, found)
    budgets: dict[str, int] = Counter()
    for a in builds.approved(session, year):
        budgets[a.matrix.currency] += a.matrix.budget_minor
    by_currency: dict[str, dict[str, int]] = {}
    for row in rows:
        rec = row.rec
        into = by_currency.setdefault(
            rec.currency, {"people": 0, "promoted": 0, "spend_minor": 0, "promotion_minor": 0}
        )
        into["people"] += 1
        into["spend_minor"] += row.spend_minor
        if rec.promoted:
            into["promoted"] += 1
            calc = session.get(Calculation, row.calculation_id)
            if calc is not None:
                into["promotion_minor"] += int(calc.output.get("promotion_minor") or 0)
    return {
        "desk_no": found.desk_no,
        "signed_off": desk.complete(session, found),
        "people": len(rows),
        "promoted": sum(1 for r in rows if r.rec.promoted),
        "by_currency": [
            {
                "currency": currency,
                "people": v["people"],
                "budget_minor": budgets.get(currency, 0),
                "spend_minor": v["spend_minor"],
                "promoted": v["promoted"],
                "promotion_monthly_minor": v["promotion_minor"],
            }
            for currency, v in sorted(by_currency.items())
        ],
    }


def _letter_counts(counts: Any) -> dict[str, Any]:
    return {
        "released": counts.released,
        "letters": counts.letters,
        "shown": counts.shown,
        "kept_back": counts.kept_back,
        "acknowledged": counts.acknowledged,
    }


def _payroll_counts(session: Session, year: int) -> list[dict[str, Any]]:
    found = []
    for element in PAYROLL_ELEMENTS:
        files = payroll.files_of(session, year, element)
        checks = payroll.checks_of(session, files)
        approved = [f for f in files if payroll.state_of(checks.get(f.id)) == "approved"]
        found.append(
            {
                "element": element,
                "files": len(files),
                "approved": len(approved),
                "reconciled": sum(
                    1 for f in approved if payroll.reconciliation(session, f).reconciled
                ),
            }
        )
    return found


def cycle_figures(session: Session, year: int, made: Made) -> None:
    year_row = session.scalar(select(PlanYear).where(PlanYear.year == year))
    closed = year_row is not None and year_row.status == "closed" and year_row.closed_at
    bonus = _bonus_counts(session, year)
    increments = _increment_counts(session, year)
    salary_done = increments is not None and increments["signed_off"]
    figures = {
        "ratings": _rating_counts(session, year),
        "bonus": bonus,
        "increments": increments,
        "bonus_letters": _letter_counts(bonus_letters.counts(session, year))
        if bonus is not None and bonus["in_force"]
        else None,
        "salary_letters": _letter_counts(salary_letters.counts(session, year))
        if salary_done
        else None,
        "payroll": _payroll_counts(session, year),
    }
    if closed:
        status, words = "final", f"The CPO closed the plan year on {_day(year_row.closed_at)}."  # type: ignore[union-attr,arg-type]
    else:
        status, words = "not_final", "As they stood when the pack was made; the year is open."
    made.sections["cycle"] = _section(status, words, **figures)


# ---- total compensation (ASR-11 *; A-304) ------------------------------------------------


def _last_entity(segments: list[dict[str, Any]]) -> str | None:
    if not segments:
        return None
    return sorted(segments, key=lambda s: s["starts_on"])[-1].get("entity_ref")


def total_compensation(
    session: Session, year: int, named: bool, made: Made, *, pack_id: uuid.UUID, by: str
) -> None:
    run, in_force = bonus_run(session, year)
    found_desk = desk.newest(session, year)
    if run is None and found_desk is None:
        made.sections["total_compensation"] = _section(
            "missing", "No final bonus run and no pay review yet.", currencies=[], pay_review=False
        )
        return
    rounding = plan_years.rules_in_force(session, year).get("rounding")
    if rounding is None:
        made.sections["total_compensation"] = _section(
            "missing",
            "The plan year has no rounding rule.",
            currencies=[],
            pay_review=found_desk is not None,
        )
        return
    elt_refs = {
        e.person_ref
        for e in session.scalars(select(AccessMapEntry).where(AccessMapEntry.grade == ELT_GRADE))
    }
    people: dict[tuple[str, str], dict[str, Any]] = {}
    if found_desk is not None:
        for row in desk.rows_of(session, found_desk):
            calc = session.get(Calculation, row.calculation_id)
            if calc is None:  # the foreign key keeps it
                continue
            rec = row.rec
            after = calc.output.get("new_monthly_base_minor")  # none: no increase worked out
            people[(rec.person_ref, rec.currency)] = {
                "person_ref": rec.person_ref,
                "entity_ref": rec.budget_entity_ref,
                "grade_band": rec.grade_band,
                "elt": rec.elt or rec.person_ref in elt_refs,
                "monthly_base_minor": int(calc.inputs["monthly_base_minor"]),
                "new_monthly_base_minor": None if after is None else int(after),
                "fte": calc.inputs["fte"],
                "bonus_minor": None,
                "increase_percent": calc.output.get("final_percent"),
                "promotion_percent": calc.output.get("promotion_percent"),
            }
    if run is not None:
        for result in session.scalars(
            select(StiResult).where(StiResult.run_id == run.id, StiResult.status == "calculated")
        ):
            calc = (
                session.get(Calculation, result.calculation_id) if result.calculation_id else None
            )
            if calc is None or result.currency is None:
                continue
            key = (result.person_ref, result.currency)
            if key in people:
                people[key]["bonus_minor"] = result.payout_minor
                continue
            people[key] = {
                "person_ref": result.person_ref,
                "entity_ref": _last_entity(calc.inputs.get("segments") or []) or "",
                "grade_band": None,
                "elt": result.person_ref in elt_refs,
                "monthly_base_minor": int(calc.inputs["monthly_base_minor"]),
                "new_monthly_base_minor": None,
                "fte": calc.inputs["fte"],
                "bonus_minor": result.payout_minor,
                "increase_percent": None,
                "promotion_percent": None,
            }
    currencies = []
    calculation_ids = []
    for currency in sorted({c for _, c in people}):
        record = engine.run(
            session,
            "total_compensation",
            {
                "currency": currency,
                "name_elt": named,
                "people": [v for (_, c), v in sorted(people.items()) if c == currency],
            },
            rule_versions={"rounding": rounding.version_no},
            plan_year=year,
            mode="final",
            subject_type="committee_pack",
            subject_id=str(pack_id),
            by=by,
        )
        calculation_ids.append(str(record.id))
        out = record.output
        currencies.append(
            {
                "currency": currency,
                "calculation_id": str(record.id),
                "elt": [
                    {
                        **line,
                        "name": _name(line["person_ref"]),
                        "entity_name": _entity(line["entity_ref"]),
                        "increase_percent": _shown(line["increase_percent"]),
                        "promotion_percent": _shown(line["promotion_percent"]),
                    }
                    for line in out["elt"]
                ],
                "groups": [
                    {**group, "entity_name": _entity(group["entity_ref"])}
                    for group in out["groups"]
                ],
                "total": out["total"],
            }
        )
    made.sources["total_compensation_calculation_ids"] = calculation_ids
    if found_desk is not None:
        made.sources["desk_id"] = str(found_desk.id)
    pending = []
    if run is None:
        pending.append("no final bonus run yet")
    elif not in_force:
        pending.append(f"bonus run {run.run_no} waits for the People Committee")
    if found_desk is None:
        pending.append("no pay review yet")
    elif not desk.complete(session, found_desk):
        pending.append("the pay review is not signed off")
    if pending:
        status = "not_final"
        words = "Not final: " + "; ".join(pending) + "."
    else:
        status = "final"
        words = f"From bonus run {run.run_no} and the signed-off pay review."  # type: ignore[union-attr]
    # Whether a pay review exists: without one nobody has a grade band yet, which reads
    # "No pay review yet" rather than "Not in the salary review".
    made.sections["total_compensation"] = _section(
        status, words, currencies=currencies, pay_review=found_desk is not None
    )


# ---- the whole pack -------------------------------------------------------------------------


def build(session: Session, year: int, *, named: bool, pack_id: uuid.UUID, by: str) -> Made:
    made = Made()
    bonus_pool(session, year, made)
    ratings(session, year, named, made)
    merit_matrix(session, year, made)
    fairness_test(session, year, made)
    cycle_figures(session, year, made)
    total_compensation(session, year, named, made, pack_id=pack_id, by=by)
    payroll_ids = []
    for element in PAYROLL_ELEMENTS:
        payroll_ids += [str(f.id) for f in payroll.files_of(session, year, element)]
    made.sources["payroll_file_ids"] = payroll_ids
    return made


def named_people(figures: dict[str, Any]) -> list[str]:
    """Everyone a pack names: the ELT members in its ratings and total compensation."""
    sections = figures.get("sections", {})
    found = {r["person_ref"] for r in sections.get("ratings", {}).get("elt", [])}
    for currency in sections.get("total_compensation", {}).get("currencies", []):
        found |= {line["person_ref"] for line in currency.get("elt", [])}
    return sorted(found)
