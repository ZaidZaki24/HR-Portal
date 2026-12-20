"""The checked Excel template for scorecard results (section 7: "a checked
Excel template", where no feed exists; SCR-06 *; T-16, A-120, A-124).

One template per scorecard, with its lines filled in. Finance fills one row
per number: the period it covers, its basis (`period` or `ytd`), the value
and the kind of number it stands in for (`provisional` or `closed`). A line
may be copied to more rows for more periods; rows left blank are skipped.

The file is read in memory with openpyxl and never kept (T-10 is open): only
its name, its SHA-256 and the numbers. Every row is checked; one wrong row
refuses the whole file, and each error names its row and column.
"""

import contextlib
from dataclasses import dataclass

from app.platform import xlsx
from app.platform.problems import FieldError, ProblemError
from app.scorecards import service
from app.scorecards.models import Scorecard
from app.scorecards.results import ENTERED_TIERS, NewResult, period_errors

MAX_BYTES = xlsx.MAX_BYTES  # A-120
MAX_ROWS = xlsx.MAX_ROWS
SHEET = "Results"
COLUMNS = ("Line", "Measure", "Unit", "Period start", "Period end", "Basis", "Value", "Kind")
# The request-body name each column's errors are reported under.
FIELDS = (
    "line",
    "measure",
    "unit",
    "period_start",
    "period_end",
    "basis",
    "value",
    "tier",
)
BASES = ("period", "ytd")
MEDIA_TYPE = xlsx.MEDIA_TYPE


def file_name_for(card: Scorecard) -> str:
    return f"{xlsx.safe_name(card.name, 'Scorecard')} results template.xlsx"


def build(card: Scorecard) -> bytes:
    """The blank template for a scorecard: one row per line, the input
    columns empty, the choices offered as drop-downs, and a sheet of plain
    instructions."""
    book, sheet = xlsx.new_sheet(SHEET, COLUMNS, (6, 40, 10, 14, 14, 10, 16, 12))
    for line in card.lines:
        sheet.append([line.position, line.kpi_name, line.unit or "", None, None, None, None, None])
    last = max(len(card.lines) + 1, 2) + MAX_ROWS
    for letter in "DE":
        for row in range(2, last):
            sheet[f"{letter}{row}"].number_format = "yyyy-mm-dd"
    xlsx.offer_choices(sheet, "F", BASES, last)
    xlsx.offer_choices(sheet, "H", ENTERED_TIERS, last)
    xlsx.add_notes(
        book,
        (
            f"Results for {card.name} (plan year {card.plan_year}).",
            "One row per number. Copy a line's row to give more periods.",
            "Period start and end: dates in the plan year. A year-to-date number starts on "
            "1 January.",
            "Basis: 'period' for that period's own figure, 'ytd' for the year so far.",
            "Value: the number in the line's unit.",
            "Kind: 'provisional' or 'closed', the kind of number it stands in for.",
            "Leave a row's period, basis, value and kind empty to skip it.",
            "Every number waits for a second Finance person before it counts.",
        ),
    )
    return xlsx.save(book)


@dataclass(frozen=True)
class Checked:
    sha256: str
    rows: list[NewResult]


def _error(row: int, column: int, code: str, message: str) -> FieldError:
    return xlsx.row_error(row, FIELDS[column], COLUMNS[column], code, message)


def read(data: bytes, card: Scorecard) -> Checked:
    """Every filled row of the template as a result to add, or a 422 naming
    every wrong row and column; nothing is loaded unless all rows pass."""
    lines = {line.position: line for line in card.lines}
    found: list[NewResult] = []
    errors: list[FieldError] = []
    for number, cells in xlsx.rows_of(data, SHEET, COLUMNS):
        if xlsx.blank(cells[3:]):
            continue  # a line row nobody filled in
        if len(found) + len(errors) >= MAX_ROWS:
            raise xlsx.too_many_rows()
        row_errors: list[FieldError] = []
        line = None
        with contextlib.suppress(TypeError, ValueError):
            line = lines.get(int(cells[0]))  # type: ignore[arg-type]
        if line is None:
            row_errors.append(_error(number, 0, "unknown_line", "not a line of this scorecard."))
        elif xlsx.text(cells[1]) != line.kpi_name:
            row_errors.append(
                _error(number, 1, "measure_mismatch", f"line {line.position} is '{line.kpi_name}'.")
            )
        start, end = xlsx.date_of(cells[3]), xlsx.date_of(cells[4])
        for column, value in ((3, start), (4, end)):
            if value is None:
                row_errors.append(_error(number, column, "invalid_date", "enter a date."))
        basis = xlsx.text(cells[5]).lower()
        if basis not in BASES:
            row_errors.append(_error(number, 5, "invalid_choice", "'period' or 'ytd'."))
        value = xlsx.number(cells[6])
        if value is None:
            row_errors.append(_error(number, 6, "invalid_number", "enter a number."))
        tier = xlsx.text(cells[7]).lower()
        if tier not in ENTERED_TIERS:
            row_errors.append(_error(number, 7, "invalid_choice", "'provisional' or 'closed'."))
        if start and end and basis in BASES:
            for problem in period_errors(card, start, end, basis):
                message = problem.message[0].lower() + problem.message[1:]
                row_errors.append(
                    _error(number, FIELDS.index(problem.field), problem.code, message)
                )
        if row_errors:
            errors += row_errors
            continue
        found.append(NewResult(line, start, end, basis, value, tier))  # type: ignore[arg-type]

    if errors:
        raise xlsx.refused(errors)
    if not found:
        raise xlsx.empty()
    return Checked(sha256=xlsx.sha256(data), rows=found)


def invalid_file_name(name: str | None) -> ProblemError | None:
    error = xlsx.invalid_file_name(name, ".xlsx template")
    return service.invalid([error]) if error else None
