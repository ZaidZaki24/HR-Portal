"""A KPI's progress toward its target (A-84) and how much of a person's
weight sits under the viewer's goals (A-85). Owner's answers of 15 Oct
2026: progress is the latest actual against the target, worked out here and
not a score; the link is a team KPI the viewer gave, or a scorecard line the
viewer's own KPIs serve.

People from the made-up organisation. JazzCash: P004 CXO; P010 head of
merchants, over P011 Fatima (line manager of P012 Ali and P013 Zainab).
Consumer: P022."""

import uuid
from decimal import Decimal

import pytest

from app.goals.progress import progress_percent

JC_CXO, JC_HEAD, MANAGER, ALI, ZAINAB = "P004", "P010", "P011", "P012", "P013"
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
def lines(api) -> list[str]:
    """A published JazzCash scorecard with two lines."""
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
    published = api.post(f"/api/v1/scorecards/{card['id']}/publish", headers=as_(JC_CXO))
    return [line["id"] for line in published.json()["lines"]]


def kpi(api, person, parent, *, name=None, weight="20", **changes) -> dict:
    content = {
        "kpi_type": "quant_up",
        "name": name or f"KPI of {person}",
        "target": "400",
        "weight_percent": weight,
        "parent": parent,
        **changes,
    }
    response = api.post(
        KPIS, json={"plan_year": YEAR, "content": content, "submit": True}, headers=as_(person)
    )
    assert response.status_code == 201, response.json()
    return response.json()


def on_line(line_id: str) -> dict:
    return {"type": "scorecard_line", "id": line_id}


def agree(api, kpi_id, manager=MANAGER):
    response = api.post(f"{KPIS}/{kpi_id}/agree", json={}, headers=as_(manager))
    assert response.status_code == 200, response.json()


def record(api, person, kpi_id, period, actual):
    response = api.put(
        f"{KPIS}/{kpi_id}/progress/{period}",
        json={"confidence": "on_track", "actual": actual},
        headers=as_(person),
    )
    assert response.status_code == 200, response.json()


def alignment(api, viewer, person):
    return api.get(
        f"{PERF}/people/{person}/alignment", params={"plan_year": YEAR}, headers=as_(viewer)
    )


# ---- the progress rule (A-84) ------------------------------------------------------------


@pytest.mark.parametrize(
    ("kpi_type", "target", "actual", "expected"),
    [
        ("quant_up", "400", "300", "75.0"),
        ("quant_up", "400", "380", "95.0"),
        ("quant_up", "400", "900", "150.0"),  # capped
        ("quant_up", "400", "-20", "0.0"),  # never below nothing
        ("quant_up", "0", "10", None),  # no target to measure against
        ("quant_down", "10", "20", "50.0"),
        ("quant_down", "10", "8", "125.0"),
        ("quant_down", "10", "0", "150.0"),  # nothing on a lower-is-better measure
        ("milestone", "1", "0", "0.0"),
        ("milestone", "1", "1", "100.0"),
        ("qualitative", None, "1", None),
        ("quant_up", "400", None, None),  # nothing recorded yet
    ],
)
def test_progress_is_the_latest_actual_against_the_target(kpi_type, target, actual, expected):
    found = progress_percent(
        kpi_type,
        Decimal(target) if target is not None else None,
        Decimal(actual) if actual is not None else None,
    )
    assert (str(found) if found is not None else None) == expected


def test_a_kpi_and_its_node_carry_the_progress(api, lines):
    mine = kpi(api, ALI, on_line(lines[0]))
    assert mine["progress_percent"] is None
    agree(api, mine["id"])
    record(api, ALI, mine["id"], "2027-01-01", "100")
    record(api, ALI, mine["id"], "2027-02-01", "300")
    found = api.get(f"{KPIS}/{mine['id']}", headers=as_(MANAGER)).json()
    assert found["progress_percent"] == "75.0"  # the latest month, not the first
    node = api.get(f"{PERF}/tree/kpi/{mine['id']}", headers=as_(MANAGER)).json()["node"]
    assert node["progress_percent"] == "75.0"


# ---- alignment (A-85) --------------------------------------------------------------------


