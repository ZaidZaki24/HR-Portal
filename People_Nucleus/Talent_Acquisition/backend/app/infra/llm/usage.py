"""
LLM usage accounting and answer reuse — the bookkeeping behind provider.py.

Every model call in the product goes through provider.py, which uses this
module to:

  * MEASURE   tokens in / out, prompt-cache reads and writes, cost and duration,
              attributed to the agent that made the call (found from the call
              stack, so no call site had to change). One row per call goes to
              the LlmUsage table, written off the request thread.
  * REUSE     an earlier answer when the exact same request (same model task,
              same prompt, same budget) was made recently, for callers whose
              output should not change for the same input. Callers that want a
              fresh answer each time (JD regeneration, interviews) are never
              reused.

Providers report what they used through `add()`; provider.py brackets each call
with `begin()` / `end()`.
"""
import contextvars
import hashlib
import json
import logging
import sys
import threading
import time
import uuid
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from app.core import config

log = logging.getLogger("moxiv.llm.usage")

# ── per-call accumulator (providers add, provider.py reads) ──────────────────
_current: contextvars.ContextVar[dict | None] = contextvars.ContextVar("llm_usage", default=None)
# Who triggered the call (a user's email), when a user is in the loop — set by the
# request path (e.g. the copilot/Alex endpoints). Autonomous agents leave it unset,
# so their usage is attributed to the agent, not a person.
_actor: contextvars.ContextVar[str | None] = contextvars.ContextVar("llm_actor", default=None)


def set_actor(email: str | None) -> None:
    """Attribute subsequent LLM calls on this request to a user (by email)."""
    _actor.set((email or "").strip().lower() or None)


def begin() -> None:
    _current.set({"model": None, "input": 0, "cached": 0, "cache_write": 0, "output": 0, "attempts": 0})


def add(model: str, input_tokens=0, output_tokens=0, cached_tokens=0, cache_write_tokens=0) -> None:
    """Called by a provider for every response it received (retries included:
    a retried attempt still consumed tokens). `input_tokens` excludes cached ones."""
    acc = _current.get()
    if acc is None:
        return
    acc["model"] = model
    acc["input"] += int(input_tokens or 0)
    acc["output"] += int(output_tokens or 0)
    acc["cached"] += int(cached_tokens or 0)
    acc["cache_write"] += int(cache_write_tokens or 0)
    acc["attempts"] += 1


def end() -> dict:
    acc = _current.get() or {}
    _current.set(None)
    return acc


# ── prices (USD per 1M tokens) ───────────────────────────────────────────────
# Defaults from the providers' published prices (Oct 2026); override or extend
# with LLM_PRICES='{"model-id": {"input": .., "cached": .., "cache_write": .., "output": ..}}'.
# Matched by the longest key contained in the model id. Unknown models get no cost.
_DEFAULT_PRICES = {
    "claude-haiku-4-5": {"input": 1.00, "cached": 0.10, "cache_write": 1.25, "output": 5.00},
    "claude-sonnet-5-5": {"input": 2.00, "cached": 0.10, "cache_write": 2.50, "output": 10.00},
    "claude-sonnet-5": {"input": 2.00, "cached": 0.20, "cache_write": 2.50, "output": 10.00},
    # Moxiv's interview questions run on Haiku 5.5 (prompts under 100K tokens;
    # cache read / write at the usual 0.1x / 1.25x of input). Opus 5.5 for
    # anything configured to use it.
    "claude-haiku-5-5": {"input": 0.10, "cached": 0.01, "cache_write": 0.125, "output": 0.50},
    "claude-opus-5-5": {"input": 4.00, "cached": 0.20, "cache_write": 5.00, "output": 20.00},
    # Groq input/cached from Groq's caching announcement; output prices are
    # not confirmed from an official page — set LLM_PRICES if they differ.
    "gpt-oss-20b": {"input": 0.075, "cached": 0.0375, "cache_write": 0.075, "output": 0.30},
    "gpt-oss-120b": {"input": 0.15, "cached": 0.075, "cache_write": 0.15, "output": 0.60},
}


def _prices() -> dict:
    prices = dict(_DEFAULT_PRICES)
    try:
        prices.update(json.loads(config.LLM_PRICES or "{}"))
    except ValueError:
        log.warning("LLM_PRICES is not valid JSON; using defaults")
    return prices


