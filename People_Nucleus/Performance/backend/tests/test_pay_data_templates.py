"""The checked files for the benchmark and the commission population (plan
R3-1C; A-170, A-171): every row is checked, one wrong row refuses the whole
file, and each error names its row and column (as for scorecard results)."""

import pytest

from app.paydata import templates
from app.platform import xlsx
from app.platform.access_policy import AccessMapPolicy
from app.platform.problems import ProblemError
from app.platform.stand_in.people import load_org

NAMES = {p.ref: p.display_name for p in load_org().people}
GOOD_RATE = ["ENG-1", "Engineer", "L3", "PKR", 100, 200, 300, None, None, None]


def benchmark(*rows) -> bytes:
    book, sheet = xlsx.new_sheet(templates.BENCHMARK_SHEET, templates.BENCHMARK_COLUMNS, [10] * 10)
    for row in rows:
        sheet.append(list(row))
    return xlsx.save(book)


def commission(*rows) -> bytes:
    book, sheet = xlsx.new_sheet(templates.COMMISSION_SHEET, templates.COMMISSION_COLUMNS, [10] * 3)
    for row in rows:
        sheet.append(list(row))
    return xlsx.save(book)


def refused(read, data) -> ProblemError:
    with pytest.raises(ProblemError) as caught:
        read(data)
    return caught.value


def fields(problem: ProblemError) -> list[tuple[str, str]]:
    return [(e.field, e.code) for e in problem.errors]


# ---- the benchmark ----------------------------------------------------------------------


def test_a_good_row_becomes_minor_units():
    checked = templates.read_benchmark(
        benchmark(["ENG-1", "Engineer", "L3", "usd", 1.5, "2,000", 3000, 10, 20.25, 30])
    )
    rate = checked.rates[0]
    assert (rate.currency, rate.p25, rate.p50, rate.p75) == ("USD", 150, 200_000, 300_000)
    assert (rate.range_min, rate.range_mid, rate.range_max) == (1000, 2025, 3000)
    assert len(checked.sha256) == 64


@pytest.mark.parametrize(
    ("row", "expected"),
    [
        (["", "Engineer", "L3", "PKR", 1, 2, 3], [("rows[2].job_code", "missing")]),
        (["E", "", "L3", "PKR", 1, 2, 3], [("rows[2].job_title", "missing")]),
        (["E", "Engineer", "L9", "PKR", 1, 2, 3], [("rows[2].grade", "unknown_grade")]),
        (["E", "Engineer", "L3", "EUR", 1, 2, 3], [("rows[2].currency", "invalid_choice")]),
        (["E", "Engineer", "L3", "PKR", 0, 2, 3], [("rows[2].p25", "invalid_amount")]),
        (["E", "Engineer", "L3", "PKR", 1.234, 2, 3], [("rows[2].p25", "invalid_amount")]),
        (["E", "Engineer", "L3", "PKR", "lots", 2, 3], [("rows[2].p25", "invalid_amount")]),
        (["E", "Engineer", "L3", "PKR", 3, 2, 1], [("rows[2].p50", "out_of_order")]),
        (
            ["E", "Engineer", "L3", "PKR", 1, 2, 3, 5, None, 7],
            [("rows[2].range_min", "range_incomplete")],
        ),
        (["E", "Engineer", "L3", "PKR", 1, 2, 3, 7, 6, 5], [("rows[2].range_mid", "out_of_order")]),
        (["E" * 201, "Engineer", "L3", "PKR", 1, 2, 3], [("rows[2].job_code", "too_long")]),
    ],
)
def test_each_wrong_cell_is_named(row, expected):
    problem = refused(templates.read_benchmark, benchmark(row))
    assert problem.status == 422
    assert fields(problem) == expected
    assert problem.errors[0].message.startswith("Row 2, ")


def test_the_same_job_and_grade_twice_is_refused():
    problem = refused(templates.read_benchmark, benchmark(GOOD_RATE, GOOD_RATE))
    assert fields(problem) == [("rows[3].job_code", "duplicate_row")]
    assert "row 2" in problem.errors[0].message


def test_one_wrong_row_refuses_the_whole_file():
    problem = refused(
        templates.read_benchmark, benchmark(GOOD_RATE, ["E", "", "L3", "PKR", 1, 2, 3])
    )
    assert problem.detail == "1 problems in the file; nothing was loaded."


def test_blank_rows_are_skipped_and_an_empty_file_refused():
    assert len(templates.read_benchmark(benchmark([None] * 10, GOOD_RATE)).rates) == 1
    assert refused(templates.read_benchmark, benchmark()).code == "template_empty"


def test_a_file_that_is_not_the_template_is_refused():
    assert refused(templates.read_benchmark, b"not a workbook").code == "template_unreadable"
    other = commission(["P022", NAMES["P022"], "Plan"])
    assert refused(templates.read_benchmark, other).code == "template_unreadable"
    book, sheet = xlsx.new_sheet(templates.BENCHMARK_SHEET, ("Job", "Title"), [10, 10])
    assert refused(templates.read_benchmark, xlsx.save(book)).code == "template_unreadable"


def test_too_big_and_too_many_rows_are_refused():
    assert refused(templates.read_benchmark, b"x" * (xlsx.MAX_BYTES + 1)).status == 413
    rows = [[f"J{i}", "Job", "L3", "PKR", 1, 2, 3] for i in range(xlsx.MAX_ROWS + 1)]
    assert refused(templates.read_benchmark, benchmark(*rows)).code == "too_many_rows"


def test_errors_beyond_fifty_are_summed_up():
    rows = [["", "Job", "L3", "PKR", 1, 2, 3] for _ in range(60)]
    problem = refused(templates.read_benchmark, benchmark(*rows))
    assert len(problem.errors) == xlsx.MAX_ERRORS
    assert "The first 50 are listed." in problem.detail


# ---- the commission population ----------------------------------------------------------


def read_commission(session):
    return lambda data: templates.read_commission(AccessMapPolicy(session), data)


def test_a_good_list(session):
    checked = read_commission(session)(
        commission(
            ["P022", f"  {NAMES['P022'].upper()} ", "Retail"], ["P023", NAMES["P023"], "Retail"]
        )
    )
    assert [(m.person_ref, m.plan_name) for m in checked.members] == [
        ("P022", "Retail"),
        ("P023", "Retail"),
    ]


@pytest.mark.parametrize(
    ("row", "expected"),
    [
        (["P999", "Nobody", "Retail"], [("rows[2].person_ref", "unknown_person")]),
        (["P022", "Someone Else", "Retail"], [("rows[2].name", "name_mismatch")]),
        (["P022", NAMES["P022"], ""], [("rows[2].plan_name", "missing")]),
    ],
)
def test_each_wrong_person_or_plan_is_named(session, row, expected):
    problem = refused(read_commission(session), commission(row))
    assert fields(problem) == expected


def test_a_person_twice_is_refused(session):
    row = ["P022", NAMES["P022"], "Retail"]
    problem = refused(read_commission(session), commission(row, row))
    assert fields(problem) == [("rows[3].person_ref", "duplicate_row")]


def test_the_blank_templates_have_the_columns():
    from io import BytesIO

    from openpyxl import load_workbook

    book = load_workbook(BytesIO(templates.benchmark_template()))
    assert (
        next(book[templates.BENCHMARK_SHEET].iter_rows(values_only=True))
        == templates.BENCHMARK_COLUMNS
    )
    book = load_workbook(BytesIO(templates.commission_template(2031, 2)))
    assert (
        next(book[templates.COMMISSION_SHEET].iter_rows(values_only=True))
        == templates.COMMISSION_COLUMNS
    )
