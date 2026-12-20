"""
HR source sync: copies Jazz HR data into Nucleus once a day.

    HR SQL Server (read-only)                    Nucleus database
    ─────────────────────────                    ────────────────
    iHRMS.dbo.EmpBase            ──copy──▶  hrsrc_ihrms__dbo__empbase ──▶ MoxivEmployees
    opd-claim.dbo.org_employee   ──copy──▶  hrsrc_opd_claim__dbo__org_employee
    opd-claim.dbo.opd_dpendents  ──copy──▶  hrsrc_opd_claim__dbo__opd_dpendents
    onboarding.dbo.VMVIEW_Candidate_Academic_Detail ──▶ hrsrc_onboarding__dbo__vmview_candidate_academic_detail
    onboarding.dbo.EmploymentHst ──copy──▶  hrsrc_onboarding__dbo__employmenthst
    PMS.*  /  PMS-Media.*        ──copy──▶  hrsrc_pms__<schema>__<table>  (one per table)

When: the worker calls `maybe_run_scheduled()` every loop; after HR_SYNC_HOUR_PKT
(2 AM Pakistan time) the first worker to claim the day runs it. Admins can also
press "Sync now" (Admin Console → HR data sync). Only one run at a time, across
every pod: the claim is a conditional write on the `state/latest` row, and a run
whose heartbeat stops for 20 minutes (pod restarted) can be claimed again.

What is kept in HrSync (pk / sk):
    state / latest     the current or last run, with live progress
    state / check      the last connection check (what would be copied)
    table / <db.schema.table>   per-table result of its last sync
    run / <started_at> one summary per finished run (last 30 kept)
"""
import json
import logging
import re
import threading
from datetime import datetime, timedelta, timezone

from app.core import config
from app.core.utils import from_dynamo, to_dynamo
from app.db import facade as db
from app.modules.hr_sync import employees, mirror
from app.modules.hr_sync.source import (SKIP_TYPES, SYSTEM_TABLES, Source, SourceUnavailable,
                                        configured)

log = logging.getLogger("nucleus.hr_sync")

PKT = timezone(timedelta(hours=5))
STALE = timedelta(minutes=20)
STATE = {"pk": "state", "sk": "latest"}
CHECK = {"pk": "state", "sk": "check"}
KEEP_RUNS = 30
FLUSH_ROWS = 1000                 # write to Nucleus every 1,000 rows ...
FLUSH_BYTES = 8 * 1024 * 1024     # ... or every 8 MB of row data, whichever comes first


# ── settings ────────────────────────────────────────────────────────────────
def sources(spec: str | None = None) -> list[tuple[str, list[str] | None]]:
    """[(database, ['schema.table', ...] or None for every table)]."""
    out = []
    for part in (spec if spec is not None else config.HR_SYNC_SOURCES).split(";"):
        if ":" not in part:
            continue
        database, tables = part.split(":", 1)
        database, tables = database.strip(), tables.strip()
        if not database:
            continue
        if tables in ("", "*"):
            out.append((database, None))
        else:
            out.append((database, [t.strip() for t in tables.split(",") if t.strip()]))
    return out


def _key_overrides() -> dict:
    try:
        return json.loads(config.HR_SYNC_KEYS) if config.HR_SYNC_KEYS else {}
    except ValueError:
        log.warning("HR_SYNC_KEYS is not valid JSON; ignoring it")
        return {}


def _skip_column(name: str) -> bool:
    pattern = config.HR_SYNC_SKIP_COLUMNS
    return bool(pattern) and re.search(pattern, name, re.IGNORECASE) is not None


def plan_columns(info: dict, label: str) -> dict:
    """Which columns are copied, which are left out and why, and the row key."""
    keep, skipped = [], []
    for c in info["columns"]:
        if c["type"] in SKIP_TYPES:
            skipped.append({"column": c["name"], "why": "file / binary"})
        elif _skip_column(c["name"]):
            skipped.append({"column": c["name"], "why": "credential"})
        else:
            keep.append(c["name"])
    key = _key_overrides().get(label) or info.get("key") or []
    if not key and label.lower() == config.HR_SYNC_EMPLOYEE_SOURCE.lower():
        # EmpBase is a view (no primary key): one row per employee number, so an
        # edit is a change to that employee, not a remove + add.
        code = employees.detect(keep).get("employee_code")
        key = [code] if code else []
    if any(k not in keep for k in key):
        key = []
    return {"columns": keep, "skipped": skipped, "key": key}


