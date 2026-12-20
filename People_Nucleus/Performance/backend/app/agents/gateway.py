"""The model gateway (Developer BRD *; docs/architecture.md): the only place
that calls an AI provider. Agents ask it; nothing else does.

- The provider is a deployment setting (PERF_AI_PROVIDER; T-04; owner, 8 Oct
  2026). "stand_in" is written rules inside the backend; "anthropic" is
  Claude through Anthropic's own API (owner, 4 Nov 2026); "openai_compatible"
  is a real model behind a chat-completions API.
- Every question an agent may ask is a registered `Task` (plan R2-1B): its
  request type, the messages a model is sent, how the answer is read, and how
  confident the answer is. What goes out is exactly an instance of the task's
  request type, and nothing else can be sent without registering it here.
- Protected characteristics are never inputs (plain BRD section 11; AGT-13
  `*`; A-40): a request type with a field named on `PROTECTED` cannot be
  registered, and a request of any other type than the task's is refused.
  Free text a person types is not filtered.
- What comes back is never trusted. The task's reader keeps only what holds
  up (`answers.py`). An answer with nothing to point to, or whose free text
  has a number from nowhere, is not shown at all ("cite or stay silent",
  section 13; A-39): `CitationError`.
- Confidence is the backend's, from written rules over what held up (A-38);
  the model's opinion of itself is never used.
"""

import dataclasses
import time
import types
import typing
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

from app.config import get_settings

# A-40; the list goes to Legal to confirm (U-14). Matched on field names, in
# lower case, anywhere in a request type (nested dataclasses included).
PROTECTED = frozenset(
    {
        "gender",
        "sex",
        "age",
        "age_band",
        "date_of_birth",
        "birth_date",
        "religion",
        "ethnicity",
        "caste",
        "disability",
        "marital_status",
        "pregnancy",
    }
)

ConfidenceLevel = Literal["high", "medium", "low"]


class GatewayError(Exception):
    """The provider could not answer (unreachable, refused, or nonsense)."""


class CitationError(GatewayError):
    """The provider answered, but the answer cannot be shown: it points to
    nothing, or its free text has a number that is not in its sources."""

    def __init__(self, reason: str, answer: "Answer | None" = None) -> None:
        super().__init__(reason)
        self.answer = answer


class ProtectedInputError(Exception):
    """A request type would carry a protected characteristic. A programming
    error: raised when the task is registered, before anything is sent."""


@dataclass(frozen=True)
class Confidence:
    level: ConfidenceLevel
    reason: str


@dataclass(frozen=True)
class Reading:
    """What a task's reader made of an answer."""

    result: Any
    # Where each part came from, by part, in plain English. Empty: nothing to
    # point to, so nothing is shown.
    sources: Mapping[str, str]
    # Parts of the answer left out, and why (kept with the suggestion).
    dropped: dict[str, str] = field(default_factory=dict)
    # Set when the whole answer must be withheld (A-39), with the reason.
    withheld: str | None = None


@dataclass(frozen=True)
class Reply:
    """A provider's answer and, when it says, the tokens it used (A-44)."""

    body: Any
    tokens_in: int | None = None
    tokens_out: int | None = None


@dataclass(frozen=True)
class Task:
    """One question an agent may put to a provider."""

    name: str  # "goal.draft"
    agent: str  # a name in agents/registry.py
    output_kind: str  # what the answer is shown as (registry Output.kind)
    request_type: type
    # The chat messages a real model is sent for a request.
    messages: Callable[[Any], list[dict[str, str]]]
    read: Callable[[Any, Any], Reading]  # (request, answer body) -> Reading
    confidence: Callable[[Reading], Confidence]
    # Answered by the written rules inside the backend whatever provider is
    # configured, so what it is given never leaves the system (A-65: the
    # Feedback Agent's tasks, while U-12 is open).
    local_only: bool = False
    # The JSON schema of an answer to a request, for a provider that can hold
    # a model to it (structured outputs); the reader still checks everything.
    schema: Callable[[Any], dict[str, Any]] | None = None

    def __post_init__(self) -> None:
        if not dataclasses.is_dataclass(self.request_type):
            raise TypeError(f"{self.name}: a request type must be a dataclass")
        found = protected_fields(self.request_type)
        if found:
            raise ProtectedInputError(f"{self.name} would send {', '.join(sorted(found))}")
        if self.name in TASKS and TASKS[self.name] is not self:
            raise ValueError(f"task {self.name} is registered twice")
        TASKS[self.name] = self


TASKS: dict[str, Task] = {}


