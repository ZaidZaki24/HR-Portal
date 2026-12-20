"""The voice assistant's reliability (docs/voice_reliability_plan.md, VR-1 to
VR-3): each test pins a finding of the 21 Oct 2026 investigation.

- H1: what earlier turns read reaches the next turn, so Alex never disowns
  an answer it read ("I made them up").
- H2, H3, H7: claims are bound to what they are about; a failed sentence is
  answered again once; the fallback says what is true; a cut-off answer is
  not spoken.
- H5, H6, H8, H9, H10: repeated requests, echoes, polluted history, other
  plan years and expired sessions.
"""

import json
import time
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
import test_voice
from sqlalchemy import func, select
from test_voice import (
    ALI,
    MANAGER,
    VOICE,
    YEAR,
    ZAINAB,
    Scripted,
    as_,
    brain_client,  # noqa: F401 (fixture)
    completion,
    converse_with,
)

from app.agents.models import AgentCall
from app.agents.voice_providers import Done, TextDelta, ToolCall, ToolStarting, _cached
from app.voice import actions, brain, conversation, llm_app
from app.voice import session as voice_session
from app.voice.grounding import FALLBACK, NOT_CHECKED, Grounds, spelled_out
from app.voice.models import VoiceConversation

# The voice tests' fixtures: their settings and fresh limits apply here too.
voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
line = test_voice.line

GOAL = "Onboard merchants in Lahore"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def token_for(person: str, now: float | None = None) -> str:
    return voice_session.token_for(voice_session.mint(person, now=now))


def live(token: str) -> conversation.Live:
    return conversation.Live(token, voice_session.verify(token).expires_at)


def blocks_seen(model: Scripted, step: int = 0) -> list[dict[str, Any]]:
    return [
        block
        for message in model.seen[step]
        if isinstance(message["content"], list)
        for block in message["content"]
    ]


def answer(model_steps, monkeypatch, policy, actor, said="How am I doing?"):
    model = Scripted(model_steps)
    return converse_with(monkeypatch, policy, actor, model, said), model


# ---- H1: what earlier turns read reaches the next turn ----------------------------------


def two_turns(monkeypatch, policy, actor_for, token: str | None):
    me = actor_for(ALI)
    first = Scripted([[ToolCall("t1", "my_kpis", {})], [TextDelta(f"Your one goal is {GOAL}.")]])
    monkeypatch.setattr(brain.gateway, "voice_provider", lambda: first)
    said = brain.converse(
        policy,
        me,
        [{"role": "user", "content": "What are my goals?"}],
        plan_year=YEAR,
        live=live(token) if token else None,
    )
    second = Scripted([[TextDelta(f"Yes, {GOAL} came from your KPIs in the portal.")]])
    monkeypatch.setattr(brain.gateway, "voice_provider", lambda: second)
    history = [
        {"role": "user", "content": "What are my goals?"},
        {"role": "assistant", "content": said.text},
        {"role": "user", "content": "Did you get those from the portal?"},
    ]
    again = brain.converse(policy, me, history, plan_year=YEAR, live=live(token) if token else None)
    return said, second, again


def test_the_next_turn_sees_what_the_last_one_read(api, monkeypatch, policy, actor_for, line):
    said, model, again = two_turns(monkeypatch, policy, actor_for, token_for(ALI))
    assert said.result == "answered"
    seen = blocks_seen(model)
    uses = [b for b in seen if b.get("type") == "tool_use"]
    results = [b for b in seen if b.get("type") == "tool_result"]
    assert [u["name"] for u in uses] == ["my_kpis"]
    assert GOAL in results[0]["content"] and "75.0%" in results[0]["content"]
    # In order: the question, the read, its result, the answer that was heard.
    roles = [m["role"] for m in model.seen[0]]
    assert roles == ["user", "assistant", "user", "assistant", "user"]
    # And the answer about it is backed: spoken, not withheld.
    assert again.result == "answered" and GOAL in again.text


def test_without_a_session_the_next_turn_has_only_words(api, monkeypatch, policy, actor_for, line):
    _, model, again = two_turns(monkeypatch, policy, actor_for, None)
    assert not [b for b in blocks_seen(model) if b.get("type") == "tool_result"]
    # Nothing backs the goal's name now: it is not stated as fact.
    assert again.result == "citation_failure"


