"""The VEON Group scorecard (plan R3-1C; sections 7 and 9; A-168, A-169):
Finance loads it from VEON's file; its results are checked, scored, locked
and restated like any scorecard's; only the all-scorecards roles and the
Group CFO read it; nobody types it in and nobody's goals link to it."""

import io
import uuid
from urllib.parse import quote

import pytest
from openpyxl import load_workbook

from app.platform import xlsx
from app.platform.access import Actor
from app.platform.problems import ProblemError
from app.scorecards import veon

BASE = "/api/v1/scorecards"
FIN_A, FIN_B, CFO, CEO, CPO = "P040", "P041", "P003", "P001", "P002"
REWARDS, PEOPLE_COMMITTEE = "P032", "P060"
HRBP, CXO, ALI, CHIEF_OF_STAFF = "P030", "P004", "P024", "P006"
YEAR = 2032
LINES = [
    [1, "Financial", "Group EBITDA", "USD m", 60, "higher", 1000, 90, 100, 115, 1030],
    [2, "Customer", "Churn", "%", 40, "lower", 2, 90, 100, 115, None],
]


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


def veon_file(rows=None) -> bytes:
    book, sheet = xlsx.new_sheet(veon.SHEET, veon.COLUMNS, [10] * len(veon.COLUMNS))
    for row in rows if rows is not None else LINES:
        sheet.append(list(row))
    return xlsx.save(book)


def load(api, person, data, year=YEAR):
    return api.post(
        f"{BASE}/veon/upload",
        params={"plan_year": year},
        content=data,
        headers={**as_(person), "Content-Type": xlsx.MEDIA_TYPE, "X-File-Name": quote("VEON.xlsx")},
    )


def loaded_card(api, data=None):
    answer = load(api, FIN_A, data or veon_file())
    assert answer.status_code == 201, answer.text
    return answer.json()


def test_finance_loads_the_veon_scorecard_with_its_lines_and_year_results(api):
    answer = loaded_card(api)
    assert answer["name"] == f"VEON Group {YEAR}"
    assert answer["line_count"] == 2
    assert answer["results_waiting"] == 1  # only line 1 has a year result
    assert answer["replaced"] is False
    card = api.get(f"{BASE}/{answer['scorecard_id']}", headers=as_(CFO)).json()
    assert card["type"] == "VEON_HQ"
    assert card["status"] == "published"
    assert [
        (line["kpi_name"], line["weight_percent"], line["better"]) for line in card["lines"]
    ] == [
        ("Group EBITDA", "60", "higher"),
        ("Churn", "40", "lower"),
    ]


def test_its_year_result_waits_for_a_second_finance_person_and_then_scores(api):
    answer = loaded_card(api)
    results = api.get(f"{BASE}/{answer['scorecard_id']}/results", headers=as_(FIN_B)).json()
    waiting = [
        r for line in results["lines"] for r in line["history"] if r["check_state"] == "waiting"
    ]
    assert len(waiting) == 1
    assert waiting[0]["tier"] == "closed"
    assert (
        waiting[0]["period_start"] == f"{YEAR}-01-01"
        and waiting[0]["period_end"] == f"{YEAR}-12-31"
    )
    assert (
        api.post(f"{BASE}/results/{waiting[0]['id']}/approve", headers=as_(FIN_A)).status_code
        == 403
    )
    assert (
        api.post(f"{BASE}/results/{waiting[0]['id']}/approve", headers=as_(FIN_B)).status_code
        == 200
    )
    scored = api.get(f"{BASE}/{answer['scorecard_id']}/results", headers=as_(CFO)).json()
    first = scored["lines"][0]
    # 1030 against 1000: 103% of target, between target (100) and stretch (115).
    assert first["status"] == "scored"
    assert first["achievement_percent"] == "103"
    assert first["credit_percent"] == "110"