def choose_tables(catalogue: list[dict], wanted: list[str] | None) -> tuple[list[dict], list[str]]:
    """The tables to copy from one database, and any requested ones that don't exist."""
    if wanted is None:
        return ([t for t in catalogue if t["type"] == "table"
                 and t["name"].lower() not in SYSTEM_TABLES], [])
    by_name = {f"{t['schema']}.{t['name']}".lower(): t for t in catalogue}
    chosen, missing = [], []
    for w in wanted:
        t = by_name.get(w.lower() if "." in w else f"dbo.{w}".lower())
        (chosen.append(t) if t else missing.append(w))
    return chosen, missing


# ── state ───────────────────────────────────────────────────────────────────
def _now() -> datetime:
    return datetime.now(timezone.utc)


def _get(key: dict) -> dict:
    return from_dynamo(db.get(config.T_HR_SYNC, key)) or {}


def _put(key: dict, item: dict):
    db.put(config.T_HR_SYNC, to_dynamo({**item, **key}))


def _progress(**fields):
    sets = ", ".join(f"#{k} = :{k}" for k in fields)
    db.update(config.T_HR_SYNC, STATE, f"SET {sets}, #hb = :hb",
              {**{f":{k}": v for k, v in fields.items()}, ":hb": _now().isoformat()},
              names={**{f"#{k}": k for k in fields}, "#hb": "heartbeat"})


def _bump(**counts):
    """Add to the live counters of the current run (atomic)."""
    sets = ", ".join(f"{k} = if_not_exists({k}, :z) + :{k}" for k in counts)
    db.update(config.T_HR_SYNC, STATE, f"SET {sets}, heartbeat = :hb",
              {**{f":{k}": int(v) for k, v in counts.items()}, ":z": 0, ":hb": _now().isoformat()})


def _daily_done(item: dict | None, day: str) -> bool:
    """Today's daily run was claimed, and didn't die half-way (pod restart)."""
    item = item or {}
    if item.get("last_daily_day") != day:
        return False
    return not (item.get("state") == "running" and _free(item))


def _free(item: dict | None) -> bool:
    if not item or item.get("state") != "running":
        return True
    try:
        return _now() - datetime.fromisoformat(item.get("heartbeat")) > STALE
    except (TypeError, ValueError):
        return True


def claim(trigger: str, by: str, day: str | None = None) -> str | None:
    """Take the single run slot. Returns the run id, or None if a run is going
    (or, for the daily run, today's has already been claimed)."""
    run_id = _now().isoformat()

    def ok(item):
        if day and _daily_done(item, day):
            return False
        return _free(item)

    fields = {"state": "running", "run_id": run_id, "started_at": run_id, "finished_at": None,
              "trigger": trigger, "by": by, "heartbeat": run_id, "current": None,
              "tables_done": 0, "tables_total": 0, "rows_read": 0, "error": None, "summary": None}
    if day:
        fields["last_daily_day"] = day
    sets = ", ".join(f"#{k} = :{k}" for k in fields)
    won = db.update_if(config.T_HR_SYNC, STATE, f"SET {sets}",
                       {f":{k}": v for k, v in fields.items()}, condition=ok,
                       names={f"#{k}": k for k in fields})
    return run_id if won else None


# ── the run ─────────────────────────────────────────────────────────────────
def sync_table(src, database: str, t: dict, run_id: str) -> dict:
    """Copy one source table into its Nucleus table."""
    label = f"{database}.{t['schema']}.{t['name']}"
    target = mirror.table_name(database, t["schema"], t["name"])
    res = {"source": label, "nucleus_table": target, "kind": t["type"], "rows": 0, "added": 0,
           "changed": 0, "removed": 0, "truncated": False, "error": None, "synced_at": None}
    plan = plan_columns(src.table_info(t["schema"], t["name"]), label)
    res.update({"columns": len(plan["columns"]), "skipped_columns": plan["skipped"],
                "row_key": plan["key"] or "whole row"})
    if not plan["columns"]:
        res["error"] = "No columns that can be copied"
        return res
    mirror.ensure(target)
    cap = config.HR_SYNC_MAX_ROWS
    pending, size = [], 0

    def flush():
        nonlocal pending, size
        if pending:
            n = mirror.upsert(target, pending, run_id)
            res["added"] += n["added"]
            res["changed"] += n["changed"]
            _bump(rows_read=len(pending))
        pending, size = [], 0

    for batch in src.read(t["schema"], t["name"], plan["columns"], cap):
        for raw in batch:
            if res["rows"] >= cap:
                res["truncated"] = True
                break
            data = {c: mirror.clean(raw.get(c)) for c in plan["columns"]}
            text, h = mirror.encode(data)
            pending.append((mirror.row_key(data, plan["key"], h), text, h))
            size += len(text)
            res["rows"] += 1
            # Flush by volume as well as count: some HR tables carry very large
            # rows, and memory, not row count, is what the worker runs out of.
            if size >= FLUSH_BYTES or len(pending) >= FLUSH_ROWS:
                flush()
        if res["truncated"]:
            break
    flush()
    if not res["truncated"] and mirror.count(target) > res["rows"]:
        res["removed"] = _sweep_removed(src, t, plan, target)
    res["synced_at"] = _now().isoformat()
    return res


