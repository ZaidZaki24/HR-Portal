"""
Go-live reset (Admin Console → "Go-live reset"): delete every hiring and people
record so Nucleus starts empty and fills with live data only.

Deleted: requisitions, jobs (with competencies and pipelines), candidates (with
CV profiles, rankings and the messages sent to them), interviews, results and
integrity reports, interview sessions, assistant approval requests, Culture
Quotient and Moxiv results, resignations, referrals, careers-site accounts, the
internal marketplace (employees, opportunities, applications), the hiring
activity log, the assistants' activity feeds and the CV-reading cache.

Kept: the organisation and its settings, who has HR and Admin access, the
assistants and their settings (including where each one has read up to in
Moxiv and Culture Quotient, so old results are not fetched again), sign-in and
security audit history, and AI usage and allowance history. Files in storage
(CVs, recordings) are not touched.

Two steps and never by accident: preview() only counts; start() needs the
exact phrase and then deletes in the background (a large table can take a few
minutes), saving its progress on the tenant record so any server shows it.
"""
import logging
import threading
from datetime import datetime, timezone

from app.core import config
from app.core.utils import from_dynamo, to_dynamo
from app.db import facade as db
from app.db import sql as _sql

log = logging.getLogger("moxiv.ta.data_reset")

PHRASE = "DELETE ALL DATA"

# Tables keyed by tenant: every row of the tenant goes.
TENANT_TABLES = [
    ("Requisitions", config.T_REQUISITIONS),
    ("Jobs", config.T_JOBS),
    ("Job competencies", config.T_COMPETENCIES),
    ("Job pipelines", config.T_PIPELINES),
    ("Candidates", config.T_CANDIDATES),
    ("CV profiles", config.T_PROFILES),
    ("Interviews", config.T_INTERVIEWS),
    ("Interview results", config.T_RESULTS),
    ("Integrity reports", config.T_INTEGRITY),
    ("Interview sessions", config.T_SESSIONS),
    ("Assistant approval requests", config.T_APPROVALS),
    ("Moxiv results", config.T_MOXIV_RESULTS),
    ("Culture Quotient inbox", config.T_CQ_INBOX),
    ("Resignations", config.T_RESIGNATIONS),
    ("Referrals", config.T_REFERRALS),
    ("Careers-site accounts", config.T_CANDIDATE_ACCOUNTS),
    ("Marketplace employees", config.T_EMPLOYEES),
    ("Marketplace opportunities", config.T_OPPORTUNITIES),
    ("Marketplace applications", config.T_MKT_APPLICATIONS),
    ("Hiring activity log", config.T_ACTIVITY_LOGS),
]
KEPT = ["The organisation and its settings", "Who has HR and Admin access",
        "The assistants and their settings", "Sign-in and security audit history",
        "AI usage and Alex allowance history", "Files in storage (CVs, recordings)"]


def _key(table: str, rec: dict) -> dict:
    pk_name, sk_name, _ = _sql.keys_of(table)
    key = {pk_name: rec.get(pk_name)}
    if sk_name:
        key[sk_name] = rec.get(sk_name)
    return key


def _rows(table: str, tenant_id: str) -> list[dict]:
    return [from_dynamo(r) for r in db.tenant_query(table, tenant_id)]


def _partition_rows(table: str, partitions) -> list[dict]:
    out = []
    for p in partitions:
        try:
            out.extend(from_dynamo(r) for r in db.partition_query(table, p))
        except Exception:  # noqa: BLE001
            continue
    return out


