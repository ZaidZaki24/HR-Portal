"""Team KPIs and parents through the API (plan 2A): who creates and gives them
(R-01), what giving creates (DM-04), the weight limits (P-01), and what a KPI
can link to (DM-03, DM-05).

People from the made-up organisation. JazzCash: P004 CXO; P010 head of
merchants, over P011 (line manager of P012 and P013) and P014; P015 head of
lending, over P016. Consumer: P005 CXO; P020, over P021 (over P022, P023) and
P024. P001 is the Group CEO."""

import uuid

import pytest
from sqlalchemy import select

from app.goals.models import Kpi, KpiVersion
from app.platform.models import Notification, WorkflowTransition

CEO, JC_CXO, CON_CXO = "P001", "P004", "P005"
JC_HEAD, JC_MANAGER, ALI, ZAINAB, HAMZA = "P010", "P011", "P012", "P013", "P014"
CON_MANAGER, CON_PERSON = "P021", "P022"
YEAR = 2027
PERF = "/api/v1/perf"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str, key: str | None = None) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": key or str(uuid.uuid4())}


def scorecard(api, person, type_, unit=None, publish=True):
    card = api.post(
        "/api/v1/scorecards",
        json={
            "plan_year": YEAR,
            "type": type_,
            "owner_unit_ref": unit,
            "name": f"{unit or 'JazzWorld'} {YEAR}",
        },
        headers=as_(person),
    ).json()
    for name, weight in (("Merchant growth", "70"), ("Credit quality", "30")):
        detail = api.post(
            f"/api/v1/scorecards/{card['id']}/lines",
            json={"kpi_name": name, "weight_percent": weight},
            headers=as_(person),
        ).json()
    if publish:
        detail = api.post(f"/api/v1/scorecards/{card['id']}/publish", headers=as_(person)).json()
    return detail


@pytest.fixture
def jc_line(api):
    """A published JazzCash scorecard line: the parent for most tests."""
    return scorecard(api, JC_CXO, "SBU", "SBU-JAZZCASH")["lines"][0]["id"]


def team_kpi(api, person, line_id, scope="line", unit=None, **content):
    body = {
        "plan_year": YEAR,
        "assign_scope": scope,
        "unit_ref": unit,
        "parent_line_id": line_id,
        "content": {
            "kpi_type": "quant_up",
            "name": "Active merchants in Lahore",
            "unit": "merchants",
            "target": "1200",
            **content,
        },
    }
    return api.post(f"{PERF}/team-kpis", json=body, headers=as_(person))


def give(api, person, team_id, people, weight="20", key=None):
    return api.post(
        f"{PERF}/team-kpis/{team_id}/give",
        json={"person_refs": people, "weight_percent": weight},
        headers=as_(person, key),
    )


# ---- creating (R-01) -------------------------------------------------------------------


def test_a_line_manager_creates_one_for_their_line(api, jc_line):
    response = team_kpi(api, JC_MANAGER, jc_line)
    assert response.status_code == 201, response.json()
    body = response.json()
    assert body["assign_scope"] == "line" and body["unit_ref"] is None
    assert body["parent_path"] == ["SBU-JAZZCASH 2027", "Merchant growth"]
    assert body["given_count"] == 0 and body["allowed_actions"] == ["give"]
    candidates = api.get(
        f"{PERF}/team-kpis/{body['id']}/candidates", headers=as_(JC_MANAGER)
    ).json()
    assert [c["person_ref"] for c in candidates] == [ALI, ZAINAB] or {
        c["person_ref"] for c in candidates
    } == {ALI, ZAINAB}


def test_a_unit_cxo_creates_one_across_their_unit(api, jc_line):
    listed = api.get(f"{PERF}/team-kpis", params={"plan_year": YEAR}, headers=as_(JC_CXO)).json()
    assert listed["can_create"] == [
        {"assign_scope": "line", "unit_ref": None, "unit_name": None},
        {"assign_scope": "unit", "unit_ref": "SBU-JAZZCASH", "unit_name": "JazzCash"},
    ]
    response = team_kpi(api, JC_CXO, jc_line, scope="unit")  # the one unit they lead
    assert response.status_code == 201, response.json()
    assert response.json()["unit_ref"] == "SBU-JAZZCASH"
    candidates = api.get(
        f"{PERF}/team-kpis/{response.json()['id']}/candidates", headers=as_(JC_CXO)
    ).json()
    assert {c["person_ref"] for c in candidates} == {
        "P010",
        "P011",
        "P012",
        "P013",
        "P014",
        "P015",
        "P016",
    }


