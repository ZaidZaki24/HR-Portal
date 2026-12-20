"""
Persistence for autonomous agents — the single source of truth behind the
Agent Monitoring tab.

Two tables:
  T_AGENTS          one row per (tenant, agent): config + live status + rolling
                    metrics. Partition = tenant_id, sort = agent_id.
  T_AGENT_ACTIVITY  an append-only feed of every action an agent takes. Partition
                    = "{tenant_id}#{agent_id}", sort = a monotonic timestamp key,
                    so a single query returns one agent's history newest-first.

Everything is tenant-scoped: an agent belongs to exactly one tenant and only ever
sees that tenant's data (the agent code uses the same db.tenant_* helpers as the
rest of the app).
"""
import logging
from datetime import datetime, timezone, timedelta

from botocore.exceptions import ClientError

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo

log = logging.getLogger("moxiv.agents.store")

# Agent kinds the runtime knows how to build. Extend this as new agents land.
KIND_SCREENING_RANKING = "screening_ranking"
KIND_SHORTLIST = "shortlist"
KIND_ROUND_ONE = "round_one"
KIND_INTERVIEW = "interview"
KIND_REQUISITION = "requisition"
KIND_JOB_POSTING = "job_posting"
KIND_CQ_INBOX = "cq_inbox"
KIND_CQ_POLLER = "cq_poller"
KIND_MOXIV_POLLER = "moxiv_poller"
# Internal Talent Marketplace agents.
KIND_SKILLS_INFERENCE = "skills_inference"
KIND_MARKETPLACE_MATCH = "marketplace_match"
KIND_CAREER_PATHING = "career_pathing"

# The agents every tenant gets by default, seeded on first access so the tab is
# never empty. agent_id is deterministic per tenant so re-seeding is idempotent.
DEFAULT_AGENTS = [
    {
        "kind": KIND_SCREENING_RANKING,
        "name": "Screening & Ranking Agent",
        "description": (
            "Continuously parses and scores new applicants against the role, "
            "advances strong fits into the AI interview and invites them, and "
            "flags borderline candidates for a recruiter. Owns the pre-interview "
            "funnel."
        ),
    },
    {
        "kind": KIND_SHORTLIST,
        "name": "Shortlisting Agent",
        "description": (
            "Ranks each job's screened candidates by ATS fit score and automatically "
            "promotes the top slice (default: top 10%) from the Longlist into the "
            "Shortlist — so the strongest applicants surface without a recruiter "
            "hand-picking them. Idempotent and dynamic as new applicants are scored."
        ),
    },
    {
        "kind": KIND_ROUND_ONE,
        "name": "Round-One Ranking Agent",
        "description": (
            "Ranks the scored round-one interviews for each job and advances the top "
            "slice to the Culture Quotient assessment, enrolling and emailing them. "
            "Ranks within the job, because the rubric came from the job, and ignores "
            "candidates with no score — a missing transcript means unmeasured, not weak."
        ),
    },
    {
        "kind": KIND_INTERVIEW,
        "name": "Interview Agent",
        "description": (
            "Owns the interview pipeline end to end: verifies candidate identity, "
            "evaluates completed AI interviews into stored, ranked reports, and "
            "runs the Microsoft Teams companion for human interviews — attaching "
            "the candidate's prior performance for the line manager and recording "
            "the Teams interview result back into the platform."
        ),
    },
    {
        "kind": KIND_REQUISITION,
        "name": "Requisition Agent",
        "description": (
            "Triggered by an external system's alert or notification via a secure "
            "webhook. Receives the incoming requisition event and processes it into "
            "actions in the platform. Listens continuously and records every trigger "
            "it receives."
        ),
    },
    {
        "kind": KIND_JOB_POSTING,
        "name": "Job Posting Agent",
        "description": (
            "Watches for APPROVED hiring requisitions and turns each into a live job "
            "posting: it drafts any missing role copy with the LLM, publishes the job "
            "to the configured channels (LinkedIn etc.) with Easy-Apply disabled so "
            "applicants are redirected to our own application page, and marks the "
            "requisition POSTED."
        ),
    },
    {
        "kind": KIND_CQ_INBOX,
        "name": "Culture Quotient Inbox Worker",
        "description": (
            "Drains the durable inbox of Culture Quotient assessment results that "
            "the webhook fills. Matches each result to its candidate and stores the "
            "cultural profile — with per-delivery claim-guards, retries and a "
            "dead-letter bucket — so thousands of results land reliably even under "
            "burst load or a worker restart."
        ),
    },
    {
        "kind": KIND_CQ_POLLER,
        "name": "Culture Quotient Poller",
        "description": (
            "Asks Culture Quotient every few minutes which invited candidates have "
            "finished, and pulls their cultural profile in. The webhook is faster, "
            "but CQ's network has no route to this cluster, so nothing arrives that "
            "way today. It also backstops the webhook once that opens: a delivery "
            "that fails past its retries is caught on the next pass."
        ),
    },
    {
        "kind": KIND_MOXIV_POLLER,
        "name": "AI Interview Result Poller",
        "description": (
            "Asks Moxiv which AI interviews have been evaluated since the last check "
            "and pulls the scores, competency breakdown and integrity flags onto the "
            "candidate. Moxiv can post a webhook, but nothing outside the cluster can "
            "reach us yet, so polling is the path that works."
        ),
    },
    {
        "kind": KIND_SKILLS_INFERENCE,
        "name": "Skills Inference Agent",
        "description": (
            "Enriches internal talent profiles so the marketplace can match on them: "
            "infers likely skills from each employee's title, department and bio and "
            "writes them alongside the skills they declared. Re-runs only when a "
            "profile changes, so a steady workforce produces no noise."
        ),
    },
    {
        "kind": KIND_MARKETPLACE_MATCH,
        "name": "Marketplace Matching Agent",
        "description": (
            "Ranks the internal population against every open internal opportunity "
            "(roles, gigs, mentorships, rotations) and caches the top matches on each, "
            "so a manager always sees a live internal shortlist. The same matches power "
            "each employee's recommendations — one two-sided engine."
        ),
    },
    {
        "kind": KIND_CAREER_PATHING,
        "name": "Career Pathing Agent",
        "description": (
            "Maps each employee's next moves — the opportunities they fit today and the "
            "roles one step up whose skills they mostly cover — and writes the path and "
            "its skill gaps onto their profile, answering 'where could I go next and "
            "what would I need to learn?' without an on-demand call."
        ),
    },
]


