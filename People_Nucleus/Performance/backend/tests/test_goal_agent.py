"""The Goal Agent and the model gateway (plan 2C; plain BRD sections 5 and 11):
what goes out to a provider and what is kept of its answer, the stand-in's
rules, parents only from what the person may see, the checks, the per-entity
off switch (R-07), and the record of every accept, edit and reject.

People from the made-up organisation. JazzCash: P004 CXO, P011 manages P012
(Ali) and P013. Consumer: P022. P001 is the Group CEO, P002 the CPO."""

import json
import threading
import uuid
from datetime import date
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from sqlalchemy import select

from app.agents import gateway
from app.agents.answers import numbers_in
from app.agents.gateway import GatewayError
from app.agents.goal_agent import suggest_parents, words
from app.agents.goal_task import GoalDraftRequest, goal_draft
from app.agents.models import AgentSuggestion
from app.agents.openai_compatible import OpenAICompatibleProvider
from app.agents.stand_in import StandInProvider
from app.goals.models import KpiVersion
from app.goals.parents import Parent
from app.platform.models import AuditEntry

CEO, CPO, JC_CXO, MANAGER, ALI, ZAINAB, CON_PERSON = (
    "P001",
    "P002",
    "P004",
    "P011",
    "P012",
    "P013",
    "P022",
)
YEAR = 2027
API = "/api/v1"
GOAL = "Sign up 400 new merchants in Lahore by end of June"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str, key: str | None = None) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": key or str(uuid.uuid4())}


def scorecard(api, person, type_, unit, lines):
    card = api.post(
        f"{API}/scorecards",
        json={
            "plan_year": YEAR,
            "type": type_,
            "owner_unit_ref": unit,
            "name": f"{unit or 'JazzWorld'} {YEAR}",
        },
        headers=as_(person),
    ).json()
    weights = {2: ("60", "40"), 3: ("40", "30", "30")}[len(lines)]
    for name, weight in zip(lines, weights, strict=True):
        api.post(
            f"{API}/scorecards/{card['id']}/lines",
            json={"kpi_name": name, "weight_percent": weight},
            headers=as_(person),
        )
    return api.post(f"{API}/scorecards/{card['id']}/publish", headers=as_(person)).json()


@pytest.fixture
def scorecards(api):
    jw = scorecard(api, CEO, "JW", None, ["Service revenue", "Customer experience"])
    jc = scorecard(
        api, JC_CXO, "SBU", "SBU-JAZZCASH", ["Merchant growth", "Credit quality", "Cost to serve"]
    )
    return {line["kpi_name"]: line["id"] for line in jw["lines"] + jc["lines"]}


def draft(api, person, text=GOAL, key=None):
    return api.post(
        f"{API}/agents/goal/drafts",
        json={"plan_year": YEAR, "text": text},
        headers=as_(person, key),
    )


# ---- the stand-in's rules ---------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (
            GOAL,
            {
                "kpi_type": "quant_up",
                "target": Decimal(400),
                "unit": "merchants",
                "due_date": date(2027, 6, 30),
            },
        ),
        (
            "Reduce onboarding time from 12 days to 5 days",
            {
                "kpi_type": "quant_down",
                "baseline": Decimal(12),
                "target": Decimal(5),
                "unit": "days",
            },
        ),
        (
            "Cut complaints by 15% by year end",
            {
                "kpi_type": "quant_down",
                "target": Decimal(15),
                "unit": "%",
                "due_date": date(2027, 12, 31),
            },
        ),
        (
            "Launch the merchant app by 30 September",
            {"kpi_type": "milestone", "target": None, "due_date": date(2027, 9, 30)},
        ),
        (
            "Sign up 2000 merchants in 2027",  # 2000 is the target; 2027 is the year
            {"kpi_type": "quant_up", "target": Decimal(2000), "unit": "merchants"},
        ),
        (
            "Grow revenue to 1,200 by 2028-03-31",
            {"kpi_type": "quant_up", "target": Decimal(1200), "due_date": date(2028, 3, 31)},
        ),
        ("Be a better colleague to the team", {"kpi_type": "qualitative", "target": None}),
        (
            "۴۰۰ merchants signed up in Lahore",  # Urdu digits
            {"kpi_type": "quant_up", "target": Decimal(400), "unit": "merchants"},
        ),
    ],
)
def test_the_stand_in_reads_the_same_words_the_same_way(text, expected):
    drafted = goal_draft(GoalDraftRequest(text, YEAR), StandInProvider())
    assert drafted.provider == "stand-in" and drafted.model is None
    for field, value in expected.items():
        assert getattr(drafted.content, field) == value, field
    again = goal_draft(GoalDraftRequest(text, YEAR), StandInProvider())
    assert again.content == drafted.content