def _sweep_removed(src, t: dict, plan: dict, target: str) -> int:
    """The table holds more active rows than the source just returned, so some
    were deleted in HR: list the keys the source still has and mark the rest
    removed. Reads only the key columns when the table has a key."""
    mirror.sweep_begin(target)
    cols = plan["key"] or plan["columns"]
    for batch in src.read(t["schema"], t["name"], cols, config.HR_SYNC_MAX_ROWS):
        keys = []
        for raw in batch:
            data = {c: mirror.clean(raw.get(c)) for c in cols}
            keys.append(mirror.row_key(data, plan["key"], "" if plan["key"] else mirror.fingerprint(data)))
        mirror.sweep_add(target, keys)
    return mirror.sweep_finish(target, _now().isoformat())


def run(run_id: str, source_factory=Source) -> dict:
    """The whole sync. Never raises: failures are recorded per database / table."""
    totals = {"tables": 0, "failed_tables": 0, "rows": 0, "added": 0, "changed": 0, "removed": 0}
    problems: list[str] = []
    employee_table = None
    try:
        for database, wanted in sources():
            try:
                with source_factory(database) as src:
                    chosen, missing = choose_tables(src.tables(), wanted)
                    problems += [f"{database}: {m} not found" for m in missing]
                    _bump(tables_total=len(chosen))
                    for t in chosen:
                        label = f"{database}.{t['schema']}.{t['name']}"
                        _progress(current=label)
                        try:
                            res = sync_table(src, database, t, run_id)
                        except Exception as exc:  # noqa: BLE001 - one table must not stop the rest
                            log.exception("hr sync: %s failed", label)
                            res = {"source": label, "kind": t["type"],
                                   "nucleus_table": mirror.table_name(database, t["schema"], t["name"]),
                                   "error": str(exc)[:300], "synced_at": None}
                            try:
                                src.reopen()
                            except SourceUnavailable as again:
                                problems.append(str(again))
                                _record_table(res)
                                break
                        _record_table(res)
                        totals["tables"] += 1
                        if res.get("error"):
                            totals["failed_tables"] += 1
                        for k in ("rows", "added", "changed", "removed"):
                            totals[k] += int(res.get(k) or 0)
                        if label.lower() == config.HR_SYNC_EMPLOYEE_SOURCE.lower() and not res.get("error"):
                            employee_table = (res, src.table_info(t["schema"], t["name"]))
                        _bump(tables_done=1)
            except SourceUnavailable as exc:
                problems.append(str(exc))

        people = None
        if employee_table:
            res, info = employee_table
            _progress(current="Updating the employee directory")
            cols = plan_columns(info, res["source"])["columns"]
            people = employees.apply(
                config.HR_SYNC_TENANT,
                mirror.rows(res["nucleus_table"], include_removed=not res.get("truncated")),
                cols, res["source"])
            if people.get("error"):
                problems.append(people["error"])
        summary = {**totals, "employees": people, "problems": problems[:50]}
        ok = not problems and not totals["failed_tables"]
        _finish(run_id, "finished" if ok else "finished_with_problems", summary, None)
        return summary
    except Exception as exc:  # noqa: BLE001
        log.exception("hr sync failed")
        summary = {**totals, "problems": problems[:50]}
        _finish(run_id, "failed", summary, str(exc)[:300])
        return summary


def _record_table(res: dict):
    _put({"pk": "table", "sk": res["source"]}, res)


def _finish(run_id: str, state: str, summary: dict, error: str | None):
    now = _now().isoformat()
    cur = _get(STATE)
    _progress(state=state, finished_at=now, summary=summary, error=error, current=None)
    _put({"pk": "run", "sk": run_id}, {"run_id": run_id, "state": state, "trigger": cur.get("trigger"),
                                       "by": cur.get("by"), "started_at": run_id, "finished_at": now,
                                       "summary": summary, "error": error})
    old = sorted(r["sk"] for r in (from_dynamo(x) for x in db.partition_query(config.T_HR_SYNC, "run")))
    for sk in old[:-KEEP_RUNS]:
        db.delete(config.T_HR_SYNC, {"pk": "run", "sk": sk})


def _start_thread(run_id: str):
    threading.Thread(target=run, args=(run_id,), daemon=True, name="hr-sync").start()


