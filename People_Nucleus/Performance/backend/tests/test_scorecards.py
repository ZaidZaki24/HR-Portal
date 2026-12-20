"""Scorecards through the API (plan 2A): who enters which (R-04, DM-02), drafts
and publishing (DM-03), the 100% rule `*`, optional levels (A-3), audit.

People from the made-up organisation: P001 Group CEO; P004 JazzCash CXO;
P005 Consumer CXO; P003 Group CFO, who leads the Finance function; P011 a
JazzCash line manager; P012 a JazzCash employee; P031 the Consumer HRBP;
P032 Rewards (sees every scorecard)."""

import uuid

import pytest
from sqlalchemy import select

from app.platform.models import AuditEntry, WorkflowTransition

CEO, JC_CXO, CON_CXO, CFO = "P001", "P004", "P005", "P003"
JC_MANAGER, JC_EMPLOYEE, CON_HRBP, REWARDS = "P011", "P012", "P031", "P032"
YEAR = 2027
BASE = "/api/v1/scorecards"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str, key: str | None = None) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": key or str(uuid.uuid4())}


def create(api, person, type_, unit=None, name=None):
    body = {
        "plan_year": YEAR,
        "type": type_,
        "owner_unit_ref": unit,
        "name": name or f"{type_} {YEAR}",
    }
    return api.post(BASE, json=body, headers=as_(person))


def add_line(api, person, card_id, **fields):
    body = {"kpi_name": "Revenue", "weight_percent": "50", **fields}
    return api.post(f"{BASE}/{card_id}/lines", json=body, headers=as_(person))


def publish(api, person, card_id):
    return api.post(f"{BASE}/{card_id}/publish", headers=as_(person))


def published_card(api, person, type_, unit=None, weights=("60", "40")):
    card = create(api, person, type_, unit).json()
    for i, weight in enumerate(weights):
        add_line(api, person, card["id"], kpi_name=f"Measure {i + 1}", weight_percent=weight)
    response = publish(api, person, card["id"])
    assert response.status_code == 200, response.json()
    return response.json()


# ---- who enters which (R-04, DM-02) ------------------------------------------------------


def test_each_person_may_start_only_their_own_scorecard(api):
    assert [
        o["type"]
        for o in api.get(BASE, params={"plan_year": YEAR}, headers=as_(CEO)).json()["can_create"]
    ] == ["JW"]
    jc = api.get(BASE, params={"plan_year": YEAR}, headers=as_(JC_CXO)).json()["can_create"]
    assert jc == [{"type": "SBU", "owner_unit_ref": "SBU-JAZZCASH", "unit_name": "JazzCash"}]
    # DM-02 (owner, 8 Oct 2026): function scorecards, entered by the function's CXO.
    fin = api.get(BASE, params={"plan_year": YEAR}, headers=as_(CFO)).json()["can_create"]
    assert fin == [{"type": "FUNCTION", "owner_unit_ref": "FN-FINANCE", "unit_name": "Finance"}]
    assert (
        api.get(BASE, params={"plan_year": YEAR}, headers=as_(JC_EMPLOYEE)).json()["can_create"]
        == []
    )


def test_the_ceo_and_cxos_create_drafts(api):
    jw = create(api, CEO, "JW")
    assert jw.status_code == 201
    assert jw.json()["status"] == "draft" and jw.json()["owner_unit_ref"] is None
    sbu = create(api, JC_CXO, "SBU", "SBU-JAZZCASH")
    assert sbu.status_code == 201 and sbu.json()["unit_name"] == "JazzCash"
    assert create(api, CFO, "FUNCTION", "FN-FINANCE").status_code == 201
    # Once started, it is no longer offered.
    assert api.get(BASE, params={"plan_year": YEAR}, headers=as_(CEO)).json()["can_create"] == []


@pytest.mark.parametrize(
    ("person", "type_", "unit", "status", "code"),
    [
        (JC_MANAGER, "JW", None, 403, "forbidden"),
        (JC_CXO, "JW", None, 403, "forbidden"),
        # Not even visible to them: not found, as the workflow engine answers.
        (JC_CXO, "SBU", "SBU-CONSUMER", 404, "not_found"),
        (JC_EMPLOYEE, "SBU", "SBU-JAZZCASH", 403, "forbidden"),
        (JC_CXO, "FUNCTION", "SBU-JAZZCASH", 422, "type_does_not_match_unit"),
        (CEO, "VEON_HQ", None, 422, "type_not_entered"),
        (CEO, "JW", "SBU-JAZZCASH", 422, "unit_not_allowed"),
        (JC_CXO, "SBU", None, 422, "missing"),
    ],
)
def test_nobody_else_starts_one(api, person, type_, unit, status, code):
    response = create(api, person, type_, unit)
    assert response.status_code == status, response.json()
    assert response.json()["code"] == code