def registered_tasks() -> dict[str, Task]:
    """Every task, by name. Task modules register themselves when imported;
    this imports them all, for code that reads tasks by name (the report)."""
    import app.agents.feedback_task  # noqa: PLC0415
    import app.agents.forecast_task  # noqa: PLC0415
    import app.agents.goal_task  # noqa: F401, PLC0415
    import app.agents.pay_explainer_task  # noqa: F401, PLC0415

    return TASKS


def protected_fields(request_type: type, seen: set[type] | None = None) -> set[str]:
    """Field names on PROTECTED in a request type and any dataclass inside it."""
    seen = seen or set()
    if request_type in seen:
        return set()
    seen.add(request_type)
    found = set()
    hints = typing.get_type_hints(request_type)
    for f in dataclasses.fields(request_type):
        if f.name.lower() in PROTECTED:
            found.add(f.name)
        for inner in _types_in(hints.get(f.name)):
            if dataclasses.is_dataclass(inner):
                found |= protected_fields(inner, seen)
    return found


def _types_in(hint: Any) -> list[type]:
    if isinstance(hint, type):
        return [hint]
    if isinstance(hint, types.UnionType) or typing.get_origin(hint) is not None:
        return [t for arg in typing.get_args(hint) for t in _types_in(arg)]
    return []


@dataclass(frozen=True)
class Answer:
    task: Task
    result: Any
    sources: Mapping[str, str]
    dropped: dict[str, str]
    confidence: Confidence
    provider: str
    model: str | None
    latency_ms: int
    tokens_in: int | None = None
    tokens_out: int | None = None


class Provider(Protocol):
    name: str
    model: str | None

    def answer(self, task: Task, request: Any) -> Reply | dict[str, Any]:
        """A JSON-like answer to the task, optionally wrapped in a Reply with
        the tokens used."""
        ...


def get_provider(task: Task | None = None) -> Provider:
    """The provider in force; for a local-only task, always the stand-in."""
    settings = get_settings()
    if settings.ai_provider == "anthropic" and not (task and task.local_only):
        from app.agents.anthropic_provider import AnthropicProvider

        return AnthropicProvider.from_settings(settings)
    if settings.ai_provider == "openai_compatible" and not (task and task.local_only):
        from app.agents.openai_compatible import OpenAICompatibleProvider

        return OpenAICompatibleProvider.from_settings(settings)
    from app.agents.stand_in import StandInProvider

    return StandInProvider()


def voice_provider(model: str | None = None) -> Any:
    """The voice assistant's provider (A-86): PERF_VOICE_PROVIDER. Its
    actions read only what the person may see and never carry a protected
    characteristic (`app.voice.actions`); every sentence it says is checked
    before it is spoken (`app.voice.grounding`). `model`: another model of
    the same provider, for the hard steps of a turn (A-115)."""
    settings = get_settings()
    if settings.voice_provider == "anthropic":
        from app.agents.voice_providers import AnthropicVoiceProvider

        return AnthropicVoiceProvider.from_settings(settings, model=model)
    from app.agents.stand_in_voice import StandInVoiceProvider

    return StandInVoiceProvider()


def ask(task: Task, request: Any, provider: Provider | None = None) -> Answer:
    """Put one task to the provider in force. Raises GatewayError if it cannot
    answer, CitationError if its answer cannot be shown; the caller then
    leaves the work to the person."""
    if TASKS.get(task.name) is not task or type(request) is not task.request_type:
        # Only the registered request type goes out: nothing else can be added.
        raise TypeError(f"{task.name} takes a {task.request_type.__name__}")
    provider = provider or get_provider(task)
    started = time.monotonic()
    try:
        reply = provider.answer(task, request)
    except GatewayError:
        raise
    except Exception as error:  # noqa: BLE001 (a provider fault never breaks the request)
        raise GatewayError(type(error).__name__) from error
    latency_ms = int((time.monotonic() - started) * 1000)
    if not isinstance(reply, Reply):
        reply = Reply(reply)
    reading = task.read(request, reply.body)
    answer = Answer(
        task=task,
        result=reading.result,
        sources=dict(reading.sources),
        dropped=reading.dropped,
        confidence=task.confidence(reading),
        provider=provider.name,
        model=provider.model,
        latency_ms=latency_ms,
        tokens_in=reply.tokens_in,
        tokens_out=reply.tokens_out,
    )
    if reading.withheld:
        raise CitationError(reading.withheld, answer)
    if not reading.sources:
        raise CitationError("The answer points to nothing it was drawn from.", answer)
    return answer
