"""
The interviewer's voice, generated on the server (TTS_PROVIDER=groq).

The browser's own speech synthesis was silent on some candidates' computers:
managed Windows builds ship without usable voices or block them by policy,
while microphone transcription kept working. A server-made audio file plays
anywhere a web page can play sound.

Only text the server already knows is ever voiced — the question or exercise
on screen for this interview, or the fixed instruction sentences below — so
the endpoint cannot be used as a general text-to-speech service.

Clips are cached on the data volume by content, so the fixed sentences are
paid for once ever, a replay costs nothing, and a question is synthesised
in the background the moment it is created (prewarm), usually before the
page asks for it.
"""
import hashlib
import logging
import re
import threading

import requests

from app import config, storage

log = logging.getLogger("interview.voice")

# Every sentence the pages may speak that is not an interview question. Keep in
# step with the device check, the room scan (environment/page.tsx) and voice.ts.
FIXED_SENTENCES = {
    # device check
    "Hello!", "This is how your interviewer will sound.", "If you can hear me, you're all set.",
    # room scan
    "Let's check your surroundings.", "Follow my instructions, and move slowly.",
    "Please move the camera slowly to your right.", "Now move the camera to your left.",
    "Please move the camera upward.", "Now move the camera downward.",
    "No camera movement detected.",
    "Please move your camera to continue the environment verification.",
    "That's the wrong direction.", "Please move a little more slowly.",
    "It is too dark to see your surroundings.", "Please turn on a light.",
    "Captured.", "Checking your scan.",
    "Environment verified.", "You can now start your interview.",
}

_SENTENCE = re.compile(r"[^.!?؟]+[.!?؟]*")
_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()


def enabled() -> bool:
    return config.TTS_PROVIDER == "groq" and bool(config.GROQ_API_KEY)


def _norm(text: str) -> str:
    return " ".join(str(text or "").split())


def sentences(text: str) -> list[str]:
    return [s.strip() for s in _SENTENCE.findall(_norm(text)) if s.strip()]


def allowed(text: str, intv: dict) -> bool:
    """The current question/exercise of this interview, or fixed sentences only."""
    t = _norm(text)
    if not t:
        return False
    q = intv.get("pending_question") or {}
    task = intv.get("pending_task") or {}
    if t in {_norm(q.get("question")), _norm(task.get("intro")), _norm(task.get("prompt"))} - {""}:
        return True
    parts = sentences(t)
    return bool(parts) and all(p in FIXED_SENTENCES for p in parts)


def _key(text: str) -> str:
    h = hashlib.sha256(f"{config.GROQ_TTS_MODEL}|{config.GROQ_TTS_VOICE}|{_norm(text)}".encode()).hexdigest()
    return f"tts-cache/{h}.wav"


def _lock_for(key: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(key, threading.Lock())


def audio_for(text: str) -> bytes | None:
    """WAV bytes for this text (cached), or None if synthesis failed."""
    if not enabled():
        return None
    key = _key(text)
    with _lock_for(key):                     # a prewarm in flight is waited for, not repeated
        if storage.exists(key):
            return storage.get_bytes(key)
        try:
            r = requests.post(
                f"{config.GROQ_BASE_URL}/audio/speech",
                headers={"Authorization": f"Bearer {config.GROQ_API_KEY}"},
                json={"model": config.GROQ_TTS_MODEL, "voice": config.GROQ_TTS_VOICE,
                      "input": _norm(text), "response_format": "wav"},
                timeout=config.GROQ_TTS_TIMEOUT)
        except requests.RequestException as exc:
            log.warning("voice synthesis unreachable: %s", exc)
            return None
        if r.status_code != 200 or not r.content.startswith(b"RIFF"):
            # 429 = the plan's daily clip allowance is used up; the page then
            # falls back to the browser's own voice.
            log.warning("voice synthesis failed: HTTP %s %s", r.status_code, r.text[:200])
            return None
        storage.put_bytes(key, r.content)
        return r.content


def prewarm(text: str) -> None:
    """Start synthesising a line now, so it is ready when the page asks."""
    if enabled() and _norm(text):
        threading.Thread(target=audio_for, args=(text,), name="voice-prewarm", daemon=True).start()
