"""Goals that follow the reporting chain (owner, 20 Oct 2026, A-105).

Under the manager rule a KPI links only to a goal of its owner's direct
manager: the manager's agreed or active KPIs, the team KPIs they gave, and
the lines of a scorecard they enter. Unit lines name the JazzWorld line they
support. The reporting line carries titles (Manager, HOD, Divisional head,
CEO), and the Goal Agent drafts against the manager's goals.

Made-up organisation: P001 Group CEO; P004 JazzCash CXO; P010 under P004;
P011 under P010; P012 and P013 under P011; P022 in Consumer."""

import json
import uuid

import pytest
from sqlalchemy import update

from app.agents.goal_agent import above_for
from app.agents.goal_task import GoalDraftRequest, goal_draft, messages
from app.agents.openai_compatible import json_object
from app.config import get_settings
from app.goals import parents
from app.platform.models import AccessMapEntry
from app.voice import actions

CEO, JC_CXO, JC_HEAD, MANAGER, ALI, ZAINAB = "P001", "P004", "P010", "P011", "P012", "P013"
YEAR = 2027
API = "/api/v1"
KPIS = f"{API}/perf/kpis"


@pytest.fixture(autouse=True)
def manager_rule(monkeypatch):
    monkeypatch.setattr(get_settings(), "goal_parent_rule", "manager")


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


def scorecard(api, person, body, lines) -> dict:
    card = api.post(f"{API}/scorecards", json=body, headers=as_(person)).json()
    for line in lines:
        response = api.post(f"{API}/scorecards/{card['id']}/lines", json=line, headers=as_(person))
        assert response.status_code == 201, response.json()
    published = api.post(f"{API}/scorecards/{card['id']}/publish", headers=as_(person))
    assert published.status_code == 200, published.json()
    return published.json()


@pytest.fixture
def jw(api) -> dict:
    return scorecard(
        api,
        CEO,
        {"plan_year": YEAR, "type": "JW", "name": "JazzWorld 2027"},
        [
            {"kpi_name": "Service revenue", "weight_percent": "60"},
            {"kpi_name": "Digital growth", "weight_percent": "40"},
        ],
    )


@pytest.fixture
def jazzcash(api, jw) -> dict:
    return scorecard(
        api,
        JC_CXO,
        {
            "plan_year": YEAR,
            "type": "SBU",
            "owner_unit_ref": "SBU-JAZZCASH",
            "name": "JazzCash 2027",
        },
        [
            {
                "kpi_name": "Merchant growth",
                "weight_percent": "100",
                "supports_line_id": jw["lines"][1]["id"],
            }
        ],
    )


def kpi(api, person, parent, name, *, submit=True) -> dict:
    response = api.post(
        KPIS,
        json={
            "plan_year": YEAR,
            "content": {
                "kpi_type": "quant_up",
                "name": name,
                "target": "400",
                "weight_percent": "20",
                "parent": parent,
            },
            "submit": submit,
        },
        headers=as_(person),
    )
    assert response.status_code == 201, response.json()
    return response.json()


def agree(api, kpi_id, manager):
    response = api.post(f"{KPIS}/{kpi_id}/agree", json={}, headers=as_(manager))
    assert response.status_code == 200, response.json()


def parent_names(api, person) -> list[tuple[str, str]]:
    found = api.get(f"{API}/perf/parents", params={"plan_year": YEAR}, headers=as_(person))
    return [(p["type"], p["name"]) for p in found.json()["parents"]]


@pytest.fixture
def chain(api, jazzcash) -> dict[str, str]:
    """Agreed goals down the chain: CXO -> head -> manager."""
    line = jazzcash["lines"][0]["id"]
    head = kpi(api, JC_HEAD, {"type": "scorecard_line", "id": line}, "Grow merchants in Punjab")
    agree(api, head["id"], JC_CXO)
    manager = kpi(api, MANAGER, {"type": "kpi", "id": head["id"]}, "Grow merchants in Lahore")
    agree(api, manager["id"], JC_HEAD)
    return {"head": head["id"], "manager": manager["id"], "line": line}


# ---- parents ------------------------------------------------------------------------------


def test_neither_the_ceo_nor_a_cxo_has_parents(api, jazzcash):
    # Their goals are the scorecard they enter (A-107, A-116); a unit
    # scorecard's lines name the JazzWorld line each supports instead.
    assert parent_names(api, CEO) == []
    assert parent_names(api, JC_CXO) == []


def test_me_names_the_units_a_cxo_leads(api):
    assert api.get(f"{API}/me", headers=as_(JC_CXO)).json()["leads_units"] == ["SBU-JAZZCASH"]
    assert api.get(f"{API}/me", headers=as_(ALI)).json()["leads_units"] == []


def test_a_cxos_reports_link_to_the_unit_scorecard_they_enter(api, jazzcash):
    assert parent_names(api, JC_HEAD) == [("scorecard_line", "Merchant growth")]


