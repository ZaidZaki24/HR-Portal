"""Who is speaking (A-87: the assistant acts as the signed-in person only).

Voice never identifies anyone. When a signed-in person opens the voice dock,
the backend mints a short-lived token naming them, signed with
PERF_VOICE_SESSION_SECRET. Every turn of the conversation carries it back,
and the brain acts as that person and nobody else. A name said aloud is only
ever something to look up within the speaker's own access.

The ElevenLabs conversation token is fetched here too, with the ElevenLabs
key that stays on the server; without a key the dock talks to our brain in
text, which needs no outside service.
"""

import base64
import hashlib
import hmac
import json
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass

from app.config import Settings, get_settings

LIFETIME_S = 20 * 60
# Cards are signed with the same secret: a purpose in each signature keeps one
# from passing for the other (F-05).
PURPOSE = b"voice-session."
ELEVENLABS_TOKEN_URL = "https://api.elevenlabs.io/v1/convai/conversation/token"  # noqa: S105 (an address)


class VoiceAuthError(Exception):
    """The token is missing, forged or expired."""


class VoiceSessionEndedError(VoiceAuthError):
    """A real session (the signature holds) that has run out (H10): the
    brain can say so instead of failing every turn."""


@dataclass(frozen=True)
class Speaker:
    person_ref: str
    expires_at: int


def _secret(settings: Settings) -> bytes:
    if settings.voice_session_secret is None:
        raise VoiceAuthError("The voice session secret is not set.")
    value = settings.voice_session_secret.get_secret_value()
    if len(value) < 16:
        raise VoiceAuthError("The voice session secret is too short.")
    return value.encode("utf-8")


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def mint(person_ref: str, now: float | None = None) -> Speaker:
    """This person as the speaker for the next 20 minutes; `token_for` signs it."""
    expires = int((now if now is not None else time.time()) + LIFETIME_S)
    return Speaker(person_ref=person_ref, expires_at=expires)


def token_for(speaker: Speaker, settings: Settings | None = None) -> str:
    settings = settings or get_settings()
    payload = _b64(
        json.dumps(
            {"p": speaker.person_ref, "e": speaker.expires_at, "n": secrets.token_hex(8)},
            separators=(",", ":"),
        ).encode("utf-8")
    )
    signature = _b64(
        hmac.new(_secret(settings), PURPOSE + payload.encode(), hashlib.sha256).digest()
    )
    return f"{payload}.{signature}"


def verify(
    token: str | None, now: float | None = None, settings: Settings | None = None
) -> Speaker:
    """The speaker a token names, or VoiceAuthError."""
    settings = settings or get_settings()
    if not token or token.count(".") != 1:
        raise VoiceAuthError("No voice session.")
    payload, signature = token.split(".")
    expected = _b64(
        hmac.new(_secret(settings), PURPOSE + payload.encode(), hashlib.sha256).digest()
    )
    if not hmac.compare_digest(signature, expected):
        raise VoiceAuthError("The voice session is not valid.")
    try:
        body = json.loads(_unb64(payload))
        speaker = Speaker(person_ref=str(body["p"]), expires_at=int(body["e"]))
    except (ValueError, KeyError, TypeError):
        raise VoiceAuthError("The voice session is not valid.") from None
    if speaker.expires_at < (now if now is not None else time.time()):
        raise VoiceSessionEndedError("The voice session has ended.")
    return speaker


def elevenlabs_conversation_token(settings: Settings | None = None) -> str | None:
    """A conversation token for the browser's WebRTC session, or None when
    ElevenLabs is not configured (the dock then works in text). The key never
    leaves the server."""
    settings = settings or get_settings()
    if not settings.elevenlabs_api_key or not settings.elevenlabs_agent_id:
        return None
    query = urllib.parse.urlencode({"agent_id": settings.elevenlabs_agent_id})
    request = urllib.request.Request(  # noqa: S310 (fixed https address)
        f"{ELEVENLABS_TOKEN_URL}?{query}",
        headers={
            "xi-api-key": settings.elevenlabs_api_key.get_secret_value(),
            "Accept": "application/json",
            "User-Agent": "perf-backend/0.1",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:  # noqa: S310
            body = json.loads(response.read().decode("utf-8"))
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        return None
    token = body.get("token") if isinstance(body, dict) else None
    return token if isinstance(token, str) and token else None
