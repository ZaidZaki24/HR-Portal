"""Building the merit matrix and approving one option (plan R3-4A; plain BRD
section 10; Developer BRD 6.8, ASR-03, ASR-04 *; owner's answers A-233 and
A-241 to A-245).

Rewards builds a plan year's matrices:

- final: only once the pay gate opens (plan year approved, every published
  scorecard locked, ratings locked; A-160), on the locked ratings and the
  year's own budgets and grade-band split;
- what-if: at any time, on the ratings as they stand, optionally with a
  budget given as a percentage of pay and another split (ASR-04 *); never
  approved (A-241).

A build assesses everyone with a pay record (`population`), places each
person in the matrix of the salary-review budget their increase comes from
(their entity's in their currency, else the group's, A-242), and makes each
matrix in up to three options, A, B and C, from Rewards' weights or the
defaults below; each option is an engine calculation (`merit_matrix`) with
its inputs, rule versions and steps, so it replays (A-163). Nothing personal
is kept outside the calculation: the build keeps counts.

The CPO approves one option for each budget, only of the newest final build,
only while the year's rules are the ones it was built on, and only when it
spends its budget within 0.1% (A-244). The newest approval for a budget is in
force; R3-4B applies it person by person.

Who reads (A-244): Rewards, the CPO, the Group CEO and the People Committee
every build and option, cells and counts and cost per cell, never a name;
Finance the approved matrices' totals only. Anyone else: 404.
"""

import uuid
from collections import Counter
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.pay import release
from app.paydata import service as paydata
from app.platform import audit, notifications
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import (
    KIND_SALARY_MATRIX,
    KIND_SALARY_MATRIX_TOTALS,
    AccessMapPolicy,
)
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError, ProblemError
from app.ratings import cycle
from app.reward import canonical, engine, gate, plan_years, rules
from app.reward.calculators import merit_matrix
from app.reward.models import Calculation
from app.salary_review import population, promotions
from app.salary_review.models import (
    BUILD_MODES,
    OPTIONS,
    SalaryReviewApproval,
    SalaryReviewBuild,
    SalaryReviewMatrix,
)

KINDS = ("rating_scale", "matrix_design", "budgets", "asr_eligibility")
HUNDRED = Decimal(100)

# A-241's default weights. B spreads the ratings wider, C flattens the
# compa-ratio bands; Rewards tunes any of them before a build.
RATING_WEIGHTS = {
    "A": {"EE": "1.5", "ME": "1", "NI": "0.4"},
    "B": {"EE": "1.7", "ME": "1", "NI": "0.3"},
    "C": {"EE": "1.5", "ME": "1", "NI": "0.4"},
}
CR_WEIGHTS = {"A": ("1.4", "0.6"), "B": ("1.4", "0.6"), "C": ("1.25", "0.8")}
FIVE_BANDS = {
    "A": ("1.4", "1.2", "1", "0.8", "0.6"),
    "B": ("1.4", "1.2", "1", "0.8", "0.6"),
    "C": ("1.25", "1.1", "1", "0.9", "0.8"),
}
PROBLEM_WORDS = {
    "weights_missing": "Give a weight for every rating and every compa-ratio band.",
    "weights_not_positive": "Every weight is above 0.",
    "rating_weights_out_of_order": "A higher rating's weight is at least a lower one's.",
    "cr_weights_out_of_order": "A lower compa-ratio band's weight is at least a higher one's.",
    "band_split_invalid": "The split names every grade band once and adds up to 100%.",
    "zero_cell_unknown": "A 'no increase' cell names a band or rating the matrix does not have.",
    "zero_cells_break_order": (
        "A 'no increase' cell sits above one that is not: mark the lower ratings in its "
        "column and the higher compa-ratios in its row too."
    ),
}


# ---- access -------------------------------------------------------------------------


def _resource(kind: str = KIND_SALARY_MATRIX) -> Resource:
    return Resource(DataClass.PAY, subject_person_ref=None, unit_ref=None, kind=kind)


def may_read(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, _resource()).allowed


def may_read_totals(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.READ, _resource(KIND_SALARY_MATRIX_TOTALS)).allowed


def may_build(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, _resource()).allowed


def may_approve(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.APPROVE, _resource()).allowed


def refuse(policy: AccessMapPolicy, actor: Actor, message: str) -> ProblemError:
    """403 for someone who reads the matrices; 404 for anyone else."""
    if may_read(policy, actor) or may_read_totals(policy, actor):
        return ProblemError(403, "forbidden", message)
    return ProblemError(404, "not_found")


# ---- the year's rules -----------------------------------------------------------------


