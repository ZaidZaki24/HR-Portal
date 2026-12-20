"""
AI usage: tokens per call, so the Nucleus Admin Console's AI monitoring can
show what AI interviews use and cost (they are most of the AI spend).

Every successful or failed Claude call adds to one document per day in the
`llm_usage` table: totals per (what made the call, model). "What made the
call" is the first app module on the stack outside app.llm, e.g.
`interview.engine` (questions), `interview.evaluation` (scoring),
`interview.liveness` (live and identity checks), `interview.video_review`.

Read by GET /api/admin/llm-usage (admin key). Costs are worked out by Nucleus
from tokens and model, so prices live in one place. Never raises into a call.
"""
import logging
import sys
from datetime import datetime, timedelta, timezone

from app import db

log = logging.getLogger("interview.llm.usage")

_FIELDS = ("calls", "failed", "input_tokens", "output_tokens", "cached_input_tokens", "cache_write_tokens")


def caller() -> str:
    f = sys._getframe(1)
    while f is not None:
        mod = f.f_globals.get("__name__", "")
        if mod.startswith("app.") and not mod.startswith("app.llm"):
            return mod[len("app."):]
        f = f.f_back
    return "unknown"


def record(model: str | None, usage: dict | None, ok: bool = True, who: str | None = None) -> None:
    try:
        u = usage or {}
        day = datetime.now(timezone.utc).date().isoformat()
        key = f"{who or caller()}|{model or 'unknown'}"
        add = {
            "calls": 1, "failed": 0 if ok else 1,
            "input_tokens": int(u.get("input_tokens") or 0),
            "output_tokens": int(u.get("output_tokens") or 0),
            "cached_input_tokens": int(u.get("cache_read_input_tokens") or 0),
            "cache_write_tokens": int(u.get("cache_creation_input_tokens") or 0),
        }

        def apply(doc):
            doc = doc or {"day": day, "rows": {}}
            row = doc["rows"].setdefault(key, {f: 0 for f in _FIELDS})
            for f in _FIELDS:
                row[f] = int(row.get(f) or 0) + add[f]
            return doc

        db.mutate("llm_usage", day, apply)
    except Exception as exc:  # noqa: BLE001 — bookkeeping must never break a call
        log.warning("could not record AI usage: %s", exc)


def report(days: int = 7) -> dict:
    days = max(1, min(int(days or 7), 366))
    today = datetime.now(timezone.utc).date()
    rows = []
    for i in range(days):
        day = (today - timedelta(days=i)).isoformat()
        doc = db.get("llm_usage", day) or {}
        for key, r in (doc.get("rows") or {}).items():
            caller_name, _, model = key.partition("|")
            rows.append({"day": day, "caller": caller_name, "model": model, **{f: int(r.get(f) or 0) for f in _FIELDS}})
    return {"days": days, "rows": rows}