def _agent_id_for(kind: str) -> str:
    # Deterministic id so ensure_defaults never creates duplicates.
    return f"agent_{kind}"


def _new_metrics() -> dict:
    return {
        "total_runs": 0,
        "total_actions": 0,
        # screening agent
        "candidates_screened": 0,
        "invites_sent": 0,
        "advanced": 0,
        "flagged_review": 0,
        "rejected": 0,
        # shortlist agent
        "shortlisted": 0,
        # marketplace agents
        "profiles_enriched": 0,
        "opportunities_matched": 0,
        "matches_made": 0,
        "recommendations_made": 0,
        # interview agent
        "verifications": 0,
        "interviews_evaluated": 0,
        "teams_reports": 0,
        "teams_evaluated": 0,
        # requisition agent
        "requisitions_received": 0,
        "requisitions_processed": 0,
        # job posting agent
        "requisitions_approved": 0,
        "jobs_posted": 0,
        "postings_published": 0,
        # shared
        "ranked_jobs": 0,
        "notifications_sent": 0,
        "errors": 0,
        "last_error": None,
        "last_tick_ms": 0,
        "avg_tick_ms": 0,
    }


def _default_config(kind: str) -> dict:
    if kind == KIND_SCREENING_RANKING:
        return {
            "interval_seconds": config.AGENT_TICK_SECONDS,
            "pass_threshold": config.SCREENING_PASS_THRESHOLD,
            "review_floor": config.SCREENING_REVIEW_FLOOR,
            "auto_invite": config.SCREENING_AUTO_INVITE,
            "batch_size": config.AGENT_SCREENING_BATCH,
        }
    if kind == KIND_SHORTLIST:
        return {
            "interval_seconds": config.SHORTLIST_AGENT_TICK_SECONDS,
            "top_percent": config.SHORTLIST_TOP_PERCENT,
            "min_pool": config.SHORTLIST_MIN_POOL,
        }
    if kind == KIND_ROUND_ONE:
        return {
            "interval_seconds": config.ROUND_ONE_AGENT_TICK_SECONDS,
            "top_percent": config.INTERVIEW1_TOP_PERCENT,
            "min_pool": config.INTERVIEW1_MIN_POOL,
        }
    if kind == KIND_INTERVIEW:
        return {
            "interval_seconds": config.INTERVIEW_AGENT_TICK_SECONDS,
            "batch_size": config.INTERVIEW_AGENT_BATCH,
        }
    if kind == KIND_REQUISITION:
        return {
            "interval_seconds": config.REQUISITION_AGENT_TICK_SECONDS,
            "batch_size": config.REQUISITION_AGENT_BATCH,
        }
    if kind == KIND_JOB_POSTING:
        return {
            "interval_seconds": config.JOB_POSTING_AGENT_TICK_SECONDS,
            "batch_size": config.JOB_POSTING_AGENT_BATCH,
        }
    if kind == KIND_CQ_INBOX:
        return {
            "interval_seconds": config.CQ_INBOX_TICK_SECONDS,
            "batch_size": config.CQ_INBOX_BATCH,
            "max_attempts": config.CQ_INBOX_MAX_ATTEMPTS,
        }
    if kind == KIND_CQ_POLLER:
        return {
            "interval_seconds": config.CQ_POLL_TICK_SECONDS,
            "batch_size": config.CQ_POLL_BATCH,
        }
    if kind == KIND_MOXIV_POLLER:
        return {
            "interval_seconds": config.MOXIV_POLL_TICK_SECONDS,
            "batch_size": config.MOXIV_POLL_BATCH,
            # Watermark: the newest evaluated_at already ingested.
            "evaluated_since": "",
        }
    if kind == KIND_SKILLS_INFERENCE:
        return {"interval_seconds": config.SKILLS_INFERENCE_TICK_SECONDS}
    if kind == KIND_MARKETPLACE_MATCH:
        return {"interval_seconds": config.MARKETPLACE_MATCH_TICK_SECONDS}
    if kind == KIND_CAREER_PATHING:
        return {"interval_seconds": config.CAREER_PATHING_TICK_SECONDS}
    return {"interval_seconds": config.AGENT_TICK_SECONDS}


