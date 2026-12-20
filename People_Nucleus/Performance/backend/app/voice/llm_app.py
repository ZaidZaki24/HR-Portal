"""The brain as ElevenLabs' "Custom LLM" (A-86): an OpenAI-style
chat-completions endpoint, streamed as server-sent events.

This is its own small application, served on its own port
(`uvicorn app.voice.llm_app:app --port 8001`), and it is the only thing a
demo tunnel ever exposes. The main API stays private: its dev sign-in trusts
a header, so it must never be reachable from outside.

Every request must carry:
- the custom-LLM secret as the Bearer key (set in the ElevenLabs agent);
- our voice-session token (minted by POST /voice/sessions for the signed-in
  person), in `elevenlabs_extra_body.voice_token` or `user_id`.
The brain then acts as that person and nobody else.

What the screen should do and the sources go back as one call to the
browser's client tool `portal_ui`, if the agent offers that tool.

ElevenLabs retries a custom LLM that is slow, fails or answers nothing, at
least 3 times (its "LLM cascading" page). A repeated request for the same
turn joins the turn already running here instead of starting another
(H5, VR-3): one set of actions, one answer.
"""

import asyncio
import difflib
import hashlib
import hmac
import json
import logging
import re
import threading
import time
import uuid
from collections.abc import AsyncIterator, Iterator
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Request, status
from fastapi.responses import JSONResponse, StreamingResponse

import app.models  # noqa: F401 (every table, as the main app)
from app.config import PUBLIC_DEV_SECRETS, check_safe_to_start, get_settings
from app.db import SessionLocal
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.voice import brain, conversation, limits
from app.voice.session import VoiceAuthError, VoiceSessionEndedError, verify

check_safe_to_start()  # fail closed where real data is (security review)
app = FastAPI(title="JazzWorld voice brain", docs_url=None, redoc_url=None, openapi_url=None)

logger = logging.getLogger(__name__)

UI_TOOL = "portal_ui"
SKIP_TOOL = "skip_turn"  # ElevenLabs' built-in "stay quiet" (create_agent.py)
MODEL_NAME = "jazzworld-voice"


def _authorised(authorization: str | None) -> bool:
    settings = get_settings()
    secret = settings.voice_llm_secret
    if secret is None or not authorization or not authorization.startswith("Bearer "):
        return False
    # This app is the one a tunnel exposes: the published development values
    # (.env.example) would let anyone call it, or forge a voice session for
    # anyone. Refuse them here as well as at start-up (security review).
    session_secret = settings.voice_session_secret
    if secret.get_secret_value() in PUBLIC_DEV_SECRETS or (
        session_secret is not None and session_secret.get_secret_value() in PUBLIC_DEV_SECRETS
    ):
        return False
    return hmac.compare_digest(authorization[len("Bearer ") :], secret.get_secret_value())


def _text(content: Any) -> str:
    """OpenAI message content: a string, or parts of which only text counts."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return " ".join(
            part.get("text", "")
            for part in content
            if isinstance(part, dict) and part.get("type") == "text"
        )
    return ""


def _history(body: dict[str, Any]) -> list[dict[str, str]]:
    return [
        {"role": m.get("role"), "content": _text(m.get("content"))}
        for m in body.get("messages", [])
        if isinstance(m, dict) and m.get("role") in ("user", "assistant")
    ]


def _said(text: str) -> bool:
    """Whether a turn holds words at all ("..." or "" does not)."""
    return any(char.isalnum() for char in text)


ECHO_MIN_WORDS = 5
ECHO_SHARE = 0.8


def _words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9']+", text.casefold())


def _echo(history: list[dict[str, str]]) -> bool:
    """Whether the person's turn is Alex's own last answer heard back
    through the speakers (F-20, H6): most of its words, in the same order.
    Someone checking what they heard says so ("you said ...")."""
    said = _words(history[-1]["content"])
    if len(said) < ECHO_MIN_WORDS or "you said" in " ".join(said):
        return False
    answer = next((m["content"] for m in reversed(history[:-1]) if m["role"] == "assistant"), "")
    if not answer:
        return False
    matcher = difflib.SequenceMatcher(None, said, _words(answer), autojunk=False)
    same = sum(block.size for block in matcher.get_matching_blocks())
    return same / len(said) >= ECHO_SHARE


REPLAY_S = 60  # a finished turn answers its repeats for this long


class _Shared:
    """One turn's output, for every request that asks for it (H5)."""

    def __init__(self) -> None:
        self.events: list[tuple[str, Any]] = []
        self.lock = threading.Lock()
        self.done = False
        self.finished_at: float | None = None
        self.listeners = 0
        self.stop = threading.Event()

    def put(self, kind: str, value: Any) -> None:
        with self.lock:
            self.events.append((kind, value))

    def finish(self) -> None:
        with self.lock:
            self.done, self.finished_at = True, time.monotonic()

    def read(self, start: int) -> tuple[list[tuple[str, Any]], bool]:
        with self.lock:
            return self.events[start:], self.done

    def spoke(self) -> bool:
        with self.lock:
            return any(kind == "text" for kind, _ in self.events)