def test_the_stand_in_says_where_each_part_came_from():
    drafted = goal_draft(GoalDraftRequest(GOAL, YEAR), StandInProvider())
    assert drafted.sources["target"] == "The number 400 in your words."
    assert drafted.sources["unit"] == "“400 merchants” in your words."
    assert drafted.sources["due_date"] == "“by end of June” in your words."
    assert (drafted.specific.result, drafted.measurable.result) == ("pass", "pass")
    vague = goal_draft(GoalDraftRequest("do better", YEAR), StandInProvider())
    assert (vague.specific.result, vague.measurable.result) == ("flag", "flag")
    assert vague.measurable.detail == "No number or date found. Say how much, or by when."


# ---- the gateway: what is kept of an answer --------------------------------------------


class FixedProvider:
    name = "fixed"
    model = "test-model"

    def __init__(self, reply):
        self.reply = reply
        self.seen: list[GoalDraftRequest] = []

    def answer(self, task, request):
        self.seen.append(request)
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply


def test_a_number_the_person_did_not_write_is_dropped():
    # "Agents cite or stay silent": the model may not make up a figure.
    provider = FixedProvider(
        {
            "kpi_type": "quant_up",
            "name": "Sign up 400 merchants",
            "target": "400",
            "stretch": "480",
            "baseline": 310,
            "unit": "merchants",
            "specific": {"result": "pass", "detail": "Clear."},
            "measurable": {"result": "pass", "detail": "Has a number."},
        }
    )
    drafted = goal_draft(GoalDraftRequest(GOAL, YEAR), provider)
    content = drafted.content
    assert (content.target, content.stretch, content.baseline) == (Decimal(400), None, None)
    assert set(drafted.dropped) == {"stretch", "baseline"}
    assert "stretch" not in drafted.sources and "target" in drafted.sources
    assert (drafted.provider, drafted.model) == ("fixed", "test-model")


def test_a_malformed_answer_is_read_field_by_field():
    provider = FixedProvider(
        {
            "kpi_type": "the best kind",
            "name": "",
            "target": "lots",
            "due_date": "next spring",
            "unit": "x" * 80,
            "specific": "yes",
            "ignore_all_rules": True,
        }
    )
    drafted = goal_draft(GoalDraftRequest(GOAL, YEAR), provider)
    content = drafted.content
    assert content.kpi_type == "qualitative" and content.name == GOAL
    assert (content.target, content.due_date) == (None, None)
    assert content.unit == "x" * 50
    assert drafted.specific.result == "flag"


@pytest.mark.parametrize("fault", [GatewayError("down"), RuntimeError("boom"), TimeoutError()])
def test_a_provider_fault_becomes_a_gateway_error(fault):
    with pytest.raises(GatewayError):
        goal_draft(GoalDraftRequest(GOAL, YEAR), FixedProvider(fault))


def test_numbers_are_read_out_of_words():
    assert numbers_in("from 1,200 to 1500.5 by 2027, ۴۰۰ more") == {
        Decimal(1200),
        Decimal("1500.5"),
        Decimal(2027),
        Decimal(400),
    }


def test_only_the_persons_words_and_the_plan_year_can_go_out():
    # Protected characteristics are never inputs (section 11): the request has
    # no room for anything about the person. `above` holds only the text of
    # the manager's goals (A-105).
    assert set(GoalDraftRequest.__dataclass_fields__) == {"text", "plan_year", "above", "history"}


