"""
Workable -> AI_Hiring : complete, module-by-module extract.

Every endpoint in the Workable API is declared as a MODULE. Modules run one at
a time, each records its own state, and a finished module is never redone. So
the scrape can be stopped and restarted freely — it always continues from where
it left off, module by module and, inside the per-parent modules, record by
record.

    python workable_scrape.py --list            # every module and its state
    python workable_scrape.py --run             # run everything still pending
    python workable_scrape.py --run --module candidates
    python workable_scrape.py --retry-blocked   # re-attempt 403/404 modules
    python workable_scrape.py --reset candidates_detail
    python workable_scrape.py --status          # row counts per table

Two kinds of module
-------------------
collection   one endpoint, walked page by page (members, events, candidates...)
per_parent   one request per parent row (each candidate's activities, files,
             offer; each event's detail). Progress is tracked per parent id in
             wk_fetch_state, so a restart resumes mid-module.

Nothing is discarded
--------------------
Every row stores the verbatim API response in raw_json. Endpoints whose shape
is unknown (because the token cannot reach them yet) land in a generic
(id, parent_id, raw_json) table, so if the token gains scope later the data is
captured without a schema change.

Blocked endpoints are recorded, not silently dropped: 403 = token scope,
404 = not enabled on this plan. --retry-blocked re-attempts them all, which is
what to run after the token is regenerated with wider scopes.
"""
import argparse
import json
import os
import sys
import time
from datetime import datetime, timezone

import requests
from dotenv import load_dotenv

load_dotenv()

from app.core import config  # noqa: E402
from app.db import sqlserver  # noqa: E402

TOKEN = os.environ.get("WORKABLE_TOKEN", "")
SUBDOMAIN = os.environ.get("WORKABLE_SUBDOMAIN", "")
BASE = f"https://{SUBDOMAIN}.workable.com/spi/v3"

session = requests.Session()
session.headers.update({"Authorization": f"Bearer {TOKEN}", "Accept": "application/json"})


def log(m):
    print(f"[{datetime.now(timezone.utc):%H:%M:%S}] {m}", flush=True)


# ══ HTTP ═══════════════════════════════════════════════════════════════════
def api(path, retries=5):
    url = path if path.startswith("http") else BASE + path
    for attempt in range(retries):
        try:
            r = session.get(url, timeout=60)
        except requests.RequestException as exc:
            time.sleep(min(30, 2 ** attempt))
            if attempt == retries - 1:
                return {"__error__": 0, "__msg__": str(exc)[:200]}
            continue

        rem, reset = r.headers.get("x-rate-limit-remaining"), r.headers.get("x-rate-limit-reset")
        if rem is not None and reset is not None:
            try:
                if int(rem) <= 1:
                    nap = max(0, int(reset) - int(time.time())) + 1
                    if 0 < nap <= 30:
                        time.sleep(nap)
            except ValueError:
                pass

        if r.status_code == 200:
            try:
                return r.json()
            except ValueError:
                return {"__error__": 200, "__msg__": "non-JSON body"}
        if r.status_code == 429:
            time.sleep(int(r.headers.get("retry-after", 10)) + 1)
            continue
        if 500 <= r.status_code < 600:
            time.sleep(min(30, 2 ** attempt))
            continue
        return {"__error__": r.status_code, "__msg__": r.text[:200]}
    return {"__error__": 0, "__msg__": "retries exhausted"}


def pages(path, key, start_url=None):
    """
    Walk a collection. Yields (items, next_url) so the caller can persist the
    cursor after each page — a 100k-row walk must resume where it stopped
    rather than start over, and Workable's cursor is opaque so it has to be
    stored verbatim.
    """
    url = start_url or f"{path}{'&' if '?' in path else '?'}limit=100"
    n = 0
    while url:
        body = api(url)
        if not isinstance(body, dict) or "__error__" in body:
            if n == 0:
                yield body, None      # surface the error to the caller
            return
        items = body.get(key) or []
        nxt = (body.get("paging") or {}).get("next")
        if isinstance(items, list):
            n += len(items)
            yield items, nxt
        url = nxt


