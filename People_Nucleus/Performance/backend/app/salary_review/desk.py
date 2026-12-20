"""The pay review desk (plan R3-4B; plain BRD section 10; Developer BRD 6.8,
increment_recommendation, ASR-05 to ASR-08 and UX-06 *; owner's answers
A-254 to A-257 of 6 Nov 2026).

1. Rewards opens the desk once every budget of the newest final build has
   the option the CPO approved (A-244): each person in an approved matrix gets
   a recommendation, an `asr_increment` calculation (their cell, raised to the
   minimum where it applies, on the new grade if promoted), on the sheet of
   their direct manager. Opening it again starts every sheet again; nothing
   opens once the year is signed off.
2. The manager sets each final increase within the recommendation +/- N
   points, never below the minimum where it applies and never below 0, each
   change with a reason and its own calculation (A-254), and submits the
   sheet, only while the salary-review window is open (A-255).
3. The skip-level (in the window), then the unit CXO (the CPO where a unit has
   none), approve the sheet or send it back with a reason; only the manager
   changes a number. A step the person before has already covered (the
   skip-level who is also the unit CXO, the manager who is the unit CXO) is
   not asked twice.
4. Rewards checks each unit once every sheet in it is approved: the budget
   bars and the ordering flags; Rewards may send a sheet back.
5. The CPO signs off the year and the Group CEO the ELT members' increases
   (needed only when one is in the review). With both, the review is signed
   off: nothing changes, the letters show from the pay release date, and the
   fairness test runs on the increments (A-258, A-259).

Budgets (A-256): a manager's is the cost of their people's recommendations,
a unit's the sum of its managers', a band's the approved matrix's share. Over
budget only warns; Rewards' check lists it.

Nobody approves or signs off a step holding their own increase. Rewards' check is
not an approval (the CPO signs off after it): every Rewards person sits in
one unit, so whoever is free checks it.
"""

import uuid
from collections import Counter
from collections.abc import Collection, Iterable
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.pay import release
from app.paydata.models import PayDataUpload
from app.platform import audit, notifications
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import (
    ELT_GRADE,
    KIND_SALARY_ADJUSTMENT,
    KIND_SALARY_DESK,
    KIND_SALARY_SHEET_SKIP,
    KIND_SALARY_SHEET_UNIT,
    KIND_SALARY_SIGN_OFF,
    KIND_SALARY_SIGN_OFF_ELT,
    AccessMapPolicy,
)
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError, ProblemError
from app.platform.units import person_name, unit_name
from app.reward import engine, plan_years
from app.reward.calculators import asr_increment
from app.reward.models import Calculation
from app.salary_review import builds, population, promotions
from app.salary_review.models import (
    REASON_MAX,
    SalaryReviewAdjustment,
    SalaryReviewDesk,
    SalaryReviewRecommendation,
    SalaryReviewSheet,
    SalaryReviewSheetStep,
    SalaryReviewSignOff,
)

PAGE = "/pay?tab=pay-review&year={year}"
# Where a sheet stands: whose move it is next.
NEXT = ("manager", "skip_level", "unit", "rewards", "done")
NEXT_WORDS = {
    "manager": "With the manager",
    "skip_level": "Waiting for the skip-level",
    "unit": "Waiting for the unit CXO",
    "rewards": "Waiting for Rewards' check",
    "done": "Checked by Rewards",
}


# ---- access ---------------------------------------------------------------------------


def _resource(kind: str, *, subject: str | None = None, unit: str | None = None) -> Resource:
    return Resource(DataClass.PAY, subject_person_ref=subject, unit_ref=unit, kind=kind)


def _actor(policy: AccessMapPolicy, ref: str) -> Actor:
    return Actor(ref, policy.roles_of(ref))


def may_read_all(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, _resource(KIND_SALARY_DESK)).allowed


def may_open(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, _resource(KIND_SALARY_DESK)).allowed


def may_check(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.APPROVE, _resource(KIND_SALARY_DESK)).allowed


def may_sign_off(policy: AccessMapPolicy, actor: Actor, scope: str) -> bool:
    kind = KIND_SALARY_SIGN_OFF if scope == "year" else KIND_SALARY_SIGN_OFF_ELT
    return policy.check(actor, Action.APPROVE, _resource(kind)).allowed


def is_skip_level(policy: AccessMapPolicy, actor: Actor, sheet: SalaryReviewSheet) -> bool:
    found = policy.check(
        actor, Action.APPROVE, _resource(KIND_SALARY_SHEET_SKIP, subject=sheet.manager_person_ref)
    )
    return found.allowed


def is_unit_approver(policy: AccessMapPolicy, actor: Actor, sheet: SalaryReviewSheet) -> bool:
    found = policy.check(
        actor, Action.APPROVE, _resource(KIND_SALARY_SHEET_UNIT, unit=sheet.unit_ref)
    )
    return found.allowed


