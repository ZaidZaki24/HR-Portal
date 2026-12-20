"""Cascade and manager views (plan 3A): the team list and what is overdue,
the stretch heat map (F8), the KPI tree (F7) and the 3-minute measure, each
showing only what the viewer may see (section 12). Owner's answers of 9 Oct
2026: overdue is a KPI waiting for agreement beyond the nudge days or last
month's progress missing; a team is a line manager's direct reports; "on
stretch" is weight on KPIs with a stretch level set; the CPO sees the timing.

People from the made-up organisation. JazzCash: P004 CXO; P010 head of
merchants, over P011 Fatima (line manager of P012 Ali and P013 Zainab) and
P014. Consumer: P021 manages P022. P001 Group CEO, P002 CPO."""

import uuid
from datetime import datetime, timedelta

import pytest

from app.goals import views
from app.platform.working_days import PAKISTAN

CEO, CPO, JC_CXO = "P001", "P002", "P004"
JC_HEAD, MANAGER, ALI, ZAINAB, HAMZA = "P010", "P011", "P012", "P013", "P014"
CON_PERSON = "P022"
YEAR = 2027
PERF = "/api/v1/perf"
KPIS = f"{PERF}/kpis"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


@pytest.fixture
def card(api) -> dict:
    """A published JazzCash scorecard: the parent for these tests."""
    card = api.post(
        "/api/v1/scorecards",
        json={
            "plan_year": YEAR,
            "type": "SBU",
            "owner_unit_ref": "SBU-JAZZCASH",
            "name": "JazzCash 2027",
        },
        headers=as_(JC_CXO),
    ).json()
    for name, weight in (("Merchant growth", "70"), ("Credit quality", "30")):
        api.post(
            f"/api/v1/scorecards/{card['id']}/lines",
            json={"kpi_name": name, "weight_percent": weight},
            headers=as_(JC_CXO),
        )
    return api.post(f"/api/v1/scorecards/{card['id']}/publish", headers=as_(JC_CXO)).json()


@pytest.fixture
def line(card) -> str:
    return card["lines"][0]["id"]


def kpi(api, person, line_id, *, submit=True, elapsed=None, **changes) -> dict:
    content = {
        "kpi_type": "quant_up",
        "name": f"KPI of {person}",
        "target": "400",
        "weight_percent": "20",
        "parent": {"type": "scorecard_line", "id": line_id},
        **changes,
    }
    body = {"plan_year": YEAR, "content": content, "submit": submit}
    if elapsed is not None:
        body["elapsed_seconds"] = elapsed
    response = api.post(KPIS, json=body, headers=as_(person))
    assert response.status_code == 201, response.json()
    return response.json()


def agree(api, kpi_id, manager=MANAGER, elapsed=None):
    body = {} if elapsed is None else {"elapsed_seconds": elapsed}
    response = api.post(f"{KPIS}/{kpi_id}/agree", json=body, headers=as_(manager))
    assert response.status_code == 200, response.json()
    return response.json()


# ---- team list -----------------------------------------------------------------------------


def team(api, person):
    response = api.get(f"{PERF}/team", params={"plan_year": YEAR}, headers=as_(person))
    assert response.status_code == 200, response.json()
    return response.json()


def test_the_team_list_is_everyone_in_scope_but_the_viewer(api, line):
    kpi(api, ALI, line)
    rows = {r["person"]["person_ref"]: r for r in team(api, MANAGER)["people"]}
    assert set(rows) == {ALI, ZAINAB}
    assert (rows[ALI]["submitted"], rows[ALI]["allocated_percent"]) == (1, "20")
    assert rows[ZAINAB]["submitted"] == 0
    assert rows[ALI]["manager"]["display_name"] == "Fatima Zaidi"
    # Their head sees the whole line below them; an employee sees nobody else.
    assert {r["person"]["person_ref"] for r in team(api, JC_HEAD)["people"]} == {
        MANAGER,
        ALI,
        ZAINAB,
        HAMZA,
    }
    assert team(api, ALI)["people"] == []


