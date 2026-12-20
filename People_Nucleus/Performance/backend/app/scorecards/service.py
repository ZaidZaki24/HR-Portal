"""Scorecards: entering them and reading them (plan 2A; plain BRD sections 4,
7 and 12; docs/domain_model.md, "Scorecards").

- The Group CEO enters the JazzWorld scorecard; each unit CXO enters their
  SBU's or function's (R-04; DM-02, owner, 8 Oct 2026). No AI.
- A scorecard starts as a draft that only those who may enter it see. Once
  published, everyone section 12 allows reads it and its lines become KPI
  parents (DM-03, owner, 8 Oct 2026).
- Publishing needs at least one line and line weights totalling exactly
  100% `*`. After publishing, lines can still be added and edited, but a line
  cannot be removed while any KPI or team KPI links to it (DM-03).
- Threshold, target and stretch are optional (A-3). Results are entered and
  scored in `results.py` (plan R2-3A); a line with results cannot be removed.
- Once the Group CFO locks the results (`locks.py`, plan R2-3B), no line is
  added, edited or removed (A-130).

Every change is audited in the caller's transaction; publishing goes through
the workflow engine (SCORECARD_MACHINE), which records who and when.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import Select, exists, false, func, or_, select
from sqlalchemy.orm import Session

from app.goals.models import KpiVersion, TeamKpi
from app.platform import audit, workflow
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_SCORECARD, KIND_VEON_SCORECARD, AccessMapPolicy
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError, ProblemError
from app.platform.units import percent_text, to_fraction
from app.platform.workflow import SCORECARD_MACHINE
from app.scorecards.models import Scorecard, ScorecardActual, ScorecardLine

# Types entered on screen in release 1. The VEON Group scorecard arrives as a
# file from VEON (section 7) and is not entered here.
ENTERED_TYPES = ("JW", "SBU", "FUNCTION")
TYPE_FOR_KIND = {"sbu": "SBU", "function": "FUNCTION"}
ONE = Decimal(1)


def invalid(errors: list[FieldError]) -> ProblemError:
    code = errors[0].code if len({e.code for e in errors}) == 1 else "validation_failed"
    return ProblemError(422, code, "Some answers need changing.", errors)


def resource(unit_ref: str | None) -> Resource:
    return Resource(
        DataClass.SCORECARDS, subject_person_ref=None, unit_ref=unit_ref, kind=KIND_SCORECARD
    )


VEON_RESOURCE = Resource(
    DataClass.SCORECARDS, subject_person_ref=None, unit_ref=None, kind=KIND_VEON_SCORECARD
)


def resource_for(card: Scorecard) -> Resource:
    """The scorecard as an access resource. The VEON Group scorecard has no
    JazzWorld unit, yet is not the JazzWorld scorecard (A-168)."""
    if card.type == "VEON_HQ":
        return VEON_RESOURCE
    return resource(card.owner_unit_ref)


def may_edit(policy: AccessMapPolicy, actor: Actor, unit_ref: str | None) -> bool:
    return policy.check(actor, Action.EDIT, resource(unit_ref)).allowed


def may_edit_card(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> bool:
    """Whether the person enters this scorecard on screen. Nobody types in
    the VEON Group scorecard: Finance loads VEON's file (A-169, `veon.py`)."""
    return card.type in ENTERED_TYPES and may_edit(policy, actor, card.owner_unit_ref)


def is_locked(card: Scorecard) -> bool:
    """The Group CFO has locked the scorecard's results (plan R2-3B, A-128)."""
    return card.locked_at is not None


def refuse_if_locked(card: Scorecard) -> None:
    """A-130: after the lock neither results nor lines change; a change is a
    restatement of a line's year result."""
    if is_locked(card):
        raise ProblemError(
            409,
            "scorecard_locked",
            "This scorecard's results are locked. A change now is a restatement.",
        )