# ── Agent records ───────────────────────────────────────────────────────────
def ensure_defaults(tenant_id: str) -> list[dict]:
    """Create any missing default agents for a tenant. Idempotent."""
    existing = {a["agent_id"] for a in list_agents(tenant_id)}
    for spec in DEFAULT_AGENTS:
        aid = _agent_id_for(spec["kind"])
        if aid in existing:
            continue
        now = now_iso()
        item = {
            "tenant_id": tenant_id,
            "agent_id": aid,
            "kind": spec["kind"],
            "name": spec["name"],
            "description": spec["description"],
            "enabled": True,
            "status": "IDLE",
            "config": _default_config(spec["kind"]),
            "metrics": _new_metrics(),
            "last_run_at": None,
            "last_heartbeat_at": None,
            "last_summary": None,
            "created_at": now,
            "updated_at": now,
        }
        db.put(config.T_AGENTS, to_dynamo(item))
        log.info("seeded agent %s for %s", aid, tenant_id)
    return list_agents(tenant_id)


def list_agents(tenant_id: str) -> list[dict]:
    return [from_dynamo(a) for a in db.tenant_query(config.T_AGENTS, tenant_id)]


def get_agent(tenant_id: str, agent_id: str) -> dict | None:
    return from_dynamo(db.tenant_get(config.T_AGENTS, tenant_id, "agent_id", agent_id))


def save_agent(agent: dict) -> dict:
    agent["updated_at"] = now_iso()
    db.put(config.T_AGENTS, to_dynamo(agent))
    return agent


def set_enabled(tenant_id: str, agent_id: str, enabled: bool) -> dict | None:
    agent = get_agent(tenant_id, agent_id)
    if not agent:
        return None
    agent["enabled"] = bool(enabled)
    agent["status"] = "IDLE" if enabled else "PAUSED"
    return save_agent(agent)