def test_the_share_of_their_weight_under_the_managers_goals(api, lines):
    merchants, credit = lines
    own = kpi(api, MANAGER, on_line(merchants), name="Fatima's merchants")
    team = api.post(
        f"{PERF}/team-kpis",
        json={
            "plan_year": YEAR,
            "assign_scope": "line",
            "parent_line_id": merchants,
            "content": {"kpi_type": "quant_up", "name": "Lahore merchants", "target": "100"},
        },
        headers=as_(MANAGER),
    ).json()
    given = api.post(
        f"{PERF}/team-kpis/{team['id']}/give",
        json={"person_refs": [ALI], "weight_percent": "20"},
        headers=as_(MANAGER),
    )
    assert given.status_code == 200, given.json()
    same_line = kpi(api, ALI, on_line(merchants), name="Ali's merchants")
    elsewhere = kpi(api, ALI, on_line(credit), name="Ali's credit", weight="10")
    agree(api, same_line["id"])
    record(api, ALI, same_line["id"], "2027-01-01", "200")

    response = alignment(api, MANAGER, ALI)
    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["person"]["person_ref"] == ALI
    assert (body["linked_weight_percent"], body["allocated_percent"]) == ("40", "50")
    assert {(g["type"], g["name"]) for g in body["yours"]} == {
        ("kpi", "Fatima's merchants"),
        ("team_kpi", "Lahore merchants"),
    }
    theirs = {k["name"]: k for k in body["theirs"]}
    assert set(theirs) == {"Lahore merchants", "Ali's merchants", "Ali's credit"}
    # The given KPI sits under her team KPI and, through its line, under her own KPI.
    assert {g["id"] for g in theirs["Lahore merchants"]["feeds"]} == {team["id"], own["id"]}
    assert [g["id"] for g in theirs["Ali's merchants"]["feeds"]] == [own["id"]]
    assert theirs["Ali's credit"]["feeds"] == []
    assert theirs["Ali's credit"]["id"] == elsewhere["id"]
    assert theirs["Ali's merchants"]["path"] == ["JazzCash 2027", "Merchant growth"]
    assert (
        theirs["Ali's merchants"]["progress_percent"],
        theirs["Ali's merchants"]["latest_actual"],
        theirs["Ali's merchants"]["latest_period"],
    ) == ("50.0", "200", "2027-01-01")


def test_a_kpi_does_not_feed_itself(api, lines):
    kpi(api, ALI, on_line(lines[0]))
    body = alignment(api, ALI, ALI).json()
    assert body["theirs"][0]["feeds"] == [] and body["linked_weight_percent"] == "0"


def test_nothing_links_when_the_viewer_has_no_goals(api, lines):
    kpi(api, ALI, on_line(lines[0]))
    body = alignment(api, JC_HEAD, ALI).json()
    assert body["yours"] == [] and body["linked_weight_percent"] == "0"
    assert body["allocated_percent"] == "20"


def test_a_cxos_goals_are_the_lines_of_the_scorecard_they_enter(api, lines):
    """A-116: a unit CXO has no KPIs; their unit scorecard is their goals."""
    merchants, credit = lines
    kpi(api, JC_HEAD, on_line(merchants), name="Head's merchants")
    kpi(api, JC_HEAD, on_line(credit), name="Head's credit", weight="10")
    body = alignment(api, JC_CXO, JC_HEAD).json()
    assert [(g["type"], g["name"], g["weight_percent"]) for g in body["yours"]] == [
        ("scorecard_line", "Merchant growth", "70"),
        ("scorecard_line", "Credit quality", "30"),
    ]
    assert (body["linked_weight_percent"], body["allocated_percent"]) == ("30", "30")
    theirs = {k["name"]: [g["id"] for g in k["feeds"]] for k in body["theirs"]}
    assert theirs == {"Head's merchants": [merchants], "Head's credit": [credit]}


def test_the_ceos_goals_take_in_the_unit_lines_that_support_them(api, lines):
    """A-107, A-116: the JazzWorld scorecard is the CEO's goals; a KPI on a
    unit line that supports one of its lines sits under it."""
    jw = api.post(
        "/api/v1/scorecards",
        json={"plan_year": YEAR, "type": "JW", "name": "JazzWorld 2027"},
        headers=as_("P001"),
    ).json()
    api.post(
        f"/api/v1/scorecards/{jw['id']}/lines",
        json={"kpi_name": "Digital growth", "weight_percent": "100"},
        headers=as_("P001"),
    )
    jw_line = api.post(f"/api/v1/scorecards/{jw['id']}/publish", headers=as_("P001")).json()[
        "lines"
    ][0]["id"]
    jazzcash = api.get(
        "/api/v1/scorecards", params={"plan_year": YEAR, "type": "SBU"}, headers=as_(JC_CXO)
    ).json()["scorecards"][0]
    supporting = api.post(
        f"/api/v1/scorecards/{jazzcash['id']}/lines",
        json={"kpi_name": "Wallet growth", "weight_percent": "10", "supports_line_id": jw_line},
        headers=as_(JC_CXO),
    )
    assert supporting.status_code == 201, supporting.json()
    wallets = next(x["id"] for x in supporting.json()["lines"] if x["kpi_name"] == "Wallet growth")
    kpi(api, JC_HEAD, on_line(wallets), name="Head's wallets")
    kpi(api, JC_HEAD, on_line(lines[0]), name="Head's merchants")
    body = alignment(api, "P001", JC_HEAD).json()
    assert [(g["type"], g["name"]) for g in body["yours"]] == [("scorecard_line", "Digital growth")]
    theirs = {k["name"]: [g["id"] for g in k["feeds"]] for k in body["theirs"]}
    assert theirs == {"Head's wallets": [jw_line], "Head's merchants": []}
    assert body["linked_weight_percent"] == "20"


def test_only_someone_who_may_read_their_goals_asks(api, lines):
    kpi(api, ALI, on_line(lines[0]))
    assert alignment(api, ZAINAB, ALI).status_code == 404  # a peer
    assert alignment(api, CON_PERSON, ALI).status_code == 404  # another unit
    assert alignment(api, MANAGER, "P999").status_code == 404
