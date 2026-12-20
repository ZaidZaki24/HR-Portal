"""The checked Excel template (section 7; SCR-06 *; T-16, A-120, A-124):
download it with the lines filled in, fill it, upload it as the request body;
every row is checked and one wrong row refuses the whole file."""

import io
import uuid
from urllib.parse import quote

import pytest
from openpyxl import load_workbook
from sqlalchemy import select
from test_results import ALI, CEO, CFO, FIN_A, FIN_B, YEAR, as_, card_with_levels

from app.scorecards import template
from app.scorecards.models import ScorecardActual, ScorecardResultUpload

BASE = "/api/v1/scorecards"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def download(api, person, card):
    return api.get(f"{BASE}/{card['id']}/results/template", headers=as_(person))


def filled(blank: bytes, rows: list[list[object]]) -> bytes:
    """The template with the given rows written from row 2 on."""
    book = load_workbook(io.BytesIO(blank))
    sheet = book[template.SHEET]
    for number, values in enumerate(rows, start=2):
        for column, value in enumerate(values, start=1):
            sheet.cell(row=number, column=column, value=value)
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def upload(api, person, card, data: bytes, name="Results.xlsx"):
    return api.post(
        f"{BASE}/{card['id']}/results/upload",
        content=data,
        headers={
            **as_(person),
            "Content-Type": template.MEDIA_TYPE,
            "X-File-Name": quote(name),
        },
    )


def good_rows():
    return [
        [1, "Revenue", "", f"{YEAR}-01-01", f"{YEAR}-06-30", "ytd", 48.5, "closed"],
        [2, "Customers", "", f"{YEAR}-06-01", f"{YEAR}-06-30", "period", "1,200", "provisional"],
    ]


def test_finance_downloads_a_template_with_the_lines_in_it(api):
    card = card_with_levels(api)
    response = download(api, FIN_A, card)
    assert response.status_code == 200
    assert response.headers["content-type"] == template.MEDIA_TYPE
    assert "attachment" in response.headers["content-disposition"]
    sheet = load_workbook(io.BytesIO(response.content))[template.SHEET]
    rows = list(sheet.iter_rows(values_only=True))
    assert rows[0] == template.COLUMNS
    # Blank rows below are formatted for dates, ready to fill.
    assert [r[:2] for r in rows[1:] if r[0] is not None] == [(1, "Revenue"), (2, "Customers")]


@pytest.mark.parametrize("person", [CEO, ALI])
def test_only_finance_downloads_and_uploads(api, person):
    card = card_with_levels(api)
    assert download(api, person, card).status_code == 403
    blank = download(api, FIN_A, card).content
    assert upload(api, person, card, filled(blank, good_rows())).status_code == 403


def test_a_filled_template_loads_every_row_waiting_for_a_check(api, session):
    card = card_with_levels(api)
    data = filled(download(api, FIN_A, card).content, good_rows())
    response = upload(api, FIN_A, card, data, name="Q2 results – June.xlsx")
    assert response.status_code == 201, response.json()
    body = response.json()
    assert body["upload"]["row_count"] == 2
    assert body["upload"]["file_name"] == "Q2 results – June.xlsx"
    assert [
        (r["source"], r["tier"], r["check_state"], r["basis"], r["value"]) for r in body["results"]
    ] == [
        ("manual_template", "closed", "waiting", "ytd", "48.5"),
        ("manual_template", "provisional", "waiting", "period", "1200"),
    ]
    assert all(r["maker"]["person_ref"] == FIN_A for r in body["results"])
    stored = session.scalars(select(ScorecardResultUpload)).one()
    assert len(stored.sha256) == 64  # the file itself is not kept (T-10)
    assert {r.upload_id for r in session.scalars(select(ScorecardActual))} == {stored.id}

    # The same file again is refused; another Finance person checks the rows.
    again = upload(api, FIN_A, card, data)
    assert again.status_code == 409 and again.json()["code"] == "already_loaded"
    first = body["results"][0]["id"]
    assert api.post(f"{BASE}/results/{first}/approve", headers=as_(FIN_B)).status_code == 200