_RUNNING: dict[str, _Shared] = {}
_RUNNING_LOCK = threading.Lock()


def _join(key: str) -> tuple[_Shared, bool]:
    """The turn for these exact words of this session: the one running or
    just answered, or a new one (True when new)."""
    now = time.monotonic()
    with _RUNNING_LOCK:
        for old in [k for k, v in _RUNNING.items() if v.done and now - v.finished_at > REPLAY_S]:
            del _RUNNING[old]
        shared = _RUNNING.get(key)
        reusable = (
            shared is not None and not shared.stop.is_set() and (not shared.done or shared.spoke())
        )
        if reusable:
            shared.listeners += 1
            return shared, False
        shared = _Shared()
        shared.listeners = 1
        _RUNNING[key] = shared
        return shared, True


def _leave(shared: _Shared) -> None:
    """A request stopped listening; the turn stops when nobody listens (F-10)."""
    with _RUNNING_LOCK:
        shared.listeners -= 1
        if shared.listeners <= 0 and not shared.done:
            shared.stop.set()


def reset() -> None:
    """Forget running turns (tests)."""
    with _RUNNING_LOCK:
        _RUNNING.clear()


def _offers_tool(body: dict[str, Any], name: str) -> bool:
    for tool in body.get("tools") or []:
        function = tool.get("function", {}) if isinstance(tool, dict) else {}
        if function.get("name") == name:
            return True
    return False


def _offers_ui_tool(body: dict[str, Any]) -> bool:
    return _offers_tool(body, UI_TOOL)


def _chunk(delta: dict[str, Any], finish: str | None = None, *, id_: str, created: int) -> str:
    payload = {
        "id": id_,
        "object": "chat.completion.chunk",
        "created": created,
        "model": MODEL_NAME,
        "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
    }
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


