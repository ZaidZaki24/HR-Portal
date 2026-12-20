"""The checked Excel files for the benchmark and the commission population
(plan R3-1C; A-170, A-171). Made-up shapes until X-18 and X-12 to X-14 are
answered: when the real files arrive, only the columns here change.

Read in memory and never kept (T-10 is open; `app/platform/xlsx.py`). Every
row is checked; one wrong row refuses the whole file, and each error names
its row and column.
"""

from dataclasses import dataclass
from decimal import Decimal

from app.paydata.models import CURRENCIES
from app.platform import xlsx
from app.platform.access_policy import AccessMapPolicy
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError

MINOR_UNITS = 100  # paisa in a rupee, cents in a dollar
MONEY_PLACES = 2

# ---- the benchmark (A-170) --------------------------------------------------------------

BENCHMARK_SHEET = "Benchmark"
BENCHMARK_COLUMNS = (
    "Job code",
    "Job title",
    "Grade",
    "Currency",
    "P25",
    "P50",
    "P75",
    "Range minimum",
    "Range midpoint",
    "Range maximum",
)
BENCHMARK_FIELDS = (
    "job_code",
    "job_title",
    "grade",
    "currency",
    "p25",
    "p50",
    "p75",
    "range_min",
    "range_mid",
    "range_max",
)
TEXT_MAX = 200


@dataclass(frozen=True)
class Rate:
    job_code: str
    job_title: str
    job_grade: str
    currency: str
    p25: int
    p50: int
    p75: int
    range_min: int | None
    range_mid: int | None
    range_max: int | None


@dataclass(frozen=True)
class CheckedBenchmark:
    sha256: str
    rates: list[Rate]


def benchmark_template() -> bytes:
    book, sheet = xlsx.new_sheet(
        BENCHMARK_SHEET, BENCHMARK_COLUMNS, (14, 36, 8, 10, 16, 16, 16, 16, 16, 16)
    )
    xlsx.offer_choices(sheet, "D", CURRENCIES, xlsx.MAX_ROWS + 1)
    xlsx.add_notes(
        book,
        (
            "The market benchmark: one row per job code and grade.",
            "Amounts are annual base salary in the row's currency (PKR or USD), "
            "with at most two decimal places.",
            "P25, P50 and P75 are the market percentiles; each is at least the one before.",
            "Range minimum, midpoint and maximum are the internal salary range: give all three "
            "or leave all three empty.",
            "Grade is one of the grades in the people record (for example L3).",
            "The survey's name and date are asked for when you load the file.",
            "A second Rewards person approves the file before it is in force.",
        ),
    )
    return xlsx.save(book)


def _money(value: object) -> int | None:
    """An amount as minor units, or None if it is not a positive amount with
    at most two decimal places."""
    found = xlsx.number(value)
    if found is None or found <= 0:
        return None
    if found != found.quantize(Decimal(1).scaleb(-MONEY_PLACES)):
        return None
    return int(found * MINOR_UNITS)


def read_benchmark(data: bytes) -> CheckedBenchmark:
    grades = {person.grade for person in get_people_directory().all()}

    def error(row: int, column: int, code: str, message: str) -> FieldError:
        return xlsx.row_error(
            row, BENCHMARK_FIELDS[column], BENCHMARK_COLUMNS[column], code, message
        )

    found: list[Rate] = []
    seen: dict[tuple[str, str], int] = {}
    errors: list[FieldError] = []
    for number, cells in xlsx.rows_of(data, BENCHMARK_SHEET, BENCHMARK_COLUMNS):
        if xlsx.blank(cells):
            continue
        if len(found) + len(errors) >= xlsx.MAX_ROWS:
            raise xlsx.too_many_rows()
        row_errors: list[FieldError] = []
        job_code, job_title = xlsx.text(cells[0]), xlsx.text(cells[1])
        grade, currency = xlsx.text(cells[2]), xlsx.text(cells[3]).upper()
        for column, value in ((0, job_code), (1, job_title)):
            if not value:
                row_errors.append(error(number, column, "missing", "required."))
            elif len(value) > TEXT_MAX:
                row_errors.append(
                    error(number, column, "too_long", f"at most {TEXT_MAX} characters.")
                )
        if grade not in grades:
            row_errors.append(
                error(number, 2, "unknown_grade", "not a grade in the people record.")
            )
        if currency not in CURRENCIES:
            row_errors.append(error(number, 3, "invalid_choice", "'PKR' or 'USD'."))
        amounts: list[int | None] = []
        for column in range(4, 10):
            optional = column >= 7
            if optional and xlsx.text(cells[column]) == "":
                amounts.append(None)
                continue
            amount = _money(cells[column])
            if amount is None:
                row_errors.append(
                    error(
                        number,
                        column,
                        "invalid_amount",
                        "enter an amount above 0 with at most two decimal places.",
                    )
                )
            amounts.append(amount)
        p25, p50, p75, low, mid, high = amounts
        if None not in (p25, p50, p75) and not (p25 <= p50 <= p75):  # type: ignore[operator]
            row_errors.append(
                error(number, 5, "out_of_order", "P25, P50 and P75 must not go down.")
            )
        given = [a for a in (low, mid, high) if a is not None]
        filled = [xlsx.text(cells[c]) != "" for c in (7, 8, 9)]
        if any(filled) and not all(filled):
            row_errors.append(
                error(number, 7, "range_incomplete", "give all three range amounts or none.")
            )
        elif len(given) == 3 and not (low <= mid <= high):  # type: ignore[operator]
            row_errors.append(
                error(number, 8, "out_of_order", "minimum, midpoint and maximum must not go down.")
            )
        key = (job_code, grade)
        if job_code and key in seen:
            row_errors.append(
                error(number, 0, "duplicate_row", f"the same job and grade as row {seen[key]}.")
            )
        if row_errors:
            errors += row_errors
            continue
        seen[key] = number
        found.append(
            Rate(job_code, job_title, grade, currency, p25, p50, p75, low, mid, high)  # type: ignore[arg-type]
        )
    if errors:
        raise xlsx.refused(errors)
    if not found:
        raise xlsx.empty()
    return CheckedBenchmark(sha256=xlsx.sha256(data), rates=found)


