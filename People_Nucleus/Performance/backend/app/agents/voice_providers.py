"""Providers for the voice assistant's brain (A-86), chosen by the deployment
setting PERF_VOICE_PROVIDER through `gateway.voice_provider()`; like every
other provider, nothing outside the gateway picks one.

A provider takes one step of a conversation (the system prompt, the messages
so far in the Anthropic messages format, and the action list as tools) and
yields what it says and which actions it wants run. It decides nothing: the
brain runs the actions, as the person, and checks every sentence before it
is spoken.

- "stand_in": written rules inside the backend (no AI; nothing leaves). Used
  by every test, and for the demo when no key is set.
- "anthropic": Claude through the Messages API, streamed, with the system
  prompt and the action list cached (prompt caching). The person's words and
  what the actions returned for them go to Anthropic (A-89). The key comes
  from the environment only and is never logged.
"""

from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any, Protocol

from app.agents.gateway import GatewayError
from app.config import Settings


@dataclass(frozen=True)
class TextDelta:
    text: str


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    input: dict[str, Any]


@dataclass(frozen=True)
class Turn:
    """The model's own reply blocks, to send back unchanged on the next step."""

    content: list[dict[str, Any]]


@dataclass(frozen=True)
class ToolStarting:
    """The model has begun asking for an action (before its arguments are
    complete): the brain may say its holding phrase now (VR-3)."""


@dataclass(frozen=True)
class Done:
    tokens_in: int | None = None
    tokens_out: int | None = None
    cache_read: int | None = None
    # Why the step ended: "end_turn", "tool_use", "max_tokens" (an answer cut
    # off, never spoken as if whole: H7) or None for the stand-in.
    stop_reason: str | None = None


Event = TextDelta | ToolStarting | ToolCall | Turn | Done


class VoiceProvider(Protocol):
    name: str
    model: str | None

    def step(
        self, system: str, messages: list[dict[str, Any]], tools: list[dict[str, Any]]
    ) -> Iterator[Event]: ...


class AnthropicVoiceProvider:
    name = "anthropic"

    def __init__(
        self,
        *,
        api_key: str,
        model: str,
        timeout_s: int,
        thinking: str = "disabled",
        effort: str = "low",
        max_tokens: int = 1024,
    ) -> None:
        self.model: str | None = model
        self._api_key = api_key
        self._timeout_s = timeout_s
        self._thinking = thinking
        self._effort = effort
        # Thinking counts toward max_tokens: leave it room.
        self._max_tokens = max(max_tokens, 4096) if thinking == "adaptive" else max_tokens

    @classmethod
    def from_settings(
        cls, settings: Settings, model: str | None = None
    ) -> "AnthropicVoiceProvider":
        key = settings.anthropic_api_key.get_secret_value() if settings.anthropic_api_key else ""
        return cls(
            api_key=key,
            model=model or settings.voice_model,
            timeout_s=settings.voice_timeout_s,
            thinking=settings.voice_thinking,
            effort=settings.voice_effort,
            max_tokens=settings.voice_max_tokens,
        )

    def step(
        self, system: str, messages: list[dict[str, Any]], tools: list[dict[str, Any]]
    ) -> Iterator[Event]:
        if not self._api_key or not self.model:
            raise GatewayError("The voice model's key or name is not set.")
        import anthropic  # noqa: PLC0415 (only when this provider is chosen)

        client = anthropic.Anthropic(api_key=self._api_key, timeout=self._timeout_s, max_retries=1)
        cached_tools = [dict(tool) for tool in tools]
        if cached_tools:
            cached_tools[-1]["cache_control"] = {"type": "ephemeral"}
        try:
            # Speech wants speed (A-90): by default no thinking and low effort
            # (Claude Haiku 5.5 accepts thinking off up to high effort, and no
            # custom temperature). Both are settings, measured in VR-4.
            with client.messages.stream(
                model=self.model,
                max_tokens=self._max_tokens,
                thinking={"type": self._thinking},
                output_config={"effort": self._effort},
                system=[{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
                tools=cached_tools,
                messages=_cached(messages),
            ) as stream:
                for event in stream:
                    if (
                        event.type == "content_block_delta"
                        and getattr(event.delta, "type", None) == "text_delta"
                    ):
                        yield TextDelta(event.delta.text)
                    elif (
                        event.type == "content_block_start"
                        and getattr(event.content_block, "type", None) == "tool_use"
                    ):
                        yield ToolStarting()
                final = stream.get_final_message()
        except anthropic.APIStatusError as error:
            # The status only: an error body can echo the request.
            raise GatewayError(f"The voice model answered {error.status_code}.") from None
        except anthropic.APIError:
            raise GatewayError("The voice model could not be reached.") from None
        if final.stop_reason == "refusal":
            raise GatewayError("The voice model declined.")
        # A step cut off by max_tokens may hold an unfinished call: none runs.
        calls = [
            block
            for block in final.content
            if block.type == "tool_use" and final.stop_reason != "max_tokens"
        ]
        for block in calls:
            yield ToolCall(block.id, block.name, dict(block.input or {}))
        if calls:
            yield Turn([block.model_dump(exclude_none=True) for block in final.content])
        usage = final.usage
        yield Done(
            getattr(usage, "input_tokens", None),
            getattr(usage, "output_tokens", None),
            getattr(usage, "cache_read_input_tokens", None),
            final.stop_reason,
        )


def _cached(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The conversation with a cache point after the last earlier turn, so a
    long call re-reads its history from the cache (latency and cost, VR-3).
    The newest message is left out of it: it changes every turn."""
    if len(messages) < 3:
        return messages
    marked = [dict(m) for m in messages]
    for at in range(len(marked) - 2, -1, -1):
        content = marked[at]["content"]
        if marked[at]["role"] == "system":
            continue
        if isinstance(content, str):
            if not content:
                continue
            marked[at]["content"] = [
                {"type": "text", "text": content, "cache_control": {"type": "ephemeral"}}
            ]
        else:
            blocks = [dict(b) for b in content]
            if not blocks:
                continue
            blocks[-1]["cache_control"] = {"type": "ephemeral"}
            marked[at]["content"] = blocks
        break
    return marked