def _reason(text: str | None, *, required: bool) -> str | None:
    found = (text or "").strip() or None
    if (required and found is None) or (found is not None and len(found) > REASON_MAX):
        raise ProblemError(
            422,
            "reason_invalid",
            "Some answers need changing.",
            [
                FieldError(
                    field="reason",
                    code="reason",
                    message="Give a reason (1,000 characters at most)."
                    if required
                    else "At most 1,000 characters.",
                )
            ],
        )
    return found


# ---- reading --------------------------------------------------------------------------


def newest(session: Session, year: int) -> SalaryReviewDesk | None:
    return session.scalar(
        select(SalaryReviewDesk)
        .where(SalaryReviewDesk.plan_year == year)
        .order_by(SalaryReviewDesk.desk_no.desc())
        .limit(1)
    )


def sign_offs(session: Session, desk: SalaryReviewDesk) -> dict[str, SalaryReviewSignOff]:
    return {
        row.scope: row
        for row in session.scalars(
            select(SalaryReviewSignOff).where(SalaryReviewSignOff.desk_id == desk.id)
        )
    }


def has_elt(session: Session, desk: SalaryReviewDesk) -> bool:
    return (
        session.scalar(
            select(SalaryReviewRecommendation.id)
            .where(SalaryReviewRecommendation.desk_id == desk.id, SalaryReviewRecommendation.elt)
            .limit(1)
        )
        is not None
    )


def complete(session: Session, desk: SalaryReviewDesk) -> bool:
    """Signed off: the CPO's year and, when an ELT member is in it, the Group CEO's."""
    done = sign_offs(session, desk)
    return "year" in done and ("elt" in done or not has_elt(session, desk))


def signed_off(session: Session, year: int) -> bool:
    """Whether the year's pay review is signed off, or has any sign-off: from
    the first one nothing on the desk changes."""
    desk = newest(session, year)
    return desk is not None and bool(sign_offs(session, desk))


@dataclass(frozen=True)
class Row:
    rec: SalaryReviewRecommendation
    adjustment: SalaryReviewAdjustment | None

    @property
    def final_percent(self) -> Decimal:
        return self.adjustment.percent if self.adjustment else self.rec.recommended_percent

    @property
    def spend_minor(self) -> int:
        return self.adjustment.spend_minor if self.adjustment else self.rec.recommended_spend_minor

    @property
    def calculation_id(self) -> Any:
        return self.adjustment.calculation_id if self.adjustment else self.rec.calculation_id


def rows_of(
    session: Session, desk: SalaryReviewDesk, sheet_ids: Iterable[Any] | None = None
) -> list[Row]:
    stmt = select(SalaryReviewRecommendation).where(SalaryReviewRecommendation.desk_id == desk.id)
    if sheet_ids is not None:
        stmt = stmt.where(SalaryReviewRecommendation.sheet_id.in_(list(sheet_ids)))
    recs = list(session.scalars(stmt.order_by(SalaryReviewRecommendation.person_ref)))
    newest_adjustment: dict[Any, SalaryReviewAdjustment] = {}
    if recs:
        found = session.scalars(
            select(SalaryReviewAdjustment)
            .where(SalaryReviewAdjustment.recommendation_id.in_([r.id for r in recs]))
            .order_by(SalaryReviewAdjustment.adjusted_at, SalaryReviewAdjustment.id)
        )
        for adjustment in found:
            newest_adjustment[adjustment.recommendation_id] = adjustment  # the last wins
    return [Row(r, newest_adjustment.get(r.id)) for r in recs]


def sheets_of(session: Session, desk: SalaryReviewDesk) -> list[SalaryReviewSheet]:
    return list(
        session.scalars(
            select(SalaryReviewSheet)
            .where(SalaryReviewSheet.desk_id == desk.id)
            .order_by(SalaryReviewSheet.unit_ref, SalaryReviewSheet.manager_person_ref)
        )
    )


def steps_of(session: Session, sheet_ids: Iterable[Any]) -> dict[Any, list[SalaryReviewSheetStep]]:
    found: dict[Any, list[SalaryReviewSheetStep]] = {}
    ids = list(sheet_ids)
    if not ids:
        return found
    for step in session.scalars(
        select(SalaryReviewSheetStep)
        .where(SalaryReviewSheetStep.sheet_id.in_(ids))
        .order_by(SalaryReviewSheetStep.at, SalaryReviewSheetStep.id)
    ):
        found.setdefault(step.sheet_id, []).append(step)
    return found


def unit_approvers(policy: AccessMapPolicy, unit_ref: str | None) -> list[str]:
    """The unit CXOs of the unit, else the CPO, who stands in (plan R3-2A)."""
    found = [
        ref
        for ref in policy.people_with_role(Role.UNIT_CXO)
        if unit_ref is not None and unit_ref in policy.units_covered_as(ref, Role.UNIT_CXO)
    ]
    return found or policy.people_with_role(Role.CPO)