@pytest.mark.parametrize(
    ("person", "scope", "unit"),
    [
        (ALI, "line", None),  # no one reports to them
        (JC_MANAGER, "unit", "SBU-JAZZCASH"),  # not a unit CXO
        (CON_CXO, "unit", "SBU-JAZZCASH"),  # not their unit
    ],
)
def test_nobody_else_creates_one(api, jc_line, person, scope, unit):
    response = team_kpi(api, person, jc_line, scope=scope, unit=unit)
    assert response.status_code == 403, response.json()


def test_the_parent_must_be_a_published_line_they_may_see(api, jc_line):
    draft = scorecard(api, CEO, "JW", publish=False)["lines"][0]["id"]
    refused = team_kpi(api, JC_MANAGER, draft)
    assert refused.status_code == 422 and refused.json()["errors"][0]["field"] == "parent_line_id"
    # A Consumer manager cannot see the JazzCash scorecard.
    hidden = team_kpi(api, CON_MANAGER, jc_line)
    assert hidden.status_code == 422 and hidden.json()["code"] == "parent_not_available"


@pytest.mark.parametrize(
    ("content", "field", "code"),
    [
        ({"target": None}, "content.target", "target_required"),
        ({"threshold": "1500"}, "content.threshold", "threshold_beyond_target"),
        (
            {"kpi_type": "quant_down", "stretch": "1500"},
            "content.stretch",
            "stretch_short_of_target",
        ),
        ({"kpi_type": "milestone", "target": None}, "content.due_date", "due_date_required"),
        ({"name": ""}, "content.name", "missing"),
    ],
)
def test_content_rules(api, jc_line, content, field, code):
    response = team_kpi(api, JC_MANAGER, jc_line, **content)
    assert response.status_code == 422
    assert [(e["field"], e["code"]) for e in response.json()["errors"]] == [(field, code)]


# ---- giving (R-01, DM-04) -------------------------------------------------------------


def test_giving_creates_a_submitted_kpi_per_person(api, session, jc_line):
    team = team_kpi(api, JC_MANAGER, jc_line).json()
    response = give(api, JC_MANAGER, team["id"], [ALI, ZAINAB, CON_PERSON], weight="20")
    assert response.status_code == 200, response.json()
    result = response.json()
    assert sorted(g["person"]["person_ref"] for g in result["created"]) == [ALI, ZAINAB]
    assert all(
        g["status"] == "submitted" and g["weight_percent"] == "20" for g in result["created"]
    )
    assert result["refused"] == [
        {
            "person": {
                "person_ref": CON_PERSON,
                "display_name": "Muhammad Abdul Rehman Khan Niazi-Durrani",
            },
            "code": "not_in_scope",
            "message": "Not in your line or unit for this team KPI.",
        }
    ]

    kpis = session.scalars(select(Kpi).where(Kpi.from_team_kpi_id == uuid.UUID(team["id"]))).all()
    assert {k.owner_person_ref for k in kpis} == {ALI, ZAINAB}
    ali = next(k for k in kpis if k.owner_person_ref == ALI)
    version = session.scalars(select(KpiVersion).where(KpiVersion.kpi_id == ali.id)).one()
    assert (version.parent_team_kpi_id, str(version.weight), version.name) == (
        uuid.UUID(team["id"]),
        "0.200000",
        "Active merchants in Lahore",
    )
    moves = session.scalars(
        select(WorkflowTransition)
        .where(WorkflowTransition.subject_id == ali.id)
        .order_by(WorkflowTransition.id)
    ).all()
    assert [(m.from_state, m.to_state, m.actor_person_ref) for m in moves] == [
        (None, "drafted", JC_MANAGER),
        ("drafted", "submitted", JC_MANAGER),
    ]
    told = session.scalars(
        select(Notification).where(Notification.recipient_person_ref == ALI)
    ).all()
    assert [(n.kind, n.title) for n in told] == [
        ("kpi_given", "Fatima Zaidi gave you a KPI: Active merchants in Lahore")
    ]