def test_elevenlabs_history_gets_its_reads_back(api, brain_client, monkeypatch, line):  # noqa: F811
    token = token_for(ALI)
    first = Scripted([[ToolCall("t1", "my_kpis", {})], [TextDelta(f"Your one goal is {GOAL}.")]])
    monkeypatch.setattr(brain.gateway, "voice_provider", lambda: first)
    asked = [
        {"role": "system", "content": "ElevenLabs' own prompt."},
        {"role": "assistant", "content": "Hi Ali, I'm Alex. What would you like to know?"},
        {"role": "user", "content": "What are my goals?"},
    ]
    assert completion(brain_client, token, messages=asked).status_code == 200
    second = Scripted([[TextDelta("They came from your KPIs.")]])
    monkeypatch.setattr(brain.gateway, "voice_provider", lambda: second)
    # As ElevenLabs sends it next: what it spoke (filler included), its own
    # client-tool call and that tool's answer.
    later = [
        *asked,
        {
            "role": "assistant",
            "content": f"One moment... Your one goal is {GOAL}.",
            "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "portal_ui"}}],
        },
        {"role": "tool", "tool_call_id": "c1", "content": "done"},
        {"role": "user", "content": "Where did you get those?"},
    ]
    assert completion(brain_client, token, messages=later).status_code == 200
    results = [b for b in blocks_seen(second) if b.get("type") == "tool_result"]
    assert results and GOAL in results[0]["content"]
    heard = [m["content"] for m in second.seen[0] if m["role"] == "assistant"]
    assert heard[-1] == f"Your one goal is {GOAL}."  # the holding phrase left out (H8)


def test_it_never_disowns_what_it_read(api, monkeypatch, policy, actor_for, line):
    token = token_for(ALI)
    me = actor_for(ALI)
    first = Scripted([[ToolCall("t1", "my_kpis", {})], [TextDelta(f"Your one goal is {GOAL}.")]])
    monkeypatch.setattr(brain.gateway, "voice_provider", lambda: first)
    said = brain.converse(
        policy, me, [{"role": "user", "content": "My goals?"}], plan_year=YEAR, live=live(token)
    )
    denial = Scripted(
        [
            [TextDelta("I didn't get them from the portal. I made them up.")],
            [TextDelta("They came from your KPIs in the portal.")],
        ]
    )
    monkeypatch.setattr(brain.gateway, "voice_provider", lambda: denial)
    history = [
        {"role": "user", "content": "My goals?"},
        {"role": "assistant", "content": said.text},
        {"role": "user", "content": "Did you make those up?"},
    ]
    again = brain.converse(policy, me, history, plan_year=YEAR, live=live(token))
    assert again.result == "answered"
    assert again.text == "They came from your KPIs in the portal."
    assert "made them up" not in again.text


def test_admitting_it_had_nothing_is_not_a_denial(monkeypatch, policy, actor_for):
    result, _ = answer(
        [[TextDelta("I didn't get that from the portal, so I can't say.")]],
        monkeypatch,
        policy,
        actor_for(ALI),
    )
    assert result.result == "answered"


# ---- the live transcript: kept only while the session lasts (A-109) ---------------------


def test_the_transcript_is_encrypted_and_only_the_session_reads_it(
    api, monkeypatch, session, policy, actor_for, line
):
    token = token_for(ALI)
    two_turns(monkeypatch, policy, actor_for, token)
    row = session.get(VoiceConversation, conversation.key_for(token))
    assert row is not None and row.person_ref == ALI
    assert GOAL.encode() not in row.ciphertext and token not in row.key
    expires = voice_session.verify(token).expires_at
    assert conversation.load(session, token, ALI, expires).turns
    # Another person, or another session of the same person, reads nothing.
    assert not conversation.load(session, token, ZAINAB, expires).turns
    assert not conversation.load(session, token_for(ALI), ALI, expires).turns


