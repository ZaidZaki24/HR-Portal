"""A real model behind an OpenAI-compatible chat-completions API (Groq is
one). Chosen with PERF_AI_PROVIDER=openai_compatible; the address, model and
key come from the environment only (owner, 8 Oct 2026). The goal text sent
here leaves Jazz's infrastructure (owner, 5 Oct 2026).

What goes out is exactly the task's messages (`gateway.Task.messages`), made
from its registered request type: for the Goal Agent, the person's words and
the plan year. The answer is read by the task's reader through the gateway.
The tokens the provider reports are passed on for the call log (A-44). The
key is never logged, returned or stored.
"""

import json
import urllib.error
import urllib.request
from typing import Any

from app.agents.gateway import GatewayError, Reply, Task
from app.agents.goal_task import GOAL_DRAFT, GoalDraftRequest
from app.config import Settings

USER_AGENT = "perf-backend/0.1"


class OpenAICompatibleProvider:
    name = "openai-compatible"

    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        api_key: str,
        timeout_s: int,
        dialect: str = "openai",
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.model: str | None = model
        self._api_key = api_key
        self.timeout_s = timeout_s
        self.dialect = dialect

    @classmethod
    def from_settings(cls, settings: Settings) -> "OpenAICompatibleProvider":
        key = settings.ai_api_key.get_secret_value() if settings.ai_api_key else ""
        return cls(
            base_url=settings.ai_base_url,
            model=settings.ai_model,
            api_key=key,
            timeout_s=settings.ai_timeout_s,
            dialect=settings.ai_dialect,
        )

    def payload(self, task: Task, request: Any) -> dict[str, Any]:
        """Exactly what is sent: the task's messages and nothing else."""
        if self.dialect == "anthropic":
            return {"model": self.model, "messages": task.messages(request)}
        return {
            "model": self.model,
            "temperature": 0,
            "response_format": {"type": "json_object"},
            "messages": task.messages(request),
        }

    def goal_draft(self, request: GoalDraftRequest) -> dict[str, Any]:
        return self.answer(GOAL_DRAFT, request).body

    def answer(self, task: Task, request: Any) -> Reply:
        if not self.base_url.startswith(("https://", "http://")) or not self.model:
            raise GatewayError("The AI provider's address or model is not set.")
        if not self._api_key:
            raise GatewayError("The AI provider's key is not set.")
        call = urllib.request.Request(  # noqa: S310 (scheme checked above; address is deployment config)
            f"{self.base_url}/chat/completions",
            data=json.dumps(self.payload(task, request)).encode("utf-8"),
            headers={
                "Authorization": f"Bearer {self._api_key}",
                "Content-Type": "application/json",
                "Accept": "application/json",
                # Some providers' front doors (Groq's, for one) refuse the
                # default Python-urllib agent with 403.
                "User-Agent": USER_AGENT,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(call, timeout=self.timeout_s) as response:  # noqa: S310
                body = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            # The status only: a provider's error text can echo the request.
            raise GatewayError(f"The AI provider answered {error.code}.") from None
        except (urllib.error.URLError, TimeoutError, OSError):
            raise GatewayError("The AI provider could not be reached.") from None
        except ValueError:
            raise GatewayError("The AI provider's answer could not be read.") from None
        try:
            answer = json_object(body["choices"][0]["message"]["content"])
        except (KeyError, IndexError, TypeError, ValueError):
            raise GatewayError("The AI provider's answer could not be read.") from None
        if not isinstance(answer, dict):
            raise GatewayError("The AI provider's answer could not be read.")
        # The model's own account of its sources is not shown as fact.
        answer.pop("sources", None)
        usage = body.get("usage") if isinstance(body, dict) else None
        return Reply(answer, _tokens(usage, "prompt_tokens"), _tokens(usage, "completion_tokens"))


def json_object(content: str) -> Any:
    """The JSON a model replied with. Some providers (Anthropic's OpenAI-
    compatible address, for one) do not enforce `response_format`, so the
    object may come wrapped in a code fence or a sentence: then the outermost
    {...} is read. Raises ValueError when there is none."""
    try:
        return json.loads(content)
    except ValueError:
        start, end = content.find("{"), content.rfind("}")
        if start == -1 or end <= start:
            raise
        return json.loads(content[start : end + 1])


def _tokens(usage: Any, key: str) -> int | None:
    value = usage.get(key) if isinstance(usage, dict) else None
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None