@dataclass(frozen=True)
class SheetState:
    sheet: SalaryReviewSheet
    steps: list[SalaryReviewSheetStep]
    next: str  # one of NEXT
    skip_ref: str | None
    unit_refs: list[str]  # who approves at the unit step; empty when it is not asked
    sent_back: SalaryReviewSheetStep | None  # the newest send-back, while the sheet is open

    @property
    def latest(self) -> SalaryReviewSheetStep | None:
        return self.steps[-1] if self.steps else None

    @property
    def waiting_for(self) -> list[str]:
        if self.next == "manager":
            return [self.sheet.manager_person_ref]
        if self.next == "skip_level" and self.skip_ref:
            return [self.skip_ref]
        if self.next == "unit":
            return self.unit_refs
        return []


def state_of(
    policy: AccessMapPolicy, sheet: SalaryReviewSheet, steps: list[SalaryReviewSheetStep]
) -> SheetState:
    manager = sheet.manager_person_ref
    skip = policy.manager_of(manager)
    approvers = [r for r in unit_approvers(policy, sheet.unit_ref) if r != manager]
    # The skip-level who also approves for the unit covers both steps.
    unit_refs = [] if skip is not None and skip in approvers else approvers
    latest = steps[-1].step if steps else None
    if latest in (None, "sent_back"):
        nxt = "manager"
    elif latest == "checked":
        nxt = "done"
    elif latest == "submitted" and skip is not None:
        nxt = "skip_level"
    elif latest in ("submitted", "skip_level_approved") and unit_refs:
        nxt = "unit"
    else:
        nxt = "rewards"
    sent_back = steps[-1] if steps and latest == "sent_back" else None
    return SheetState(sheet, steps, nxt, skip, unit_refs, sent_back)


def states(policy: AccessMapPolicy, desk: SalaryReviewDesk) -> list[SheetState]:
    sheets = sheets_of(policy.session, desk)
    steps = steps_of(policy.session, [s.id for s in sheets])
    return [state_of(policy, s, steps.get(s.id, [])) for s in sheets]


def _sheet(
    policy: AccessMapPolicy, year: int, sheet_id: Any
) -> tuple[SalaryReviewDesk, SheetState]:
    session = policy.session
    desk = newest(session, year)
    sheet = session.get(SalaryReviewSheet, sheet_id)
    if desk is None or sheet is None or sheet.desk_id != desk.id:
        raise ProblemError(404, "not_found")
    return desk, state_of(policy, sheet, steps_of(session, [sheet.id]).get(sheet.id, []))


def sees_sheet(policy: AccessMapPolicy, actor: Actor, state: SheetState) -> bool:
    """Its manager, whoever has a step in it, the unit's HRBP, and those who
    read the whole desk. The rows still follow the pay record's own rule."""
    me = actor.person_ref
    sheet = state.sheet
    return (
        may_read_all(policy, actor)
        or sheet.manager_person_ref == me
        or state.skip_ref == me
        or me in state.unit_refs
        or (sheet.unit_ref is not None and sheet.unit_ref in policy.hrbp_units(actor))
        or (sheet.unit_ref is not None and sheet.unit_ref in policy.units_led(actor))
    )


# ---- budgets and flags (A-256) -------------------------------------------------------


@dataclass
class Bar:
    currency: str
    budget_minor: int = 0
    spend_minor: int = 0
    people: int = 0

    @property
    def over(self) -> bool:
        return self.spend_minor > self.budget_minor


def bars(rows: Iterable[Row]) -> list[Bar]:
    """By currency: the cost of the recommendations against the finals."""
    found: dict[str, Bar] = {}
    for row in rows:
        bar = found.setdefault(row.rec.currency, Bar(row.rec.currency))
        bar.budget_minor += row.rec.recommended_spend_minor
        bar.spend_minor += row.spend_minor
        bar.people += 1
    return [found[k] for k in sorted(found)]


@dataclass
class BandBar(Bar):
    entity_ref: str = ""
    grade_band: str = ""


def band_bars(session: Session, year: int, rows: Iterable[Row]) -> list[BandBar]:
    """Per budget and grade band: the approved matrix's share against the finals."""
    found: dict[tuple[str, str, str], BandBar] = {}
    for approved in builds.approved(session, year):
        matrix = approved.matrix
        for band in builds.calculation_of(session, matrix).output["bands"]:
            key = (matrix.entity_ref, matrix.currency, band["grade_band"])
            found[key] = BandBar(
                matrix.currency,
                budget_minor=int(band["budget_minor"]),
                entity_ref=matrix.entity_ref,
                grade_band=band["grade_band"],
            )
    for row in rows:
        rec = row.rec
        bar = found.get((rec.budget_entity_ref, rec.currency, rec.grade_band))
        if bar is not None:
            bar.spend_minor += row.spend_minor
            bar.people += 1
    return [found[k] for k in sorted(found)]