def year_rules(session: Session, year: int) -> tuple[dict[str, int], dict[str, Any]]:
    """The versions in force of the kinds a build reads, and the rules; 409
    when one is missing or still lacks an answer the year must give."""
    if plan_years.find(session, year) is None:
        raise ProblemError(404, "not_found")
    in_force = plan_years.rules_in_force(session, year)
    errors = [
        FieldError(field=k, code="rule_missing", message=plan_years.KIND_LABELS[k])
        for k in KINDS
        if k not in in_force
    ]
    if not errors:
        for kind in ("matrix_design", "asr_eligibility"):
            errors += [
                FieldError(
                    field=kind,
                    code=e.code,
                    message=f"{plan_years.KIND_LABELS[kind]}: {e.message}",
                )
                for e in rules.missing(kind, in_force[kind].content)
            ]
    if errors:
        raise ProblemError(
            409,
            "salary_review_rules_missing",
            "The plan year does not have every salary-review rule yet.",
            errors,
        )
    versions = {k: in_force[k].version_no for k in KINDS}
    loaded = {k: rules.SCHEMAS[k].model_validate(in_force[k].content) for k in KINDS}
    return versions, loaded


def asr_budgets(budgets: rules.Budgets) -> dict[tuple[str, str], int]:
    return {(r.entity_ref, r.currency): r.amount_minor for r in budgets.rows if r.type == "ASR"}


def review_ratings(scale: rules.RatingScale) -> list[str]:
    """The ratings that take part in the review, highest first (U does not)."""
    return [r.code for r in sorted(scale.rows, key=lambda r: r.order) if r.asr_eligible]


# ---- options --------------------------------------------------------------------------


def _spread(top: str, bottom: str, n: int) -> list[str]:
    if n == 1:
        return ["1"]
    high, low = Decimal(top), Decimal(bottom)
    return [str(canonical.plain(high - (high - low) * i / (n - 1))) for i in range(n)]


def default_options(ratings: list[str], cr_bands: list[str]) -> list[dict[str, Any]]:
    """A-241's three options, for the year's ratings and compa-ratio bands."""
    found = []
    for option in OPTIONS:
        crs = (
            list(FIVE_BANDS[option])
            if len(cr_bands) == 5
            else _spread(*CR_WEIGHTS[option], len(cr_bands))
        )
        found.append(
            {
                "option": option,
                "rating_weights": {r: RATING_WEIGHTS[option][r] for r in ratings},
                "cr_weights": dict(zip(cr_bands, crs, strict=True)),
            }
        )
    return found


@dataclass(frozen=True)
class Settings:
    mode: str
    options: list[dict[str, Any]]
    zero_cells: list[dict[str, str]]
    budget_percent: Decimal | None = None  # what-if only
    band_split: list[dict[str, Any]] | None = None  # what-if only


def _check(settings: Settings, design: rules.MatrixDesign, ratings: list[str]) -> None:
    errors: list[FieldError] = []
    if settings.mode not in BUILD_MODES:
        errors.append(
            FieldError(field="mode", code="mode_unknown", message="Choose final or what-if.")
        )
    if settings.mode == "final":
        for name in ("budget_percent", "band_split"):
            if getattr(settings, name) is not None:
                errors.append(
                    FieldError(
                        field=name,
                        code="what_if_only",
                        message="A final build uses the year's own budgets and split.",
                    )
                )
    letters = [o["option"] for o in settings.options]
    if not 1 <= len(letters) <= 3 or len(set(letters)) != len(letters):
        errors.append(
            FieldError(
                field="options", code="options_invalid", message="Give one to three options."
            )
        )
    if errors:
        raise ProblemError(
            422, "salary_review_build_invalid", "Some answers need changing.", errors
        )
    split = settings.band_split or [
        {"grade_band": s.grade_band, "share_percent": s.share_percent}
        for s in design.band_budget_split
    ]
    for i, option in enumerate(settings.options):
        probe = {
            "ratings": ratings,
            "cr_bands": [b.code for b in design.cr_bands],
            "grade_bands": [b.code for b in design.grade_bands],
            "rating_weights": option["rating_weights"],
            "cr_weights": option["cr_weights"],
            "band_split": canonical.plain(split),
            "zero_cells": settings.zero_cells,
        }
        for code in merit_matrix.problems(canonical.plain(probe)):
            field = (
                "band_split"
                if code == "band_split_invalid"
                else "zero_cells"
                if code.startswith("zero")
                else f"options.{i}"
            )
            errors.append(FieldError(field=field, code=code, message=PROBLEM_WORDS[code]))
    if errors:
        unique = list({(e.field, e.code): e for e in errors}.values())
        raise ProblemError(
            422, "salary_review_build_invalid", "Some answers need changing.", unique
        )