def test_closing_the_panel_deletes_the_transcript(api, monkeypatch, session, policy, actor_for):
    token = token_for(ALI)
    memory = conversation.load(session, token, ALI, voice_session.verify(token).expires_at)
    memory.turns.append(conversation.StoredTurn(asked="Hello", spoken="Hi."))
    conversation.save(session, token, memory)
    # Someone else cannot end it.
    other = api.post(f"{VOICE}/sessions/end", json={"session": token}, headers=as_(ZAINAB))
    assert other.json() == {"ended": False}
    ended = api.post(f"{VOICE}/sessions/end", json={"session": token}, headers=as_(ALI))
    assert ended.status_code == 200 and ended.json() == {"ended": True}
    assert session.get(VoiceConversation, conversation.key_for(token)) is None


def test_a_new_session_ends_the_old_ones(api, session):
    old = token_for(ALI)
    memory = conversation.load(session, old, ALI, voice_session.verify(old).expires_at)
    memory.turns.append(conversation.StoredTurn(asked="Hello", spoken="Hi."))
    conversation.save(session, old, memory)
    opened = api.post(f"{VOICE}/sessions", headers=as_(ALI))
    assert opened.status_code == 200
    assert session.get(VoiceConversation, conversation.key_for(old)) is None


def test_expired_transcripts_are_purged(session):
    token = token_for(ALI)
    memory = conversation.load(session, token, ALI, voice_session.verify(token).expires_at)
    memory.turns.append(conversation.StoredTurn(asked="Hello"))
    conversation.save(session, token, memory)
    row = session.get(VoiceConversation, conversation.key_for(token))
    row.expires_at = datetime.now(UTC) - timedelta(minutes=1)
    session.flush()
    assert conversation.purge_expired(session) == 1
    assert session.scalar(select(func.count()).select_from(VoiceConversation)) == 0


def test_the_typed_path_keeps_the_session_too(api, monkeypatch, line):
    token = api.post(f"{VOICE}/sessions", headers=as_(ALI)).json()["voice_token"]
    first = Scripted([[ToolCall("t1", "my_kpis", {})], [TextDelta(f"Your one goal is {GOAL}.")]])
    monkeypatch.setattr(brain.gateway, "voice_provider", lambda: first)
    said = api.post(
        f"{VOICE}/turn",
        json={
            "messages": [{"role": "user", "content": "Goals?"}],
            "plan_year": YEAR,
            "session": token,
        },
        headers=as_(ALI),
    ).json()
    second = Scripted([[TextDelta(f"{GOAL} is from your KPIs.")]])
    monkeypatch.setattr(brain.gateway, "voice_provider", lambda: second)
    history = [
        {"role": "user", "content": "Goals?"},
        {"role": "assistant", "content": said["reply"]},
        {"role": "user", "content": "From where?"},
    ]
    again = api.post(
        f"{VOICE}/turn",
        json={"messages": history, "plan_year": YEAR, "session": token},
        headers=as_(ALI),
    ).json()
    assert again["result"] == "answered"
    # Someone else's session token is ignored: their reads are not lent out.
    third = Scripted([[TextDelta(f"{GOAL} is from your KPIs.")]])
    monkeypatch.setattr(brain.gateway, "voice_provider", lambda: third)
    stolen = api.post(
        f"{VOICE}/turn",
        json={"messages": history, "plan_year": YEAR, "session": token},
        headers=as_(ZAINAB),
    ).json()
    assert stolen["result"] == "citation_failure"


# ---- H2: claims bound to what they are about ---------------------------------------------


def test_a_number_said_as_the_wrong_field_is_withheld(api, monkeypatch, policy, actor_for, line):
    # 20% is the KPI's weight; its progress is 75.0%.
    result, _ = answer(
        [[ToolCall("t1", "my_kpis", {})], [TextDelta(f"{GOAL} is at 20% of target.")]],
        monkeypatch,
        policy,
        actor_for(ALI),
    )
    assert result.result == "citation_failure"
    right, _ = answer(
        [[ToolCall("t1", "my_kpis", {})], [TextDelta(f"{GOAL} is at 75.0% of target.")]],
        monkeypatch,
        policy,
        actor_for(ALI),
    )
    assert right.result == "answered"