def update_config(tenant_id: str, agent_id: str, patch: dict) -> dict | None:
    agent = get_agent(tenant_id, agent_id)
    if not agent:
        return None
    cfg = dict(agent.get("config") or {})
    # Only accept known, sanely-typed keys.
    for key, cast in (("interval_seconds", int), ("pass_threshold", float),
                      ("review_floor", float), ("batch_size", int),
                      ("auto_invite", bool)):
        if key in patch and patch[key] is not None:
            try:
                cfg[key] = cast(patch[key])
            except (TypeError, ValueError):
                pass
    agent["config"] = cfg
    return save_agent(agent)


def mark_status(tenant_id: str, agent_id: str, status: str):
    db.update(config.T_AGENTS, {"tenant_id": tenant_id, "agent_id": agent_id},
              "SET #s = :s, updated_at = :u",
              {":s": status, ":u": now_iso()}, names={"#s": "status"})


def mark_running(tenant_id: str, agent_id: str):
    """RUNNING, plus when this run started, so the Nucleus House can say how
    long an assistant has been busy (and notice one that is stuck)."""
    now = now_iso()
    db.update(config.T_AGENTS, {"tenant_id": tenant_id, "agent_id": agent_id},
              "SET #s = :s, run_started_at = :r, updated_at = :u",
              {":s": "RUNNING", ":r": now, ":u": now}, names={"#s": "status"})


def record_run(tenant_id: str, agent_id: str, summary: dict, tick_ms: int,
               deltas: dict, error: str | None = None):
    """
    Fold one tick's result into the agent's rolling metrics + heartbeat. `deltas`
    are per-tick counts (candidates_screened, invites_sent, ...) that accumulate
    onto the lifetime totals.
    """
    agent = get_agent(tenant_id, agent_id)
    if not agent:
        return
    m = agent.get("metrics") or _new_metrics()
    m["total_runs"] = int(m.get("total_runs", 0)) + 1
    for k, v in (deltas or {}).items():
        m[k] = int(m.get(k, 0)) + int(v)
    m["total_actions"] = int(m.get("total_actions", 0)) + int(deltas.get("actions", 0))
    m["last_tick_ms"] = int(tick_ms)
    runs = m["total_runs"]
    prev_avg = float(m.get("avg_tick_ms", 0) or 0)
    m["avg_tick_ms"] = round(prev_avg + (tick_ms - prev_avg) / runs, 1)
    if error:
        m["errors"] = int(m.get("errors", 0)) + 1
        m["last_error"] = error[:500]

    now = now_iso()
    agent["metrics"] = m
    agent["last_run_at"] = now
    agent["last_heartbeat_at"] = now
    agent["last_summary"] = summary
    agent["status"] = "ERROR" if error else ("PAUSED" if not agent.get("enabled") else "IDLE")
    save_agent(agent)


def heartbeat(tenant_id: str, agent_id: str):
    db.update(config.T_AGENTS, {"tenant_id": tenant_id, "agent_id": agent_id},
              "SET last_heartbeat_at = :h", {":h": now_iso()})


# ── Trigger inbox (external webhook → agent) ────────────────────────────────
# An externally-triggered agent (e.g. the Requisition Agent) receives events on
# its `inbox` list. The webhook appends atomically; the agent's tick processes
# the oldest items and removes exactly those, so events arriving mid-tick are
# never lost.
def enqueue_inbox(tenant_id: str, agent_id: str, item: dict):
    db.update(config.T_AGENTS, {"tenant_id": tenant_id, "agent_id": agent_id},
              "SET inbox = list_append(if_not_exists(inbox, :empty), :i), updated_at = :u",
              {":empty": [], ":i": [to_dynamo(item)], ":u": now_iso()})


def pop_inbox(tenant_id: str, agent_id: str, count: int):
    """Remove the first `count` (oldest) inbox items by index, atomically."""
    if count <= 0:
        return
    # Removing list elements by index is DynamoDB-specific syntax with no SQL
    # equivalent, so take the whole list, drop the oldest `count`, and write it
    # back under the same row lock the backend already takes.
    db.update_if(
        config.T_AGENTS, {"tenant_id": tenant_id, "agent_id": agent_id},
        "SET inbox = :rest", {":rest": None},
        condition=lambda cur: True,
        mutate=lambda cur: {":rest": (cur or {}).get("inbox", [])[count:]},
        dynamo_condition=None)