# ---- building -------------------------------------------------------------------------


def _ratings(session: Session, year: int, mode: str) -> dict[str, str | None]:
    """Each person's rating: the locked one for a final build; none for
    someone the HRBP left out of the year's ratings (A-193)."""
    found: dict[str, str | None] = {}
    for ref, state in cycle.states(session, year).items():
        current = state.current
        locked = state.rating is not None and state.rating.status in ("locked", "acknowledged")
        usable = current is not None and not state.excluded and (locked or mode == "what_if")
        found[ref] = current.code if usable else None  # type: ignore[union-attr]
    return found


def _references(session: Session, upload: Any) -> dict[tuple[str, str], population.Reference]:
    return {
        (r.job_code, r.job_grade): population.Reference(r.currency, r.p50, r.range_mid)
        for r in paydata.rates(session, upload)
    }


def _promotion(row: Any) -> tuple[str, Decimal] | None:
    if row is None:
        return None
    return row.new_grade, Decimal(row.increase_percent)


def newest_final(session: Session, year: int) -> SalaryReviewBuild | None:
    return session.scalar(
        select(SalaryReviewBuild)
        .where(SalaryReviewBuild.plan_year == year, SalaryReviewBuild.mode == "final")
        .order_by(SalaryReviewBuild.build_no.desc())
        .limit(1)
    )