def may_read(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> bool:
    if card.status == "draft":
        return may_edit_card(policy, actor, card)
    return policy.check(actor, Action.READ, resource_for(card)).allowed


# ---- reading ------------------------------------------------------------------------


def get_visible(policy: AccessMapPolicy, actor: Actor, scorecard_id: uuid.UUID) -> Scorecard:
    """The scorecard, or 404 if it does not exist or the person may not see it."""
    card = policy.session.get(Scorecard, scorecard_id)
    if card is None or not may_read(policy, actor, card):
        raise ProblemError(404, "not_found")
    return card


def get_editable(policy: AccessMapPolicy, actor: Actor, scorecard_id: uuid.UUID) -> Scorecard:
    """The scorecard, if the person may change it: 404 if they may not see it,
    403 if they may see it but not change it."""
    card = get_visible(policy, actor, scorecard_id)
    if card.type == "VEON_HQ":
        raise ProblemError(
            403,
            "forbidden",
            "The VEON Group scorecard comes from VEON's file. Finance loads a new file instead.",
        )
    if not may_edit_card(policy, actor, card):
        raise ProblemError(
            403, "forbidden", "Only the person who enters this scorecard changes it."
        )
    return card


def _in_scope(policy: AccessMapPolicy, actor: Actor, stmt: Select) -> Select:
    """The statement narrowed in SQL to the person's scorecard scope (A-239)."""
    seen = policy.visible(actor, DataClass.SCORECARDS)
    if seen.everyone:
        return stmt
    return stmt.where(
        or_(
            Scorecard.owner_unit_ref.is_(None) if seen.jazzworld else false(),
            Scorecard.owner_unit_ref.in_(seen.unit_refs),
        )
    )


def any_visible(policy: AccessMapPolicy, actor: Actor) -> bool:
    """Whether the person may see at least one scorecard of any plan year
    (A-240: Scorecards is in the navigation only then)."""
    stmt = _in_scope(policy, actor, select(Scorecard))
    return any(may_read(policy, actor, card) for card in policy.session.scalars(stmt))


def list_visible(
    policy: AccessMapPolicy, actor: Actor, plan_year: int, type_: str | None = None
) -> list[Scorecard]:
    """Scorecards the person may see for a plan year, filtered in SQL by their
    scope (A-239: along the reporting chain); drafts only for those who enter them."""
    stmt = _in_scope(policy, actor, select(Scorecard).where(Scorecard.plan_year == plan_year))
    if type_ is not None:
        stmt = stmt.where(Scorecard.type == type_)
    cards = [card for card in policy.session.scalars(stmt) if may_read(policy, actor, card)]
    order = {"JW": 0, "SBU": 1, "FUNCTION": 2, "VEON_HQ": 3}
    directory = get_people_directory()
    return sorted(
        cards,
        key=lambda c: (
            order.get(c.type, 9),
            (directory.unit_name(c.owner_unit_ref) or c.owner_unit_ref or "")
            if c.owner_unit_ref
            else "",
        ),
    )


@dataclass(frozen=True)
class CreateOption:
    type: str
    owner_unit_ref: str | None


def create_options(policy: AccessMapPolicy, actor: Actor, plan_year: int) -> list[CreateOption]:
    """The scorecards this person may still start for the plan year."""
    options: list[CreateOption] = []
    if may_edit(policy, actor, None):
        options.append(CreateOption("JW", None))
    directory = get_people_directory()
    for unit in sorted(policy.units_led(actor), key=lambda u: directory.unit_name(u) or u):
        kind = directory.unit_kind(unit)
        if kind in TYPE_FOR_KIND:
            options.append(CreateOption(TYPE_FOR_KIND[kind], unit))
    existing = {
        (t, u)
        for t, u in policy.session.execute(
            select(Scorecard.type, Scorecard.owner_unit_ref).where(Scorecard.plan_year == plan_year)
        )
    }
    return [o for o in options if (o.type, o.owner_unit_ref) not in existing]


def weight_total(card: Scorecard) -> Decimal:
    return sum((line.weight for line in card.lines), Decimal(0))


def lines_in_use(session: Session, card: Scorecard) -> set[uuid.UUID]:
    """Lines any KPI version, team KPI or supporting unit line links to
    (DM-03; A-105), or that have results (plan R2-3A): none can be removed."""
    ids = [line.id for line in card.lines]
    if not ids:
        return set()
    from_kpis = select(KpiVersion.parent_line_id).where(KpiVersion.parent_line_id.in_(ids))
    from_team = select(TeamKpi.parent_line_id).where(TeamKpi.parent_line_id.in_(ids))
    from_lines = select(ScorecardLine.supports_line_id).where(
        ScorecardLine.supports_line_id.in_(ids)
    )
    from_results = select(ScorecardActual.line_id).where(ScorecardActual.line_id.in_(ids))
    return set(session.scalars(from_kpis.union(from_team, from_lines, from_results)))


# ---- changing -----------------------------------------------------------------------


def create(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    plan_year: int,
    type_: str,
    owner_unit_ref: str | None,
    name: str,
) -> Scorecard:
    session = policy.session
    errors: list[FieldError] = []
    if type_ not in ENTERED_TYPES:
        errors.append(
            FieldError(
                field="type",
                code="type_not_entered",
                message="This scorecard type is not entered here.",
            )
        )
    elif type_ == "JW" and owner_unit_ref is not None:
        errors.append(
            FieldError(
                field="owner_unit_ref",
                code="unit_not_allowed",
                message="The JazzWorld scorecard has no unit.",
            )
        )
    elif type_ != "JW":
        kind = get_people_directory().unit_kind(owner_unit_ref) if owner_unit_ref else None
        if owner_unit_ref is None:
            errors.append(FieldError(field="owner_unit_ref", code="missing", message="Required."))
        elif kind is None:
            errors.append(
                FieldError(field="owner_unit_ref", code="unknown_unit", message="Choose a unit.")
            )
        elif TYPE_FOR_KIND[kind] != type_:
            errors.append(
                FieldError(
                    field="type",
                    code="type_does_not_match_unit",
                    message=f"This unit is {'an SBU' if kind == 'sbu' else 'a function'}.",
                )
            )
    if errors:
        raise invalid(errors)

    card_id = uuid.uuid4()
    workflow.apply(
        session,
        policy,
        SCORECARD_MACHINE,
        subject_id=card_id,
        state=None,
        name="create",
        actor=actor,
        resource=resource(owner_unit_ref),
    )
    taken = session.scalar(
        select(
            exists().where(
                Scorecard.plan_year == plan_year,
                Scorecard.type == type_,
                Scorecard.owner_unit_ref.is_not_distinct_from(owner_unit_ref),
            )
        )
    )
    if taken:
        raise ProblemError(
            409,
            "scorecard_exists",
            "This scorecard already exists for the plan year. Open it instead.",
        )
    card = Scorecard(
        id=card_id,
        plan_year=plan_year,
        type=type_,
        owner_unit_ref=owner_unit_ref,
        name=name,
        status="draft",
        created_by=actor.person_ref,
    )
    session.add(card)
    session.flush()
    return card


def create_veon(policy: AccessMapPolicy, actor: Actor, *, plan_year: int, name: str) -> Scorecard:
    """The year's VEON Group scorecard, as a draft until its lines are in
    (plan R3-1C, `veon.py`): Finance loads it from VEON's file (A-169)."""
    session = policy.session
    card_id = uuid.uuid4()
    workflow.apply(
        session,
        policy,
        SCORECARD_MACHINE,
        subject_id=card_id,
        state=None,
        name="create",
        actor=actor,
        resource=VEON_RESOURCE,
    )
    card = Scorecard(
        id=card_id,
        plan_year=plan_year,
        type="VEON_HQ",
        owner_unit_ref=None,
        name=name,
        status="draft",
        created_by=actor.person_ref,
    )
    session.add(card)
    session.flush()
    return card


def rename(policy: AccessMapPolicy, actor: Actor, card: Scorecard, name: str) -> Scorecard:
    if name != card.name:
        audit.record(
            policy.session,
            who=audit.person(actor.person_ref),
            action="change",
            subject_type="scorecard",
            subject_id=str(card.id),
            detail={"name": {"from": card.name, "to": name}},
        )
        card.name = name
        policy.session.flush()
    return card


# The line's fields, as stored. Percent fields arrive as percentages.
LINE_FIELDS = (
    "category",
    "category_weight",
    "kpi_name",
    "unit",
    "weight",
    "target_value",
    "threshold_pct",
    "target_pct",
    "stretch_pct",
    "source_system",
    "supports_line_id",  # the JazzWorld line a unit line supports (A-105)
    "better",  # higher or lower is better (A-69)
    "year_counted",  # the sum or the average of the months (A-139)
)
PERCENT_FIELDS = {
    "category_weight": "category_weight_percent",
    "weight": "weight_percent",
    "threshold_pct": "threshold_percent",
    "target_pct": "target_percent",
    "stretch_pct": "stretch_percent",
}


def stored_values(api: dict[str, object]) -> dict[str, object]:
    """API names and percentages -> column names and fractions."""
    out: dict[str, object] = {}
    for column in LINE_FIELDS:
        api_name = PERCENT_FIELDS.get(column, column)
        if api_name in api:
            value = api[api_name]
            out[column] = (
                to_fraction(value) if column in PERCENT_FIELDS and value is not None else value
            )  # type: ignore[arg-type]
    return out


def check_line(values: dict[str, object]) -> None:
    """Rules across a line's fields: threshold <= target <= stretch (section 7:
    90%, 100%, 115%) when they are given."""
    errors: list[FieldError] = []
    threshold, target, stretch = (
        values.get(k) for k in ("threshold_pct", "target_pct", "stretch_pct")
    )
    if threshold is not None and target is not None and threshold > target:  # type: ignore[operator]
        errors.append(
            FieldError(
                field="threshold_percent",
                code="threshold_above_target",
                message="Threshold must not be above target.",
            )
        )
    floor = target if target is not None else threshold
    if stretch is not None and floor is not None and stretch < floor:  # type: ignore[operator]
        errors.append(
            FieldError(
                field="stretch_percent",
                code="stretch_below_target",
                message="Stretch must not be below target.",
            )
        )
    if errors:
        raise invalid(errors)


# Scorecards whose lines name the JazzWorld line they support (A-105).
SUPPORTING_TYPES = ("SBU", "FUNCTION")


def check_supports(session: Session, card: Scorecard, values: dict[str, object]) -> None:
    """A unit or function line may name one line of the same year's published
    JazzWorld scorecard as the one it supports (A-105)."""
    target_id = values.get("supports_line_id")
    if target_id is None:
        return
    target = session.get(ScorecardLine, target_id)
    top = session.get(Scorecard, target.scorecard_id) if target else None
    if card.type not in SUPPORTING_TYPES:
        message = "Only a unit or function scorecard line supports a JazzWorld line."
    elif (
        top is None
        or top.type != "JW"
        or top.status != "published"
        or top.plan_year != card.plan_year
    ):
        message = "Choose a line of this year's published JazzWorld scorecard."
    else:
        return
    raise invalid(
        [FieldError(field="supports_line_id", code="supports_not_available", message=message)]
    )


def _line_detail(line: ScorecardLine) -> dict[str, object]:
    return {column: getattr(line, column) for column in LINE_FIELDS}


def add_line(
    policy: AccessMapPolicy, actor: Actor, card: Scorecard, api: dict[str, object]
) -> ScorecardLine:
    session = policy.session
    refuse_if_locked(card)
    values = stored_values(api)
    check_line(values)
    check_supports(session, card, values)
    position = (
        session.scalar(
            select(func.max(ScorecardLine.position)).where(ScorecardLine.scorecard_id == card.id)
        )
        or 0
    ) + 1
    line = ScorecardLine(
        scorecard_id=card.id, position=position, created_by=actor.person_ref, **values
    )
    session.add(line)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="scorecard_line",
        subject_id=str(line.id),
        detail={"scorecard_id": str(card.id), **_line_detail(line)},
    )
    session.refresh(card)
    return line


