"""
Base class for autonomous agents.

An agent is a small unit of work with a `tick()` method. `run_once()` wraps a
tick with timing, status transitions, structured error handling and metric
folding, so every agent gets consistent monitoring for free. The agent runtime
(agent_runtime.py) and the "Run now" API both call `run_once()` — the only
difference is who triggers it.

tick() returns a dict of counters it wants folded into lifetime metrics, e.g.
    {"candidates_screened": 3, "invites_sent": 2, "ranked_jobs": 1, "actions": 6}
"actions" is the headline "things this agent did this tick" number.
"""
import logging
import time

from app.modules.agents import store as store
from app.core.utils import new_id

log = logging.getLogger("moxiv.agents")

# Keys tick() may return that accumulate onto lifetime metrics.
_METRIC_KEYS = ("candidates_screened", "invites_sent", "advanced",
                "flagged_review", "rejected", "ranked_jobs",
                "verifications", "interviews_evaluated", "teams_reports",
                "teams_evaluated", "notifications_sent",
                "requisitions_received", "requisitions_processed",
                "shortlisted", "profiles_enriched", "opportunities_matched",
                "matches_made", "recommendations_made", "actions")


class BaseAgent:
    kind = "base"

    def __init__(self, record: dict):
        self.record = record
        self.tenant_id = record["tenant_id"]
        self.agent_id = record["agent_id"]
        self.config = record.get("config") or {}

    # ── subclasses implement this ──────────────────────────────────────────
    def tick(self) -> dict:  # pragma: no cover - overridden
        raise NotImplementedError

    # ── monitoring helpers subclasses call ─────────────────────────────────
    def log(self, action: str, message: str, level: str = "info",
            entity: dict | None = None, meta: dict | None = None):
        try:
            store.log_activity(self.tenant_id, self.agent_id, action, message,
                               level=level, entity=entity, meta=meta)
        except Exception as exc:  # noqa: BLE001 - logging must never break a tick
            log.warning("activity log failed: %s", exc)

    # ── the wrapped run every trigger goes through ─────────────────────────
    def run_once(self) -> dict:
        # No-double-run: whoever holds the lock is the only one ticking this
        # agent right now. A losing caller (a scheduled tick that collided with a
        # manual Run-now, or a second runtime) backs off cleanly — its work would
        # only duplicate the winner's.
        owner = new_id("run")
        if not store.acquire_lock(self.tenant_id, self.agent_id, owner):
            log.info("agent %s already running — skipping this trigger", self.agent_id)
            return {"skipped": True, "reason": "already-running", "actions": 0}

        store.mark_status(self.tenant_id, self.agent_id, "RUNNING")
        started = time.monotonic()
        summary: dict = {}
        error: str | None = None
        try:
            summary = self.tick() or {}
        except Exception as exc:  # noqa: BLE001
            error = f"{type(exc).__name__}: {exc}"
            log.exception("agent %s tick failed", self.agent_id)
            self.log("error", f"Tick failed: {error}", level="error")
        finally:
            store.release_lock(self.tenant_id, self.agent_id, owner)
        tick_ms = int((time.monotonic() - started) * 1000)

        deltas = {k: int(summary.get(k, 0) or 0) for k in _METRIC_KEYS}
        store.record_run(self.tenant_id, self.agent_id, summary, tick_ms,
                         deltas, error=error)
        summary.update({"tick_ms": tick_ms, "error": error})
        return summary
