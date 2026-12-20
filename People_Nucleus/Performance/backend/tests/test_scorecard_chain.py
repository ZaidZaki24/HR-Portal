"""Scorecards along the reporting chain (owner, 4 Nov 2026, A-239).

Where goals follow the reporting chain (goal_parent_rule "manager", A-105), a
person sees the scorecards they enter and the ones their direct manager
enters; Rewards, Finance, the Group CEO, the CPO and the People Committee see
all. The HRBP has no unit scope. Under the BRD's "cascade" rule, section 12
holds as written (JazzWorld for everyone, the own unit).

Made-up organisation: P001 Group CEO; P004 JazzCash unit CXO (reports to
P001); P010 under P004; P011 under P010; P012 under P011; P030 HRBP covering
JazzCash (reports to the CPO, P002, who enters no scorecard); P032 Rewards."""

import uuid

import pytest

from app.config import get_settings
from app.voice import actions

CEO, JC_CXO, JC_HEAD, MANAGER, ALI = "P001", "P004", "P010", "P011", "P012"
CPO, HRBP, REWARDS = "P002", "P030", "P032"
YEAR = 2027
API = "/api/v1"


@pytest.fixture(autouse=True)
def manager_rule(monkeypatch):
    monkeypatch.setattr(get_settings(), "goal_parent_rule", "manager")


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


def scorecard(api, person, body) -> dict:
    card = api.post(f"{API}/scorecards", json=body, headers=as_(person)).json()
    line = {"kpi_name": "Service revenue", "weight_percent": "100"}
    created = api.post(f"{API}/scorecards/{card['id']}/lines", json=line, headers=as_(person))
    assert created.status_code == 201, created.json()
    published = api.post(f"{API}/scorecards/{card['id']}/publish", headers=as_(person))
    assert published.status_code == 200, published.json()
    return published.json()


@pytest.fixture
def cards(api) -> dict[str, dict]:
    jw = scorecard(api, CEO, {"plan_year": YEAR, "type": "JW", "name": "JazzWorld 2027"})
    jazzcash = scorecard(
        api,
        JC_CXO,
        {
            "plan_year": YEAR,
            "type": "SBU",
            "owner_unit_ref": "SBU-JAZZCASH",
            "name": "JazzCash 2027",
        },
    )
    return {"jw": jw, "jazzcash": jazzcash}


def listed(api, person) -> list[str]:
    response = api.get(f"{API}/scorecards", params={"plan_year": YEAR}, headers=as_(person))
    assert response.status_code == 200, response.json()
    return sorted(card["name"] for card in response.json()["scorecards"])


def opens(api, person, card) -> int:
    return api.get(f"{API}/scorecards/{card['id']}", headers=as_(person)).status_code


def summary(api, person) -> dict:
    response = api.get(f"{API}/scorecards/summary", params={"plan_year": YEAR}, headers=as_(person))
    assert response.status_code == 200, response.json()
    return response.json()


def test_an_employee_whose_manager_enters_none_sees_no_scorecard(api, cards):
    assert listed(api, ALI) == []
    assert opens(api, ALI, cards["jw"]) == 404
    assert opens(api, ALI, cards["jazzcash"]) == 404
    found = summary(api, ALI)
    assert found["jazzworld"] is None and found["own_unit"] is None


def test_someone_reporting_to_the_unit_cxo_sees_that_unit_only(api, cards):
    assert listed(api, JC_HEAD) == ["JazzCash 2027"]
    assert opens(api, JC_HEAD, cards["jazzcash"]) == 200
    assert opens(api, JC_HEAD, cards["jw"]) == 404
    found = summary(api, JC_HEAD)
    assert found["jazzworld"] is None and found["own_unit"]["name"] == "JazzCash 2027"


def test_the_unit_cxo_sees_their_own_and_jazzworld(api, cards):
    assert listed(api, JC_CXO) == ["JazzCash 2027", "JazzWorld 2027"]


def test_the_hrbp_does_not_see_the_unit_they_cover(api, cards):
    assert listed(api, HRBP) == []
    assert opens(api, HRBP, cards["jazzcash"]) == 404


@pytest.mark.parametrize("person", [CEO, CPO, REWARDS])
def test_the_roles_that_see_all_still_see_all(api, cards, person):
    assert listed(api, person) == ["JazzCash 2027", "JazzWorld 2027"]


def test_alex_reads_only_what_the_screen_shows(api, cards, policy, actor_for):
    context = actions.Context(policy, actor_for(ALI), YEAR)
    outcome = actions.run("scorecard_results", context, {})
    assert outcome.data["result"] == "none_visible"
    context = actions.Context(policy, actor_for(JC_HEAD), YEAR)
    outcome = actions.run("scorecard_results", context, {"scorecard": "JazzCash"})
    assert outcome.data["scorecard"].startswith("JazzCash")


def sees_scorecards(api, person) -> bool:
    response = api.get(f"{API}/me", headers=as_(person))
    assert response.status_code == 200, response.json()
    return response.json()["sees_scorecards"]


@pytest.mark.parametrize(
    ("person", "sees"),
    [
        (ALI, False),
        (HRBP, False),
        (JC_HEAD, True),
        (JC_CXO, True),
        (CEO, True),
        (CPO, True),
        (REWARDS, True),
    ],
)
def test_me_says_whether_scorecards_are_in_scope(api, person, sees):
    # The scope: the page opens (and a CEO or CXO may start a card there).
    assert sees_scorecards(api, person) is sees


def has_scorecards(api, person) -> bool:
    response = api.get(f"{API}/me", headers=as_(person))
    assert response.status_code == 200, response.json()
    return response.json()["has_scorecards"]


@pytest.mark.parametrize("person", [ALI, HRBP, JC_HEAD, JC_CXO, CEO, CPO, REWARDS])
def test_with_no_scorecard_yet_none_is_in_the_navigation(api, person):
    # A-240: the scope alone no longer puts Scorecards in the navigation.
    assert has_scorecards(api, person) is False


@pytest.mark.parametrize(
    ("person", "has"),
    [
        (ALI, False),
        (HRBP, False),
        (JC_HEAD, True),
        (JC_CXO, True),
        (CEO, True),
        (CPO, True),
        (REWARDS, True),
    ],
)
def test_me_says_whether_a_scorecard_exists_to_see(api, cards, person, has):
    # A-240: Scorecards in the navigation once a card the person may see exists.
    assert has_scorecards(api, person) is has


def test_a_draft_counts_only_for_the_one_who_enters_it(api):
    body = {"plan_year": YEAR, "type": "JW", "name": "JazzWorld 2027"}
    created = api.post(f"{API}/scorecards", json=body, headers=as_(CEO))
    assert created.status_code == 201, created.json()
    assert has_scorecards(api, CEO) is True
    assert has_scorecards(api, JC_CXO) is False  # sees JazzWorld, but not a draft


def test_a_card_of_another_year_still_counts(api):
    scorecard(api, CEO, {"plan_year": YEAR - 1, "type": "JW", "name": "JazzWorld 2026"})
    assert has_scorecards(api, JC_CXO) is True


def test_under_the_brds_cascade_rule_section_12_holds(api, cards, monkeypatch):
    monkeypatch.setattr(get_settings(), "goal_parent_rule", "cascade")
    assert listed(api, ALI) == ["JazzCash 2027", "JazzWorld 2027"]
    assert listed(api, HRBP) == ["JazzCash 2027", "JazzWorld 2027"]
    assert sees_scorecards(api, ALI) and sees_scorecards(api, HRBP)