def get_line(card: Scorecard, line_id: uuid.UUID) -> ScorecardLine:
    for line in card.lines:
        if line.id == line_id:
            return line
    raise ProblemError(404, "not_found")


def edit_line(
    policy: AccessMapPolicy,
    actor: Actor,
    card: Scorecard,
    line: ScorecardLine,
    api: dict[str, object],
) -> ScorecardLine:
    session = policy.session
    refuse_if_locked(card)
    changes = stored_values(api)
    if changes.get("better", "") is None:
        del changes["better"]  # never empty: higher or lower (A-69)
    if changes.get("year_counted", "") is None:
        del changes["year_counted"]  # never empty: sum or average (A-139)
    merged = {**_line_detail(line), **changes}
    check_line(merged)
    check_supports(session, card, changes)
    if merged.get("kpi_name") in (None, "") or merged.get("weight") is None:
        raise invalid(
            [
                FieldError(
                    field="kpi_name" if not merged.get("kpi_name") else "weight_percent",
                    code="missing",
                    message="Required.",
                )
            ]
        )
    diff = {
        k: {"from": getattr(line, k), "to": v} for k, v in changes.items() if getattr(line, k) != v
    }
    if diff:
        for column, value in changes.items():
            setattr(line, column, value)
        session.flush()
        audit.record(
            session,
            who=audit.person(actor.person_ref),
            action="change",
            subject_type="scorecard_line",
            subject_id=str(line.id),
            detail={"scorecard_id": str(card.id), **diff},
        )
    return line