def test_one_scorecard_per_year_type_and_unit(api):
    create(api, CEO, "JW")
    again = create(api, CEO, "JW", name="Another")
    assert again.status_code == 409 and again.json()["code"] == "scorecard_exists"


def test_a_repeated_request_creates_it_once(api):
    body = {"plan_year": YEAR, "type": "JW", "owner_unit_ref": None, "name": "JazzWorld 2027"}
    headers = as_(CEO, key="same-key")
    first = api.post(BASE, json=body, headers=headers)
    second = api.post(BASE, json=body, headers=headers)
    assert first.status_code == second.status_code == 201
    assert first.json()["id"] == second.json()["id"]
    cards = api.get(BASE, params={"plan_year": YEAR}, headers=as_(CEO)).json()["scorecards"]
    assert len(cards) == 1


# ---- drafts are private; published ones follow section 12 (DM-03) ------------------------------


def test_a_draft_is_seen_only_by_who_enters_it(api):
    card = create(api, JC_CXO, "SBU", "SBU-JAZZCASH").json()
    assert api.get(f"{BASE}/{card['id']}", headers=as_(JC_CXO)).status_code == 200
    assert api.get(f"{BASE}/{card['id']}", headers=as_(JC_EMPLOYEE)).status_code == 404
    listed = api.get(BASE, params={"plan_year": YEAR}, headers=as_(JC_EMPLOYEE)).json()[
        "scorecards"
    ]
    assert listed == []


def test_published_scorecards_follow_section_12(api):
    jw = published_card(api, CEO, "JW")
    jc = published_card(api, JC_CXO, "SBU", "SBU-JAZZCASH")
    con = published_card(api, CON_CXO, "SBU", "SBU-CONSUMER")

    def names(person):
        cards = api.get(BASE, params={"plan_year": YEAR}, headers=as_(person)).json()["scorecards"]
        return [c["id"] for c in cards]

    # Employee: JazzWorld and their own unit.
    assert names(JC_EMPLOYEE) == [jw["id"], jc["id"]]
    # Consumer HRBP: JazzWorld, own unit (HR has none) and the unit they cover.
    assert names(CON_HRBP) == [jw["id"], con["id"]]
    assert api.get(f"{BASE}/{jc['id']}", headers=as_(CON_HRBP)).status_code == 404
    # Rewards: every scorecard.
    assert sorted(names(REWARDS)) == sorted([jw["id"], jc["id"], con["id"]])


def test_readers_get_no_actions(api):
    jw = published_card(api, CEO, "JW")
    seen = api.get(f"{BASE}/{jw['id']}", headers=as_(JC_EMPLOYEE)).json()
    assert seen["allowed_actions"] == []
    assert all(line["allowed_actions"] == [] for line in seen["lines"])
    edit = api.patch(f"{BASE}/{jw['id']}", json={"name": "Mine"}, headers=as_(JC_EMPLOYEE))
    assert edit.status_code == 403


# ---- lines and the 100% rule ----------------------------------------------------------------


def test_lines_take_percentages_and_optional_levels(api):
    card = create(api, CEO, "JW").json()
    detail = add_line(
        api,
        CEO,
        card["id"],
        category="Financial",
        category_weight_percent="60",
        kpi_name="Service revenue",
        unit="PKR bn",
        weight_percent="25",
        target_value="412.5",
        threshold_percent="90",
        target_percent="100",
        stretch_percent="115",
    ).json()
    line = detail["lines"][0]
    assert line["weight_percent"] == "25"
    assert (line["threshold_percent"], line["target_percent"], line["stretch_percent"]) == (
        "90",
        "100",
        "115",
    )
    assert line["allowed_actions"] == ["edit", "delete"]
    # A-3: all levels optional.
    bare = add_line(api, CEO, card["id"], kpi_name="Customer NPS", weight_percent="12.5").json()
    assert bare["lines"][1]["threshold_percent"] is None
    assert bare["weight_total_percent"] == "37.5"
    assert [line["position"] for line in bare["lines"]] == [1, 2]


@pytest.mark.parametrize(
    ("fields", "field", "code"),
    [
        (
            {"threshold_percent": "110", "target_percent": "100"},
            "threshold_percent",
            "threshold_above_target",
        ),
        (
            {"target_percent": "100", "stretch_percent": "95"},
            "stretch_percent",
            "stretch_below_target",
        ),
        ({"weight_percent": "0"}, "weight_percent", "greater_than"),
        ({"weight_percent": "120"}, "weight_percent", "less_than_equal"),
        ({"kpi_name": "  "}, "kpi_name", "missing"),
    ],
)
def test_bad_lines_are_refused_beside_their_field(api, fields, field, code):
    card = create(api, CEO, "JW").json()
    response = add_line(api, CEO, card["id"], **fields)
    assert response.status_code == 422
    assert [(e["field"], e["code"]) for e in response.json()["errors"]] == [(field, code)]