def test_one_wrong_row_refuses_the_whole_file_naming_each_problem(api, session):
    card = card_with_levels(api)
    rows = good_rows() + [
        [9, "Revenue", "", f"{YEAR}-01-01", f"{YEAR}-12-31", "ytd", 1, "closed"],
        [1, "Profit", "", f"{YEAR}-01-01", "next week", "monthly", "lots", "final"],
        [2, "Customers", "", f"{YEAR}-02-01", f"{YEAR + 1}-01-31", "ytd", 5, "closed"],
    ]
    response = upload(api, FIN_A, card, filled(download(api, FIN_A, card).content, rows))
    assert response.status_code == 422
    body = response.json()
    assert body["code"] == "template_invalid"
    assert "nothing was loaded" in body["detail"]
    found = {(e["field"], e["code"]) for e in body["errors"]}
    assert found == {
        ("rows[4].line", "unknown_line"),
        ("rows[5].measure", "measure_mismatch"),
        ("rows[5].period_end", "invalid_date"),
        ("rows[5].basis", "invalid_choice"),
        ("rows[5].value", "invalid_number"),
        ("rows[5].tier", "invalid_choice"),
        ("rows[6].period_end", "period_outside_year"),
        ("rows[6].period_start", "ytd_starts_jan_1"),
    }
    by_field = {e["field"]: e["message"] for e in body["errors"]}
    assert by_field["rows[5].measure"] == "Row 5, Measure: line 1 is 'Revenue'."
    assert by_field["rows[4].line"] == "Row 4, Line: not a line of this scorecard."
    assert session.scalars(select(ScorecardActual)).all() == []


def test_a_template_with_nothing_filled_in_is_refused(api):
    card = card_with_levels(api)
    response = upload(api, FIN_A, card, download(api, FIN_A, card).content)
    assert response.status_code == 422 and response.json()["code"] == "template_empty"


@pytest.mark.parametrize(
    ("data", "name", "code"),
    [
        (b"not a spreadsheet", "Results.xlsx", "template_unreadable"),
        (b"x", "Results.csv", "not_xlsx"),
    ],
)
def test_a_file_that_is_not_the_template_is_refused(api, data, name, code):
    card = card_with_levels(api)
    response = upload(api, FIN_A, card, data, name=name)
    assert response.status_code == 422 and response.json()["code"] == code


def test_a_file_over_one_megabyte_is_refused(api):
    card = card_with_levels(api)
    response = upload(api, FIN_A, card, b"0" * (template.MAX_BYTES + 1))
    assert response.status_code == 413 and response.json()["code"] == "file_too_large"


def test_another_scorecards_template_does_not_fit(api):
    """Its line names differ, so each row says which line it is not."""
    jw = card_with_levels(api)
    finance = card_with_levels(
        api, CFO, "FUNCTION", "FN-FINANCE", lines=(("Close on time", "100", {}),)
    )
    rows = [[1, "Revenue", "", f"{YEAR}-01-01", f"{YEAR}-06-30", "ytd", 1, "closed"]]
    response = upload(api, FIN_A, finance, filled(download(api, FIN_A, jw).content, rows))
    assert response.status_code == 422
    assert response.json()["errors"][0]["code"] == "measure_mismatch"


def test_reading_takes_dates_typed_as_dates_and_numbers_as_text(api):
    from datetime import date

    card = card_with_levels(api)
    rows = [[1, "Revenue", "", date(YEAR, 1, 1), date(YEAR, 3, 31), "YTD", "25.75", "Closed"]]
    data = filled(download(api, FIN_A, card).content, rows)
    response = upload(api, FIN_A, card, data)
    assert response.status_code == 201, response.json()
    result = response.json()["results"][0]
    assert (result["period_end"], result["basis"], result["value"], result["tier"]) == (
        f"{YEAR}-03-31",
        "ytd",
        "25.75",
        "closed",
    )


def test_a_repeated_request_is_answered_once(api):
    card = card_with_levels(api)
    data = filled(download(api, FIN_A, card).content, good_rows())
    key = str(uuid.uuid4())
    headers = {
        **as_(FIN_A, key),
        "Content-Type": template.MEDIA_TYPE,
        "X-File-Name": "Results.xlsx",
    }
    first = api.post(f"{BASE}/{card['id']}/results/upload", content=data, headers=headers)
    second = api.post(f"{BASE}/{card['id']}/results/upload", content=data, headers=headers)
    assert first.status_code == second.status_code == 201
    assert first.json() == second.json()