# ---- the commission population (A-171) --------------------------------------------------

COMMISSION_SHEET = "Commission"
COMMISSION_COLUMNS = ("Employee number", "Name", "Commission plan")
COMMISSION_FIELDS = ("person_ref", "name", "plan_name")


@dataclass(frozen=True)
class Member:
    person_ref: str
    plan_name: str


@dataclass(frozen=True)
class CheckedCommission:
    sha256: str
    members: list[Member]


def commission_template(plan_year: int, quarter: int) -> bytes:
    book, _ = xlsx.new_sheet(COMMISSION_SHEET, COMMISSION_COLUMNS, (18, 36, 30))
    xlsx.add_notes(
        book,
        (
            f"Everyone on a monthly sales-commission plan in Q{quarter} {plan_year}.",
            "One row per person: the full list for the quarter, not only changes.",
            "Employee number and name as in the people record.",
            "Commission plan: the plan's name.",
            "A second Rewards person approves the list before it is in force; it then "
            "replaces the quarter's earlier list, which is kept.",
        ),
    )
    return xlsx.save(book)


def _same_name(a: str, b: str) -> bool:
    return " ".join(a.split()).casefold() == " ".join(b.split()).casefold()


def read_commission(policy: AccessMapPolicy, data: bytes) -> CheckedCommission:
    directory = get_people_directory()

    def error(row: int, column: int, code: str, message: str) -> FieldError:
        return xlsx.row_error(
            row, COMMISSION_FIELDS[column], COMMISSION_COLUMNS[column], code, message
        )

    found: list[Member] = []
    seen: dict[str, int] = {}
    errors: list[FieldError] = []
    for number, cells in xlsx.rows_of(data, COMMISSION_SHEET, COMMISSION_COLUMNS):
        if xlsx.blank(cells):
            continue
        if len(found) + len(errors) >= xlsx.MAX_ROWS:
            raise xlsx.too_many_rows()
        row_errors: list[FieldError] = []
        ref, name, plan = (xlsx.text(c) for c in cells)
        person = directory.get(ref) if ref and policy.entry(ref) is not None else None
        if person is None:
            row_errors.append(
                error(number, 0, "unknown_person", "not an employee number in the people record.")
            )
        elif not _same_name(name, person.display_name):
            row_errors.append(
                error(number, 1, "name_mismatch", f"employee {ref} is {person.display_name}.")
            )
        if not plan:
            row_errors.append(error(number, 2, "missing", "required."))
        elif len(plan) > TEXT_MAX:
            row_errors.append(error(number, 2, "too_long", f"at most {TEXT_MAX} characters."))
        if ref and ref in seen:
            row_errors.append(
                error(number, 0, "duplicate_row", f"the same person as row {seen[ref]}.")
            )
        if row_errors:
            errors += row_errors
            continue
        seen[ref] = number
        found.append(Member(ref, plan))
    if errors:
        raise xlsx.refused(errors)
    if not found:
        raise xlsx.empty()
    return CheckedCommission(sha256=xlsx.sha256(data), members=found)
