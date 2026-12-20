"""The VEON Group scorecard (plan R3-1C; plain BRD sections 7 and 9: "the
VEON Group scorecard that the CFO is partly measured on"; INT-08 *).

It arrives from VEON as a file (X-09 open). Finance loads a checked Excel
file that makes the plan year's `VEON_HQ` scorecard, published at once, with
its lines and, where given, each line's full-year result (A-169). The results
are ordinary scorecard results: they wait for a second Finance person, count,
score with the same slider, and are locked and restated as any others (plans
R2-3A and R2-3B). Nobody types the scorecard in on screen, nobody's goals link
to it, and only the roles that see every scorecard and the Group CFO read it
(A-168).

A second file for the same year replaces the lines while the scorecard has
no results; after that it is refused, and further numbers come through the
results template or are typed in by Finance.
"""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from sqlalchemy import exists, select

from app.platform import audit, xlsx
from app.platform.access import Action, Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.problems import FieldError, ProblemError
from app.platform.units import percent_text, to_fraction
from app.scorecards import results, service
from app.scorecards.models import Scorecard, ScorecardActual, ScorecardLine

SHEET = "VEON Group scorecard"
COLUMNS = (
    "Line",
    "Category",
    "Measure",
    "Unit",
    "Weight %",
    "Better when",
    "Target value",
    "Threshold %",
    "Target %",
    "Stretch %",
    "Year result",
)
FIELDS = (
    "position",
    "category",
    "kpi_name",
    "unit",
    "weight_percent",
    "better",
    "target_value",
    "threshold_percent",
    "target_percent",
    "stretch_percent",
    "year_result",
)
BETTER = ("higher", "lower")
NAME_MAX, CATEGORY_MAX, UNIT_MAX = 200, 100, 50
HUNDRED = Decimal(100)


def name_for(plan_year: int) -> str:
    return f"VEON Group {plan_year}"


def find(policy: AccessMapPolicy, plan_year: int) -> Scorecard | None:
    return policy.session.scalar(
        select(Scorecard).where(Scorecard.plan_year == plan_year, Scorecard.type == "VEON_HQ")
    )


def may_load(policy: AccessMapPolicy, actor: Actor) -> bool:
    return policy.check(actor, Action.CREATE, service.VEON_RESOURCE).allowed


def has_results(policy: AccessMapPolicy, card: Scorecard) -> bool:
    return bool(
        policy.session.scalar(
            select(
                exists()
                .where(ScorecardActual.line_id == ScorecardLine.id)
                .where(ScorecardLine.scorecard_id == card.id)
            )
        )
    )


def template(plan_year: int) -> bytes:
    book, sheet = xlsx.new_sheet(SHEET, COLUMNS, (6, 22, 40, 10, 10, 12, 14, 12, 10, 10, 14))
    xlsx.offer_choices(sheet, "F", BETTER, xlsx.MAX_ROWS + 1)
    xlsx.add_notes(
        book,
        (
            f"The VEON Group scorecard for plan year {plan_year}, as VEON sent it.",
            "One row per measure, numbered from 1. Weights (%) total 100.",
            "Better when: 'higher' or 'lower' (empty means higher).",
            "Target value in the measure's unit; threshold, target and stretch as % of target "
            "(for example 90, 100, 115). They are needed for the line to be scored.",
            "Year result: the full-year result, if VEON has sent it. It counts once a second "
            "Finance person approves it.",
            "A new file replaces the lines until the scorecard has results.",
        ),
    )
    return xlsx.save(book)


@dataclass(frozen=True)
class Row:
    line: dict[str, object]  # the line in the scorecard API's names
    year_result: Decimal | None


@dataclass(frozen=True)
class Checked:
    sha256: str
    rows: list[Row]


def _percent(value: object, upper: Decimal) -> Decimal | None:
    found = xlsx.number(value, places=4)
    if found is None or found < 0 or found > upper:
        return None
    return found