# ══ small helpers ══════════════════════════════════════════════════════════
def j(v):
    return json.dumps(v, ensure_ascii=False, default=str) if v is not None else None


def s(v, n=None):
    if v is None:
        return None
    if not isinstance(v, str):
        v = j(v) if isinstance(v, (dict, list)) else str(v)
    return v[:n] if n else v


def dt(v):
    if not v:
        return None
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00")).replace(tzinfo=None)
    except (ValueError, TypeError):
        return None


def insert(conn, sql, rows):
    """Batched multi-row INSERT — one round trip per batch, not per row."""
    if not rows:
        return 0
    head, sep, tmpl = sql.partition(" VALUES ")
    tmpl = tmpl.strip()
    size = sum(len(str(v)) for v in rows[0] if v is not None) or 1
    chunk = max(20, min(400, 800_000 // size))
    cur, done = conn.cursor(), 0
    for i in range(0, len(rows), chunk):
        b = rows[i:i + chunk]
        cur.execute(f"{head} VALUES " + ",".join([tmpl] * len(b)),
                    tuple(v for r in b for v in r))
        conn.commit()
        done += len(b)
    return done


# ══ state ══════════════════════════════════════════════════════════════════
STATE_DDL = """
IF OBJECT_ID('dbo.wk_module_state','U') IS NULL CREATE TABLE dbo.wk_module_state(
  module NVARCHAR(64) PRIMARY KEY, status NVARCHAR(16), http_status INT,
  rows_loaded INT DEFAULT 0, items_done INT DEFAULT 0, items_total INT DEFAULT 0,
  started_utc DATETIME2, finished_utc DATETIME2, message NVARCHAR(1000),
  next_cursor NVARCHAR(1000));
IF COL_LENGTH('dbo.wk_module_state','next_cursor') IS NULL
  ALTER TABLE dbo.wk_module_state ADD next_cursor NVARCHAR(1000);
IF OBJECT_ID('dbo.wk_fetch_state','U') IS NULL CREATE TABLE dbo.wk_fetch_state(
  module NVARCHAR(64), parent_id NVARCHAR(64), status NVARCHAR(16),
  http_status INT, fetched_utc DATETIME2 DEFAULT SYSUTCDATETIME(),
  CONSTRAINT pk_wk_fetch_state PRIMARY KEY (module, parent_id));
"""


def set_state(conn, module, **kw):
    cur = conn.cursor()
    cur.execute("IF NOT EXISTS (SELECT 1 FROM dbo.wk_module_state WHERE module=%s) "
                "INSERT INTO dbo.wk_module_state(module,status) VALUES (%s,'pending')",
                (module, module))
    if kw:
        sets = ", ".join(f"{k}=%s" for k in kw)
        cur.execute(f"UPDATE dbo.wk_module_state SET {sets} WHERE module=%s",
                    tuple(kw.values()) + (module,))
    conn.commit()


def get_state(conn, module):
    cur = conn.cursor(as_dict=True)
    cur.execute("SELECT * FROM dbo.wk_module_state WHERE module=%s", (module,))
    return cur.fetchone()


# ══ generic sink ═══════════════════════════════════════════════════════════
def generic_table(conn, table):
    cur = conn.cursor()
    cur.execute(f"""IF OBJECT_ID('dbo.{table}','U') IS NULL CREATE TABLE dbo.{table}(
        id NVARCHAR(128), parent_id NVARCHAR(128), raw_json NVARCHAR(MAX),
        synced_utc DATETIME2 DEFAULT SYSUTCDATETIME())""")
    conn.commit()


def generic_rows(items, parent=None):
    out = []
    for it in items:
        if isinstance(it, dict):
            out.append((s(it.get("id") or it.get("code") or it.get("shortcode"), 128),
                        s(parent, 128), j(it)))
        else:
            out.append((None, s(parent, 128), j(it)))
    return out


# ══ module definitions ═════════════════════════════════════════════════════
# (name, kind, path, json_key, table, parent_module/None)
MODULES = [
    # ── account level ──────────────────────────────────────────────────────
    ("accounts",                  "collection", "/accounts",                  "accounts",                 "wk_g_accounts",          None),
    ("account_detail",            "single",     f"/accounts/{SUBDOMAIN}",     None,                       "wk_g_account_detail",    None),
    ("permission_sets",           "collection", "/permission_sets",           "permission_sets",          "wk_g_permission_sets",   None),
    ("members",                   "collection", "/members",                   "members",                  "wk_g_members",           None),
    ("recruiters",                "collection", "/recruiters",                "recruiters",               "wk_g_recruiters",        None),
    ("stages",                    "collection", "/stages",                    "stages",                   "wk_g_stages",            None),
    ("collaboration_permissions", "single",     "/collaboration_permissions", None,                       "wk_g_collab_perms",      None),
    ("departments",               "collection", "/departments",               "departments",              "wk_g_departments",       None),
    ("legal_entities",            "collection", "/legal_entities",            "legal_entities",           "wk_g_legal_entities",    None),
    ("disqualification_reasons",  "collection", "/disqualification_reasons",  "disqualification_reasons", "wk_g_disq_reasons",      None),
    ("custom_attributes",         "collection", "/custom_attributes",         "custom_attributes",        "wk_g_custom_attributes", None),
    ("subscriptions",             "collection", "/subscriptions",             "subscriptions",            "wk_g_subscriptions",     None),
    # ── requisitions ───────────────────────────────────────────────────────
    ("requisitions",              "collection", "/requisitions",              "requisitions",             "wk_g_requisitions",      None),
    ("requisitions_detail",       "per_parent", "/requisitions/{id}",         None,                       "wk_g_requisition_detail", "requisitions"),
    # ── jobs (403 today; kept so a wider token picks them up) ──────────────
    ("jobs",                      "collection", "/jobs",                      "jobs",                     "wk_g_jobs",              None),
    ("jobs_detail",               "per_parent", "/jobs/{id}",                 None,                       "wk_g_job_detail",        "jobs"),
    ("jobs_questions",            "per_parent", "/jobs/{id}/questions",       "questions",                "wk_g_job_questions",     "jobs"),
    ("jobs_application_form",     "per_parent", "/jobs/{id}/application_form", None,                      "wk_g_job_app_form",      "jobs"),
    ("jobs_stages",               "per_parent", "/jobs/{id}/stages",          "stages",                   "wk_g_job_stages",        "jobs"),
    ("jobs_custom_attributes",    "per_parent", "/jobs/{id}/custom_attributes", "custom_attributes",      "wk_g_job_custom_attrs",  "jobs"),
    ("jobs_members",              "per_parent", "/jobs/{id}/members",         "members",                  "wk_g_job_members",       "jobs"),
    ("jobs_recruiters",           "per_parent", "/jobs/{id}/recruiters",      "recruiters",               "wk_g_job_recruiters",    "jobs"),
    ("jobs_activities",           "per_parent", "/jobs/{id}/activities",      "activities",               "wk_g_job_activities",    "jobs"),
    # ── candidates ─────────────────────────────────────────────────────────
    ("candidates",                "collection", "/candidates",                "candidates",               "wk_g_candidates",        None),
    ("candidates_detail",         "per_parent", "/candidates/{id}",           None,                       "wk_g_candidate_detail",  "candidates"),
    ("candidates_activities",     "per_parent", "/candidates/{id}/activities", "activities",              "wk_g_candidate_activities", "candidates"),
    ("candidates_files",          "per_parent", "/candidates/{id}/files",     "files",                    "wk_g_candidate_files",   "candidates"),
    ("candidates_offer",          "per_parent", "/candidates/{id}/offer",     None,                       "wk_g_candidate_offer",   "candidates"),
    # ── events ─────────────────────────────────────────────────────────────
    ("events",                    "collection", "/events",                    "events",                   "wk_g_events",            None),
    ("events_detail",             "per_parent", "/events/{id}",               None,                       "wk_g_event_detail",      "events"),
    # ── HR module (404 on this plan; retried by --retry-blocked) ───────────
    ("employees",                 "collection", "/employees",                 "employees",                "wk_g_employees",         None),
    ("employees_detail",          "per_parent", "/employees/{id}",            None,                       "wk_g_employee_detail",   "employees"),
    ("employees_documents",       "per_parent", "/employees/{id}/documents",  "documents",                "wk_g_employee_documents", "employees"),
    ("employees_orgchart",        "single",     "/employees/orgchart",        None,                       "wk_g_employee_orgchart", None),
    ("employee_fields",           "collection", "/employee_fields",           "employee_fields",          "wk_g_employee_fields",   None),
    ("work_schedules",            "collection", "/work_schedules",            "work_schedules",           "wk_g_work_schedules",    None),
    ("timeoff_categories",        "collection", "/timeoff/categories",        "categories",               "wk_g_timeoff_categories", None),
    ("timeoff_requests",          "collection", "/timeoff/requests",          "requests",                 "wk_g_timeoff_requests",  None),
    ("timeoff_balances",          "collection", "/timeoff/balances",          "balances",                 "wk_g_timeoff_balances",  None),
    ("time_tracking_entries",     "collection", "/time-tracking/time-entries", "time_entries",            "wk_g_time_entries",      None),
    ("review_cycle_templates",    "collection", "/review-cycles/templates",   "templates",                "wk_g_review_templates",  None),
    ("review_template_detail",    "per_parent", "/review-cycles/templates/{id}", None,                    "wk_g_review_template_detail", "review_cycle_templates"),
]

BY_NAME = {m[0]: m for m in MODULES}


def parent_ids(conn, parent_module):
    """Ids to iterate for a per_parent module, taken from its parent's table."""
    tbl = BY_NAME[parent_module][4]
    cur = conn.cursor(as_dict=True)
    try:
        cur.execute(f"SELECT DISTINCT id FROM dbo.{tbl} WHERE id IS NOT NULL")
        return [r["id"] for r in cur.fetchall()]
    except Exception:  # noqa: BLE001 — parent table may not exist yet
        return []


# ══ runners ════════════════════════════════════════════════════════════════
def run_collection(conn, name, path, key, table):
    generic_table(conn, table)
    st = get_state(conn, name) or {}
    resume = st.get("next_cursor")
    cur = conn.cursor()
    if resume:
        existing = st.get("rows_loaded") or 0
        log(f"  resuming from stored cursor ({existing:,} rows already loaded)")
        total = existing
    else:
        cur.execute(f"DELETE FROM dbo.{table}")
        conn.commit()
        total = 0

    sql = f"INSERT INTO dbo.{table} (id,parent_id,raw_json) VALUES (%s,%s,%s)"
    blocked, last_log = None, total
    for items, nxt in pages(path, key, start_url=resume):
        if isinstance(items, dict) and "__error__" in items:
            blocked = items["__error__"]
            break
        total += insert(conn, sql, generic_rows(items))
        # Persist the cursor AFTER the rows commit, so a crash re-fetches at
        # most one page and never skips one.
        set_state(conn, name, next_cursor=s(nxt, 1000), rows_loaded=total)
        if total - last_log >= 5000:
            log(f"    {total:,} rows")
            last_log = total
    if blocked:
        set_state(conn, name, status="blocked", http_status=blocked,
                  finished_utc=datetime.utcnow(),
                  message=s(f"HTTP {blocked} — token scope or plan", 1000))
        log(f"  {name}: BLOCKED (HTTP {blocked})")
        return 0
    set_state(conn, name, status="done", http_status=200, rows_loaded=total,
              next_cursor=None, finished_utc=datetime.utcnow(), message=None)
    log(f"  {name}: {total:,} rows")
    return total


def run_single(conn, name, path, table):
    generic_table(conn, table)
    body = api(path)
    if isinstance(body, dict) and "__error__" in body:
        set_state(conn, name, status="blocked", http_status=body["__error__"],
                  finished_utc=datetime.utcnow(), message=s(body.get("__msg__"), 1000))
        log(f"  {name}: BLOCKED (HTTP {body['__error__']})")
        return 0
    cur = conn.cursor()
    cur.execute(f"DELETE FROM dbo.{table}")
    conn.commit()
    n = insert(conn, f"INSERT INTO dbo.{table} (id,parent_id,raw_json) VALUES (%s,%s,%s)",
               [(s(body.get("id") if isinstance(body, dict) else None, 128), None, j(body))])
    set_state(conn, name, status="done", http_status=200, rows_loaded=n,
              finished_utc=datetime.utcnow(), message=None)
    log(f"  {name}: {n} row")
    return n


def run_per_parent(conn, name, path_tmpl, key, table, parent_module):
    generic_table(conn, table)
    ids = parent_ids(conn, parent_module)
    if not ids:
        set_state(conn, name, status="blocked", http_status=None,
                  finished_utc=datetime.utcnow(),
                  message=f"parent module '{parent_module}' has no rows")
        log(f"  {name}: skipped — parent '{parent_module}' is empty")
        return 0

    cur = conn.cursor(as_dict=True)
    cur.execute("SELECT parent_id FROM dbo.wk_fetch_state WHERE module=%s", (name,))
    done_ids = {r["parent_id"] for r in cur.fetchall()}
    todo = [i for i in ids if i not in done_ids]
    set_state(conn, name, status="running", items_total=len(ids),
              items_done=len(done_ids), started_utc=datetime.utcnow())
    log(f"  {name}: {len(todo):,} of {len(ids):,} remaining")
    if not todo:
        set_state(conn, name, status="done", finished_utc=datetime.utcnow())
        return 0

    sql = f"INSERT INTO dbo.{table} (id,parent_id,raw_json) VALUES (%s,%s,%s)"
    rows_total, t0, consecutive_block = 0, time.time(), 0
    for n, pid in enumerate(todo, 1):
        body = api(path_tmpl.format(id=pid))
        code = body.get("__error__") if isinstance(body, dict) else None
        if code in (403, 404) and n <= 3:
            consecutive_block += 1
            if consecutive_block >= 3:
                # The endpoint is blocked wholesale — stop rather than burn
                # hours issuing thousands of identical failures.
                set_state(conn, name, status="blocked", http_status=code,
                          finished_utc=datetime.utcnow(),
                          message=s(f"HTTP {code} on first {consecutive_block} items", 1000))
                log(f"  {name}: BLOCKED (HTTP {code})")
                return rows_total
        if code:
            items = []
        elif key:
            items = body.get(key) or []
        else:
            items = [next(iter(body.values()))] if isinstance(body, dict) and len(body) == 1 \
                    else [body]
        rows_total += insert(conn, sql, generic_rows(
            [x for x in items if x is not None], parent=pid))
        cur2 = conn.cursor()
        cur2.execute("INSERT INTO dbo.wk_fetch_state (module,parent_id,status,http_status) "
                     "VALUES (%s,%s,%s,%s)", (name, s(pid, 64), "error" if code else "done", code))
        conn.commit()
        if n % 100 == 0 or n == len(todo):
            rate = n / max(1e-9, time.time() - t0)
            eta = (len(todo) - n) / rate / 60 if rate else 0
            set_state(conn, name, items_done=len(done_ids) + n, rows_loaded=rows_total)
            log(f"    {n:,}/{len(todo):,}  {rate:.2f}/s  ETA {eta:.0f}m  rows={rows_total:,}")
    set_state(conn, name, status="done", http_status=200, rows_loaded=rows_total,
              items_done=len(ids), finished_utc=datetime.utcnow())
    log(f"  {name}: done, {rows_total:,} rows")
    return rows_total


def run(only=None, retry_blocked=False):
    with sqlserver.connect(timeout=180) as conn:
        cur = conn.cursor()
        for stmt in STATE_DDL.strip().split(";"):
            if stmt.strip():
                cur.execute(stmt)
        conn.commit()

        selected = [BY_NAME[only]] if only else MODULES
        for name, kind, path, key, table, parent in selected:
            st = get_state(conn, name)
            if st:
                if st["status"] == "done" and not only:
                    log(f"  {name}: already done ({st['rows_loaded'] or 0:,} rows) — skipping")
                    continue
                if st["status"] == "blocked" and not (retry_blocked or only):
                    log(f"  {name}: blocked (HTTP {st['http_status']}) — skipping")
                    continue
            set_state(conn, name, status="running", started_utc=datetime.utcnow())
            log(f"MODULE {name}")
            try:
                if kind == "collection":
                    run_collection(conn, name, path, key, table)
                elif kind == "single":
                    run_single(conn, name, path, table)
                else:
                    run_per_parent(conn, name, path, key, table, parent)
            except Exception as exc:  # noqa: BLE001 — one module must not stop the rest
                set_state(conn, name, status="failed", finished_utc=datetime.utcnow(),
                          message=s(f"{exc.__class__.__name__}: {exc}", 1000))
                log(f"  {name}: FAILED {exc.__class__.__name__}: {str(exc)[:160]}")
    log("run complete")


def list_modules():
    with sqlserver.connect(timeout=180) as conn:
        cur = conn.cursor()
        for stmt in STATE_DDL.strip().split(";"):
            if stmt.strip():
                cur.execute(stmt)
        conn.commit()
        print(f"\n{'MODULE':<28} {'KIND':<11} {'STATUS':<9} {'HTTP':<5} {'ROWS':>9}  PROGRESS")
        print("-" * 88)
        for name, kind, *_ in MODULES:
            st = get_state(conn, name) or {}
            prog = ""
            if st.get("items_total"):
                prog = f"{st.get('items_done') or 0:,}/{st['items_total']:,}"
            print(f"{name:<28} {kind:<11} {st.get('status') or 'pending':<9} "
                  f"{str(st.get('http_status') or ''):<5} {st.get('rows_loaded') or 0:>9,}  {prog}")
        print()


def status():
    with sqlserver.connect(timeout=180) as conn:
        cur = conn.cursor(as_dict=True)
        cur.execute("""SELECT t.name FROM sys.tables t WHERE t.name LIKE 'wk[_]%'
                       ORDER BY t.name""")
        tables = [r["name"] for r in cur.fetchall()]
        print(f"\n{'TABLE':<36} {'ROWS':>12}")
        print("-" * 50)
        total = 0
        for t in tables:
            cur.execute(f"SELECT COUNT(*) AS n FROM dbo.[{t}]")
            n = cur.fetchone()["n"]
            total += n
            print(f"{t:<36} {n:>12,}")
        print("-" * 50)
        print(f"{'TOTAL':<36} {total:>12,}\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", action="store_true")
    ap.add_argument("--module")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--status", action="store_true")
    ap.add_argument("--retry-blocked", action="store_true")
    ap.add_argument("--reset")
    a = ap.parse_args()

    if not (TOKEN and SUBDOMAIN):
        print("WORKABLE_TOKEN / WORKABLE_SUBDOMAIN missing from backend/.env")
        return 1
    if not config.SQL_ENABLED:
        print("SQL not configured")
        return 1

    if a.reset:
        with sqlserver.connect(timeout=180) as conn:
            cur = conn.cursor()
            cur.execute("DELETE FROM dbo.wk_module_state WHERE module=%s", (a.reset,))
            cur.execute("DELETE FROM dbo.wk_fetch_state WHERE module=%s", (a.reset,))
            conn.commit()
        print(f"reset {a.reset}")
        return 0
    if a.list:
        list_modules(); return 0
    if a.status:
        status(); return 0
    if a.run or a.module or a.retry_blocked:
        if a.module and a.module not in BY_NAME:
            print(f"unknown module. choose from:\n  " + "\n  ".join(BY_NAME))
            return 1
        run(only=a.module, retry_blocked=a.retry_blocked)
        return 0
    ap.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