def cost_usd(model: str | None, acc: dict) -> float | None:
    if not model:
        return None
    m = model.lower()
    keys = [k for k in _prices() if k.lower() in m]
    if not keys:
        return None
    p = _prices()[max(keys, key=len)]
    return round((acc.get("input", 0) * p.get("input", 0)
                  + acc.get("cached", 0) * p.get("cached", 0)
                  + acc.get("cache_write", 0) * p.get("cache_write", p.get("input", 0))
                  + acc.get("output", 0) * p.get("output", 0)) / 1_000_000, 6)


# ── who made the call ─────────────────────────────────────────────────────────
def caller() -> str:
    """'module.function' of the first frame inside app.modules (or app.worker)."""
    f = sys._getframe(1)
    while f is not None:
        mod = f.f_globals.get("__name__", "")
        if mod.startswith("app.modules."):
            return f"{mod[len('app.modules.'):]}.{f.f_code.co_name}"
        if mod in ("app.worker", "worker", "__main__") and f.f_code.co_name != "<module>":
            return f"{mod}.{f.f_code.co_name}"
        f = f.f_back
    return "unknown"


# ── answer reuse ─────────────────────────────────────────────────────────────
_reuse: "OrderedDict[str, tuple[float, str, str | None]]" = OrderedDict()
_reuse_lock = threading.Lock()


def reusable(who: str) -> bool:
    if config.LLM_REUSE_SECONDS <= 0:
        return False
    allowed = [c.strip() for c in (config.LLM_REUSE_CALLERS or "").split(",") if c.strip()]
    return any(who == c or who.startswith(c + ".") for c in allowed)


def reuse_key(task: str, model_hint: str, prefix: str, volatile: str, max_tokens: int) -> str:
    h = hashlib.sha256()
    for part in (task, model_hint, str(max_tokens), prefix or "", "\x00", volatile or ""):
        h.update(part.encode("utf-8", "ignore"))
    return h.hexdigest()


def reuse_get(key: str) -> tuple[str, str | None] | None:
    """(answer, model that produced it), or None."""
    with _reuse_lock:
        hit = _reuse.get(key)
        if not hit:
            return None
        stored_at, text, model = hit
        if time.monotonic() - stored_at > config.LLM_REUSE_SECONDS:
            _reuse.pop(key, None)
            return None
        _reuse.move_to_end(key)
        return text, model


def reuse_put(key: str, text: str, model: str | None = None) -> None:
    if not text:
        return
    with _reuse_lock:
        _reuse[key] = (time.monotonic(), text, model)
        _reuse.move_to_end(key)
        while len(_reuse) > config.LLM_REUSE_MAX:
            _reuse.popitem(last=False)


# ── recording ─────────────────────────────────────────────────────────────────
_writer = ThreadPoolExecutor(max_workers=1, thread_name_prefix="llm-usage")


def record(*, who: str, task: str, provider: str, acc: dict, duration_ms: int,
           reused: bool = False, ok: bool = True, error: str = "") -> None:
    """One usage row, written in the background. Never raises into the caller."""
    if not config.LLM_USAGE_ENABLED:
        return
    now = datetime.now(timezone.utc)
    row = {
        "pk": "usage#" + now.strftime("%Y-%m-%d"),
        "sk": now.isoformat() + "#" + uuid.uuid4().hex[:8],
        "at": now.isoformat(),
        "caller": who, "agent": who.split(".")[0], "task": task, "provider": provider,
        "user": _actor.get() or "",
        "model": acc.get("model"),
        "input_tokens": acc.get("input", 0), "cached_input_tokens": acc.get("cached", 0),
        "cache_write_tokens": acc.get("cache_write", 0), "output_tokens": acc.get("output", 0),
        "attempts": acc.get("attempts", 0), "duration_ms": duration_ms,
        "reused": reused, "ok": ok, "error": error[:200],
    }
    # Whole millionths of a dollar: the store rounds decimals to 2 places, and a
    # single call usually costs a fraction of a cent.
    cost = 0.0 if reused else cost_usd(row["model"], acc)
    row["cost_micro_usd"] = None if cost is None else int(round(cost * 1_000_000))
    log.info("LLM %s", json.dumps({**{k: row[k] for k in (
        "caller", "task", "model", "input_tokens", "cached_input_tokens", "output_tokens",
        "duration_ms", "reused", "ok")}, "cost_usd": cost}))
    _writer.submit(_write, row)