def test_a_goal_it_did_not_read_is_not_listed(api, monkeypatch, policy, actor_for, line):
    result, _ = answer(
        [
            [ToolCall("t1", "my_kpis", {})],
            [TextDelta(f"Your goals are {GOAL} and Grow wallet usage in Karachi.")],
        ],
        monkeypatch,
        policy,
        actor_for(ALI),
    )
    assert result.result == "citation_failure"
    # Its own words for a goal it did read are fine.
    fine, _ = answer(
        [[ToolCall("t1", "my_kpis", {})], [TextDelta("Your goals are the Lahore merchants one.")]],
        monkeypatch,
        policy,
        actor_for(ALI),
    )
    assert fine.result == "answered"


def test_with_nothing_read_no_fact_about_the_portal(monkeypatch, policy, actor_for):
    result, _ = answer(
        [[TextDelta("You have three goals: grow merchants, improve retention and cut churn.")]],
        monkeypatch,
        policy,
        actor_for(ALI),
        "My goals?",
    )
    assert result.result == "citation_failure" and result.text == NOT_CHECKED


@pytest.mark.parametrize(
    "fine",
    [
        "I can go through your KPIs or your team.",
        "Would you like me to open your goals?",
        "Hello! What would you like to know?",
    ],
)
def test_offers_and_greetings_need_nothing_read(monkeypatch, policy, actor_for, fine):
    result, _ = answer([[TextDelta(fine)]], monkeypatch, policy, actor_for(ALI), "Hi")
    assert result.result == "answered", fine


def test_numbers_in_words_are_numbers(monkeypatch, policy, actor_for):
    result, _ = answer(
        [[TextDelta("You are at ninety-nine percent of target.")]],
        monkeypatch,
        policy,
        actor_for(ALI),
    )
    assert result.result == "citation_failure"
    assert spelled_out("three hundred and ten merchants") == "310 merchants"
    assert spelled_out("seventy five point five percent") == "75.5%"


def test_a_state_in_the_records_own_word_is_fine(api, monkeypatch, policy, actor_for, line):
    # Shown as "active"; the record is agreed (H3, live 21 Oct 2026).
    result, _ = answer(
        [[ToolCall("t1", "my_kpis", {})], [TextDelta(f"{GOAL} is agreed.")]],
        monkeypatch,
        policy,
        actor_for(ALI),
    )
    assert result.result == "answered"


def test_the_record_index_reads_names_and_fields():
    grounds = Grounds(None)  # type: ignore[arg-type]
    grounds._people = set()
    grounds.read(
        json.dumps(
            {
                "kpis": [
                    {"name": "Visit key merchants", "weight": "10%", "target": "50"},
                    {"name": GOAL, "weight": "20%", "progress_percent_of_target": "75.0%"},
                ]
            }
        )
    )
    assert grounds.problem("Visit key merchants has a target of 50.") is None
    assert grounds.problem("Visit key merchants has a weight of 20%.") is not None
    assert grounds.problem(f"{GOAL} has a weight of 20%.") is None


# ---- H3: one repair, then a fallback that is true ----------------------------------------


def test_a_failed_sentence_is_answered_again(api, monkeypatch, policy, actor_for, line):
    result, model = answer(
        [
            [ToolCall("t1", "my_kpis", {})],
            [TextDelta(f"You have one goal, {GOAL}. It is at 81% of target.")],
            [TextDelta("It is at 75.0% of target.")],
        ],
        monkeypatch,
        policy,
        actor_for(ALI),
    )
    assert result.result == "answered"
    assert result.text == f"You have one goal, {GOAL}. It is at 75.0% of target."
    note = model.seen[-1][-1]
    assert note["role"] == "system" and "81%" in note["content"] and GOAL in note["content"]


def test_when_the_screen_moves_the_fallback_offers_it(api, monkeypatch, policy, actor_for, line):
    result, _ = answer(
        [[ToolCall("t1", "my_kpis", {})], [TextDelta("You are at 99.5% of target.")]],
        monkeypatch,
        policy,
        actor_for(ALI),
    )
    assert result.text == FALLBACK and result.uis


def test_the_stand_in_still_answers_after_a_note(api, line):
    # The written-rules brain ignores the brain's own note to the model.
    from app.agents.stand_in_voice import StandInVoiceProvider

    messages = [
        {"role": "user", "content": "How am I doing?"},
        {"role": "system", "content": "The portal stopped your reply."},
    ]
    events = list(StandInVoiceProvider().step("", messages, []))
    assert any(isinstance(e, ToolCall) and e.name == "my_kpis" for e in events)