@app.post("/{path:path}")
async def chat_completions(
    path: str, request: Request, authorization: str | None = Header(default=None)
) -> Any:
    # The agent may be given the base address or the full one; either ends here.
    if not path.rstrip("/").endswith("chat/completions"):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    if not _authorised(authorization):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authorised")
    try:
        body = await request.json()
    except ValueError:
        body = None
    if not isinstance(body, dict):
        # A list, a string or broken JSON is not a request (F-06).
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Not a chat request")
    extra = body.get("elevenlabs_extra_body") or {}
    token = extra.get("voice_token") if isinstance(extra, dict) else None
    presented = token or body.get("user_id")
    id_, created = f"chatcmpl-{uuid.uuid4().hex}", int(time.time())
    try:
        speaker = verify(presented)
    except VoiceSessionEndedError:
        # A real session that ran out (H10): say so once, instead of failing
        # every turn (and ElevenLabs retrying each failure).
        logger.info("voice brain: a turn after the session ended")
        return _silence(
            id_, created, stream=body.get("stream") is not False, say=brain.SESSION_ENDED
        )
    except VoiceAuthError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "No valid voice session") from None
    if not token:
        # F-07: the browser also sends the token as ElevenLabs' userId, a
        # field ElevenLabs keeps. Once no call ever arrives this way, that
        # copy is dropped. (No token in the message.)
        logger.warning("voice brain: the session came in user_id, not the extra body (F-07)")
    plan_year = extra.get("plan_year") if isinstance(extra, dict) else None
    # As the main API's turn route: a plan year, never True or 10**9.
    if type(plan_year) is not int or not 2020 <= plan_year <= 2100:
        plan_year = None
    history = _history(body)
    offer_ui = _offers_ui_tool(body)

    # Speak only when the person has: ElevenLabs also asks after a silence
    # (its turn timeout, at least 1 second, never off) to re-engage them. With
    # tap to talk that silence is normal, so the answer is silence, and no
    # model is asked. After a long silence ElevenLabs sends "..." as the
    # person's turn: that is silence too, not something they said.
    if not history or history[-1]["role"] != "user" or not _said(history[-1]["content"]):
        # ElevenLabs counts an empty answer as a failed call and hangs up
        # ("Server error"); its built-in skip_turn, when the agent has it,
        # keeps Alex quiet and the call open.
        logger.info("voice brain: a silence; skip_turn offered: %s", _offers_tool(body, SKIP_TOOL))
        return _silence(
            id_,
            created,
            stream=body.get("stream") is not False,
            skip=_offers_tool(body, SKIP_TOOL),
        )
    if _echo(history):
        # Alex's own words, heard back: not the person's turn.
        logger.info("voice brain: an echo of the last answer; staying quiet")
        return _silence(
            id_, created, stream=body.get("stream") is not False, skip=_offers_tool(body, SKIP_TOOL)
        )
    trace = hashlib.sha256(str(presented).encode()).hexdigest()
    key = hashlib.sha256(
        json.dumps([trace, plan_year, history], ensure_ascii=False).encode()
    ).hexdigest()
    shared, new = _join(key)
    if not new:
        logger.info("voice brain: a repeated request joined its running turn")
    else:
        with SessionLocal() as counting:
            allowed = limits.allow(speaker.person_ref, session=counting)
        if not allowed:
            shared.put("text", limits.SLOW_DOWN)
            shared.finish()
        else:
            live = conversation.Live(str(presented), speaker.expires_at)
            threading.Thread(
                target=_work, args=(shared, speaker, history, plan_year, live, trace), daemon=True
            ).start()

    left = threading.Event()

    def leave() -> None:
        if not left.is_set():
            left.set()
            _leave(shared)

    async def events() -> AsyncIterator[str]:
        try:
            async for chunk in answer():
                yield chunk
        finally:
            # A dropped connection cancels this generator: when nobody else
            # waits for the turn, the worker stops at its next step instead
            # of spending model calls nobody hears.
            leave()

    async def answer() -> AsyncIterator[str]:
        yield _chunk({"role": "assistant", "content": ""}, id_=id_, created=created)
        turn: brain.TurnResult | None = None
        last = ""
        seen = 0
        while True:
            fresh, done = shared.read(seen)
            if not fresh:
                if done:
                    break
                # Nothing new yet: has ElevenLabs hung up meanwhile?
                if await request.is_disconnected():
                    leave()
                    return
                await asyncio.sleep(0.05)
                continue
            seen += len(fresh)
            for kind, value in fresh:
                if kind == "turn":
                    turn = value
                    continue
                # A space between sentences (a holding phrase ends with one already).
                text = f" {value}" if last and not last.endswith(" ") else value
                last = value
                yield _chunk({"content": text}, id_=id_, created=created)
        if turn is not None and offer_ui and (turn.ui or turn.sources or turn.plan):
            first = turn.uis[0] if turn.uis else turn.ui
            arguments = {
                "kind": first.kind if first else "none",
                "target": first.target if first else "",
                "words": (first.words or "") if first else "",
                "sources": " | ".join(turn.sources),
                # Every screen move in order, and the plan: one call, so the
                # browser plays them as a sequence (A-87).
                "queue": json.dumps(
                    [
                        {"kind": u.kind, "target": u.target, "words": u.words or ""}
                        for u in turn.uis
                    ],
                    ensure_ascii=False,
                ),
                "plan": " | ".join(turn.plan),
            }
            call = {
                "index": 0,
                "id": f"call_{uuid.uuid4().hex[:24]}",
                "type": "function",
                "function": {
                    "name": UI_TOOL,
                    "arguments": json.dumps(arguments, ensure_ascii=False),
                },
            }
            yield _chunk({"tool_calls": [call]}, id_=id_, created=created)
            yield _chunk({}, "tool_calls", id_=id_, created=created)
        else:
            yield _chunk({}, "stop", id_=id_, created=created)
        yield "data: [DONE]\n\n"

    if body.get("stream") is False:
        text = "".join([part async for part in _collect(events())])
        return JSONResponse(
            {
                "id": id_,
                "object": "chat.completion",
                "created": created,
                "model": MODEL_NAME,
                "choices": [
                    {
                        "index": 0,
                        "message": {"role": "assistant", "content": text},
                        "finish_reason": "stop",
                    }
                ],
            }
        )
    return StreamingResponse(events(), media_type="text/event-stream")