def build(
    policy: AccessMapPolicy, actor: Actor, *, year: int, settings: Settings
) -> SalaryReviewBuild:
    session = policy.session
    if not may_build(policy, actor):
        raise refuse(policy, actor, "Rewards builds the merit matrix.")
    versions, loaded = year_rules(session, year)
    design: rules.MatrixDesign = loaded["matrix_design"]
    eligibility: rules.AsrEligibility = loaded["asr_eligibility"]
    scale: rules.RatingScale = loaded["rating_scale"]
    ratings_in = review_ratings(scale)
    if not settings.options:
        settings = Settings(
            settings.mode,
            default_options(ratings_in, [b.code for b in design.cr_bands]),
            settings.zero_cells,
            settings.budget_percent,
            settings.band_split,
        )
    _check(settings, design, ratings_in)
    if settings.mode == "final":
        found = gate.check(session, year)
        if not found.ready:
            raise ProblemError(
                409,
                "pay_gate_closed",
                "Nothing about pay is calculated until ratings and scorecard results are locked.",
                [FieldError(field=c.name, code=c.reason, message=c.message) for c in found.closed],
            )
    upload = paydata.benchmark_in_force(session)
    if upload is None:
        raise ProblemError(409, "no_benchmark", "No market benchmark is in force.")
    if paydata.too_old(upload.survey_date, release.today(), design.benchmark_max_age_months):  # type: ignore[arg-type]
        raise ProblemError(
            409,
            "benchmark_too_old",
            f"The market benchmark in force is older than {design.benchmark_max_age_months} "
            "months: load and approve a newer one first.",
        )
    budgets = asr_budgets(loaded["budgets"])
    references = _references(session, upload)
    ratings = _ratings(session, year, settings.mode)
    promoted = promotions.in_force(session, year)  # A-257
    directory = get_people_directory()
    placed_by_key: dict[tuple[str, str], list[population.Placed]] = {}
    left_out: Counter[str] = Counter()
    people = 0
    for person in directory.all():
        record = directory.pay_record(person.ref)
        if record is None:
            continue
        people += 1
        placed = population.assess(
            year,
            person,
            record,
            ratings.get(person.ref),
            rule=eligibility,
            design=design,
            scale=scale,
            references=references,
            promotion=_promotion(promoted.get(person.ref)),
        )
        key = population.budget_key(placed, budgets)
        if key is None:
            placed.reasons.append("no_budget")
        if placed.in_matrix and key is not None:
            placed_by_key.setdefault(key, []).append(placed)
        else:
            left_out.update(placed.reasons)
    split = settings.band_split or [
        {"grade_band": s.grade_band, "share_percent": s.share_percent}
        for s in design.band_budget_split
    ]
    number = (
        session.scalar(
            select(func.max(SalaryReviewBuild.build_no)).where(SalaryReviewBuild.plan_year == year)
        )
        or 0
    ) + 1
    stored_settings = canonical.plain(
        {
            "options": settings.options,
            "zero_cells": settings.zero_cells,
            "budget_percent": settings.budget_percent,
            "band_split": settings.band_split,
        }
    )
    the_build = SalaryReviewBuild(
        plan_year=year,
        build_no=number,
        mode=settings.mode,
        settings=stored_settings,
        rule_versions=versions,
        benchmark_upload_id=upload.id,
        people=people,
        in_matrix=sum(len(v) for v in placed_by_key.values()),
        left_out=dict(sorted(left_out.items())),
        built_by=actor.person_ref,
        promotion_ids=sorted(str(p.id) for p in promoted.values()),
    )
    session.add(the_build)
    session.flush()
    for key in sorted(budgets):
        entity_ref, currency = key
        mine = sorted(placed_by_key.get(key, []), key=lambda p: p.person_ref)
        rows = [
            {
                "grade_band": p.grade_band,
                "rating": p.rating,
                "cr_band": p.cr_band,
                "cost_minor": p.cost_minor,
                "floor_percent": p.floor_percent,
            }
            for p in mine
        ]
        if settings.budget_percent is not None:
            cost = sum((p.cost_minor for p in mine if p.cost_minor is not None), Decimal(0))
            amount = int(
                (cost * settings.budget_percent / HUNDRED).quantize(
                    Decimal(1), rounding=ROUND_HALF_UP
                )
            )
        else:
            amount = budgets[key]
        for option in settings.options:
            matrix_id = uuid.uuid4()
            given = {
                "currency": currency,
                "budget_minor": amount,
                "band_split": split,
                "grade_bands": [b.code for b in design.grade_bands],
                "ratings": ratings_in,
                "cr_bands": [b.code for b in design.cr_bands],
                "rating_weights": option["rating_weights"],
                "cr_weights": option["cr_weights"],
                "zero_cells": settings.zero_cells,
                "people": rows,
            }
            calculation = engine.run(
                session,
                merit_matrix.KIND,
                given,
                rule_versions=versions,
                plan_year=year,
                mode=settings.mode,
                subject_type="asr_matrix",
                subject_id=str(matrix_id),
                by=actor.person_ref,
            )
            output = calculation.output
            session.add(
                SalaryReviewMatrix(
                    id=matrix_id,
                    build_id=the_build.id,
                    entity_ref=entity_ref,
                    currency=currency,
                    option=option["option"],
                    calculation_id=calculation.id,
                    budget_minor=output["budget_minor"],
                    spend_minor=output["spend_minor"],
                    people=output["people"],
                    lifted_by_floor=output["lifted_by_floor"],
                    within_tolerance=bool(output["within_tolerance"]),
                    problems=list(output["problems"]),
                )
            )
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="asr_build",
        subject_id=str(the_build.id),
        detail={
            "plan_year": year,
            "build_no": number,
            "mode": settings.mode,
            "people": the_build.people,
            "in_matrix": the_build.in_matrix,
            "budgets": len(budgets),
            "options": [o["option"] for o in settings.options],
            "promotions": len(promoted),
        },
    )
    if settings.mode == "final":
        for ref in policy.people_with_role(Role.CPO):
            if ref == actor.person_ref:
                continue
            notifications.notify(
                session,
                recipient=ref,
                kind="salary_review_options_ready",
                title=f"Merit matrix options for {year}",
                body=f"Rewards built the {year} merit matrix options. Approve one for each budget.",
                link_path=f"/pay?tab=salary-review&year={year}",
                subject_type="asr_build",
                subject_id=str(the_build.id),
            )
    return the_build


# ---- approving ------------------------------------------------------------------------