def test_below_that_only_the_managers_agreed_goals(api, chain):
    assert parent_names(api, MANAGER) == [("kpi", "Grow merchants in Punjab")]
    assert parent_names(api, ALI) == [("kpi", "Grow merchants in Lahore")]
    # A submitted goal of the manager's is not offered until it is agreed.
    kpi(api, MANAGER, {"type": "kpi", "id": chain["head"]}, "Not agreed yet")
    assert parent_names(api, ALI) == [("kpi", "Grow merchants in Lahore")]


def test_a_kpi_links_to_the_managers_goal_and_nothing_else(api, chain):
    mine = kpi(api, ALI, {"type": "kpi", "id": chain["manager"]}, "Sign up 40 merchants")
    assert mine["status"] == "submitted"
    shown = api.get(f"{KPIS}/{mine['id']}", headers=as_(ALI)).json()
    parent = shown["versions"][-1]["parent"]
    assert (parent["type"], parent["name"]) == ("kpi", "Grow merchants in Lahore")
    # Under this rule a scorecard line the manager does not enter is refused.
    refused = api.post(
        KPIS,
        json={
            "plan_year": YEAR,
            "content": {
                "kpi_type": "quant_up",
                "name": "Skip the chain",
                "target": "1",
                "weight_percent": "20",
                "parent": {"type": "scorecard_line", "id": chain["line"]},
            },
            "submit": True,
        },
        headers=as_(ALI),
    )
    assert refused.status_code == 422
    assert refused.json()["errors"][0]["code"] == "parent_not_available"


def test_the_cascade_rule_keeps_the_brds_parents(api, chain, monkeypatch):
    monkeypatch.setattr(get_settings(), "goal_parent_rule", "cascade")
    names = parent_names(api, ALI)
    assert ("scorecard_line", "Merchant growth") in names
    assert not any(kind == "kpi" for kind, _ in names)


# ---- the cascade view and alignment ---------------------------------------------------------


def test_the_tree_follows_goals_up_to_the_jazzworld_line(api, chain):
    mine = kpi(api, ALI, {"type": "kpi", "id": chain["manager"]}, "Sign up 40 merchants")
    tree = api.get(f"{API}/perf/tree/kpi/{mine['id']}", headers=as_(CEO)).json()
    assert [n["name"] for n in tree["path"]] == [
        "JazzWorld 2027",
        "Digital growth",
        "JazzCash 2027",
        "Merchant growth",
        "Grow merchants in Punjab",
        "Grow merchants in Lahore",
    ]
    # A-239: Ali sees no scorecard (his manager enters none), so his path
    # stops at the goals he may see.
    tree = api.get(f"{API}/perf/tree/kpi/{mine['id']}", headers=as_(ALI)).json()
    assert [n["name"] for n in tree["path"]] == [
        "Grow merchants in Punjab",
        "Grow merchants in Lahore",
    ]
    # The manager's goal may be opened from below, and shows what links to it.
    above = api.get(f"{API}/perf/tree/kpi/{chain['manager']}", headers=as_(ALI))
    assert above.status_code == 200
    assert [c["name"] for c in above.json()["children"]] == ["Sign up 40 merchants"]
    # Someone outside the line may not.
    assert (
        api.get(f"{API}/perf/tree/kpi/{chain['manager']}", headers=as_("P022")).status_code == 404
    )


def test_a_jazzworld_line_lists_the_unit_lines_that_support_it(api, jw, jazzcash):
    tree = api.get(f"{API}/perf/tree/scorecard_line/{jw['lines'][1]['id']}", headers=as_(CEO))
    assert [(c["type"], c["name"]) for c in tree.json()["children"]] == [
        ("scorecard_line", "Merchant growth")
    ]


def test_alignment_counts_a_kpi_linked_to_the_viewers_goal(api, chain):
    mine = kpi(api, ALI, {"type": "kpi", "id": chain["manager"]}, "Sign up 40 merchants")
    agree(api, mine["id"], MANAGER)
    seen = api.get(
        f"{API}/perf/people/{ALI}/alignment", params={"plan_year": YEAR}, headers=as_(MANAGER)
    ).json()
    (theirs,) = seen["theirs"]
    assert [f["name"] for f in theirs["feeds"]] == ["Grow merchants in Lahore"]


# ---- unit lines support a JazzWorld line ----------------------------------------------------


def test_a_unit_line_names_its_jazzworld_line(api, jw, jazzcash):
    line = jazzcash["lines"][0]
    assert (line["supports_line_id"], line["supports"]) == (jw["lines"][1]["id"], "Digital growth")
    # The JazzWorld line is then in use and cannot be removed.
    jw_line = next(
        x
        for x in api.get(f"{API}/scorecards/{jw['id']}", headers=as_(CEO)).json()["lines"]
        if x["id"] == jw["lines"][1]["id"]
    )
    assert jw_line["in_use"] and "delete" not in jw_line["allowed_actions"]