@dataclass(frozen=True)
class Flag:
    """`lower` got less than `higher` although the matrix says it may not."""

    lower: Row
    higher: Row
    why: str  # "rating": a higher rating got less; "compa_ratio": a lower compa-ratio got less


def inversion(a: Row, b: Row, rank: dict[str, int], cr_rank: dict[str, int]) -> str | None:
    """Why `a`, given less than `b`, is out of order with them, or None: `a`
    has a higher rating in the same compa-ratio band ("rating"), or the same
    rating and a lower compa-ratio band ("compa_ratio"). The caller has
    already seen that `a` got less."""
    ra, rb = a.rec, b.rec
    if ra.cr_band == rb.cr_band and rank.get(ra.rating, 99) < rank.get(rb.rating, 99):
        return "rating"
    if ra.rating == rb.rating and cr_rank.get(ra.cr_band, 99) < cr_rank.get(rb.cr_band, 99):
        return "compa_ratio"
    return None


def ordering_flags(
    rows: list[Row],
    ratings: list[str],
    cr_bands: list[str],
    *,
    involving: Collection[str] | None = None,
) -> list[Flag]:
    """Within one budget and grade band: a higher rating with the same
    compa-ratio band, or the same rating with a lower compa-ratio band, given
    less than another person (the matrix's two orders, on the finals). With
    `involving` (person references) only the pairs with one of them in: the
    Increment Agent's briefing of a sheet (plan R3-4C, A-309)."""
    rank = {code: i for i, code in enumerate(ratings)}  # 0 is the highest
    cr_rank = {code: i for i, code in enumerate(cr_bands)}  # 0 is the lowest compa-ratio
    groups: dict[tuple[str, str, str], list[Row]] = {}
    for row in rows:
        r = row.rec
        groups.setdefault((r.budget_entity_ref, r.currency, r.grade_band), []).append(row)
    found: list[Flag] = []
    seen: set[tuple[str, str]] = set()
    for members in groups.values():
        if involving is None:
            pairs = ((a, b) for a in members for b in members)
        else:
            mine = [m for m in members if m.rec.person_ref in involving]
            pairs = (pair for m in mine for o in members for pair in ((m, o), (o, m)))
        for a, b in pairs:
            if a is b or a.final_percent >= b.final_percent:
                continue
            if involving is not None:  # a pair with both people in `involving` comes up twice
                key = (a.rec.person_ref, b.rec.person_ref)
                if key in seen:
                    continue
                seen.add(key)
            why = inversion(a, b, rank, cr_rank)
            if why:
                found.append(Flag(a, b, why))
    return sorted(found, key=lambda f: (f.lower.rec.person_ref, f.higher.rec.person_ref))


def orders(session: Session, desk: SalaryReviewDesk) -> tuple[list[str], list[str]]:
    """The ratings (highest first) and compa-ratio bands (lowest first) of the desk's rules."""
    loaded = engine.load_rules(
        session,
        desk.plan_year,
        {k: desk.rule_versions[k] for k in ("rating_scale", "matrix_design")},
    )
    return (
        builds.review_ratings(loaded["rating_scale"]),
        [b.code for b in loaded["matrix_design"].cr_bands],
    )


# ---- notices --------------------------------------------------------------------------


def _tell(
    session: Session,
    refs: Iterable[str],
    *,
    kind: str,
    title: str,
    body: str,
    year: int,
    subject_type: str,
    subject_id: str,
    skip: str | None = None,
) -> None:
    for ref in dict.fromkeys(refs):
        if ref == skip:
            continue
        notifications.notify(
            session,
            recipient=ref,
            kind=kind,
            title=title,
            body=body,
            link_path=PAGE.format(year=year),
            subject_type=subject_type,
            subject_id=subject_id,
        )


def _manager_name(ref: str) -> str:
    return person_name(ref).display_name


def _unit_name(unit_ref: str | None) -> str:
    return (unit_name(unit_ref) if unit_ref else None) or unit_ref or "No unit"


# ---- opening the desk -----------------------------------------------------------------


def _promotion(row: Any) -> tuple[str, Decimal] | None:
    return None if row is None else (row.new_grade, Decimal(row.increase_percent))


