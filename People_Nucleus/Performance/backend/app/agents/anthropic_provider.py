"""Claude through Anthropic's own API (owner, 4 Nov 2026): the Goal Agent on
the same key as the voice assistant (ANTHROPIC_API_KEY). Chosen with
PERF_AI_PROVIDER=anthropic; the model and effort with PERF_AI_MODEL and
PERF_AI_EFFORT. The goal text sent here leaves Jazz's infrastructure (owner,
5 Oct 2026).

What goes out is exactly the task's messages (`gateway.Task.messages`), made
from its registered request type, as with any provider. Where the task gives
the shape of its answer (`Task.schema`), the reply is held to it by
structured outputs, so it is always one JSON object of that shape; the
task's reader still decides what of it holds up. A declined request comes
back as a refusal and is a gateway error: the person enters the KPI
themselves. The tokens Claude reports are passed on for the call log (A-44).
The key is never logged, returned or stored.
"""

import json
from typing import Any

from app.agents.gateway import GatewayError, Reply, Task
from app.config import Settings

DEFAULT_MODEL = "claude-opus-5-5"
MAX_TOKENS = 4096  # a draft is short; thinking counts toward it too
# Models whose declined requests Anthropic re-runs on another model in the
# same call ("fallbacks": "default"); not offered on Claude Haiku 5.5.
FALLBACK_MODELS = frozenset({"claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"})
FALLBACK_BETA = "server-side-fallback-2026-07-01"


class AnthropicProvider:
    name = "anthropic"

    def __init__(self, *, api_key: str, model: str, effort: str, timeout_s: int) -> None:
        self.model: str | None = model
        self._api_key = api_key
        self.effort = effort
        self.timeout_s = timeout_s

    @classmethod
    def from_settings(cls, settings: Settings) -> "AnthropicProvider":
        key = settings.anthropic_api_key.get_secret_value() if settings.anthropic_api_key else ""
        return cls(
            api_key=key,
            model=settings.ai_model or DEFAULT_MODEL,
            effort=settings.ai_effort,
            timeout_s=settings.ai_timeout_s,
        )

    def request(self, task: Task, request: Any) -> dict[str, Any]:
        """Exactly what is sent: the task's messages, its answer's shape when
        it gives one, and the model's settings."""
        messages = task.messages(request)
        system = "\n\n".join(m["content"] for m in messages if m["role"] == "system")
        output: dict[str, Any] = {"effort": self.effort}
        if task.schema is not None:
            output["format"] = {"type": "json_schema", "schema": task.schema(request)}
        sent: dict[str, Any] = {
            "model": self.model,
            "max_tokens": MAX_TOKENS,
            "system": system,
            "messages": [m for m in messages if m["role"] != "system"],
            "output_config": output,
        }
        if self.model in FALLBACK_MODELS:
            sent |= {"betas": [FALLBACK_BETA], "fallbacks": "default"}
        return sent

    def answer(self, task: Task, request: Any) -> Reply:
        if not self.model:
            raise GatewayError("The AI provider's model is not set.")
        if not self._api_key:
            raise GatewayError("The AI provider's key is not set.")
        import anthropic  # noqa: PLC0415 (only when this provider is chosen)

        client = anthropic.Anthropic(api_key=self._api_key, timeout=self.timeout_s, max_retries=1)
        try:
            reply = client.beta.messages.create(**self.request(task, request))
        except anthropic.APIStatusError as error:
            # The status only: an error's text can echo the request.
            raise GatewayError(f"The AI provider answered {error.status_code}.") from None
        except anthropic.APIConnectionError:
            raise GatewayError("The AI provider could not be reached.") from None
        if reply.stop_reason == "refusal":
            raise GatewayError("The AI provider declined.")
        if reply.stop_reason == "max_tokens":
            raise GatewayError("The AI provider's answer was cut off.")
        text = "".join(block.text for block in reply.content if block.type == "text")
        try:
            body = json.loads(text)
        except ValueError:
            raise GatewayError("The AI provider's answer could not be read.") from None
        if not isinstance(body, dict):
            raise GatewayError("The AI provider's answer could not be read.")
        # The model's own account of its sources is not shown as fact.
        body.pop("sources", None)
        usage = reply.usage
        return Reply(body, usage.input_tokens, usage.output_tokens)