def increment_metric(tenant_id: str, agent_id: str, key: str, n: int = 1):
    # "metrics" is a DynamoDB reserved word — alias the map name AND the sub-key.
    db.update(config.T_AGENTS, {"tenant_id": tenant_id, "agent_id": agent_id},
              "SET #m.#k = if_not_exists(#m.#k, :z) + :n, updated_at = :u",
              {":z": 0, ":n": n, ":u": now_iso()},
              names={"#m": "metrics", "#k": key})


def agent_id_for(kind: str) -> str:
    return _agent_id_for(kind)


# ── Run lock (no-double-run guarantee) ──────────────────────────────────────
# A single agent must never run two ticks at once — otherwise a scheduled tick
# overlapping a manual "Run now" (or a second runtime process) would screen the
# same candidate twice. This is an atomic, conditional lease on the agent row:
# acquire only succeeds if no live lock exists, so exactly one caller wins.
def acquire_lock(tenant_id: str, agent_id: str, owner: str,
                 ttl_seconds: int = 900) -> bool:
    now = datetime.now(timezone.utc)
    expires = (now + timedelta(seconds=ttl_seconds)).isoformat()
    # Win iff there is no lock, or the existing one has expired (the previous
    # holder crashed mid-tick) — self-healing, never deadlocks.
    return db.update_if(
        config.T_AGENTS, {"tenant_id": tenant_id, "agent_id": agent_id},
        "SET lock_owner = :o, lock_expires = :e",
        {":o": owner, ":e": expires, ":now": now.isoformat()},
        condition=lambda cur: not cur or not cur.get("lock_expires")
                              or str(cur.get("lock_expires")) < now.isoformat(),
        dynamo_condition="attribute_not_exists(lock_expires) OR lock_expires < :now")


def release_lock(tenant_id: str, agent_id: str, owner: str):
    """Release only if we still hold it (a lock that already expired and was
    re-acquired by someone else must not be released out from under them)."""
    db.update_if(
        config.T_AGENTS, {"tenant_id": tenant_id, "agent_id": agent_id},
        "REMOVE lock_owner, lock_expires", {":o": owner},
        condition=lambda cur: bool(cur) and cur.get("lock_owner") == owner,
        dynamo_condition="lock_owner = :o")


# ── Activity feed ───────────────────────────────────────────────────────────
def _activity_pk(tenant_id: str, agent_id: str) -> str:
    return f"{tenant_id}#{agent_id}"


def log_activity(tenant_id: str, agent_id: str, action: str, message: str,
                 level: str = "info", entity: dict | None = None,
                 meta: dict | None = None) -> dict:
    """
    Append one event to an agent's feed. The sort key embeds a short random
    suffix after the timestamp so two events in the same second never collide.
    `entity` is an optional {type, id, label} the UI turns into a link.
    """
    now = now_iso()
    sort = f"{now}#{new_id('a')[-8:]}"
    item = {
        "pk": _activity_pk(tenant_id, agent_id),
        "ts": sort,
        "tenant_id": tenant_id,
        "agent_id": agent_id,
        "at": now,
        "level": level,            # info | success | warning | error
        "action": action,          # short machine-ish verb, e.g. "screened"
        "message": message,        # human sentence for the feed
        "entity": entity or {},
        "meta": meta or {},
    }
    db.put(config.T_AGENT_ACTIVITY, to_dynamo(item))
    return from_dynamo(item)


def recent_activity(tenant_id: str, agent_id: str, limit: int = 50) -> list[dict]:
    return [from_dynamo(x) for x in db.partition_query(
        config.T_AGENT_ACTIVITY, _activity_pk(tenant_id, agent_id),
        descending=True, limit=limit)]


def tenant_activity(tenant_id: str, limit: int = 50) -> list[dict]:
    """Merge every agent's recent feed for the tenant, newest first."""
    rows: list[dict] = []
    for a in list_agents(tenant_id):
        rows.extend(recent_activity(tenant_id, a["agent_id"], limit=limit))
    rows.sort(key=lambda r: r.get("at") or "", reverse=True)
    return rows[:limit]