def open_desk(policy: AccessMapPolicy, actor: Actor, *, year: int) -> SalaryReviewDesk:
    session = policy.session
    if not may_open(policy, actor):
        if may_read_all(policy, actor):
            raise ProblemError(403, "forbidden", "Rewards opens the pay review desk.")
        raise ProblemError(404, "not_found")
    if plan_years.find(session, year) is None:
        raise ProblemError(404, "not_found")
    if signed_off(session, year):
        raise ProblemError(
            409, "review_signed_off", "The pay review is signed off: nothing changes now."
        )
    the_build = builds.newest_final(session, year)
    if the_build is None:
        raise ProblemError(409, "no_final_build", "Build the year's merit matrix first.")
    approved = {(a.matrix.entity_ref, a.matrix.currency): a for a in builds.approved(session, year)}
    keys = sorted({(m.entity_ref, m.currency) for m in builds.matrices_of(session, the_build)})
    waiting = [k for k in keys if k not in approved or approved[k].build.id != the_build.id]
    if waiting:
        names = get_people_directory()
        raise ProblemError(
            409,
            "options_not_approved",
            "The CPO approves an option of the newest final build for every budget first.",
            [
                FieldError(
                    field="budgets",
                    code="option_not_approved",
                    message=f"{names.entity_name(e) or e}, {c}",
                )
                for e, c in waiting
            ],
        )
    py = plan_years.get(session, year)
    in_force = {k: r.version_no for k, r in plan_years.rules_in_force(session, year).items()}
    if py.status != "approved" or any(
        in_force.get(k) != v for k, v in the_build.rule_versions.items()
    ):
        raise ProblemError(
            409,
            "build_out_of_date",
            "The year's rules changed after the build: build the matrix again.",
        )
    _, loaded = builds.year_rules(session, year)
    design = loaded["matrix_design"]
    versions = {
        "matrix_design": in_force["matrix_design"],
        "rounding": in_force["rounding"],
        "rating_scale": in_force["rating_scale"],
    }
    upload = session.get(PayDataUpload, the_build.benchmark_upload_id)
    references = builds._references(session, upload)
    ratings = builds._ratings(session, year, "final")
    promoted = promotions.of_build(session, the_build.promotion_ids)
    budgets = builds.asr_budgets(loaded["budgets"])
    cells_of: dict[tuple[str, str], dict[str, dict[str, Any]]] = {}
    for key in keys:
        by_band: dict[str, dict[str, Any]] = {}
        for cell in builds.calculation_of(session, approved[key].matrix).output["cells"]:
            band = by_band.setdefault(cell["grade_band"], {})
            band[f"{cell['rating']}|{cell['cr_band']}"] = cell["percent"]
        cells_of[key] = by_band
    before = newest(session, year)
    number = (before.desk_no if before else 0) + 1
    desk_id = uuid.uuid4()
    directory = get_people_directory()
    pending: list[tuple[str, dict[str, Any]]] = []  # (manager, recommendation's columns)
    left_out: Counter[str] = Counter()
    for person in directory.all():
        record = directory.pay_record(person.ref)
        if record is None:
            continue
        placed = population.assess(
            year,
            person,
            record,
            ratings.get(person.ref),
            rule=loaded["asr_eligibility"],
            design=design,
            scale=loaded["rating_scale"],
            references=references,
            promotion=_promotion(promoted.get(person.ref)),
        )
        key = population.budget_key(placed, budgets)
        if not placed.in_matrix or key is None or key not in approved:
            continue  # the build lists them, with its reasons
        manager = policy.manager_of(person.ref)
        if manager is None:
            left_out["no_manager"] += 1
            continue
        given = {
            "currency": placed.currency,
            "monthly_base_minor": record.monthly_base,
            "fte": record.fte,
            "reference_minor": placed.reference_minor,
            "grade": placed.grade,
            "rating": placed.rating,
            "promotion_percent": placed.promotion_percent,
            "floor_exempt": placed.floor_exempt,
            "cells": cells_of[key].get(placed.grade_band or "", {}),
            "manager_percent": None,
        }
        calculation = engine.run(
            session,
            asr_increment.KIND,
            given,
            rule_versions={k: versions[k] for k in ("matrix_design", "rounding")},
            plan_year=year,
            mode="final",
            subject_type="asr_recommendation",
            subject_id=f"{desk_id}:{person.ref}",
            by=actor.person_ref,
        )
        out = calculation.output
        if out["recommended_percent"] is None:
            left_out[out["problem"] or "cell_blank"] += 1
            continue
        pending.append(
            (
                manager,
                {
                    "person_ref": person.ref,
                    "budget_entity_ref": key[0],
                    "currency": placed.currency,
                    "grade_band": placed.grade_band,
                    "rating": placed.rating,
                    "cr_band": out["cr_band"],
                    "elt": placed.grade == ELT_GRADE,
                    "promoted": placed.promotion_percent is not None,
                    "calculation_id": calculation.id,
                    "recommended_percent": Decimal(out["recommended_percent"]),
                    "low_percent": Decimal(out["low_percent"]),
                    "high_percent": Decimal(out["high_percent"]),
                    "cost_minor": int(out["cost_minor"]),
                    "recommended_spend_minor": int(out["recommended_spend_minor"]),
                },
            )
        )
    managers = sorted({m for m, _ in pending})
    desk = SalaryReviewDesk(
        id=desk_id,
        plan_year=year,
        desk_no=number,
        build_id=the_build.id,
        rule_versions=versions,
        people=len(pending),
        sheets=len(managers),
        left_out=dict(sorted(left_out.items())),
        opened_by=actor.person_ref,
    )
    session.add(desk)
    session.flush()
    sheets: dict[str, SalaryReviewSheet] = {}
    for manager in managers:
        entry = policy.entry(manager)
        sheets[manager] = SalaryReviewSheet(
            desk_id=desk.id, manager_person_ref=manager, unit_ref=entry.unit_ref if entry else None
        )
        session.add(sheets[manager])
    session.flush()
    for manager, columns in pending:
        session.add(
            SalaryReviewRecommendation(desk_id=desk.id, sheet_id=sheets[manager].id, **columns)
        )
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="asr_desk",
        subject_id=str(desk.id),
        detail={
            "plan_year": year,
            "desk_no": number,
            "build_no": the_build.build_no,
            "people": desk.people,
            "sheets": desk.sheets,
            "promotions": len(promoted),
        },
    )
    _tell(
        session,
        managers,
        kind="salary_sheet_waiting",
        title=f"Your {year} pay review sheet is ready",
        body="Check each of your people's recommended increase, change any within the limit "
        "with a reason, and submit the sheet while the salary-review window is open.",
        year=year,
        subject_type="asr_desk",
        subject_id=str(desk.id),
    )
    return desk


