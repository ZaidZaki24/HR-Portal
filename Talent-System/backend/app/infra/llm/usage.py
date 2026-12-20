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
def report(days: int = 7) -> dict:
    """Totals per caller and per model for the last `days` days (UTC)."""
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

    def bucket(key):
        out: dict = {}
        for r in rows:
            k = r.get(key) or "unknown"
            b = out.setdefault(k, {key: k, "calls": 0, "reused": 0, "failed": 0, "input_tokens": 0,
                                   "cached_input_tokens": 0, "output_tokens": 0, "cost_usd": 0.0,
                                   "duration_ms": 0})
            b["calls"] += 1
            b["reused"] += 1 if r.get("reused") else 0
            b["failed"] += 0 if r.get("ok", True) else 1
            for f in ("input_tokens", "cached_input_tokens", "output_tokens", "duration_ms"):
                b[f] += int(r.get(f) or 0)
            b["cost_usd"] += int(r.get("cost_micro_usd") or 0) / 1_000_000
        for b in out.values():
            b["cost_usd"] = round(b["cost_usd"], 6)
            b["avg_ms"] = round(b.pop("duration_ms") / b["calls"]) if b["calls"] else 0
        return sorted(out.values(), key=lambda b: (b["cost_usd"], b["input_tokens"]), reverse=True)

    total = {f: sum(int(r.get(f) or 0) for r in rows)
             for f in ("input_tokens", "cached_input_tokens", "output_tokens")}
    total.update(calls=len(rows), reused=sum(1 for r in rows if r.get("reused")),
                 cost_usd=round(sum(int(r.get("cost_micro_usd") or 0) for r in rows) / 1_000_000, 6))

    # The raw per-call log — "each task, each token" — newest first, capped.
    recent = sorted(rows, key=lambda r: r.get("at") or "", reverse=True)[:200]
    recent = [{
        "at": r.get("at"), "user": r.get("user") or "", "caller": r.get("caller"),
        "agent": r.get("agent"), "task": r.get("task"), "model": r.get("model"),
        "input_tokens": int(r.get("input_tokens") or 0),
        "cached_input_tokens": int(r.get("cached_input_tokens") or 0),
        "output_tokens": int(r.get("output_tokens") or 0),
        "cost_usd": round(int(r.get("cost_micro_usd") or 0) / 1_000_000, 6),
        "duration_ms": int(r.get("duration_ms") or 0),
        "reused": bool(r.get("reused")), "ok": bool(r.get("ok", True)),
    } for r in recent]

    return {"days": days, "total": total,
            "by_caller": bucket("caller"), "by_model": bucket("model"),
            "by_user": bucket("user"), "recent": recent}