@pytest.mark.parametrize("person", [CFO, FIN_A, CEO, CPO, REWARDS, PEOPLE_COMMITTEE])
def test_the_all_scorecards_roles_and_the_group_cfo_read_it(api, person):
    answer = loaded_card(api)
    assert api.get(f"{BASE}/{answer['scorecard_id']}", headers=as_(person)).status_code == 200
    listed = api.get(BASE, params={"plan_year": YEAR}, headers=as_(person)).json()["scorecards"]
    assert answer["scorecard_id"] in {c["id"] for c in listed}


@pytest.mark.parametrize("person", [HRBP, CXO, ALI, CHIEF_OF_STAFF])
def test_nobody_else_reads_it(api, person):
    answer = loaded_card(api)
    assert api.get(f"{BASE}/{answer['scorecard_id']}", headers=as_(person)).status_code == 404
    listed = api.get(BASE, params={"plan_year": YEAR}, headers=as_(person)).json()["scorecards"]
    assert answer["scorecard_id"] not in {c["id"] for c in listed}
    assert (
        api.get(f"{BASE}/veon", params={"plan_year": YEAR}, headers=as_(person)).json()[
            "scorecard_id"
        ]
        is None
    )


@pytest.mark.parametrize("person", [CEO, CPO, REWARDS, ALI])
def test_only_finance_loads_it(api, person):
    assert load(api, person, veon_file()).status_code == 403
    template = api.get(f"{BASE}/veon/template", params={"plan_year": YEAR}, headers=as_(person))
    assert template.status_code == 403


def test_nobody_types_it_in_on_screen(api):
    answer = loaded_card(api)
    card_id = answer["scorecard_id"]
    line = {"kpi_name": "Extra", "weight_percent": 10}
    for person in (CEO, FIN_A):
        added = api.post(f"{BASE}/{card_id}/lines", json=line, headers=as_(person))
        assert added.status_code == 403
        renamed = api.patch(f"{BASE}/{card_id}", json={"name": "Other"}, headers=as_(person))
        assert renamed.status_code == 403
    detail = api.get(f"{BASE}/{card_id}", headers=as_(CEO)).json()
    assert "rename" not in detail["allowed_actions"]
    # Typing a number in, as for any scorecard, is Finance's.
    results = api.get(f"{BASE}/{card_id}/results", headers=as_(FIN_A)).json()
    assert "enter" in results["allowed_actions"]


def test_a_new_file_replaces_the_lines_until_there_are_results(api):
    first = loaded_card(api, veon_file([row[:10] + [None] for row in LINES]))
    assert first["results_waiting"] == 0
    second = load(
        api,
        FIN_B,
        veon_file([[1, "Financial", "Group revenue", "USD m", 100, "", 50, 90, 100, 115, None]]),
    )
    assert second.status_code == 201
    assert second.json()["replaced"] is True
    assert second.json()["scorecard_id"] == first["scorecard_id"]
    card = api.get(f"{BASE}/{first['scorecard_id']}", headers=as_(CFO)).json()
    assert [line["kpi_name"] for line in card["lines"]] == ["Group revenue"]
    # Once it has results, the lines stay.
    third = loaded_card(
        api, veon_file([[1, "Financial", "Group revenue", "USD m", 100, "", 50, 90, 100, 115, 55]])
    )
    assert third["results_waiting"] == 1
    refused = load(api, FIN_A, veon_file())
    assert refused.status_code == 409
    assert refused.json()["code"] == "veon_has_results"
    state = api.get(f"{BASE}/veon", params={"plan_year": YEAR}, headers=as_(FIN_A)).json()
    assert state == {
        "plan_year": YEAR,
        "scorecard_id": first["scorecard_id"],
        "loads_it": True,
        "can_load": False,
        "has_results": True,
    }


def test_weights_must_total_100(api):
    response = load(api, FIN_A, veon_file([LINES[0]]))
    assert response.status_code == 422
    assert response.json()["code"] == "weights_not_100"