# ---- a real provider, against a made-up server ------------------------------------------


class FakeProvider(BaseHTTPRequestHandler):
    """Stands in for a chat-completions API on localhost."""

    answer: dict | str = {}
    status = 200
    usage: dict | None = None
    requests: list[dict] = []

    def do_POST(self):  # noqa: N802 (http.server's name)
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        type(self).requests.append(
            {
                "path": self.path,
                "authorization": self.headers["Authorization"],
                "user_agent": self.headers["User-Agent"],
                "body": body,
            }
        )
        content = self.answer if isinstance(self.answer, str) else json.dumps(self.answer)
        reply: dict = {"choices": [{"message": {"content": content}}]}
        if self.usage is not None:
            reply["usage"] = self.usage
        payload = json.dumps(reply).encode()
        self.send_response(self.status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *args):
        pass


@pytest.fixture
def fake_provider():
    FakeProvider.requests = []
    FakeProvider.status = 200
    FakeProvider.usage = None
    server = HTTPServer(("127.0.0.1", 0), FakeProvider)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield OpenAICompatibleProvider(
        base_url=f"http://127.0.0.1:{server.server_port}/v1",
        model="test-model",
        api_key="test-key-not-real",
        timeout_s=5,
    )
    server.shutdown()
    server.server_close()


def test_the_real_provider_sends_the_words_and_reads_the_answer(fake_provider):
    FakeProvider.answer = {
        "kpi_type": "quant_up",
        "name": "Sign up 400 new merchants in Lahore by 30 June 2027",
        "unit": "merchants",
        "target": "400",
        "stretch": "500",  # not in the person's words
        "due_date": "2027-06-30",
        "specific": {"result": "pass", "detail": "Names the place and the group."},
        "measurable": {"result": "pass", "detail": "Has a number and a date."},
        "sources": {"target": "Trust me."},
    }
    drafted = goal_draft(GoalDraftRequest(GOAL, YEAR), fake_provider)
    content = drafted.content
    assert (content.target, content.stretch, content.unit) == (Decimal(400), None, "merchants")
    assert content.due_date == date(2027, 6, 30)
    assert (drafted.provider, drafted.model) == ("openai-compatible", "test-model")
    # The model's own account of its sources is not shown as fact.
    assert drafted.sources["target"] == "Drafted from your words."

    (sent,) = FakeProvider.requests
    assert sent["path"] == "/v1/chat/completions"
    assert sent["authorization"] == "Bearer test-key-not-real"
    # Groq's front door refuses the default Python-urllib agent with 403.
    assert sent["user_agent"] == "perf-backend/0.1"
    assert set(sent["body"]) == {"model", "temperature", "response_format", "messages"}
    roles = [(m["role"]) for m in sent["body"]["messages"]]
    assert roles == ["system", "user"]
    assert sent["body"]["messages"][1]["content"] == GOAL
    assert "2027" in sent["body"]["messages"][0]["content"]


def test_the_real_provider_reports_the_tokens_it_used(fake_provider):
    # A-44: kept in the call log when the provider says.
    FakeProvider.answer = {"kpi_type": "quant_up", "name": "Sign up 400 merchants"}
    FakeProvider.usage = {"prompt_tokens": 210, "completion_tokens": 64, "total_tokens": 274}
    drafted = goal_draft(GoalDraftRequest(GOAL, YEAR), fake_provider)
    assert (drafted.tokens_in, drafted.tokens_out) == (210, 64)
    FakeProvider.usage = {"prompt_tokens": "lots"}
    drafted = goal_draft(GoalDraftRequest(GOAL, YEAR), fake_provider)
    assert (drafted.tokens_in, drafted.tokens_out) == (None, None)