def test_only_unit_lines_support_and_only_jazzworld_lines(api, jw, jazzcash):
    on_jw = api.post(
        f"{API}/scorecards/{jw['id']}/lines",
        json={"kpi_name": "Odd", "weight_percent": "5", "supports_line_id": jw["lines"][0]["id"]},
        headers=as_(CEO),
    )
    assert on_jw.status_code == 422
    assert on_jw.json()["errors"][0]["field"] == "supports_line_id"
    on_unit = api.post(
        f"{API}/scorecards/{jazzcash['id']}/lines",
        json={
            "kpi_name": "Odd",
            "weight_percent": "5",
            "supports_line_id": jazzcash["lines"][0]["id"],
        },
        headers=as_(JC_CXO),
    )
    assert on_unit.status_code == 422


# ---- the reporting line's titles ------------------------------------------------------------


def test_me_names_what_each_person_above_is(api, session):
    line = api.get(f"{API}/me", headers=as_(ALI)).json()["reporting_line"]
    assert [(p["person_ref"], p["titles"]) for p in line] == [
        (MANAGER, ["Manager"]),
        (JC_HEAD, []),
        (JC_CXO, ["Divisional head"]),
        (CEO, ["CEO"]),
    ]
    session.execute(
        update(AccessMapEntry).where(AccessMapEntry.person_ref == ALI).values(hod_ref=JC_HEAD)
    )
    session.flush()
    line = api.get(f"{API}/me", headers=as_(ALI)).json()["reporting_line"]
    assert line[1]["titles"] == ["HOD"]


# ---- the Goal Agent -------------------------------------------------------------------------


class FixedProvider:
    name = "fixed"
    model = "test-model"

    def __init__(self, reply):
        self.reply = reply
        self.seen: list[GoalDraftRequest] = []

    def answer(self, task, request):
        self.seen.append(request)
        return self.reply


def test_the_draft_is_asked_against_the_managers_goals():
    request = GoalDraftRequest(
        "Sign up merchants in Gulberg", YEAR, above=("Grow merchants in Lahore to 400",)
    )
    system = messages(request)[0]["content"]
    assert "1. Grow merchants in Lahore to 400" in system and "aligned_with" in system
    provider = FixedProvider(
        {"kpi_type": "quant_up", "name": "Sign up merchants in Gulberg", "target": "400",
         "aligned_with": 1}
    )  # fmt: skip
    drafted = goal_draft(request, provider)
    # A number from the manager's goal is kept, and says where it came from.
    assert drafted.content.target == 400
    assert drafted.sources["target"] == "From your manager's goal."
    assert drafted.aligned_with == 0


def test_nothing_about_parents_goes_out_under_the_cascade_rule(monkeypatch):
    candidate = parents.Parent(
        "kpi", uuid.uuid4(), "Goal", ["Your manager's goals", "Goal"], "KPI", None
    )
    assert above_for([candidate]) == ("Goal",)
    monkeypatch.setattr(get_settings(), "goal_parent_rule", "cascade")
    assert above_for([candidate]) == ()
    assert "manager" not in messages(GoalDraftRequest("x", YEAR))[0]["content"]


def test_a_reply_wrapped_in_a_code_fence_is_still_read():
    fenced = '```json\n{"name": "x"}\n```'
    assert json_object(fenced) == {"name": "x"}
    assert json_object('Here it is: {"a": 1}') == {"a": 1}
    with pytest.raises(ValueError):
        json_object("no object here")


# ---- Alex ---------------------------------------------------------------------------------


def test_alex_reads_the_line_and_the_managers_goals(api, chain, policy, actor_for):
    ctx = actions.Context(policy, actor_for(ALI), YEAR)
    line = actions.ACTIONS["reporting_line"].run(ctx, {})
    assert [p["is"] for p in line.data["line_above"]] == [
        "Manager",
        "in the line above",
        "Divisional head",
        "CEO",
    ]
    goals = actions.ACTIONS["manager_goals"].run(ctx, {})
    assert goals.data["manager_goals"] == [{"name": "Grow merchants in Lahore", "kind": "goal"}]
    assert json.dumps(goals.data)  # what the model reads is plain JSON


def test_the_anthropic_dialect_sends_neither_temperature_nor_json_mode():
    from app.agents.goal_task import GOAL_DRAFT
    from app.agents.openai_compatible import OpenAICompatibleProvider

    def provider(dialect):
        return OpenAICompatibleProvider(
            base_url="https://x.test/v1", model="m", api_key="k", timeout_s=5, dialect=dialect
        )

    request = GoalDraftRequest("Sign up merchants", YEAR)
    assert set(provider("openai").payload(GOAL_DRAFT, request)) == {
        "model", "temperature", "response_format", "messages",
    }  # fmt: skip
    assert set(provider("anthropic").payload(GOAL_DRAFT, request)) == {"model", "messages"}