# ---- H7: a cut-off answer is not spoken ---------------------------------------------------


def test_a_cut_off_sentence_is_not_spoken(api, monkeypatch, policy, actor_for, line):
    class CutOff(Scripted):
        def step(self, system, messages, tools):
            self.seen.append(messages)
            if len(self.seen) == 1:
                yield ToolCall("t1", "my_kpis", {})
                yield Done(10, 5, None, "tool_use")
            else:
                yield TextDelta(f"{GOAL} is active. Your latest actual was")
                yield Done(10, 5, None, "max_tokens")

    model = CutOff([])
    result = converse_with(monkeypatch, policy, actor_for(ALI), model, "How am I doing?")
    assert result.text == f"{GOAL} is active."

    class OnlyCut(Scripted):
        def step(self, system, messages, tools):
            self.seen.append(messages)
            yield TextDelta("Your latest actual was")
            yield Done(10, 5, None, "max_tokens")

    cut = converse_with(monkeypatch, policy, actor_for(ALI), OnlyCut([]), "Actual?")
    assert cut.text == brain.CUT_OFF


# ---- H8: what the model takes for the conversation ---------------------------------------


def test_silences_holding_phrases_and_fixed_lines_are_left_out():
    kept = brain.history_to_messages(
        [
            {"role": "user", "content": "..."},
            {"role": "user", "content": "How am I doing?"},
            {"role": "assistant", "content": f"One moment... You have one goal. {FALLBACK}"},
            {"role": "user", "content": "And?"},
            {"role": "assistant", "content": brain.TOO_SLOW},
            {"role": "user", "content": "Hello?"},
        ]
    )
    assert kept == [
        {"role": "user", "content": "How am I doing?"},
        {"role": "assistant", "content": "You have one goal."},
        {"role": "user", "content": "And?"},
        {"role": "user", "content": "Hello?"},
    ]


def test_the_filler_is_said_as_soon_as_an_action_is_asked_for(
    api, monkeypatch, policy, actor_for, line
):
    heard: list[str] = []

    class Slow(Scripted):
        def step(self, system, messages, tools):
            self.seen.append(messages)
            if len(self.seen) == 1:
                yield ToolStarting()
                heard.append("--started--")
                yield ToolCall("t1", "my_kpis", {})
                yield Done(10, 5, None, "tool_use")
            else:
                yield TextDelta(f"{GOAL} is active.")
                yield Done(10, 5, None, "end_turn")

    monkeypatch.setattr(brain.gateway, "voice_provider", lambda: Slow([]))
    brain.converse(
        policy,
        actor_for(ALI),
        [{"role": "user", "content": "How am I doing?"}],
        plan_year=YEAR,
        emit=heard.append,
        filler=True,
    )
    assert heard[:2] == [brain.FILLER, "--started--"]
    assert heard.count(brain.FILLER) == 1


# ---- H5: a repeated request joins its turn ------------------------------------------------


def test_a_repeated_request_runs_the_turn_once(api, brain_client, session, line):  # noqa: F811
    token = token_for(MANAGER)
    before = session.scalar(select(func.count()).select_from(AgentCall))
    first = completion(brain_client, token)
    again = completion(brain_client, token)
    assert first.status_code == again.status_code == 200
    spoken = [
        "".join(
            json.loads(c[len("data: ") :])["choices"][0]["delta"].get("content", "")
            for c in r.text.splitlines()
            if c.startswith("data: {")
        )
        for r in (first, again)
    ]
    assert spoken[0] == spoken[1] and "Ali Raza" in spoken[0]
    assert session.scalar(select(func.count()).select_from(AgentCall)) == before + 1


def test_a_stopped_turn_is_not_replayed():
    shared, new = llm_app._join("k")
    assert new
    llm_app._leave(shared)  # nobody listens: it stops
    again, new_again = llm_app._join("k")
    assert new_again and again is not shared


# ---- H6: Alex's own words heard back ----------------------------------------------------


