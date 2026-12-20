"""The guided walkthrough's dev routes (A-117): who it goes through, and
putting its draft KPI back so it can be shown again.

Made-up organisation: P001 CEO, P002 CPO, P004 JazzCash CXO, P010 head of
merchants over P011 Fatima, line manager of P012 Ali and P013 Zainab."""

import json
import uuid

import pytest

from app.config import get_settings

YEAR = 2027
API = "/api/v1"
KPIS = f"{API}/perf/kpis"
TOUR_KPI = {
    "kpi_type": "quant_up",
    "name": "Onboarding clinics for new merchants",
    "unit": "clinics",
    "target": "10",
}


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


@pytest.fixture
def api(client, dev_sign_in, tmp_path, monkeypatch):
    file = tmp_path / "tour.json"
    file.write_text(
        json.dumps(
            {
                "plan_year": YEAR,
                "chain": {
                    "ceo": "P001",
                    "cpo": "P002",
                    "hrbp": "P010",
                    "line_manager": "P011",
                    "employee": "P012",
                    "employee_2": "P013",
                },
                "tour": {"person": "employee_2", "weight_percent": "20", "kpi": TOUR_KPI},
            }
        )
    )
    monkeypatch.setattr(get_settings(), "demo_tour_file", str(file))
    monkeypatch.setattr(get_settings(), "goal_parent_rule", "manager")  # as in the demo
    return client


def agreed_kpi(api, person: str, manager: str, name: str, parent: dict) -> str:
    made = api.post(
        KPIS,
        json={
            "plan_year": YEAR,
            "submit": True,
            "content": {
                "kpi_type": "quant_up",
                "name": name,
                "target": "400",
                "weight_percent": "30",
                "parent": parent,
            },
        },
        headers=as_(person),
    )
    assert made.status_code == 201, made.json()
    agreed = api.post(f"{KPIS}/{made.json()['id']}/agree", json={}, headers=as_(manager))
    assert agreed.status_code == 200, agreed.json()
    return made.json()["id"]


@pytest.fixture
def manager_goal(api) -> str:
    """Fatima's agreed KPI, under her manager's goal on a JazzCash line."""
    card = api.post(
        f"{API}/scorecards",
        json={"plan_year": YEAR, "type": "SBU", "owner_unit_ref": "SBU-JAZZCASH", "name": "JC"},
        headers=as_("P004"),
    ).json()
    api.post(
        f"{API}/scorecards/{card['id']}/lines",
        json={"kpi_name": "Merchant growth", "weight_percent": "100"},
        headers=as_("P004"),
    )
    line = api.post(f"{API}/scorecards/{card['id']}/publish", headers=as_("P004")).json()
    line_id = line["lines"][0]["id"]
    head = agreed_kpi(
        api, "P010", "P004", "Grow merchants in Punjab", {"type": "scorecard_line", "id": line_id}
    )
    return agreed_kpi(api, "P011", "P010", "Grow merchants in Lahore", {"type": "kpi", "id": head})


def zainabs(api) -> list[dict]:
    return api.get(KPIS, params={"plan_year": YEAR}, headers=as_("P013")).json()["kpis"]


def test_the_tour_names_its_people(api):
    body = api.get(f"{API}/dev/tour", headers=as_("P012")).json()
    assert body["plan_year"] == YEAR and body["kpi_name"] == TOUR_KPI["name"]
    assert [p["key"] for p in body["people"]][-2:] == ["employee", "employee_2"]
    assert body["people"][-1]["person_ref"] == "P013"


def test_reset_puts_the_draft_back_after_a_run(api, manager_goal):
    first = api.post(f"{API}/dev/tour/reset", headers=as_("P013"))
    assert first.status_code == 200, first.json()
    (draft,) = zainabs(api)
    assert (draft["id"], draft["status"]) == (first.json()["kpi_id"], "drafted")
    assert draft["current"]["parent"]["id"] == manager_goal
    # A run: submitted, then agreed by her manager.
    assert api.post(f"{KPIS}/{draft['id']}/submit", headers=as_("P013")).status_code == 200
    assert api.post(f"{KPIS}/{draft['id']}/agree", json={}, headers=as_("P011")).status_code == 200
    again = api.post(f"{API}/dev/tour/reset", headers=as_("P013")).json()
    (fresh,) = zainabs(api)
    assert fresh["status"] == "drafted" and fresh["id"] == again["kpi_id"] != draft["id"]


def test_no_tour_without_the_file_or_dev_sign_in(api, monkeypatch):
    monkeypatch.setattr(get_settings(), "demo_tour_file", None)
    assert api.get(f"{API}/dev/tour", headers=as_("P012")).status_code == 404
    assert api.post(f"{API}/dev/tour/reset", headers=as_("P012")).status_code == 404
    monkeypatch.setattr(get_settings(), "dev_sign_in", False)
    assert api.get(f"{API}/dev/tour").status_code == 404
