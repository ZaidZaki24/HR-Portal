"""The voice assistant on the main API (A-86, A-87; docs/api_contract.md,
"Voice assistant"). Both routes act as the signed-in person.

- POST /voice/sessions: the dock opens. Returns our short-lived voice-session
  token (it says who is speaking, for the brain) and, when ElevenLabs is
  configured, a conversation token for the browser's WebRTC session. Without
  ElevenLabs the dock works in text with the same brain.
- GET /voice/status: whether the assistant is on for the person and speech
  is set up, so the shell knows whether to greet and offer Tap to talk.
- POST /voice/turn: one turn in text (the dock's text mode, the fallback when
  a microphone fails, and the browser tests). Same brain, same checks.
- POST /voice/sessions/end: the panel closed; the session's live transcript
  is deleted now (A-109). Opening a session deletes the person's earlier
  ones too, so a page load or reload ends them.
"""

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.agents import registry
from app.agents import runtime as agent_runtime
from app.config import get_settings
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.problems import ProblemError
from app.platform.units import default_plan_year, person_name
from app.voice import brain, conversation, limits, proposals, session

router = APIRouter(prefix="/voice", tags=["voice"])


class VoiceStatusOut(BaseModel):
    # On for the person's entity (the CPO's switches, R-07).
    enabled: bool
    # Speech is set up (ElevenLabs configured): without it the dock works in text.
    speech: bool


