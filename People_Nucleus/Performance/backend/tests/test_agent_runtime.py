"""The agent runtime (plan R2-1B): the two off switches (R-07, A-45), the call
log (A-44; NFR-08 `*`), what is kept of what was shown, and `GET /agents`.

People from the made-up organisation: P012 Ali (JazzCash), P022 (Jazz
Mobile), P002 the CPO, P030 an HRBP."""

import dataclasses
import uuid
from dataclasses import dataclass

import pytest
from sqlalchemy import select, text

from app.agents import gateway, registry, runtime
from app.agents.gateway import Confidence, Reading, Task
from app.agents.models import AgentCall, AgentSuggestion
from app.platform import runtime_settings
from app.platform.problems import ProblemError

CPO, HRBP, ALI, CON_PERSON = "P002", "P030", "P012", "P022"
API = "/api/v1"
GOAL = "Sign up 400 new merchants in Lahore by end of June"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


def switch(session, key, on, scope_ref=None):
    runtime_settings.change(
        session, key=key, value=on, scope_ref=scope_ref, reason="Test", changed_by=CPO
    )
    # Committed, as the settings API does: a later failed request rolls back
    # only its own work (in tests, a savepoint).
    session.commit()


def draft(api, person=ALI):
    return api.post(
        f"{API}/agents/goal/drafts", json={"plan_year": 2027, "text": GOAL}, headers=as_(person)
    )


def calls(session, person=ALI) -> list[AgentCall]:
    return list(
        session.scalars(
            select(AgentCall).where(AgentCall.acting_person_ref == person).order_by(AgentCall.id)
        )
    )


# ---- the switches (R-07, A-45) ---------------------------------------------------------------


def test_an_agent_is_on_only_when_both_its_switches_are_on(session):
    assert runtime.enabled(session, "goal", "JAZZCASH")
    switch(session, "agent_enabled_everywhere.goal", False)
    assert not runtime.enabled(session, "goal", "JAZZCASH")
    assert not runtime.enabled(session, "goal", "JAZZ-MOBILE")
    switch(session, "agent_enabled_everywhere.goal", True)
    switch(session, "agent_enabled.goal", False, "JAZZCASH")
    assert not runtime.enabled(session, "goal", "JAZZCASH")
    assert runtime.enabled(session, "goal", "JAZZ-MOBILE")


def test_an_agent_not_built_yet_is_never_on(session, monkeypatch):
    # A-41: its switches exist, set to on, but there is nothing to switch on.
    # Every agent is built since plan R2-3C, so one is marked unbuilt here.
    assert runtime.enabled(session, "forecast", "JAZZCASH")  # built in plan R2-3C
    spec = registry.AGENT_SPECS["forecast"]
    monkeypatch.setitem(registry.AGENT_SPECS, "forecast", dataclasses.replace(spec, live=False))
    assert runtime_settings.get(session, "agent_enabled.forecast", "JAZZCASH") is True
    assert not runtime.enabled(session, "forecast", "JAZZCASH")
    assert runtime.enabled(session, "feedback", "JAZZCASH")  # built in plan R2-2C
    assert not runtime.enabled(session, "goal", None)  # no entity: no agent


def test_switched_off_everywhere_the_person_carries_on_by_hand(api, session):
    switch(session, "agent_enabled_everywhere.goal", False)
    refused = draft(api)
    assert (refused.status_code, refused.json()["code"]) == (409, "agent_off")
    status = api.get(f"{API}/agents/goal", headers=as_(ALI)).json()
    assert status["enabled"] is False
    # The call is logged although the request failed.
    (row,) = calls(session)
    assert (row.result, row.provider, row.entity_ref) == ("switched_off", None, "JAZZCASH")


# ---- the call log (A-44) -----------------------------------------------------------------------


class FixedProvider:
    name = "fixed"
    model = "test-model"

    def __init__(self, reply):
        self.reply = reply

    def answer(self, task, request):
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply


def test_an_answered_call_is_logged_and_linked_to_what_was_shown(api, session):
    body = draft(api).json()
    (row,) = calls(session)
    assert (row.agent, row.task, row.result, row.provider) == (
        "goal",
        "goal.draft",
        "answered",
        "stand-in",
    )
    assert row.latency_ms is not None
    suggestion = session.get(AgentSuggestion, uuid.UUID(body["suggestion_id"]))
    assert suggestion.agent_call_id == row.id
    assert suggestion.output_kind == "kpi_draft"
    assert suggestion.output["confidence"] == body["confidence"]
    assert body["confidence"]["level"] == "high"