# ---- the moves -------------------------------------------------------------------------


def calculation_output(session: Session, row: Row) -> dict[str, Any]:
    found = session.get(Calculation, row.calculation_id)
    if found is None:  # the foreign key keeps it
        raise ProblemError(404, "not_found")
    return found.output


def _own_increase(rows: Iterable[Row], actor: Actor) -> bool:
    return any(r.rec.person_ref == actor.person_ref for r in rows)


def _in_force_desk(session: Session, year: int) -> SalaryReviewDesk:
    desk = newest(session, year)
    if desk is None:
        raise ProblemError(404, "not_found")
    if sign_offs(session, desk):
        raise ProblemError(
            409, "review_signed_off", "The pay review is signed off: nothing changes now."
        )
    return desk


def adjust(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    percent: Decimal,
    reason: str,
) -> Row:
    """The manager's final increase for one of their people (A-254)."""
    session = policy.session
    desk = newest(session, year)
    rec = (
        session.scalar(
            select(SalaryReviewRecommendation).where(
                SalaryReviewRecommendation.desk_id == desk.id,
                SalaryReviewRecommendation.person_ref == person_ref,
            )
        )
        if desk
        else None
    )
    sheet = session.get(SalaryReviewSheet, rec.sheet_id) if rec else None
    if desk is None or rec is None or sheet is None or sheet.manager_person_ref != actor.person_ref:
        raise ProblemError(404, "not_found")
    allowed = policy.check(
        actor, Action.EDIT, _resource(KIND_SALARY_ADJUSTMENT, subject=person_ref)
    )
    if not allowed.allowed:
        if allowed.reason == "salary_adjustment_outside_review_window":
            raise ProblemError(409, "review_window_closed", "The salary-review window is closed.")
        raise ProblemError(404, "not_found")
    _in_force_desk(session, year)
    state = state_of(policy, sheet, steps_of(session, [sheet.id]).get(sheet.id, []))
    if state.next != "manager":
        raise ProblemError(
            409, "sheet_submitted", "The sheet is submitted: it changes only if sent back."
        )
    text = _reason(reason, required=True)
    if percent != round(percent, 1) or not rec.low_percent <= percent <= rec.high_percent:
        raise ProblemError(
            422,
            "outside_limit",
            "Some answers need changing.",
            [
                FieldError(
                    field="percent",
                    code="outside_limit",
                    message=f"Between {rec.low_percent.normalize():f}% and "
                    f"{rec.high_percent.normalize():f}%, to one decimal.",
                )
            ],
        )
    base = session.get(Calculation, rec.calculation_id)
    calculation = engine.run(
        session,
        asr_increment.KIND,
        {**base.inputs, "manager_percent": percent},  # type: ignore[union-attr]
        rule_versions=base.rule_versions,  # type: ignore[union-attr]
        plan_year=year,
        mode="final",
        subject_type="asr_recommendation",
        subject_id=f"{desk.id}:{person_ref}",
        by=actor.person_ref,
    )
    if not calculation.output.get("within_limit"):  # checked above; the engine says the same
        raise ProblemError(422, "outside_limit", "Outside the limit.")
    before = rows_of(session, desk, [sheet.id])
    was = next(r for r in before if r.rec.id == rec.id).final_percent
    row = SalaryReviewAdjustment(
        recommendation_id=rec.id,
        percent=percent,
        reason=text,  # type: ignore[arg-type]
        calculation_id=calculation.id,
        spend_minor=int(calculation.output["spend_minor"]),
        adjusted_by=actor.person_ref,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="asr_recommendation",
        subject_id=str(rec.id),
        reason=text,
        detail={
            "plan_year": year,
            "person_ref": person_ref,
            "recommended_percent": str(rec.recommended_percent),
            "from_percent": str(was),
            "to_percent": str(percent),
        },
    )
    return Row(rec, row)