def start_now(by: str) -> dict:
    """Admin "Sync now". Raises ValueError with a reason when it can't start."""
    if not configured():
        raise ValueError("The HR database connection isn't set up yet (HR_SRC_HOST / HR_SRC_USER / "
                         "HR_SRC_PASSWORD in the nucleus-secret Secret).")
    run_id = claim("manual", by)
    if not run_id:
        raise ValueError("A sync is already running.")
    _start_thread(run_id)
    return {"started": True, "run_id": run_id}


def maybe_run_scheduled(now: datetime | None = None) -> str | None:
    """Called by the worker loop. Starts today's sync once, after the set hour (PKT)."""
    if not (config.HR_SYNC_DAILY and configured()):
        return None
    local = (now or _now()).astimezone(PKT)
    if local.hour < config.HR_SYNC_HOUR_PKT:
        return None
    day = local.date().isoformat()
    if _daily_done(_get(STATE), day):
        return None
    run_id = claim("daily", "schedule", day=day)
    if run_id:
        log.info("hr sync: starting today's run (%s)", day)
        _start_thread(run_id)
    return run_id


# ── connection check (copies nothing) ───────────────────────────────────────
def check(source_factory=Source) -> dict:
    """Connect to each database and list what a sync would copy."""
    out = {"checked_at": _now().isoformat(), "databases": []}
    for database, wanted in sources():
        entry = {"database": database, "ok": False, "error": None, "tables": [], "missing": []}
        try:
            with source_factory(database) as src:
                chosen, entry["missing"] = choose_tables(src.tables(), wanted)
                estimates = src.row_estimates()
                for t in chosen:
                    label = f"{database}.{t['schema']}.{t['name']}"
                    info = src.table_info(t["schema"], t["name"])
                    p = plan_columns(info, label)
                    entry["tables"].append({
                        "source": label, "kind": t["type"],
                        "nucleus_table": mirror.table_name(database, t["schema"], t["name"]),
                        "rows_estimate": estimates.get(f"{t['schema']}.{t['name']}"),
                        "columns": len(p["columns"]), "skipped_columns": p["skipped"],
                        "row_key": p["key"] or "whole row",
                        "column_names": p["columns"] if label.lower() == config.HR_SYNC_EMPLOYEE_SOURCE.lower() else None,
                    })
                entry["ok"] = True
        except SourceUnavailable as exc:
            entry["error"] = str(exc)
        except Exception as exc:  # noqa: BLE001
            entry["error"] = str(exc)[:300]
        out["databases"].append(entry)
    emp = next((t for d in out["databases"] for t in d["tables"] if t.get("column_names")), None)
    out["employee_mapping"] = employees.detect(emp["column_names"]) if emp else None
    return out


def start_check(by: str) -> dict:
    if not configured():
        raise ValueError("The HR database connection isn't set up yet (HR_SRC_HOST / HR_SRC_USER / "
                         "HR_SRC_PASSWORD in the nucleus-secret Secret).")
    if _get(CHECK).get("state") == "running":
        raise ValueError("A check is already running.")
    _put(CHECK, {"state": "running", "started_at": _now().isoformat(), "by": by})

    def go():
        try:
            _put(CHECK, {"state": "finished", "by": by, **check()})
        except Exception as exc:  # noqa: BLE001
            _put(CHECK, {"state": "failed", "by": by, "error": str(exc)[:300]})
    threading.Thread(target=go, daemon=True, name="hr-sync-check").start()
    return {"started": True}


# ── what the Admin Console shows ────────────────────────────────────────────
def status() -> dict:
    tables = sorted((from_dynamo(x) for x in db.partition_query(config.T_HR_SYNC, "table")),
                    key=lambda r: r.get("source") or "")
    for t in tables:
        t.pop("pk", None)
        t.pop("sk", None)
    runs = sorted((from_dynamo(x) for x in db.partition_query(config.T_HR_SYNC, "run")),
                  key=lambda r: r.get("started_at") or "", reverse=True)[:10]
    state = _get(STATE)
    if state.get("state") == "running" and _free(state):
        state["state"] = "stalled"
    return {
        "configured": configured(),
        "host": config.HR_SRC_HOST or None,
        "daily": config.HR_SYNC_DAILY,
        "hour_pkt": config.HR_SYNC_HOUR_PKT,
        "sources": [{"database": d, "tables": t or "all tables"} for d, t in sources()],
        "employee_source": config.HR_SYNC_EMPLOYEE_SOURCE,
        "state": {k: v for k, v in state.items() if k not in ("pk", "sk")},
        "check": {k: v for k, v in _get(CHECK).items() if k not in ("pk", "sk")},
        "tables": tables,
        "runs": [{k: v for k, v in r.items() if k not in ("pk", "sk")} for r in runs],
    }