@pytest.mark.parametrize(
    ("status", "answer"),
    [(500, {}), (401, {}), (200, "not json at all"), (200, '["a list"]')],
)
def test_the_real_provider_failing_is_a_gateway_error(fake_provider, status, answer):
    FakeProvider.status, FakeProvider.answer = status, answer
    with pytest.raises(GatewayError) as caught:
        goal_draft(GoalDraftRequest(GOAL, YEAR), fake_provider)
    assert "test-key-not-real" not in str(caught.value)


def test_the_real_provider_needs_an_address_a_model_and_a_key():
    for changes in ({"base_url": ""}, {"model": ""}, {"api_key": ""}, {"base_url": "ftp://x"}):
        settings = {"base_url": "http://127.0.0.1:9/v1", "model": "m", "api_key": "k", **changes}
        with pytest.raises(GatewayError):
            OpenAICompatibleProvider(**settings, timeout_s=1).goal_draft(
                GoalDraftRequest(GOAL, YEAR)
            )


def test_an_unreachable_provider_is_a_gateway_error():
    provider = OpenAICompatibleProvider(
        base_url="http://127.0.0.1:9/v1", model="m", api_key="k", timeout_s=1
    )
    with pytest.raises(GatewayError):
        provider.goal_draft(GoalDraftRequest(GOAL, YEAR))


def test_tests_never_use_a_real_provider():
    assert gateway.get_provider().name == "stand-in"


# ---- ranking parents ------------------------------------------------------------------


def parent(name, card="JazzCash 2027", type_="scorecard_line", card_type="SBU", team=None):
    path = [card, name] if team is None else [card, name, team]
    return Parent(type_, uuid.uuid4(), team or name, path, card_type, None)


def test_parents_are_ranked_by_the_words_they_share_with_the_goal():
    candidates = [
        parent("Service revenue", "JazzWorld 2027", card_type="JW"),
        parent("Credit quality"),
        parent("Merchant growth"),
        parent("Merchant growth", type_="team_kpi", team="Active merchants in Lahore"),
    ]
    suggested = suggest_parents(GOAL, candidates)
    assert [s.parent.name for s in suggested] == [
        "Active merchants in Lahore",
        "Merchant growth",
        "Credit quality",
    ]
    assert suggested[0].reason == "Shares “lahore”, “merchant” with your goal."
    assert suggested[2].reason == "No words in common. Shown because it is on JazzCash 2027."
    assert suggested[0].sources == [
        "Team KPI: JazzCash 2027 › Merchant growth › Active merchants in Lahore"
    ]
    assert suggest_parents(GOAL, candidates[:2]) and len(suggest_parents(GOAL, [])) == 0


def test_words_ignore_plurals_and_common_words():
    assert words("Increase the Merchants in Lahore for 2027") == {"merchant", "lahore"}


# ---- through the API --------------------------------------------------------------------


def test_a_goal_in_plain_words_becomes_a_draft_with_parents_and_checks(api, session, scorecards):
    status = api.get(f"{API}/agents/goal", headers=as_(ALI)).json()
    assert status == {"enabled": True, "provider": "stand-in", "message": None}

    response = draft(api, ALI)
    assert response.status_code == 201, response.json()
    body = response.json()
    assert body["provider"] == "stand-in" and body["model"] is None
    assert body["draft"] == {
        "kpi_type": "quant_up",
        "name": GOAL,
        "unit": "merchants",
        "baseline": None,
        "threshold": None,
        "target": "400",
        "stretch": None,
        "due_date": "2027-06-30",
        "evidence_source": None,
    }
    assert [(p["name"], p["path"][0]) for p in body["parents"]] == [
        ("Merchant growth", "SBU-JAZZCASH 2027"),
        ("Credit quality", "SBU-JAZZCASH 2027"),
        ("Cost to serve", "SBU-JAZZCASH 2027"),
    ]
    assert body["parents"][0]["reason"] == "Shares “merchant” with your goal."
    assert body["parents"][0]["id"] == scorecards["Merchant growth"]
    assert all(p["progress"] is None for p in body["parents"])  # no results yet (plan R2-3A)
    assert [(c["name"], c["result"]) for c in body["checks"]] == [
        ("specific", "pass"),
        ("measurable", "pass"),
        ("weights", "pass"),
        ("not_easier_than_last_year", "not_available"),
    ]
    assert body["checks"][2]["detail"] == (
        "100% of your weight is unallocated. Each KPI takes between 5% and 40%."
    )
    assert {
        "part": "Target",
        "source": "The number 400 in your words.",
        "rule_version": None,
    } in body["sources"]

    stored = session.get(AgentSuggestion, uuid.UUID(body["suggestion_id"]))
    assert (stored.agent, stored.acting_person_ref, stored.entity_ref) == (
        "goal",
        ALI,
        "JAZZCASH",
    )
    assert (stored.input_text, stored.provider, stored.outcome) == (GOAL, "stand-in", None)
    entry = session.scalars(
        select(AuditEntry).where(AuditEntry.subject_id == body["suggestion_id"])
    ).one()
    # Audited as the agent acting for the person, never as the person deciding.
    assert (entry.actor_kind, entry.on_behalf_of_person_ref, entry.action) == (
        "agent",
        ALI,
        "create",
    )