def test_each_person_gets_it_once(api, jc_line):
    team = team_kpi(api, JC_MANAGER, jc_line).json()
    give(api, JC_MANAGER, team["id"], [ALI])
    again = give(api, JC_MANAGER, team["id"], [ALI, ZAINAB, ZAINAB]).json()
    assert [g["person"]["person_ref"] for g in again["created"]] == [ZAINAB]
    assert [(r["person"]["person_ref"], r["code"]) for r in again["refused"]] == [
        (ALI, "already_given")
    ]
    detail = api.get(f"{PERF}/team-kpis/{team['id']}", headers=as_(JC_MANAGER)).json()
    assert detail["given_count"] == 2
    candidates = api.get(
        f"{PERF}/team-kpis/{team['id']}/candidates", headers=as_(JC_MANAGER)
    ).json()
    assert all(c["already_given"] for c in candidates)


@pytest.mark.parametrize("weight", ["4", "41", "60"])
def test_the_weight_must_be_within_the_limits_in_force(api, jc_line, weight):
    team = team_kpi(api, JC_MANAGER, jc_line).json()
    response = give(api, JC_MANAGER, team["id"], [ALI], weight=weight)
    assert response.status_code == 422
    error = response.json()["errors"][0]
    assert (error["field"], error["code"]) == ("weight_percent", "weight_out_of_range")
    assert error["message"] == "Weight must be between 5% and 40%."


def test_only_the_creator_gives_it(api, jc_line):
    team = team_kpi(api, JC_MANAGER, jc_line).json()
    # Their own manager sees it (it is in their line) but may not give it.
    response = give(api, JC_HEAD, team["id"], [ALI])
    assert response.status_code == 403


def test_a_repeated_give_creates_nothing_twice(api, session, jc_line):
    team = team_kpi(api, JC_MANAGER, jc_line).json()
    first = give(api, JC_MANAGER, team["id"], [ALI], key="give-once")
    second = give(api, JC_MANAGER, team["id"], [ALI], key="give-once")
    assert first.json() == second.json()
    assert (
        len(session.scalars(select(Kpi).where(Kpi.from_team_kpi_id == uuid.UUID(team["id"]))).all())
        == 1
    )


# ---- who sees team KPIs, and parents (DM-03, DM-05) -----------------------------------------


def test_team_kpis_are_seen_by_their_line_and_not_elsewhere(api, jc_line):
    team = team_kpi(api, JC_MANAGER, jc_line).json()

    def listed(person):
        return [
            t["id"]
            for t in api.get(
                f"{PERF}/team-kpis", params={"plan_year": YEAR}, headers=as_(person)
            ).json()["team_kpis"]
        ]

    assert listed(JC_MANAGER) == [team["id"]]
    assert listed(ALI) == [team["id"]]  # in the creator's line
    assert listed(JC_HEAD) == [team["id"]]  # the creator is in their line (section 12)
    assert listed(HAMZA) == []  # same unit, another line
    assert listed(CON_PERSON) == []
    assert api.get(f"{PERF}/team-kpis/{team['id']}", headers=as_(CON_PERSON)).status_code == 404


def test_parents_are_published_lines_and_team_kpis_the_person_may_see(api, jc_line):
    scorecard(api, CEO, "JW")
    scorecard(api, CON_CXO, "SBU", "SBU-CONSUMER", publish=False)  # a draft: not a parent yet
    team = team_kpi(api, JC_MANAGER, jc_line).json()

    def paths(person, q=None):
        params = {"plan_year": YEAR, **({"q": q} if q else {})}
        return [
            (p["type"], p["path"])
            for p in api.get(f"{PERF}/parents", params=params, headers=as_(person)).json()[
                "parents"
            ]
        ]

    assert paths(ALI) == [
        ("scorecard_line", ["JazzWorld 2027", "Merchant growth"]),
        ("scorecard_line", ["JazzWorld 2027", "Credit quality"]),
        ("scorecard_line", ["SBU-JAZZCASH 2027", "Merchant growth"]),
        ("scorecard_line", ["SBU-JAZZCASH 2027", "Credit quality"]),
        ("team_kpi", ["SBU-JAZZCASH 2027", "Merchant growth", team["content"]["name"]]),
    ]
    # Consumer: JazzWorld only (their scorecard is still a draft; JazzCash is not theirs).
    assert paths(CON_PERSON) == [
        ("scorecard_line", ["JazzWorld 2027", "Merchant growth"]),
        ("scorecard_line", ["JazzWorld 2027", "Credit quality"]),
    ]
    assert paths(ALI, q="lahore") == [
        ("team_kpi", ["SBU-JAZZCASH 2027", "Merchant growth", "Active merchants in Lahore"])
    ]
