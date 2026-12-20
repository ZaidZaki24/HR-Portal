"""How fast one person may ask the voice assistant (secure-LLM practice:
bound what one caller can spend). Every turn can call the model up to
`brain.MAX_STEPS` times, so a stuck microphone, a script or a loop in a
client would otherwise run up model calls without end.

Two counts, both must allow the turn (F-08):
- the call log (`agent_call`), which every worker writes to: the person's
  voice turns in the last minute, however many workers or pods answer them;
- a sliding window in this process, which also counts turns still running
  (a turn is logged when it ends), so a burst cannot slip past the log.
"""

import threading
import time
from collections import deque
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.agents.models import AgentCall

TURNS_PER_WINDOW = 20  # a person talking quickly asks about one question every 3 seconds
WINDOW_S = 60.0
SLOW_DOWN = "You're asking faster than I can keep up. Give me a moment, then ask again."

_lock = threading.Lock()
_seen: dict[str, deque[float]] = {}


def logged_turns(session: Session, person_ref: str) -> int:
    """The person's voice turns in the last minute, from every worker."""
    return session.scalar(
        select(func.count())
        .select_from(AgentCall)
        .where(
            AgentCall.agent == "voice",
            AgentCall.acting_person_ref == person_ref,
            AgentCall.called_at > func.now() - timedelta(seconds=WINDOW_S),
        )
    )


def allow(person_ref: str, now: float | None = None, *, session: Session | None = None) -> bool:
    """Count one turn for this person; False when they are over the limit."""
    if session is not None and logged_turns(session, person_ref) >= TURNS_PER_WINDOW:
        return False
    at = time.monotonic() if now is None else now
    with _lock:
        times = _seen.setdefault(person_ref, deque())
        while times and at - times[0] >= WINDOW_S:
            times.popleft()
        if len(times) >= TURNS_PER_WINDOW:
            return False
        times.append(at)
        return True


def reset() -> None:
    """Forget this process's counts (tests)."""
    with _lock:
        _seen.clear()