def test_an_echo_of_the_last_answer_gets_silence(brain_client, session):  # noqa: F811
    token = token_for(MANAGER)
    before = session.scalar(select(func.count()).select_from(AgentCall))
    response = completion(
        brain_client,
        token,
        messages=[
            {"role": "user", "content": "How is Ali Raza doing?"},
            {"role": "assistant", "content": "Ali Raza has 20% of their weight under your goals."},
            {"role": "user", "content": "Ali Raza has 20% of their weight under your goals"},
        ],
    )
    assert response.status_code == 200 and "skip_turn" not in response.text
    assert '"content": "' not in response.text.replace('"content": ""', "")
    assert session.scalar(select(func.count()).select_from(AgentCall)) == before


def test_asking_back_is_not_an_echo():
    history = [
        {"role": "assistant", "content": "Ali Raza has 20% of their weight under your goals."},
        {"role": "user", "content": "You said Ali Raza has 20% of their weight under your goals?"},
    ]
    assert not llm_app._echo(history)
    assert not llm_app._echo(
        [{"role": "assistant", "content": "Yes."}, {"role": "user", "content": "Yes"}]
    )


# ---- H9: years and words ------------------------------------------------------------------


def test_a_reading_action_takes_another_year(api, policy, actor_for, line):
    ctx = actions.Context(policy, actor_for(ALI), YEAR + 1)
    empty = actions.run("my_kpis", ctx, {})
    assert empty.data["kpis"] == [] and empty.data["years_with_kpis"] == [YEAR]
    asked = actions.run("my_kpis", ctx, {"year": YEAR})
    assert asked.data["plan_year"] == YEAR and asked.data["kpis"][0]["name"] == GOAL
    far = actions.run("my_kpis", ctx, {"year": 1999})
    assert far.data["result"] == "year_not_available"
    assert "year" in actions.ACTIONS["my_kpis"].tool()["input_schema"]["properties"]
    assert "year" not in actions.ACTIONS["find_person"].tool()["input_schema"]["properties"]


def test_the_managers_goals_are_never_called_goals(api, policy, actor_for, line):
    found = actions.run("manager_goals", actions.Context(policy, actor_for(ALI), YEAR), {})
    assert "goals" not in found.data and found.data["manager_goals"]


# ---- H10: a session that ran out ----------------------------------------------------------


def test_the_call_ends_inside_the_session():
    import importlib.util
    from pathlib import Path

    path = Path(__file__).resolve().parent.parent / "scripts" / "voice" / "create_agent.py"
    spec = importlib.util.spec_from_file_location("create_agent", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)  # type: ignore[union-attr]
    assert module.CALL_LIMIT_S < voice_session.LIFETIME_S


def test_an_expired_session_is_told_once_without_a_model(brain_client, session):  # noqa: F811
    expired = token_for(MANAGER, now=time.time() - voice_session.LIFETIME_S - 5)
    before = session.scalar(select(func.count()).select_from(AgentCall))
    response = completion(brain_client, expired)
    assert response.status_code == 200 and brain.SESSION_ENDED in response.text
    assert session.scalar(select(func.count()).select_from(AgentCall)) == before


# ---- the provider -----------------------------------------------------------------------


def test_the_conversation_is_cached_up_to_the_new_words():
    messages = [
        {"role": "user", "content": "One"},
        {"role": "assistant", "content": "Two"},
        {"role": "user", "content": "Three"},
    ]
    marked = _cached(messages)
    assert marked[1]["content"][-1]["cache_control"] == {"type": "ephemeral"}
    assert marked[2] == messages[2] and messages[1]["content"] == "Two"


def test_the_model_settings_are_settings(monkeypatch):
    from app.agents.voice_providers import AnthropicVoiceProvider
    from app.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "voice_thinking", "adaptive")
    monkeypatch.setattr(settings, "voice_effort", "medium")
    provider = AnthropicVoiceProvider.from_settings(settings)
    assert provider._thinking == "adaptive" and provider._effort == "medium"
    assert provider._max_tokens >= 4096  # room for thinking


def test_the_log_says_what_the_reliability_work_needs(
    api, monkeypatch, session, policy, actor_for, line
):
    token = token_for(ALI)
    two_turns(monkeypatch, policy, actor_for, token)
    row = session.scalars(select(AgentCall).order_by(AgentCall.id.desc())).first()
    assert row.detail["restored"] == 1 and row.detail["prompt"] == brain.PROMPT_VERSION
    assert row.detail["history"] == 5 and "stops" in row.detail
    assert GOAL not in json.dumps(row.detail)  # never what was said or read