def submit(policy: AccessMapPolicy, actor: Actor, *, year: int, sheet_id: Any) -> SheetState:
    session = policy.session
    desk, state = _sheet(policy, year, sheet_id)
    if state.sheet.manager_person_ref != actor.person_ref:
        raise ProblemError(404, "not_found")
    _in_force_desk(session, year)
    if not release.review_window_open(session):
        raise ProblemError(409, "review_window_closed", "The salary-review window is closed.")
    if state.next != "manager":
        raise ProblemError(409, "sheet_submitted", "The sheet is submitted already.")
    return _step(policy, actor, desk, state, "submitted", None)


def approve(
    policy: AccessMapPolicy, actor: Actor, *, year: int, sheet_id: Any, reason: str | None
) -> SheetState:
    session = policy.session
    desk, state = _sheet(policy, year, sheet_id)
    _in_force_desk(session, year)
    step = _approver_step(policy, actor, state)
    if step is None:
        raise _not_yours(policy, actor, state)
    if _own_increase(rows_of(session, desk, [state.sheet.id]), actor):
        raise ProblemError(403, "forbidden", "Someone else approves a sheet holding your increase.")
    return _step(policy, actor, desk, state, step, _reason(reason, required=False))


def send_back(
    policy: AccessMapPolicy, actor: Actor, *, year: int, sheet_id: Any, reason: str
) -> SheetState:
    session = policy.session
    desk, state = _sheet(policy, year, sheet_id)
    _in_force_desk(session, year)
    text = _reason(reason, required=True)
    may = _approver_step(policy, actor, state) is not None or (
        state.next in ("rewards", "done") and may_check(policy, actor)
    )
    if not may:
        raise _not_yours(policy, actor, state)
    return _step(policy, actor, desk, state, "sent_back", text)


def _approver_step(policy: AccessMapPolicy, actor: Actor, state: SheetState) -> str | None:
    """The step the actor approves now, if the sheet waits for them."""
    if state.next == "skip_level" and is_skip_level(policy, actor, state.sheet):
        return "skip_level_approved"
    if (
        state.next == "unit"
        and actor.person_ref in state.unit_refs
        and is_unit_approver(policy, actor, state.sheet)
    ):
        return "unit_approved"
    return None


def _not_yours(policy: AccessMapPolicy, actor: Actor, state: SheetState) -> ProblemError:
    if sees_sheet(policy, actor, state):
        if state.next == "skip_level" and state.skip_ref == actor.person_ref:
            return ProblemError(409, "review_window_closed", "The salary-review window is closed.")
        return ProblemError(409, "not_waiting_for_you", "The sheet is not waiting for you.")
    return ProblemError(404, "not_found")


STEP_WORDS = {
    "submitted": "submitted",
    "skip_level_approved": "approved by the skip-level",
    "unit_approved": "approved for the unit",
    "checked": "checked by Rewards",
    "sent_back": "sent back",
}


def _step(
    policy: AccessMapPolicy,
    actor: Actor,
    desk: SalaryReviewDesk,
    state: SheetState,
    step: str,
    reason: str | None,
) -> SheetState:
    session = policy.session
    sheet = state.sheet
    row = SalaryReviewSheetStep(
        sheet_id=sheet.id, step=step, reason=reason, by_ref=actor.person_ref
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change" if step == "sent_back" else "approve",
        subject_type="asr_sheet",
        subject_id=str(sheet.id),
        reason=reason,
        detail={
            "plan_year": desk.plan_year,
            "manager_person_ref": sheet.manager_person_ref,
            "unit_ref": sheet.unit_ref,
            "step": step,
        },
    )
    after = state_of(policy, sheet, [*state.steps, row])
    year = desk.plan_year
    whose = _manager_name(sheet.manager_person_ref)
    if step == "sent_back":
        _tell(
            session,
            [sheet.manager_person_ref],
            kind="salary_sheet_sent_back",
            title=f"Your {year} pay review sheet was sent back",
            body=f"{_manager_name(actor.person_ref)} sent it back: {reason}",
            year=year,
            subject_type="asr_sheet",
            subject_id=str(sheet.id),
        )
    elif after.next in ("skip_level", "unit"):
        _tell(
            session,
            after.waiting_for,
            kind="salary_sheet_waiting",
            title=f"{whose}'s {year} pay review sheet waits for you",
            body="Approve it, or send it back to them with a reason.",
            year=year,
            subject_type="asr_sheet",
            subject_id=str(sheet.id),
        )
    elif after.next == "rewards":
        unit = [s for s in states(policy, desk) if s.sheet.unit_ref == sheet.unit_ref]
        if all(s.next == "rewards" for s in unit):
            _tell(
                session,
                policy.people_with_role(Role.REWARDS),
                kind="salary_review_ready",
                title=f"{_unit_name(sheet.unit_ref)} is ready for Rewards' check ({year})",
                body="Every pay review sheet of the unit is approved: check its budgets and "
                "ordering flags.",
                year=year,
                subject_type="asr_desk",
                subject_id=str(desk.id),
            )
    return after