@pytest.mark.parametrize(
    ("row", "field", "code"),
    [
        (
            [0, "", "M", "", 100, "", None, None, None, None, None],
            "rows[2].position",
            "invalid_number",
        ),
        ([1, "", "", "", 100, "", None, None, None, None, None], "rows[2].kpi_name", "missing"),
        (
            [1, "", "M", "", 0, "", None, None, None, None, None],
            "rows[2].weight_percent",
            "invalid_number",
        ),
        (
            [1, "", "M", "", 100, "sideways", None, None, None, None, None],
            "rows[2].better",
            "invalid_choice",
        ),
        (
            [1, "", "M", "", 100, "", 10, 110, 100, 115, None],
            "rows[2].threshold_percent",
            "out_of_order",
        ),
        (
            [1, "", "M", "", 100, "", 10, 90, 100, 95, None],
            "rows[2].stretch_percent",
            "out_of_order",
        ),
        (
            [1, "", "M", "", 100, "", "ten", None, None, None, None],
            "rows[2].target_value",
            "invalid_number",
        ),
    ],
)
def test_each_wrong_cell_is_named(api, row, field, code):
    response = load(api, FIN_A, veon_file([row]))
    assert response.status_code == 422
    assert [(e["field"], e["code"]) for e in response.json()["errors"]] == [(field, code)]


def test_the_blank_template(api):
    response = api.get(f"{BASE}/veon/template", params={"plan_year": YEAR}, headers=as_(FIN_B))
    assert response.status_code == 200
    sheet = load_workbook(io.BytesIO(response.content))[veon.SHEET]
    assert next(sheet.iter_rows(values_only=True)) == veon.COLUMNS


def test_it_is_nobodys_goal(api, session):
    answer = loaded_card(api)
    line_ids = {
        line["id"]
        for line in api.get(f"{BASE}/{answer['scorecard_id']}", headers=as_(CFO)).json()["lines"]
    }
    for person in (CEO, CFO, ALI):
        parents = api.get("/api/v1/perf/parents", params={"plan_year": YEAR}, headers=as_(person))
        assert parents.status_code == 200
        assert not line_ids & {p["id"] for p in parents.json()["parents"]}
    # Not in the summary everyone sees, and not the CEO's own goals.
    summary = api.get(f"{BASE}/summary", params={"plan_year": YEAR}, headers=as_(CEO)).json()
    assert summary["jazzworld"] is None and summary["own_unit"] is None
    alignment = api.get(
        f"/api/v1/perf/people/{CEO}/alignment", params={"plan_year": YEAR}, headers=as_(CEO)
    )
    assert alignment.status_code == 200
    assert answer["scorecard_id"] not in alignment.text
    # A team KPI cannot link to a VEON line either.
    from app.goals import team_kpis
    from app.platform.access_policy import AccessMapPolicy

    policy = AccessMapPolicy(session)
    actor = Actor(person_ref=CFO, roles=policy.roles_of(CFO))
    with pytest.raises(ProblemError) as refused:
        team_kpis.parent_line(policy, actor, uuid.UUID(sorted(line_ids)[0]), YEAR)
    assert refused.value.code == "parent_not_available"


def test_the_group_cfo_locks_it_once_its_year_results_are_approved(api, session):
    answer = loaded_card(
        api,
        veon_file([[1, "Financial", "Group EBITDA", "USD m", 100, "", 1000, 90, 100, 115, 1030]]),
    )
    results = api.get(f"{BASE}/{answer['scorecard_id']}/results", headers=as_(FIN_B)).json()
    waiting = results["lines"][0]["history"][0]
    api.post(f"{BASE}/results/{waiting['id']}/approve", headers=as_(FIN_B))
    locked = api.post(f"{BASE}/{answer['scorecard_id']}/lock", headers=as_(CFO))
    assert locked.status_code == 200, locked.text
    again = load(api, FIN_A, veon_file())
    assert again.status_code == 409
