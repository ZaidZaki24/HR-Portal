"""What Alex read earlier in this conversation (VR-1, finding H1; owner,
21 Oct 2026, A-109).

ElevenLabs hands the brain the conversation back as text only: every action
call and result of earlier turns is gone, so on the next turn the model sees
its own earlier answer with nothing behind it ("I made them up"). This keeps
each turn's action calls and results for as long as the voice session lasts
and puts them back in front of the model, beside the words they backed.

- Kept per voice session (the token's hash is the key), encrypted with a key
  derived from the token itself, which is never stored.
- Deleted when the panel closes, when the person opens a new session (every
  page load), and at the latest when the session expires (`purge_expired`,
  every 5 minutes).
- What the person said and what Alex said still come from the channel's
  own history: that is what was heard, interruptions included. This store
  adds only what the actions returned, matched to the turn it belonged to.
- Never evidence on its own: a result counts as read because an action
  returned it, as the person, in this session.
"""

import hashlib
import json
import logging
import os
import re
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from typing import Any

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.config import get_settings
from app.voice.models import VoiceConversation

logger = logging.getLogger(__name__)

TURNS_KEPT = 20  # turns stored per session
TURNS_SPLICED = 8  # of those, the latest whose results the model sees again
RESULT_MAX = 8000  # characters of one action result, as stored
PURPOSE = b"voice-conversation."


@dataclass(frozen=True)
class Live:
    """The voice session a turn belongs to: its token (to find and unlock
    the transcript) and when it ends."""

    token: str
    expires_at: int


@dataclass
class Step:
    """One model step that ran actions: the calls, and what each returned."""

    calls: list[dict[str, Any]]  # tool_use blocks
    results: list[dict[str, Any]]  # tool_result blocks


@dataclass
class StoredTurn:
    asked: str  # the person's words that started the turn
    steps: list[Step] = field(default_factory=list)
    spoken: str = ""  # what the brain sent to be spoken


@dataclass
class Conversation:
    key: str
    person_ref: str
    expires_at: datetime
    turns: list[StoredTurn] = field(default_factory=list)


