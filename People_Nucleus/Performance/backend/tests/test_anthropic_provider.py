"""The Goal Agent on Claude through Anthropic's own API (app/agents/
anthropic_provider.py; owner, 4 Nov 2026). A fake client stands in for
Anthropic: no test ever calls a real provider."""

import json
from types import SimpleNamespace

import anthropic
import httpx2
import pytest
from pydantic import SecretStr

from app.agents import gateway
from app.agents.anthropic_provider import DEFAULT_MODEL, FALLBACK_BETA, AnthropicProvider
from app.agents.gateway import GatewayError
from app.agents.goal_task import GOAL_DRAFT, GoalDraftRequest, as_draft, schema
from app.config import Settings, deployment_problems, get_settings

YEAR = 2027
GOAL = "Onboard 400 new merchants in Lahore by December, from 250 today"
DRAFT = {
    "kpi_type": "quant_up",
    "name": "Onboard 400 new merchants in Lahore by December 2027",
    "unit": "merchants",
    "baseline": "250",
    "threshold": None,
    "target": "400",
    "stretch": None,
    "due_date": None,
    "evidence_source": None,
    "specific": {"result": "pass", "detail": "Names the city and the count."},
    "measurable": {"result": "pass", "detail": "A count of merchants."},
}


class FakeClient:
    """Anthropic's client, answering what each test tells it to."""

    def __init__(self, reply=None, error=None) -> None:
        self.sent: dict = {}
        self.reply, self.error = reply, error
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self.create))

    def create(self, **sent):
        self.sent = sent
        if self.error:
            raise self.error
        return self.reply


def reply(body, stop="end_turn", tokens=(120, 80)):
    text = body if isinstance(body, str) else json.dumps(body)
    return SimpleNamespace(
        stop_reason=stop,
        content=[SimpleNamespace(type="thinking"), SimpleNamespace(type="text", text=text)],
        usage=SimpleNamespace(input_tokens=tokens[0], output_tokens=tokens[1]),
    )


@pytest.fixture
def fake(monkeypatch):
    client = FakeClient(reply(DRAFT))
    monkeypatch.setattr(anthropic, "Anthropic", lambda **_: client)
    return client


def provider(model=DEFAULT_MODEL, key="test-key") -> AnthropicProvider:
    return AnthropicProvider(api_key=key, model=model, effort="low", timeout_s=5)


def test_it_sends_the_words_and_reads_the_draft(fake):
    answer = gateway.ask(GOAL_DRAFT, GoalDraftRequest(GOAL, YEAR), provider=provider())
    draft = as_draft(answer)
    assert str(draft.content.target) == "400"
    assert (answer.provider, answer.model) == ("anthropic", DEFAULT_MODEL)
    assert (answer.tokens_in, answer.tokens_out) == (120, 80)
    # Exactly the task's messages: the system prompt apart, the words as the user's.
    assert fake.sent["messages"] == [{"role": "user", "content": GOAL}]
    assert "draft KPI" in fake.sent["system"] and str(YEAR) in fake.sent["system"]


def test_the_answer_is_held_to_the_tasks_shape(fake):
    gateway.ask(GOAL_DRAFT, GoalDraftRequest(GOAL, YEAR), provider=provider())
    output = fake.sent["output_config"]
    assert output["effort"] == "low"
    assert output["format"] == {
        "type": "json_schema",
        "schema": schema(GoalDraftRequest(GOAL, YEAR)),
    }
    assert "aligned_with" not in output["format"]["schema"]["properties"]
    with_manager = schema(GoalDraftRequest(GOAL, YEAR, above=("Grow merchants",)))
    assert "aligned_with" in with_manager["required"]


def test_a_declined_request_is_rerun_on_another_model_where_offered(fake):
    gateway.ask(GOAL_DRAFT, GoalDraftRequest(GOAL, YEAR), provider=provider())
    assert (fake.sent["betas"], fake.sent["fallbacks"]) == ([FALLBACK_BETA], "default")
    gateway.ask(GOAL_DRAFT, GoalDraftRequest(GOAL, YEAR), provider=provider("claude-haiku-5-5"))
    assert "fallbacks" not in fake.sent and "betas" not in fake.sent


@pytest.mark.parametrize(
    "answered",
    [reply(DRAFT, stop="refusal"), reply(DRAFT, stop="max_tokens"), reply("not json"), reply("[]")],
)
def test_an_answer_that_cannot_be_used_is_a_gateway_error(monkeypatch, answered):
    monkeypatch.setattr(anthropic, "Anthropic", lambda **_: FakeClient(answered))
    with pytest.raises(GatewayError):
        gateway.ask(GOAL_DRAFT, GoalDraftRequest(GOAL, YEAR), provider=provider())


def test_a_failing_or_unreachable_api_is_a_gateway_error(monkeypatch):
    request = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    for error in (
        anthropic.APIStatusError("no", response=httpx2.Response(529, request=request), body=None),
        anthropic.APIConnectionError(request=request),
    ):
        monkeypatch.setattr(
            anthropic, "Anthropic", lambda error=error, **_: FakeClient(error=error)
        )
        with pytest.raises(GatewayError) as raised:
            gateway.ask(GOAL_DRAFT, GoalDraftRequest(GOAL, YEAR), provider=provider())
        assert GOAL not in str(raised.value)  # nothing of the request in the error


def test_it_needs_a_key():
    with pytest.raises(GatewayError, match="key"):
        provider(key="").answer(GOAL_DRAFT, GoalDraftRequest(GOAL, YEAR))


def test_it_uses_the_voice_assistants_key_and_needs_no_address(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "ai_provider", "anthropic")
    monkeypatch.setattr(settings, "ai_model", "")
    monkeypatch.setattr(settings, "anthropic_api_key", SecretStr("the-voice-key"))
    chosen = gateway.get_provider(GOAL_DRAFT)
    assert isinstance(chosen, AnthropicProvider) and chosen.model == DEFAULT_MODEL
    assert chosen._api_key == "the-voice-key"
    deployed = Settings(environment="production", ai_provider="anthropic", ai_base_url="")
    assert not [p for p in deployment_problems(deployed) if "AI_BASE_URL" in p]


def test_a_local_only_task_never_reaches_it(monkeypatch):
    monkeypatch.setattr(get_settings(), "ai_provider", "anthropic")
    local = next(task for task in gateway.registered_tasks().values() if task.local_only)
    assert gateway.get_provider(local).name == "stand-in"