def _work(
    shared: _Shared,
    speaker: Any,
    history: list[dict[str, str]],
    plan_year: int | None,
    live: conversation.Live,
    trace: str,
) -> None:
    """One turn, in its own thread and database session; its words go to
    every request listening for it."""
    with SessionLocal() as session:
        try:
            policy = AccessMapPolicy(session, request_path="/voice")
            roles = policy.roles_of(speaker.person_ref)
            if not roles:
                shared.put("text", "I can't find you in the portal.")
                return
            actor = Actor(person_ref=speaker.person_ref, roles=roles)
            turn = brain.converse(
                policy,
                actor,
                history,
                emit=lambda text: shared.put("text", text),
                filler=True,
                plan_year=plan_year,
                live=live,
                stopped=shared.stop.is_set,
                # The same for every turn of this voice session, and useless
                # as a token (VH-7).
                trace=trace[:16],
            )
            session.commit()
            shared.put("turn", turn)
        except Exception as error:  # noqa: BLE001 (never a stack trace into speech)
            # The kind of failure only: a message can quote the person's words.
            logger.error("voice brain: the turn failed: %s", type(error).__name__)
            session.rollback()
            shared.put("text", brain.WENT_WRONG)
        finally:
            shared.finish()


def _silence(id_: str, created: int, *, stream: bool, say: str = "", skip: bool = False) -> Any:
    """An answer no model wrote: nothing to speak, or one fixed sentence; with
    `skip`, ElevenLabs' skip_turn, so the quiet keeps the call open."""
    call = {
        "index": 0,
        "id": f"call_{uuid.uuid4().hex[:24]}",
        "type": "function",
        "function": {"name": SKIP_TOOL, "arguments": "{}"},
    }
    if not stream:
        return JSONResponse(
            {
                "id": id_,
                "object": "chat.completion",
                "created": created,
                "model": MODEL_NAME,
                "choices": [
                    {
                        "index": 0,
                        "message": {
                            "role": "assistant",
                            "content": say,
                            **({"tool_calls": [call]} if skip else {}),
                        },
                        "finish_reason": "tool_calls" if skip else "stop",
                    }
                ],
            }
        )

    def events() -> Iterator[str]:
        yield _chunk({"role": "assistant", "content": ""}, id_=id_, created=created)
        if say:
            yield _chunk({"content": say}, id_=id_, created=created)
        if skip:
            yield _chunk({"tool_calls": [call]}, id_=id_, created=created)
            yield _chunk({}, "tool_calls", id_=id_, created=created)
        else:
            yield _chunk({}, "stop", id_=id_, created=created)
        yield "data: [DONE]\n\n"

    return StreamingResponse(events(), media_type="text/event-stream")


async def _collect(stream: AsyncIterator[str]) -> AsyncIterator[str]:
    """The spoken text of a stream, for a request that asked for no streaming."""
    async for line in stream:
        if not line.startswith("data: {"):
            continue
        delta = json.loads(line[len("data: ") :])["choices"][0]["delta"]
        if isinstance(delta.get("content"), str):
            yield delta["content"]