def _tts_price() -> float | None:
    try:
        v = float(config.TTS_PRICE_PER_1K_CHARS)
        return v if v >= 0 else None
    except (TypeError, ValueError):
        return None


def record_speech(*, characters: int, model: str, duration_ms: int, ok: bool = True,
                  error: str = "", provider: str = "elevenlabs") -> None:
    """One spoken reply (text to speech). Measured in characters read aloud,
    because that is what the speech service bills; no tokens are involved."""
    if not config.LLM_USAGE_ENABLED:
        return
    now = datetime.now(timezone.utc)
    chars = int(characters or 0)
    price = _tts_price()
    cost = None if price is None else (chars / 1000 * price if ok else 0.0)
    row = {
        "pk": "usage#" + now.strftime("%Y-%m-%d"),
        "sk": now.isoformat() + "#" + uuid.uuid4().hex[:8],
        "at": now.isoformat(),
        "caller": "copilot.tts", "agent": "copilot", "task": "tts", "provider": provider,
        "user": _actor.get() or "", "model": model,
        "input_tokens": 0, "cached_input_tokens": 0, "cache_write_tokens": 0, "output_tokens": 0,
        "characters": chars, "attempts": 1, "duration_ms": duration_ms,
        "reused": False, "ok": ok, "error": error[:200],
        "cost_micro_usd": None if cost is None else int(round(cost * 1_000_000)),
    }
    log.info("TTS %s", json.dumps({"model": model, "characters": chars, "duration_ms": duration_ms,
                                    "ok": ok, "cost_usd": cost}))
    _writer.submit(_write, row)


def _write(row: dict) -> None:
    try:
        from app.db import facade as db
        from app.core.utils import to_dynamo
        db.put(config.T_LLM_USAGE, to_dynamo(row))
    except Exception as exc:  # noqa: BLE001 — bookkeeping must never break a call
        log.warning("could not store LLM usage row: %s", exc)


def flush(timeout: float = 5.0) -> None:
    """Wait for queued usage rows (tests, shutdown)."""
    _writer.submit(lambda: None).result(timeout=timeout)


# ── report ────────────────────────────────────────────────────────────────────
# Plain names for what made a call, for the Admin Console (anything not listed
# falls back to its code name).
CALLER_LABELS = {
    "copilot.service.alex": "Alex (voice assistant)",
    "copilot.tts": "Alex spoken replies",
    "talent_acquisition.chat.requisition_chat": "Requisition chat with Alex",
    "talent_acquisition.chat._apply_competency_edit": "Requisition chat: competency edits",
    "talent_acquisition.service._draft_jd": "Writing job descriptions",
    "agents.ats._score_rubric": "Screening assistant: scoring CVs",
    "candidates.resume.parse_form_fields": "Reading CVs (application form)",
    "candidates.resume.parse_from_text": "Reading CVs",
    "candidates.resume.parse_fields": "Reading CVs",
    "marketplace.service._llm_rationale": "Talent marketplace matching",
    "moxiv.interview.engine": "AI interviews: asking questions",
    "moxiv.interview.evaluation": "AI interviews: scoring",
    "moxiv.interview.liveness": "AI interviews: identity and live checks",
    "moxiv.interview.live_checks": "AI interviews: live checks during the interview",
    "moxiv.interview.video_review": "AI interviews: video review",
    "moxiv.interview.environment": "AI interviews: room scan",
    "moxiv.interview.environment_review": "AI interviews: room review",
    "moxiv.interview.cv": "AI interviews: reading CVs",
    "moxiv.interview.intake": "AI interviews: reading CVs",
}


def caller_label(caller: str | None) -> str:
    c = caller or "unknown"
    if c in CALLER_LABELS:
        return CALLER_LABELS[c]
    if c.startswith("moxiv."):
        return "AI interviews: " + c.split(".")[-1].replace("_", " ")
    return c


def who_label(row: dict) -> str:
    """Who to show a call against: the person, or what kind of automatic work."""
    if row.get("user"):
        return row["user"]
    c = row.get("caller") or ""
    if c.startswith("moxiv."):
        return "Candidates (AI interviews)"
    if c.startswith(("agents.", "app.worker", "worker", "__main__")):
        return "Assistants (automatic)"
    return "Not recorded (older calls)"