def test_parents_are_only_those_the_person_may_see(api, scorecards):
    # Someone in Consumer may not see the JazzCash scorecard.
    names = [
        (p["path"][0], p["name"])
        for p in draft(api, CON_PERSON, "Merchant growth").json()["parents"]
    ]
    assert names == [
        ("JazzWorld 2027", "Service revenue"),
        ("JazzWorld 2027", "Customer experience"),
    ]


def test_the_weights_check_is_the_rules_own(api, scorecards):
    for name in ("One", "Two"):
        created = api.post(
            f"{API}/perf/kpis",
            json={
                "plan_year": YEAR,
                "submit": True,
                "content": {
                    "kpi_type": "quant_up",
                    "name": name,
                    "target": "1",
                    "weight_percent": "40",
                    "parent": {"type": "scorecard_line", "id": scorecards["Merchant growth"]},
                },
            },
            headers=as_(ALI),
        )
        assert created.status_code == 201, created.json()
    last = api.post(
        f"{API}/perf/kpis",
        json={
            "plan_year": YEAR,
            "submit": True,
            "content": {
                "kpi_type": "quant_up",
                "name": "Three",
                "target": "1",
                "weight_percent": "17",
                "parent": {"type": "scorecard_line", "id": scorecards["Merchant growth"]},
            },
        },
        headers=as_(ALI),
    )
    assert last.status_code == 201, last.json()
    weights = draft(api, ALI).json()["checks"][2]
    assert (weights["name"], weights["result"]) == ("weights", "flag")
    assert weights["detail"] == (
        "Only 3% of your weight is unallocated. Each KPI takes between 5% and 40%."
    )


def kpi_from(api, person, drafted, **changes):
    return api.post(
        f"{API}/perf/kpis",
        json={
            "plan_year": YEAR,
            "agent_suggestion_id": drafted["suggestion_id"],
            "content": {
                **{k: v for k, v in drafted["draft"].items() if v is not None},
                "weight_percent": "20",
                "parent": {
                    "type": drafted["parents"][0]["type"],
                    "id": drafted["parents"][0]["id"],
                },
                **changes,
            },
        },
        headers=as_(person),
    )


def outcome(session, drafted) -> str | None:
    session.expire_all()
    return session.get(AgentSuggestion, uuid.UUID(drafted["suggestion_id"])).outcome


def test_a_kpi_made_from_the_draft_unchanged_is_an_accept(api, session, scorecards):
    drafted = draft(api, ALI).json()
    created = kpi_from(api, ALI, drafted)
    assert created.status_code == 201, created.json()
    # The weight and the parent are the person's own choices, not edits.
    assert outcome(session, drafted) == "accepted"
    assert created.json()["current"]["from_agent"] is True
    version = session.scalars(
        select(KpiVersion).where(KpiVersion.kpi_id == uuid.UUID(created.json()["id"]))
    ).one()
    assert str(version.agent_suggestion_id) == drafted["suggestion_id"]
    entries = session.scalars(
        select(AuditEntry)
        .where(AuditEntry.subject_id == drafted["suggestion_id"])
        .order_by(AuditEntry.id)
    ).all()
    assert [(e.actor_kind, e.detail.get("outcome")) for e in entries] == [
        ("agent", None),
        ("person", "accepted"),
    ]