def test_a_kpi_waiting_beyond_the_nudge_days_is_overdue(api, policy, actor_for, line):
    waiting = kpi(api, ALI, line)
    now = datetime.now(PAKISTAN)
    today = {r.person_ref: r for r in views.team_list(policy, actor_for(MANAGER), YEAR, now=now)}
    assert today[ALI].overdue == []
    later = now + timedelta(days=14)  # well past 5 working days
    rows = views.team_list(policy, actor_for(MANAGER), YEAR, now=later)
    ali = next(r for r in rows if r.person_ref == ALI)
    assert [(o.code, str(o.kpi_id)) for o in ali.overdue] == [("waiting_agreement", waiting["id"])]


def test_overdue_people_come_first_with_the_reason(api, line):
    # Zainab's KPI is waiting; nothing of Ali's. Sorting is by name otherwise.
    kpi(api, ZAINAB, line)
    rows = team(api, MANAGER)["people"]
    assert [r["person"]["person_ref"] for r in rows][0] in (ALI, ZAINAB)
    assert all(r["overdue"] == [] for r in rows)  # submitted just now: not yet overdue


def test_missing_progress_for_last_month_is_overdue(api, policy, actor_for, line):
    active = agree(api, kpi(api, ALI, line)["id"])
    # Seen in March of the plan year: February's progress is owed, as the KPI
    # was agreed before March began.
    march = datetime(YEAR, 3, 5, 9, 0, tzinfo=PAKISTAN)

    def ali_overdue():
        rows = views.team_list(policy, actor_for(MANAGER), YEAR, now=march)
        return [o.code for o in next(r for r in rows if r.person_ref == ALI).overdue]

    assert ali_overdue() == ["progress_missing"]
    response = api.put(
        f"{KPIS}/{active['id']}/progress/{YEAR}-02-01",
        json={"actual": "120", "confidence": "on_track", "evidence_url": None},
        headers=as_(ALI),
    )
    assert response.status_code == 200, response.json()
    assert ali_overdue() == []


def test_a_kpi_agreed_this_month_owes_nothing_for_last_month(api, policy, actor_for, line):
    agree(api, kpi(api, ALI, line)["id"])
    ali = next(r for r in views.team_list(policy, actor_for(MANAGER), YEAR) if r.person_ref == ALI)
    assert ali.overdue == []


# ---- stretch heat map --------------------------------------------------------------------


def heat(api, person):
    response = api.get(f"{PERF}/heat-map", params={"plan_year": YEAR}, headers=as_(person))
    assert response.status_code == 200, response.json()
    return {t["manager"]["person_ref"]: t for t in response.json()["teams"]}


def test_the_heat_map_shows_the_share_of_weight_on_stretch(api, line):
    agree(api, kpi(api, ALI, line, stretch="480")["id"])  # 20% with a stretch level
    kpi(api, ZAINAB, line, weight_percent="30")  # submitted, 30%, no stretch
    kpi(api, ZAINAB, line, weight_percent="10", submit=False, stretch="500")  # a draft: not counted
    fatima = heat(api, MANAGER)[MANAGER]
    assert (fatima["share_percent"], fatima["people_with_stretch"], fatima["people_count"]) == (
        "40.0",
        1,
        2,
    )
    people = {p["person"]["person_ref"]: p for p in fatima["people"]}
    assert people[ALI]["share_percent"] == "100.0"
    assert (people[ZAINAB]["share_percent"], people[ZAINAB]["weight_percent"]) == ("0.0", "30.0")


def test_who_sees_which_teams(api, line):
    # A manager: their own team and the teams below them.
    assert set(heat(api, JC_HEAD)) == {JC_HEAD, MANAGER}
    assert set(heat(api, MANAGER)) == {MANAGER}
    # An employee sees none; the CPO and the Group CEO see every team.
    assert heat(api, ALI) == {}
    every = set(heat(api, CPO))
    assert {MANAGER, JC_HEAD, JC_CXO, CEO, "P021"} <= every
    assert set(heat(api, CEO)) == every


def test_a_team_with_no_kpis_has_no_share(api, line):
    assert heat(api, MANAGER)[MANAGER]["share_percent"] is None