def check_unit(
    policy: AccessMapPolicy, actor: Actor, *, year: int, unit_ref: str | None
) -> list[SheetState]:
    """Rewards checks a unit whose sheets are all approved (A-255)."""
    session = policy.session
    if not may_check(policy, actor):
        if may_read_all(policy, actor):
            raise ProblemError(403, "forbidden", "Rewards checks each unit.")
        raise ProblemError(404, "not_found")
    desk = _in_force_desk(session, year)
    everyone = states(policy, desk)
    mine = [s for s in everyone if s.sheet.unit_ref == unit_ref]
    if not mine:
        raise ProblemError(404, "not_found")
    waiting = [s for s in mine if s.next != "rewards"]
    if waiting:
        raise ProblemError(
            409,
            "unit_not_ready",
            f"{len(waiting)} of the unit's sheets are not approved yet.",
        )
    done = [_step(policy, actor, desk, s, "checked", None) for s in mine]
    rest = [s for s in everyone if s.sheet.unit_ref != unit_ref]
    if all(s.next == "done" for s in rest):
        signers = list(policy.people_with_role(Role.CPO))
        if has_elt(session, desk):
            signers += policy.people_with_role(Role.GROUP_CEO)
        _tell(
            session,
            signers,
            kind="salary_review_ready",
            title=f"The {year} pay review is ready to sign off",
            body="Rewards checked every unit. The CPO signs off the year; the Group CEO "
            "signs off the ELT members' increases.",
            year=year,
            subject_type="asr_desk",
            subject_id=str(desk.id),
        )
    return done


def sign_off(
    policy: AccessMapPolicy, actor: Actor, *, year: int, scope: str, reason: str | None
) -> SalaryReviewSignOff:
    """The CPO signs off the year; the Group CEO the ELT members' increases (A-255)."""
    session = policy.session
    if not may_sign_off(policy, actor, scope):
        if may_read_all(policy, actor):
            who = (
                "The CPO signs off the year."
                if scope == "year"
                else ("The Group CEO signs off the ELT members' increases.")
            )
            raise ProblemError(403, "forbidden", who)
        raise ProblemError(404, "not_found")
    desk = newest(session, year)
    if desk is None:
        raise ProblemError(404, "not_found")
    done = sign_offs(session, desk)
    if scope in done:
        raise ProblemError(409, "signed_off_already", "It is signed off already.")
    elt = has_elt(session, desk)
    if scope == "elt" and not elt:
        raise ProblemError(409, "no_elt_in_review", "No ELT member is in this review.")
    if any(s.next != "done" for s in states(policy, desk)):
        raise ProblemError(
            409, "not_every_unit_checked", "Rewards checks every unit before the sign-off."
        )
    rows = rows_of(session, desk)
    mine = [r for r in rows if (r.rec.elt if scope == "elt" else not r.rec.elt)]
    if _own_increase(mine, actor):
        raise ProblemError(403, "forbidden", "Someone else signs off your increase.")
    text = _reason(reason, required=False)
    row = SalaryReviewSignOff(desk_id=desk.id, scope=scope, reason=text, signed_by=actor.person_ref)
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="approve",
        subject_type="asr_desk",
        subject_id=str(desk.id),
        reason=text,
        detail={
            "plan_year": year,
            "desk_no": desk.desk_no,
            "scope": scope,
            "people": len(mine),
            "spend": {b.currency: b.spend_minor for b in bars(mine)},
        },
    )
    if complete(session, desk):
        _tell(
            session,
            policy.people_with_role(Role.REWARDS),
            kind="salary_review_signed_off",
            title=f"The {year} pay review is signed off",
            body="Every increase is final. Letters show from the year's pay release date.",
            year=year,
            subject_type="asr_desk",
            subject_id=str(desk.id),
        )
        from app.fairness import service as fairness
        from app.salary_review import letters

        fairness.run_on_increments(policy, actor, year, trigger="sign_off")
        letters.send(session)
    return row


def final_percents(session: Session, year: int) -> dict[str, Decimal]:
    """Each person's final increase on the desk in force (for the fairness
    test), or the one a CPO-approved correction after a pay dispute gives
    (A-288, A-293)."""
    from app.paydispute import corrections

    desk = newest(session, year)
    if desk is None:
        return {}
    found = {r.rec.person_ref: r.final_percent for r in rows_of(session, desk)}
    for ref, correction in corrections.approved_by_person(session, year).items():
        calc = session.get(Calculation, correction.calculation_id)
        if ref in found and calc is not None:
            found[ref] = Decimal(str(calc.output["final_percent"]))
    return found