def _plan(tenant_id: str) -> list[dict]:
    """Every group of rows the reset deletes: label, table and the rows."""
    jobs = _rows(config.T_JOBS, tenant_id)
    cands = _rows(config.T_CANDIDATES, tenant_id)
    try:
        agents = [from_dynamo(a) for a in db.tenant_query(config.T_AGENTS, tenant_id)]
    except Exception:  # noqa: BLE001
        agents = []
    plan = []
    # Rows keyed "<tenant>#<id>": found through the jobs, candidates and assistants.
    plan.append({"label": "Candidate rankings", "table": config.T_RANKINGS,
                 "rows": _partition_rows(config.T_RANKINGS, (f"{tenant_id}#{j.get('job_id')}" for j in jobs))})
    plan.append({"label": "Messages sent to candidates", "table": config.T_COMMS,
                 "rows": _partition_rows(config.T_COMMS, (f"{tenant_id}#{c.get('candidate_id')}" for c in cands))})
    plan.append({"label": "Assistant activity feeds", "table": config.T_AGENT_ACTIVITY,
                 "rows": _partition_rows(config.T_AGENT_ACTIVITY, (f"{tenant_id}#{a.get('agent_id')}" for a in agents))})
    for label, table in TENANT_TABLES:
        rows = jobs if table == config.T_JOBS else cands if table == config.T_CANDIDATES else _rows(table, tenant_id)
        plan.append({"label": label, "table": table, "rows": rows})
    # The CV-reading cache holds candidates' CV text; it is only a cache.
    try:
        cache = [from_dynamo(r) for r in db.scan_all(config.T_CV_PARSE_CACHE)]
    except Exception:  # noqa: BLE001
        cache = []
    plan.append({"label": "CV-reading cache", "table": config.T_CV_PARSE_CACHE, "rows": cache})
    return plan


def _state(tenant_id: str) -> dict:
    try:
        t = from_dynamo(db.get(config.T_TENANTS, {"tenant_id": tenant_id})) or {}
        return t.get("data_reset") or {}
    except Exception:  # noqa: BLE001
        return {}


def _save_state(tenant_id: str, state: dict) -> None:
    db.update(config.T_TENANTS, {"tenant_id": tenant_id}, "SET data_reset = :s", {":s": to_dynamo(state)})


def preview(tenant_id: str) -> dict:
    """What a reset would delete (counts only, never names) and what it keeps."""
    groups = [{"label": g["label"], "count": len(g["rows"])} for g in _plan(tenant_id)]
    return {"phrase": PHRASE, "groups": groups, "total": sum(g["count"] for g in groups),
            "kept": KEPT, "status": _state(tenant_id)}


def _reset_agents(tenant_id: str) -> int:
    """Fresh counters for every assistant; their settings stay."""
    from app.modules.agents import store as agents_store
    n = 0
    for a in agents_store.list_agents(tenant_id):
        a["metrics"] = agents_store._new_metrics()   # noqa: SLF001 - the store's own empty metrics
        for k in ("last_summary", "last_run_at", "run_started_at"):
            a.pop(k, None)
        a["inbox"] = []
        a["status"] = "IDLE" if a.get("enabled", True) else "PAUSED"
        agents_store.save_agent(a)
        n += 1
    return n


def run(tenant_id: str, by: str) -> dict:
    """Delete everything in the plan, saving progress as it goes."""
    started = datetime.now(timezone.utc).isoformat()
    state = {"state": "running", "started_at": started, "by": by, "done": {}, "error": None}
    _save_state(tenant_id, state)
    try:
        for g in _plan(tenant_id):
            deleted = 0
            for rec in g["rows"]:
                try:
                    db.delete(g["table"], _key(g["table"], rec))
                    deleted += 1
                except Exception as exc:  # noqa: BLE001 - one bad row must not stop the reset
                    log.warning("could not delete a row from %s: %s", g["table"], exc)
            state["done"][g["label"]] = deleted
            _save_state(tenant_id, state)
        state["done"]["Assistants reset (settings kept)"] = _reset_agents(tenant_id)
        state.update(state="finished", finished_at=datetime.now(timezone.utc).isoformat())
    except Exception as exc:  # noqa: BLE001
        log.exception("go-live reset failed")
        state.update(state="failed", error=str(exc)[:300], finished_at=datetime.now(timezone.utc).isoformat())
    _save_state(tenant_id, state)
    return state


def start(tenant_id: str, phrase: str, by: str) -> dict:
    """Begin the reset in the background. Needs the exact phrase."""
    if (phrase or "").strip() != PHRASE:
        raise ValueError(f'Type "{PHRASE}" exactly to confirm.')
    if _state(tenant_id).get("state") == "running":
        raise ValueError("A reset is already running.")
    _save_state(tenant_id, {"state": "running", "started_at": datetime.now(timezone.utc).isoformat(),
                            "by": by, "done": {}, "error": None})
    threading.Thread(target=run, args=(tenant_id, by), daemon=True, name="go-live-reset").start()
    return {"started": True, "status": _state(tenant_id)}