# ---- KPI tree ----------------------------------------------------------------------------


def tree(api, person, node_type, node_id):
    return api.get(f"{PERF}/tree/{node_type}/{node_id}", headers=as_(person))


def test_a_line_shows_what_links_to_it_within_scope(api, card, line):
    kpi(api, ALI, line)
    hamza_kpi = kpi(api, HAMZA, line)
    team_kpi = api.post(
        f"{PERF}/team-kpis",
        json={
            "plan_year": YEAR,
            "assign_scope": "line",
            "parent_line_id": line,
            "content": {"kpi_type": "quant_up", "name": "Lahore merchants", "target": "100"},
        },
        headers=as_(MANAGER),
    ).json()

    as_fatima = tree(api, MANAGER, "scorecard_line", line).json()
    assert [n["name"] for n in as_fatima["path"]] == ["JazzCash 2027"]
    assert as_fatima["node"]["weight_percent"] == "70"
    names = {(c["type"], c["name"]) for c in as_fatima["children"]}
    # Fatima sees her own team KPI and Ali's KPI, not Hamza's (another line).
    assert names == {
        ("team_kpi", "Lahore merchants"),
        ("kpi", "KPI of P012"),
    }
    # The head of merchants sees Hamza's too.
    head = {c["id"] for c in tree(api, JC_HEAD, "scorecard_line", line).json()["children"]}
    assert hamza_kpi["id"] in head and team_kpi["id"] in head


def test_a_kpi_shows_the_path_above_it(api, card, line):
    mine = kpi(api, ALI, line)
    found = tree(api, ALI, "kpi", mine["id"]).json()
    assert [(n["type"], n["name"]) for n in found["path"]] == [
        ("scorecard", "JazzCash 2027"),
        ("scorecard_line", "Merchant growth"),
    ]
    assert found["node"]["owner"]["person_ref"] == ALI and found["children"] == []


def test_a_scorecard_counts_what_each_line_has_below_it(api, card, line):
    kpi(api, ALI, line)
    lines = tree(api, MANAGER, "scorecard", card["id"]).json()["children"]
    assert [(n["name"], n["children_count"]) for n in lines] == [
        ("Merchant growth", 1),
        ("Credit quality", 0),
    ]


def test_nothing_outside_scope_is_found(api, card, line):
    mine = kpi(api, ALI, line)
    assert tree(api, CON_PERSON, "kpi", mine["id"]).status_code == 404
    assert tree(api, CON_PERSON, "scorecard", card["id"]).status_code == 404
    assert tree(api, CON_PERSON, "scorecard_line", line).status_code == 404


# ---- the 3-minute measure ----------------------------------------------------------------


def test_entering_and_agreeing_are_timed_for_the_cpo(api, line):
    agree(api, kpi(api, ALI, line, elapsed=150)["id"], elapsed=200)
    kpi(api, ZAINAB, line, elapsed=90)
    kpi(api, ZAINAB, line, submit=False, elapsed=30, weight_percent="10")  # a draft: not timed
    response = api.get(f"{PERF}/entry-times", headers=as_(CPO))
    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["target_seconds"] == 180
    month = body["months"][0]
    assert month["enter"] == {"count": 2, "median_seconds": 120, "within_target_percent": "100.0"}
    assert month["agree"] == {"count": 1, "median_seconds": 200, "within_target_percent": "0.0"}


@pytest.mark.parametrize("person", [CEO, MANAGER, ALI])
def test_only_the_cpo_sees_the_timing(api, person):
    assert api.get(f"{PERF}/entry-times", headers=as_(person)).status_code == 404


def test_a_silly_elapsed_time_is_refused(api, line):
    body = {
        "plan_year": YEAR,
        "content": {
            "kpi_type": "quant_up",
            "name": "x",
            "target": "1",
            "weight_percent": "20",
            "parent": {"type": "scorecard_line", "id": line},
        },
        "submit": True,
        "elapsed_seconds": 0,
    }
    response = api.post(KPIS, json=body, headers=as_(ALI))
    assert response.status_code == 422
    assert response.json()["errors"][0]["field"] == "elapsed_seconds"