def test_publishing_needs_lines_totalling_100(api):
    card = create(api, CEO, "JW").json()
    assert publish(api, CEO, card["id"]).json()["code"] == "no_lines"
    add_line(api, CEO, card["id"], weight_percent="60")
    refused = publish(api, CEO, card["id"])
    assert refused.status_code == 422
    assert refused.json()["code"] == "weights_not_100"
    assert "60%" in refused.json()["detail"]
    add_line(api, CEO, card["id"], kpi_name="Margin", weight_percent="40")
    published = publish(api, CEO, card["id"])
    assert published.status_code == 200
    body = published.json()
    assert body["status"] == "published" and body["published_by"]["person_ref"] == CEO
    assert "publish" not in body["allowed_actions"]
    again = publish(api, CEO, card["id"])
    assert again.status_code == 409 and again.json()["code"] == "invalid_transition"


def test_publishing_is_recorded(api, session):
    card = published_card(api, CEO, "JW")
    moves = session.scalars(
        select(WorkflowTransition)
        .where(WorkflowTransition.subject_id == uuid.UUID(card["id"]))
        .order_by(WorkflowTransition.id)  # the order they were made in
    ).all()
    assert [(m.from_state, m.to_state, m.actor_person_ref) for m in moves] == [
        (None, "draft", CEO),
        ("draft", "published", CEO),
    ]
    entries = session.scalars(
        select(AuditEntry).where(AuditEntry.subject_id == card["id"]).order_by(AuditEntry.id)
    ).all()
    assert [e.action for e in entries] == ["create", "approve"]


def test_editing_a_line_is_audited_with_old_and_new(api, session):
    card = create(api, CEO, "JW").json()
    line = add_line(api, CEO, card["id"], weight_percent="50").json()["lines"][0]
    response = api.patch(
        f"{BASE}/{card['id']}/lines/{line['id']}",
        json={"weight_percent": "45", "unit": "%"},
        headers=as_(CEO),
    )
    assert response.status_code == 200
    assert response.json()["lines"][0]["weight_percent"] == "45"
    entry = session.scalars(
        select(AuditEntry)
        .where(AuditEntry.subject_type == "scorecard_line", AuditEntry.action == "change")
        .order_by(AuditEntry.id.desc())
    ).first()
    assert entry.detail["weight"] == {"from": "0.500000", "to": "0.450000"}
    assert entry.detail["unit"] == {"from": None, "to": "%"}


def test_a_published_scorecard_still_takes_new_lines(api):
    # DM-03: after publishing, lines can be added and edited.
    card = published_card(api, CEO, "JW")
    response = add_line(api, CEO, card["id"], kpi_name="New measure", weight_percent="5")
    assert response.status_code == 201
    assert response.json()["weight_total_percent"] == "105"


def test_a_line_in_use_cannot_be_removed(api):
    card = published_card(api, CEO, "JW")
    line_id = card["lines"][0]["id"]
    team = api.post(
        "/api/v1/perf/team-kpis",
        json={
            "plan_year": YEAR,
            "assign_scope": "line",
            "parent_line_id": line_id,
            "content": {"kpi_type": "quant_up", "name": "Merchants", "target": "100"},
        },
        headers=as_(JC_MANAGER),
    )
    assert team.status_code == 201, team.json()
    detail = api.get(f"{BASE}/{card['id']}", headers=as_(CEO)).json()
    assert detail["lines"][0]["in_use"] is True
    assert detail["lines"][0]["allowed_actions"] == ["edit"]
    refused = api.delete(f"{BASE}/{card['id']}/lines/{line_id}", headers=as_(CEO))
    assert refused.status_code == 409 and refused.json()["code"] == "line_in_use"
    other = detail["lines"][1]["id"]
    removed = api.delete(f"{BASE}/{card['id']}/lines/{other}", headers=as_(CEO))
    assert removed.status_code == 200 and len(removed.json()["lines"]) == 1


def test_the_default_plan_year_is_next_year_until_the_window_is_set(api):
    from datetime import datetime

    from app.platform.working_days import PAKISTAN

    listed = api.get(BASE, headers=as_(CEO)).json()
    assert listed["plan_year"] == datetime.now(PAKISTAN).year + 1