def read(data: bytes) -> Checked:
    def error(row: int, column: int, code: str, message: str) -> FieldError:
        return xlsx.row_error(row, FIELDS[column], COLUMNS[column], code, message)

    found: list[Row] = []
    positions: dict[int, int] = {}
    errors: list[FieldError] = []
    for number, cells in xlsx.rows_of(data, SHEET, COLUMNS):
        if xlsx.blank(cells):
            continue
        if len(found) + len(errors) >= xlsx.MAX_ROWS:
            raise xlsx.too_many_rows()
        row_errors: list[FieldError] = []
        position = xlsx.whole(cells[0])
        if position is None or position < 1:
            row_errors.append(error(number, 0, "invalid_number", "a whole number from 1."))
        elif position in positions:
            row_errors.append(
                error(number, 0, "duplicate_row", f"the same line as row {positions[position]}.")
            )
        category, name, unit = xlsx.text(cells[1]), xlsx.text(cells[2]), xlsx.text(cells[3])
        for column, value, limit in ((1, category, CATEGORY_MAX), (3, unit, UNIT_MAX)):
            if len(value) > limit:
                row_errors.append(error(number, column, "too_long", f"at most {limit} characters."))
        if not name:
            row_errors.append(error(number, 2, "missing", "required."))
        elif len(name) > NAME_MAX:
            row_errors.append(error(number, 2, "too_long", f"at most {NAME_MAX} characters."))
        weight = _percent(cells[4], HUNDRED)
        if weight is None or weight == 0:
            row_errors.append(
                error(number, 4, "invalid_number", "a percentage above 0, up to 100.")
            )
        better = xlsx.text(cells[5]).lower() or "higher"
        if better not in BETTER:
            row_errors.append(error(number, 5, "invalid_choice", "'higher' or 'lower'."))
        optional: list[Decimal | None] = []
        for column in (6, 7, 8, 9, 10):
            if xlsx.text(cells[column]) == "":
                optional.append(None)
                continue
            value = (
                xlsx.number(cells[column])
                if column in (6, 10)
                else _percent(cells[column], Decimal(1000))
            )
            if value is None:
                row_errors.append(
                    error(
                        number,
                        column,
                        "invalid_number",
                        "enter a number." if column in (6, 10) else "a percentage from 0 to 1000.",
                    )
                )
            optional.append(value)
        target_value, threshold, target, stretch, year_result = optional
        if threshold is not None and target is not None and threshold > target:
            row_errors.append(
                error(number, 7, "out_of_order", "threshold must not be above target.")
            )
        floor = target if target is not None else threshold
        if stretch is not None and floor is not None and stretch < floor:
            row_errors.append(error(number, 9, "out_of_order", "stretch must not be below target."))
        if row_errors:
            errors += row_errors
            continue
        positions[position] = number  # type: ignore[index]
        found.append(
            Row(
                line={
                    "position": position,
                    "category": category or None,
                    "kpi_name": name,
                    "unit": unit or None,
                    "weight_percent": weight,
                    "better": better,
                    "target_value": target_value,
                    "threshold_percent": threshold,
                    "target_percent": target,
                    "stretch_percent": stretch,
                },
                year_result=year_result,
            )
        )
    if errors:
        raise xlsx.refused(errors)
    if not found:
        raise xlsx.empty()
    weights = [to_fraction(r.line["weight_percent"]) for r in found]  # type: ignore[arg-type]
    total = sum(weights, Decimal(0))
    if total != 1:
        raise ProblemError(
            422,
            "weights_not_100",
            f"Line weights total {percent_text(total)}; they must total 100%.",
            [
                FieldError(
                    field="file",
                    code="weights_not_100",
                    message=f"Line weights total {percent_text(total)}; they must total 100%.",
                )
            ],
        )
    found.sort(key=lambda r: r.line["position"])  # type: ignore[arg-type, return-value]
    return Checked(sha256=xlsx.sha256(data), rows=found)


@dataclass(frozen=True)
class Loaded:
    card: Scorecard
    results: list[ScorecardActual]
    replaced: bool


def load(
    policy: AccessMapPolicy, actor: Actor, *, plan_year: int, file_name: str, checked: Checked
) -> Loaded:
    """Make, or remake, the year's VEON Group scorecard from VEON's file."""
    session = policy.session
    if not may_load(policy, actor):
        raise ProblemError(403, "forbidden", "Only Finance loads the VEON Group scorecard.")
    card = find(policy, plan_year)
    replaced = card is not None
    if card is None:
        card = service.create_veon(policy, actor, plan_year=plan_year, name=name_for(plan_year))
    else:
        service.refuse_if_locked(card)
        if has_results(policy, card):
            raise ProblemError(
                409,
                "veon_has_results",
                "This scorecard already has results, so its lines stay. Load further results "
                "with the results template.",
            )
        for line in list(card.lines):
            service.delete_line(policy, actor, card, line)
    # Lines are numbered in the file's order, from 1.
    for row in checked.rows:
        api = {k: v for k, v in row.line.items() if k != "position"}
        service.add_line(policy, actor, card, api)
    session.refresh(card)
    if card.status == "draft":
        service.publish(policy, actor, card)
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="veon_scorecard_file",
        subject_id=str(card.id),
        detail={
            "plan_year": plan_year,
            "file_name": file_name,
            "sha256": checked.sha256,
            "lines": len(checked.rows),
            "replaced_lines": replaced,
        },
    )
    year_results = [
        results.NewResult(
            line,
            date(plan_year, 1, 1),
            date(plan_year, 12, 31),
            "period",
            row.year_result,
            "closed",
        )
        for line, row in zip(card.lines, checked.rows, strict=True)
        if row.year_result is not None
    ]
    added: list[ScorecardActual] = []
    if year_results:
        _, added = results.add_upload(
            policy, actor, card, file_name=file_name, sha256=checked.sha256, rows=year_results
        )
    return Loaded(card=card, results=added, replaced=replaced)