def delete_line(
    policy: AccessMapPolicy, actor: Actor, card: Scorecard, line: ScorecardLine
) -> None:
    session = policy.session
    refuse_if_locked(card)
    if line.id in lines_in_use(session, card):
        raise ProblemError(
            409,
            "line_in_use",
            "KPIs link to this line, so it can't be removed. Change it instead.",
        )
    detail = {"scorecard_id": str(card.id), "removed": _line_detail(line)}
    session.delete(line)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="scorecard_line",
        subject_id=str(line.id),
        detail=detail,
    )
    session.refresh(card)


def publish(policy: AccessMapPolicy, actor: Actor, card: Scorecard) -> Scorecard:
    session = policy.session
    if card.status == "draft":
        if not card.lines:
            raise ProblemError(422, "no_lines", "Add at least one line before publishing.")
        total = weight_total(card)
        if total != ONE:
            raise ProblemError(
                422,
                "weights_not_100",
                f"Line weights total {percent_text(total)}; they must total 100% to publish.",
            )
    card.status = workflow.apply(
        session,
        policy,
        SCORECARD_MACHINE,
        subject_id=card.id,
        state=card.status,
        name="publish",
        actor=actor,
        resource=resource_for(card),
    )
    card.published_by = actor.person_ref
    card.published_at = datetime.now(UTC)
    session.flush()
    return card