def test_a_provider_that_fails_is_logged_although_the_request_fails(api, session, monkeypatch):
    monkeypatch.setattr(
        gateway, "get_provider", lambda task=None: FixedProvider(RuntimeError("secret"))
    )
    response = draft(api)
    assert (response.status_code, response.json()["code"]) == (502, "agent_unavailable")
    (row,) = calls(session)
    assert (row.result, row.provider, row.latency_ms) == ("provider_failed", "fixed", None)
    assert session.scalars(select(AgentSuggestion)).all() == []


@dataclass(frozen=True)
class NoteRequest:
    facts: str


SILENT = Task(
    name="test.runtime.silent",
    agent="goal",
    output_kind="kpi_draft",
    request_type=NoteRequest,
    messages=lambda request: [],
    read=lambda request, body: Reading(body, sources={}),
    confidence=lambda reading: Confidence("low", "Test."),
)


def test_an_answer_that_cannot_be_shown_is_a_citation_failure(
    policy, actor_for, session, monkeypatch
):
    monkeypatch.setattr(gateway, "get_provider", lambda task=None: FixedProvider({"note": "x"}))
    with pytest.raises(ProblemError) as caught:
        runtime.call(policy, actor_for(ALI), SILENT, NoteRequest("x"))
    assert (caught.value.status, caught.value.code) == (502, "agent_unavailable")
    (row,) = session.info["keep_on_failure"]
    assert (row.result, row.provider, row.model) == ("citation_failure", "fixed", "test-model")
    assert row.latency_ms is not None


def test_the_call_log_cannot_be_changed(api, session):
    draft(api)
    with pytest.raises(Exception, match="append-only"), session.begin_nested():
        session.execute(text("UPDATE agent_call SET result = 'answered'"))


def test_a_transcript_is_referenced_never_copied(policy, actor_for, session, monkeypatch):
    # A suggestion may keep a reference instead of the input itself (P-05).
    monkeypatch.setattr(
        gateway,
        "get_provider",
        lambda task=None: FixedProvider({"kpi_type": "qualitative", "name": "x"}),
    )
    from app.agents.goal_task import GOAL_DRAFT, GoalDraftRequest

    called = runtime.call(policy, actor_for(ALI), GOAL_DRAFT, GoalDraftRequest("x", 2027))
    kept = runtime.keep(
        session,
        actor_for(ALI),
        called,
        output={},
        sources={},
        input_ref=("transcript", "T-1"),
    )
    assert (kept.input_text, kept.input_ref_type, kept.input_ref_id) == (None, "transcript", "T-1")


# ---- GET /agents ---------------------------------------------------------------------------------


def test_everyone_sees_each_agent_for_their_own_entity(api, session):
    switch(session, "agent_enabled.goal", False, "JAZZCASH")
    mine = {r["agent"]: r for r in api.get(f"{API}/agents", headers=as_(ALI)).json()}
    assert list(mine) == [
        "goal",
        "feedback",
        "voice",
        "forecast",
        "calibration",
        "increment",
        "pay_explainer",
    ]
    assert (mine["goal"]["enabled"], mine["goal"]["live"]) == (False, True)
    assert "switched off" in mine["goal"]["message"]
    assert (mine["feedback"]["live"], mine["feedback"]["message"]) == (True, None)
    # A-65: the Feedback Agent is answered inside the backend whatever is configured.
    assert mine["feedback"]["provider"] == "stand-in"
    # Built in plan R2-3C; its note is answered by the stand-in for now (A-144).
    assert (mine["forecast"]["live"], mine["forecast"]["message"]) == (True, None)
    assert mine["forecast"]["provider"] == "stand-in"
    assert mine["forecast"]["label"] == "Scorecard Forecast Agent"
    theirs = {r["agent"]: r for r in api.get(f"{API}/agents", headers=as_(CON_PERSON)).json()}
    assert theirs["goal"]["enabled"] is True and theirs["goal"]["message"] is None
    # Nothing about any other entity is in the answer.
    assert all(
        set(r) == {"agent", "label", "live", "enabled", "provider", "message"}
        for r in mine.values()
    )


def test_signed_out_callers_get_nothing(client):
    assert client.get(f"{API}/agents").status_code == 401