def approve(
    policy: AccessMapPolicy, actor: Actor, *, year: int, matrix_id: uuid.UUID, reason: str | None
) -> SalaryReviewApproval:
    session = policy.session
    if not may_approve(policy, actor):
        raise refuse(policy, actor, "The CPO approves the merit matrix.")
    matrix = session.get(SalaryReviewMatrix, matrix_id)
    the_build = session.get(SalaryReviewBuild, matrix.build_id) if matrix else None
    if matrix is None or the_build is None or the_build.plan_year != year:
        raise ProblemError(404, "not_found")
    if the_build.mode != "final":
        raise ProblemError(409, "what_if_not_approved", "A what-if build is never approved.")
    newest = newest_final(session, year)
    if newest is None or newest.id != the_build.id:
        raise ProblemError(
            409, "build_superseded", "A newer final build exists: approve one of its options."
        )
    py = plan_years.get(session, year)
    in_force = {k: r.version_no for k, r in plan_years.rules_in_force(session, year).items()}
    if py.status != "approved" or any(
        in_force.get(k) != v for k, v in the_build.rule_versions.items()
    ):
        raise ProblemError(
            409,
            "build_out_of_date",
            "The year's rules changed after this build: build the matrix again.",
        )
    checks = calculation_of(session, matrix).output["checks"]
    if (
        not matrix.within_tolerance
        or matrix.problems
        or not checks["rating_order"]
        or not checks["cr_order"]
    ):
        raise ProblemError(
            409,
            "matrix_off_budget",
            "This option does not spend its budget within 0.1%, or breaks the matrix's "
            "order: see its problems.",
        )
    row = SalaryReviewApproval(
        plan_year=year,
        entity_ref=matrix.entity_ref,
        currency=matrix.currency,
        matrix_id=matrix.id,
        reason=reason,
        approved_by=actor.person_ref,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="approve",
        subject_type="asr_matrix",
        subject_id=str(matrix.id),
        reason=reason,
        detail={
            "plan_year": year,
            "build_no": the_build.build_no,
            "entity_ref": matrix.entity_ref,
            "currency": matrix.currency,
            "option": matrix.option,
            "budget_minor": matrix.budget_minor,
            "spend_minor": matrix.spend_minor,
        },
    )
    name = get_people_directory().entity_name(matrix.entity_ref) or matrix.entity_ref
    for ref in policy.people_with_role(Role.REWARDS):
        notifications.notify(
            session,
            recipient=ref,
            kind="salary_review_matrix_approved",
            title=f"Merit matrix approved for {year}",
            body=f"The CPO approved option {matrix.option} for {name}, {matrix.currency}.",
            link_path=f"/pay?tab=salary-review&year={year}",
            subject_type="asr_matrix",
            subject_id=str(matrix.id),
        )
    return row


# ---- reading --------------------------------------------------------------------------


def builds_of(session: Session, year: int) -> list[SalaryReviewBuild]:
    return list(
        session.scalars(
            select(SalaryReviewBuild)
            .where(SalaryReviewBuild.plan_year == year)
            .order_by(SalaryReviewBuild.build_no.desc())
        )
    )


def matrices_of(session: Session, the_build: SalaryReviewBuild) -> list[SalaryReviewMatrix]:
    return list(
        session.scalars(
            select(SalaryReviewMatrix)
            .where(SalaryReviewMatrix.build_id == the_build.id)
            .order_by(
                SalaryReviewMatrix.entity_ref,
                SalaryReviewMatrix.currency,
                SalaryReviewMatrix.option,
            )
        )
    )


@dataclass(frozen=True)
class Approved:
    approval: SalaryReviewApproval
    matrix: SalaryReviewMatrix
    build: SalaryReviewBuild


def approved(session: Session, year: int) -> list[Approved]:
    """The approval in force for each budget: the newest."""
    rows = session.execute(
        select(SalaryReviewApproval, SalaryReviewMatrix, SalaryReviewBuild)
        .join(SalaryReviewMatrix, SalaryReviewMatrix.id == SalaryReviewApproval.matrix_id)
        .join(SalaryReviewBuild, SalaryReviewBuild.id == SalaryReviewMatrix.build_id)
        .where(SalaryReviewApproval.plan_year == year)
        .order_by(SalaryReviewApproval.approved_at.desc(), SalaryReviewApproval.id)
    ).all()
    found: dict[tuple[str, str], Approved] = {}
    for approval, matrix, the_build in rows:
        found.setdefault(
            (approval.entity_ref, approval.currency), Approved(approval, matrix, the_build)
        )
    return [found[k] for k in sorted(found)]


def read_year(policy: AccessMapPolicy, actor: Actor, year: int) -> bool:
    """Whether the actor sees everything (True) or the approved totals only
    (False); 404 for anyone else, and for a year that is not set up."""
    if plan_years.find(policy.session, year) is None:
        raise ProblemError(404, "not_found")
    if may_read(policy, actor):
        return True
    if may_read_totals(policy, actor):
        return False
    raise ProblemError(404, "not_found")


def get_build(
    policy: AccessMapPolicy, actor: Actor, year: int, build_id: uuid.UUID
) -> SalaryReviewBuild:
    if not may_read(policy, actor):
        raise ProblemError(404, "not_found")
    found = policy.session.get(SalaryReviewBuild, build_id)
    if found is None or found.plan_year != year:
        raise ProblemError(404, "not_found")
    return found


def calculation_of(session: Session, matrix: SalaryReviewMatrix) -> Calculation:
    found = session.get(Calculation, matrix.calculation_id)
    if found is None:  # the foreign key keeps it
        raise ProblemError(404, "not_found")
    return found