def report(days: int = 7, extra: list[dict] | None = None) -> dict:
    """Totals per caller and per model for the last `days` days (UTC). `extra`
    are already-totalled rows from elsewhere (Moxiv's AI interviews), each with
    its own `calls` count."""
    from app.db import facade as db
    from app.core.utils import from_dynamo
    try:
        flush(2.0)  # include this pod's rows still queued for writing
    except Exception:  # noqa: BLE001
        pass
    days = max(1, min(int(days or 7), 90))
    today = datetime.now(timezone.utc).date()
    rows = []
    for i in range(days):
        day = (today - timedelta(days=i)).isoformat()
        rows += [from_dynamo(r) for r in db.partition_query(config.T_LLM_USAGE, "usage#" + day)]
    own_rows = rows
    rows = rows + list(extra or [])
    for r in rows:
        r["who"] = who_label(r)

    def bucket(key):
        out: dict = {}
        for r in rows:
            k = r.get(key) or "unknown"
            b = out.setdefault(k, {key: k, "calls": 0, "reused": 0, "failed": 0, "input_tokens": 0,
                                   "cached_input_tokens": 0, "output_tokens": 0, "characters": 0,
                                   "cost_usd": 0.0, "duration_ms": 0})
            n = int(r.get("calls") or 1)
            b["calls"] += n
            b["reused"] += 1 if r.get("reused") else 0
            b["failed"] += int(r.get("failed") or 0) if "failed" in r else (0 if r.get("ok", True) else 1)
            for f in ("input_tokens", "cached_input_tokens", "output_tokens", "characters", "duration_ms"):
                b[f] += int(r.get(f) or 0)
            b["cost_usd"] += int(r.get("cost_micro_usd") or 0) / 1_000_000
        for b in out.values():
            b["cost_usd"] = round(b["cost_usd"], 6)
            b["avg_ms"] = round(b.pop("duration_ms") / b["calls"]) if b["calls"] else 0
            if key == "caller":
                b["label"] = caller_label(b["caller"])
            if key == "who":
                b["user"] = b["who"]
        return sorted(out.values(), key=lambda b: (b["cost_usd"], b["input_tokens"]), reverse=True)

    total = {f: sum(int(r.get(f) or 0) for r in rows)
             for f in ("input_tokens", "cached_input_tokens", "output_tokens")}
    total.update(calls=sum(int(r.get("calls") or 1) for r in rows), reused=sum(1 for r in rows if r.get("reused")),
                 cost_usd=round(sum(int(r.get("cost_micro_usd") or 0) for r in rows) / 1_000_000, 6))

    # Spoken replies on their own: what voice actually uses, measured, so any
    # notice to users can be based on real numbers.
    speech_rows = [r for r in rows if r.get("task") == "tts"]
    priced = _tts_price() is not None
    speech = {
        "calls": len(speech_rows),
        "failed": sum(1 for r in speech_rows if not r.get("ok", True)),
        "characters": sum(int(r.get("characters") or 0) for r in speech_rows),
        "users": len({r.get("user") for r in speech_rows if r.get("user")}),
        "avg_ms": round(sum(int(r.get("duration_ms") or 0) for r in speech_rows) / len(speech_rows))
        if speech_rows else 0,
        "priced": priced,
        "cost_usd": round(sum(int(r.get("cost_micro_usd") or 0) for r in speech_rows) / 1_000_000, 6)
        if priced else None,
    }

    # The raw per-call log — "each task, each token" — newest first, capped.
    recent = sorted(own_rows, key=lambda r: r.get("at") or "", reverse=True)[:200]
    recent = [{
        "at": r.get("at"), "user": r.get("user") or "", "who": r.get("who"), "caller": r.get("caller"),
        "label": caller_label(r.get("caller")),
        "agent": r.get("agent"), "task": r.get("task"), "model": r.get("model"),
        "input_tokens": int(r.get("input_tokens") or 0),
        "cached_input_tokens": int(r.get("cached_input_tokens") or 0),
        "output_tokens": int(r.get("output_tokens") or 0),
        "characters": int(r.get("characters") or 0),
        "cost_usd": round(int(r.get("cost_micro_usd") or 0) / 1_000_000, 6),
        "duration_ms": int(r.get("duration_ms") or 0),
        "reused": bool(r.get("reused")), "ok": bool(r.get("ok", True)),
    } for r in recent]

    return {"days": days, "total": total,
            "by_caller": bucket("caller"), "by_model": bucket("model"),
            "by_user": bucket("who"), "speech": speech, "recent": recent}