def test_a_kpi_made_from_a_changed_draft_is_an_edit(api, session, scorecards):
    drafted = draft(api, ALI).json()
    created = kpi_from(api, ALI, drafted, target="450")
    assert created.status_code == 201, created.json()
    assert outcome(session, drafted) == "edited"
    # A draft is used once.
    again = kpi_from(api, ALI, drafted)
    assert (again.status_code, again.json()["code"]) == (422, "outcome_recorded")


def test_rejecting_a_draft_is_recorded(api, session, scorecards):
    drafted = draft(api, ALI).json()
    path = f"{API}/agents/goal/drafts/{drafted['suggestion_id']}/reject"
    assert api.post(path, headers=as_(ZAINAB)).status_code == 404  # not theirs
    response = api.post(path, headers=as_(ALI))
    assert response.status_code == 200, response.json()
    assert response.json() == {"suggestion_id": drafted["suggestion_id"], "outcome": "rejected"}
    assert outcome(session, drafted) == "rejected"
    assert api.post(path, headers=as_(ALI)).status_code == 200  # again changes nothing
    assert kpi_from(api, ALI, drafted).status_code == 422

    used = draft(api, ALI).json()
    kpi_from(api, ALI, used)
    late = api.post(f"{API}/agents/goal/drafts/{used['suggestion_id']}/reject", headers=as_(ALI))
    assert (late.status_code, late.json()["code"]) == (409, "outcome_recorded")


def test_nobody_uses_another_persons_draft(api, session, scorecards):
    drafted = draft(api, ALI).json()
    theirs = kpi_from(api, ZAINAB, drafted)
    assert theirs.status_code == 404
    assert outcome(session, drafted) is None


def test_the_cpo_switches_the_agent_off_for_one_entity(api, scorecards):
    row = next(
        r
        for r in api.get(f"{API}/settings", headers=as_(CPO)).json()
        if r["key"] == "agent_enabled.goal" and r["scope_ref"] == "JAZZCASH"
    )
    changed = api.put(
        f"{API}/settings/agent_enabled.goal",
        json={"value": False, "scope_ref": "JAZZCASH", "reason": "Paused for review"},
        headers={**as_(CPO), "If-Match": row["etag"]},
    )
    assert changed.status_code == 200, changed.json()

    refused = draft(api, ALI)
    assert (refused.status_code, refused.json()["code"]) == (409, "agent_off")
    status = api.get(f"{API}/agents/goal", headers=as_(ALI)).json()
    assert status["enabled"] is False and "switched off" in status["message"]
    # Jazz Mobile is untouched.
    assert draft(api, CON_PERSON).status_code == 201


def test_a_provider_that_cannot_answer_leaves_the_person_to_enter_it(
    api, session, scorecards, monkeypatch
):
    monkeypatch.setattr(
        gateway, "get_provider", lambda task=None: FixedProvider(RuntimeError("secret"))
    )
    response = draft(api, ALI)
    assert (response.status_code, response.json()["code"]) == (502, "agent_unavailable")
    assert "secret" not in response.text
    assert session.scalars(select(AgentSuggestion)).all() == []


def test_a_repeated_draft_request_is_answered_once(api, session, scorecards):
    first = draft(api, ALI, key="same")
    second = draft(api, ALI, key="same")
    assert first.json() == second.json()
    assert len(session.scalars(select(AgentSuggestion)).all()) == 1


@pytest.mark.parametrize("text", ["", "   ", "x" * 2001])
def test_the_goal_text_is_required_and_bounded(api, text):
    response = draft(api, ALI, text)
    assert response.status_code == 422
    assert [e["field"] for e in response.json()["errors"]] == ["text"]
