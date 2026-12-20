"""Checked Excel files (T-16): the pieces every upload shares.

Section 7's "checked Excel template" for scorecard results (plan R2-3A) and
plan R3-1C's reference files (the benchmark, the commission population and
the VEON Group scorecard) are read the same way: in memory with openpyxl,
never kept (T-10 is open), only their name, their SHA-256 and the rows. Every
row is checked; one wrong row refuses the whole file, and each error names its
row and column.
"""

import contextlib
import hashlib
import io
import zipfile
from collections.abc import Iterator, Sequence
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from fastapi import Request
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font
from openpyxl.utils.exceptions import InvalidFileException
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.worksheet import Worksheet

from app.platform.problems import FieldError, ProblemError

MAX_BYTES = 1_000_000  # A-120
MAX_ROWS = 1_000
MAX_ERRORS = 50  # reported; the rest are summed up
MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
VALUE_PLACES = 6
VALUE_DIGITS = 20


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def safe_name(name: str, fallback: str) -> str:
    """A file name made only of letters, digits, spaces, dashes and underscores."""
    safe = "".join(c if c.isalnum() or c in " -_" else "_" for c in name).strip()
    return safe or fallback


async def body(request: Request) -> bytes:
    """The uploaded file, read in memory and never past the size limit (A-124)."""
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_BYTES:
            raise ProblemError(413, "file_too_large", "The file is larger than 1 MB.")
    return bytes(data)


def invalid_file_name(name: str | None, what: str) -> FieldError | None:
    """The `file` field's error when the name is not an .xlsx file's."""
    if not name or len(name) > 200 or not name.lower().endswith(".xlsx"):
        return FieldError(field="file", code="not_xlsx", message=f"Choose the filled-in {what}.")
    return None


# ---- writing a blank template -----------------------------------------------------------


def new_sheet(
    title: str, columns: Sequence[str], widths: Sequence[int]
) -> tuple[Workbook, Worksheet]:
    """A workbook whose first sheet has the columns in bold, frozen below them."""
    book = Workbook()
    sheet = book.create_sheet(title, 0)
    del book[book.sheetnames[1]]  # the empty sheet every new workbook starts with
    sheet.append(list(columns))
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    for index, width in enumerate(widths):
        sheet.column_dimensions[chr(ord("A") + index)].width = width
    sheet.freeze_panes = "A2"
    return book, sheet


def offer_choices(sheet: Worksheet, letter: str, choices: Sequence[str], last_row: int) -> None:
    rule = DataValidation(type="list", formula1=f'"{",".join(choices)}"', allow_blank=True)
    rule.add(f"{letter}2:{letter}{last_row}")
    sheet.add_data_validation(rule)


def add_notes(book: Workbook, lines: Sequence[str]) -> None:
    notes = book.create_sheet("How to fill it")
    for text in lines:
        notes.append([text])
    notes.column_dimensions["A"].width = 100


def save(book: Workbook) -> bytes:
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


# ---- reading a filled-in one ------------------------------------------------------------


def rows_of(data: bytes, sheet_name: str, columns: Sequence[str]) -> Iterator[tuple[int, tuple]]:
    """Each row under the header as (row number, its cells padded to the
    columns), after checking the file is an .xlsx with the template's sheet
    and columns."""
    if len(data) > MAX_BYTES:
        raise ProblemError(413, "file_too_large", "The file is larger than 1 MB.")
    try:
        book = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except (InvalidFileException, zipfile.BadZipFile, KeyError, OSError, ValueError) as error:
        raise ProblemError(
            422,
            "template_unreadable",
            "This is not an Excel (.xlsx) file. Download the template and fill that in.",
        ) from error
    if sheet_name not in book.sheetnames:
        raise ProblemError(
            422,
            "template_unreadable",
            f"The file has no '{sheet_name}' sheet. Download the template and fill that in.",
        )
    rows = book[sheet_name].iter_rows(values_only=True)
    header = tuple(text(v) for v in next(rows, ()))[: len(columns)]
    if header != tuple(columns):
        raise ProblemError(
            422,
            "template_unreadable",
            "The columns are not the template's. Download the template and fill that in.",
        )
    for number, raw in enumerate(rows, start=2):
        yield number, (tuple(raw) + (None,) * len(columns))[: len(columns)]


def blank(cells: Sequence[object]) -> bool:
    return all(text(v) == "" for v in cells)


def too_many_rows() -> ProblemError:
    return ProblemError(422, "too_many_rows", f"The file has more than {MAX_ROWS} filled rows.")


def row_error(row: int, field: str, column: str, code: str, message: str) -> FieldError:
    """An error for one cell: `rows[<row>].<field>`, worded "Row 4, Value: …"."""
    return FieldError(
        field=f"rows[{row}].{field}", code=code, message=f"Row {row}, {column}: {message}"
    )


def refused(errors: list[FieldError]) -> ProblemError:
    """The 422 for a file with wrong rows: nothing is loaded."""
    shown = errors[:MAX_ERRORS]
    detail = f"{len(errors)} problems in the file; nothing was loaded."
    if len(errors) > len(shown):
        detail += f" The first {MAX_ERRORS} are listed."
    code = shown[0].code if len({e.code for e in shown}) == 1 else "template_invalid"
    return ProblemError(422, code, detail, shown)


def empty() -> ProblemError:
    return ProblemError(422, "template_empty", "No row is filled in, so there is nothing to load.")


def text(value: object) -> str:
    return "" if value is None else str(value).strip()


def date_of(value: object) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        try:
            return date.fromisoformat(value.strip())
        except ValueError:
            return None
    return None


def number(value: object, places: int = VALUE_PLACES) -> Decimal | None:
    """A cell as a decimal with at most `places` decimal places (rounded
    beyond), or None if it is not a finite number of a sensible size."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int | float | Decimal):
        found = Decimal(str(value))
    elif isinstance(value, str):
        try:
            found = Decimal(value.strip().replace(",", ""))
        except InvalidOperation:
            return None
    else:
        return None
    if not found.is_finite():
        return None
    if -found.as_tuple().exponent > places:  # type: ignore[operator]
        found = found.quantize(Decimal(1).scaleb(-places))
    if found.adjusted() >= VALUE_DIGITS - VALUE_PLACES:
        return None
    return found


def whole(value: object) -> int | None:
    """A cell holding a whole number (an Excel number like 3.0 counts)."""
    found = number(value)
    if found is None or found != found.to_integral_value():
        return None
    with contextlib.suppress(ValueError, OverflowError):
        return int(found)
    return None