def key_for(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _cipher(token: str) -> AESGCM | None:
    secret = get_settings().voice_session_secret
    if secret is None:
        return None
    key = HKDF(
        algorithm=hashes.SHA256(), length=32, salt=None, info=PURPOSE + token.encode("utf-8")
    ).derive(secret.get_secret_value().encode("utf-8"))
    return AESGCM(key)


def _now() -> datetime:
    return datetime.now(UTC)


def load(session: Session, token: str, person_ref: str, expires_at: int) -> Conversation:
    """This session's conversation so far (empty for a new one, another
    person's, an expired one, or one that cannot be read)."""
    key = key_for(token)
    ends = datetime.fromtimestamp(expires_at, UTC)
    fresh = Conversation(key, person_ref, ends)
    row = session.get(VoiceConversation, key)
    cipher = _cipher(token)
    if row is None or cipher is None:
        return fresh
    if row.person_ref != person_ref or row.expires_at <= _now():
        return fresh
    try:
        plain = cipher.decrypt(row.nonce, row.ciphertext, key.encode())
        raw = json.loads(plain)
        turns = [
            StoredTurn(
                asked=str(t.get("asked", "")),
                steps=[Step(s["calls"], s["results"]) for s in t.get("steps", [])],
                spoken=str(t.get("spoken", "")),
            )
            for t in raw
        ]
    except (InvalidTag, ValueError, KeyError, TypeError):
        logger.warning("voice: a stored conversation could not be read; starting afresh")
        return fresh
    return Conversation(key, person_ref, ends, turns)


def save(session: Session, token: str, conversation: Conversation) -> None:
    cipher = _cipher(token)
    if cipher is None:
        return
    turns = conversation.turns[-TURNS_KEPT:]
    for turn in turns:
        for step in turn.steps:
            for result in step.results:
                if isinstance(result.get("content"), str):
                    result["content"] = result["content"][:RESULT_MAX]
    nonce = os.urandom(12)
    data = json.dumps([asdict(t) for t in turns], ensure_ascii=False).encode("utf-8")
    ciphertext = cipher.encrypt(nonce, data, conversation.key.encode())
    row = session.get(VoiceConversation, conversation.key)
    if row is None:
        session.add(
            VoiceConversation(
                key=conversation.key,
                person_ref=conversation.person_ref,
                expires_at=conversation.expires_at,
                nonce=nonce,
                ciphertext=ciphertext,
            )
        )
    else:
        row.nonce, row.ciphertext, row.updated_at = nonce, ciphertext, _now()
    session.flush()


def end(session: Session, token: str, person_ref: str) -> bool:
    """The panel closed: this person's session's transcript goes now."""
    found = session.execute(
        delete(VoiceConversation).where(
            VoiceConversation.key == key_for(token), VoiceConversation.person_ref == person_ref
        )
    )
    return bool(found.rowcount)


def end_for_person(session: Session, person_ref: str, keep: str | None = None) -> int:
    """A new session began (a page load): the person's earlier ones go."""
    query = delete(VoiceConversation).where(VoiceConversation.person_ref == person_ref)
    if keep:
        query = query.where(VoiceConversation.key != key_for(keep))
    return session.execute(query).rowcount or 0


def purge_expired(session: Session) -> int:
    return (
        session.execute(
            delete(VoiceConversation).where(VoiceConversation.expires_at <= _now())
        ).rowcount
        or 0
    )


# ---- putting what was read back beside the words it backed --------------------------------


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", text.casefold()).strip()


def _match(turns: list[StoredTurn], start: int, asked: str, heard: str) -> int | None:
    """The stored turn these words began, at or after `start`: the same words
    (a retry of the same question is the later one), else the same opening
    of what was said back."""
    said = _norm(asked)
    for at in range(start, len(turns)):
        if _norm(turns[at].asked) == said:
            while at + 1 < len(turns) and _norm(turns[at + 1].asked) == said:
                at += 1
            return at
    opening = _norm(heard)[:40]
    if len(opening) >= 12:
        for at in range(start, len(turns)):
            if turns[at].spoken and _norm(turns[at].spoken).startswith(opening):
                return at
    return None


def rebuild(
    history: list[dict[str, Any]], turns: list[StoredTurn]
) -> tuple[list[dict[str, Any]], int]:
    """The model's messages: the channel's history (plain text, ending with
    the person's new words), with each earlier turn's action calls and
    results put back between the person's words and the answer that was
    heard. Only turns that were answered, and only the latest few, carry
    their results. Returns the messages and how many turns were restored."""
    messages: list[dict[str, Any]] = []
    restored = 0
    # Which user lines open a turn that was answered (some assistant words follow).
    blocks: list[tuple[str, str]] = []  # (the person's words, what was heard back)
    pending: str | None = None
    for message in history:
        if message["role"] == "user":
            if pending is not None:
                blocks.append((pending, ""))
            pending = message["content"]
        elif pending is not None:
            blocks.append((pending, message["content"]))
            pending = None
        elif blocks:
            # Two answers in a row (a holding phrase, then the answer): one.
            asked, heard = blocks[-1]
            blocks[-1] = (asked, f"{heard} {message['content']}".strip())
    answered = [i for i, (_, heard) in enumerate(blocks) if heard]
    splice_from = answered[-TURNS_SPLICED] if len(answered) > TURNS_SPLICED else 0
    at = 0
    for index, (asked, heard) in enumerate(blocks):
        messages.append({"role": "user", "content": asked})
        found = _match(turns, at, asked, heard) if turns else None
        if found is not None:
            at = found + 1
        if heard:
            stored = turns[found] if found is not None else None
            if stored is not None and stored.steps and index >= splice_from:
                for step in stored.steps:
                    messages.append({"role": "assistant", "content": step.calls})
                    messages.append({"role": "user", "content": step.results})
                restored += 1
            messages.append({"role": "assistant", "content": heard})
    if pending is not None:
        messages.append({"role": "user", "content": pending})
    return messages, restored