@router.get("/status", operation_id="voiceStatus")
def status_for(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> VoiceStatusOut:
    """Whether the shell may open Alex's stage with a spoken greeting and
    offer Tap to talk (A-94, A-328). Mints nothing and calls nothing outside
    the backend."""
    entity = agent_runtime.entity_of(policy, actor)
    settings = get_settings()
    return VoiceStatusOut(
        enabled=agent_runtime.enabled(policy.session, "voice", entity),
        speech=bool(settings.elevenlabs_api_key and settings.elevenlabs_agent_id),
    )


class VoiceSessionOut(BaseModel):
    voice_token: str
    expires_at: int
    # Present only when ElevenLabs is configured; the dock then speaks.
    conversation_token: str | None
    mode: Literal["voice", "text"]
    first_name: str
    first_message: str
    plan_year: int


@router.post("/sessions", operation_id="startVoiceSession")
def start_session(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> VoiceSessionOut:
    entity = agent_runtime.entity_of(policy, actor)
    if not agent_runtime.enabled(policy.session, "voice", entity):
        raise ProblemError(409, "agent_off", registry.spec("voice").off_message)
    speaker = session.mint(actor.person_ref)
    try:
        token = session.token_for(speaker)
    except session.VoiceAuthError:
        raise ProblemError(
            503, "voice_not_configured", "The voice assistant is not set up."
        ) from None
    # A new session (every page load opens one): the person's earlier live
    # transcripts end here (A-109).
    conversation.end_for_person(policy.session, actor.person_ref, keep=token)
    policy.session.commit()
    call_token = session.elevenlabs_conversation_token()
    first = person_name(actor.person_ref).display_name.split(" ")[0]
    return VoiceSessionOut(
        voice_token=token,
        expires_at=speaker.expires_at,
        conversation_token=call_token,
        mode="voice" if call_token else "text",
        first_name=first,
        first_message=f"Hi {first}, I'm Alex. What would you like to know?",
        plan_year=default_plan_year(policy.session),
    )


class TurnMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=brain.MAX_CHARS)


class TurnIn(BaseModel):
    messages: list[TurnMessage] = Field(min_length=1, max_length=brain.MAX_TURNS)
    plan_year: int | None = Field(default=None, ge=2020, le=2100)
    # The voice-session token from POST /voice/sessions: what earlier turns
    # read is kept with it while the session lasts (VR-1). Optional.
    session: str | None = Field(default=None, max_length=1000)


def _live(token: str | None, actor: Actor) -> conversation.Live | None:
    """The live session a typed turn belongs to: only the signed-in person's
    own, still running; anything else is ignored (the turn then sees only
    its words)."""
    if not token:
        return None
    try:
        speaker = session.verify(token)
    except session.VoiceAuthError:
        return None
    if speaker.person_ref != actor.person_ref:
        return None
    return conversation.Live(token, speaker.expires_at)


class UiOut(BaseModel):
    kind: Literal[
        "open",
        "focus_person",
        "draft_kpi",
        "give_feedback",
        "book_check_in",
        "show_card",
        "dismiss",
    ]
    target: str
    words: str | None


class TurnOut(BaseModel):
    reply: str
    ui: UiOut | None  # the last screen move
    uis: list[UiOut]  # every screen move, in the order the actions ran
    plan: list[str]  # the steps, for a request in several parts
    sources: list[str]
    actions: list[str]
    result: Literal["answered", "provider_failed", "citation_failure", "switched_off"]


@router.post("/turn", operation_id="voiceTurn")
def take_turn(
    body: TurnIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> TurnOut:
    if not limits.allow(actor.person_ref, session=policy.session):
        raise ProblemError(429, "too_many_requests", limits.SLOW_DOWN)
    turn = brain.converse(
        policy,
        actor,
        [m.model_dump() for m in body.messages],
        plan_year=body.plan_year,
        live=_live(body.session, actor),
    )
    # The call log, and any look made under break-glass, are kept.
    policy.session.commit()
    return TurnOut(
        reply=turn.text,
        ui=UiOut(kind=turn.ui.kind, target=turn.ui.target, words=turn.ui.words)
        if turn.ui
        else None,
        uis=[UiOut(kind=u.kind, target=u.target, words=u.words) for u in turn.uis],
        plan=turn.plan,
        sources=turn.sources,
        actions=turn.actions,
        result=turn.result,
    )


class SessionEndIn(BaseModel):
    session: str = Field(min_length=10, max_length=1000)


class SessionEndOut(BaseModel):
    ended: bool


@router.post("/sessions/end", operation_id="endVoiceSession")
def end_session(
    body: SessionEndIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> SessionEndOut:
    """The panel closed: this session's live transcript is deleted now
    (A-109). Only the person's own session, running or run out."""
    try:
        speaker = session.verify(body.session)
    except session.VoiceSessionEndedError:
        speaker = None  # ran out: its transcript may still be there
    except session.VoiceAuthError:
        return SessionEndOut(ended=False)
    if speaker is not None and speaker.person_ref != actor.person_ref:
        return SessionEndOut(ended=False)
    ended = conversation.end(policy.session, body.session, actor.person_ref)
    policy.session.commit()
    return SessionEndOut(ended=ended)


# ---- confirmation cards (levels 3 and 4) -------------------------------------------------


class CardRequestOut(BaseModel):
    method: Literal["POST", "PUT", "PATCH"]
    path: str  # under /api/v1: the portal's existing endpoint
    # The endpoint's own body: values, lists of people, a KPI's content.
    body: dict[str, Any]


class FactOut(BaseModel):
    label: str
    value: str


class CardOut(BaseModel):
    kind: proposals.Kind
    level: int
    title: str
    facts: list[FactOut]
    note: str
    confirm_label: str
    page: str
    expires_at: int
    request: CardRequestOut


class CardIn(BaseModel):
    proposal: str = Field(min_length=10, max_length=4000)


@router.post("/proposals/open", operation_id="openVoiceCard")
def open_card(
    body: CardIn,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> CardOut:
    """A card the assistant prepared, checked again now and read from the
    database (never from the model). 404 when it is not this person's, is
    forged or has expired; 409 when the move is no longer possible. The card's
    button then calls `request` as the person (A-87)."""
    try:
        card = proposals.reopen(policy, actor, body.proposal)
    except proposals.ProposalError as error:
        raise ProblemError(404, "card_not_found", str(error)) from None
    return CardOut(
        kind=card.kind,  # type: ignore[arg-type]
        level=card.level,
        title=card.title,
        facts=[FactOut(label=label, value=value) for label, value in card.facts],
        note=card.note,
        confirm_label=card.confirm_label,
        page=card.page,
        expires_at=card.expires_at,
        request=CardRequestOut(
            method=card.request.method, path=card.request.path, body=card.request.body
        ),
    )
