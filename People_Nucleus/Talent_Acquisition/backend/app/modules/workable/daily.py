"""
Daily incremental sync: Workable -> AI_Hiring.

    python workable_daily.py                 # sync since the last watermark
    python workable_daily.py --since 2026-08-01
    python workable_daily.py --status        # watermarks + row counts
    python workable_daily.py --full-refs     # also refresh the small reference sets

Runs from a systemd timer once a day. Designed to be cheap: the initial extract
is 1.5M candidates and cannot be repeated, but /candidates supports
`updated_after`, so a daily run only pulls what actually changed — typically a
few pages.

Watermark handling
------------------
The watermark is stored per entity in wk_sync_watermark and only advances after
the rows for that entity commit. A crash therefore re-fetches a window rather
than skipping it, and the upsert makes the overlap harmless. It is also rewound
by a safety margin on every run, because Workable's `updated_after` is applied
against a server clock we do not control and a record updated in the same second
the previous run finished would otherwise be missed forever.

Rows are UPSERTED on id, not appended — a candidate who changes stage five times
must not become five rows.
"""
import argparse
import json
import sys
import time
from datetime import datetime, timedelta, timezone

import requests
from dotenv import load_dotenv

load_dotenv()

from app.core import config  # noqa: E402
from app.db import sqlserver  # noqa: E402

import os  # noqa: E402

TOKEN = os.environ.get("WORKABLE_TOKEN", "")
SUBDOMAIN = os.environ.get("WORKABLE_SUBDOMAIN", "")
BASE = f"https://{SUBDOMAIN}.workable.com/spi/v3"

# How far to rewind the watermark. Covers clock skew between us and Workable
# and any record written while the previous run was mid-flight.
OVERLAP = timedelta(hours=6)

session = requests.Session()
session.headers.update({"Authorization": f"Bearer {TOKEN}", "Accept": "application/json"})


def log(m):
    print(f"[{datetime.now(timezone.utc):%Y-%m-%d %H:%M:%S}] {m}", flush=True)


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


# ══ HTTP ═══════════════════════════════════════════════════════════════════
def api(path, retries=5):
    url = path if path.startswith("http") else BASE + path
    for attempt in range(retries):
        try:
            r = session.get(url, timeout=60)
        except requests.RequestException:
            time.sleep(min(30, 2 ** attempt))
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
            return r.json()
        if r.status_code == 429:
            time.sleep(int(r.headers.get("retry-after", 10)) + 1)
            continue
        if 500 <= r.status_code < 600:
            time.sleep(min(30, 2 ** attempt))
            continue
        return {"__error__": r.status_code}
    return {"__error__": 0}


def pages(path, key):
    url = f"{path}{'&' if '?' in path else '?'}limit=100"
    while url:
        body = api(url)

        # Some Workable endpoints answer with a bare JSON array rather than the
        # usual {"<key>": [...], "paging": {...}} envelope. That is valid data,
        # not an error: treat it as a single, final page.
        if isinstance(body, list):
            yield body
            return

        if not isinstance(body, dict) or "__error__" in body:
            # The old message called .get() on `body` here. When body was a list
            # that raised AttributeError INSIDE the error handler, which killed
            # the whole nightly run with a non-zero exit even though every
            # entity before it had already synced successfully.
            detail = (body.get("__error__") if isinstance(body, dict)
                      else f"unexpected {type(body).__name__} payload")
            log(f"  stopped paging {key}: HTTP {detail}")
            return

        yield body.get(key) or []
        url = (body.get("paging") or {}).get("next")


# ══ watermarks ═════════════════════════════════════════════════════════════
DDL = """
IF OBJECT_ID('dbo.wk_sync_watermark','U') IS NULL CREATE TABLE dbo.wk_sync_watermark(
  entity NVARCHAR(64) PRIMARY KEY, last_synced_utc DATETIME2,
  rows_last_run INT, last_run_utc DATETIME2, status NVARCHAR(32),
  message NVARCHAR(1000));
IF OBJECT_ID('dbo.wk_sync_history','U') IS NULL CREATE TABLE dbo.wk_sync_history(
  run_utc DATETIME2, entity NVARCHAR(64), window_from DATETIME2,
  rows_upserted INT, seconds FLOAT, status NVARCHAR(32), message NVARCHAR(1000));
"""


def get_watermark(conn, entity, default_days=1):
    cur = conn.cursor(as_dict=True)
    cur.execute("SELECT last_synced_utc FROM dbo.wk_sync_watermark WHERE entity=%s", (entity,))
    row = cur.fetchone()
    if row and row["last_synced_utc"]:
        return row["last_synced_utc"] - OVERLAP
    return datetime.utcnow() - timedelta(days=default_days)


def set_watermark(conn, entity, when, rows, status="OK", message=None):
    cur = conn.cursor()
    cur.execute("""
        IF EXISTS (SELECT 1 FROM dbo.wk_sync_watermark WHERE entity=%s)
          UPDATE dbo.wk_sync_watermark
             SET last_synced_utc=%s, rows_last_run=%d, last_run_utc=%s,
                 status=%s, message=%s
           WHERE entity=%s
        ELSE
          INSERT INTO dbo.wk_sync_watermark
                 (entity,last_synced_utc,rows_last_run,last_run_utc,status,message)
          VALUES (%s,%s,%d,%s,%s,%s)""",
        (entity, when, rows, datetime.utcnow(), status, s(message, 1000), entity,
         entity, when, rows, datetime.utcnow(), status, s(message, 1000)))
    conn.commit()


def record_run(conn, entity, window_from, rows, seconds, status, message=None):
    cur = conn.cursor()
    cur.execute("INSERT INTO dbo.wk_sync_history (run_utc,entity,window_from,rows_upserted,"
                "seconds,status,message) VALUES (%s,%s,%s,%d,%s,%s,%s)",
                (datetime.utcnow(), entity, window_from, rows, round(seconds, 1),
                 status, s(message, 1000)))
    conn.commit()


# ══ upsert ═════════════════════════════════════════════════════════════════
def upsert(conn, table, rows):
    """
    Insert new ids, update existing ones. Appending would turn a candidate who
    changes stage into one row per change.

    Batched into a temp table then MERGEd, because a per-row round trip across
    the VPN costs ~200ms and a busy day can be thousands of records.
    """
    if not rows:
        return 0
    cur = conn.cursor()
    cur.execute("IF OBJECT_ID('tempdb..#stage') IS NOT NULL DROP TABLE #stage")
    cur.execute("CREATE TABLE #stage (id NVARCHAR(128), parent_id NVARCHAR(128), "
                "raw_json NVARCHAR(MAX))")
    conn.commit()

    size = sum(len(str(v)) for v in rows[0] if v is not None) or 1
    chunk = max(20, min(300, 600_000 // size))
    for i in range(0, len(rows), chunk):
        b = rows[i:i + chunk]
        cur.execute("INSERT INTO #stage (id,parent_id,raw_json) VALUES " +
                    ",".join(["(%s,%s,%s)"] * len(b)),
                    tuple(v for r in b for v in r))
        conn.commit()

    cur.execute(f"""
        MERGE dbo.{table} AS t
        USING (SELECT id, parent_id, raw_json,
                      ROW_NUMBER() OVER (PARTITION BY id ORDER BY (SELECT 0)) rn
               FROM #stage) AS src
           ON t.id = src.id AND src.rn = 1
        WHEN MATCHED THEN UPDATE SET t.raw_json = src.raw_json,
                                     t.synced_utc = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT (id, parent_id, raw_json)
                              VALUES (src.id, src.parent_id, src.raw_json);""")
    conn.commit()
    cur.execute("DROP TABLE #stage")
    conn.commit()
    return len(rows)


def generic_table(conn, table):
    cur = conn.cursor()
    cur.execute(f"""IF OBJECT_ID('dbo.{table}','U') IS NULL CREATE TABLE dbo.{table}(
        id NVARCHAR(128), parent_id NVARCHAR(128), raw_json NVARCHAR(MAX),
        synced_utc DATETIME2 DEFAULT SYSUTCDATETIME())""")
    conn.commit()


# ══ entities ═══════════════════════════════════════════════════════════════
# Incremental: the endpoint supports a date filter, so only changes are pulled.
INCREMENTAL = [
    ("candidates", "/candidates", "candidates", "wk_g_candidates", "updated_after"),
    ("events", "/events", "events", "wk_g_events", "created_after"),
]

# Small enough to re-pull whole; there is no date filter and they change rarely.
REFERENCE = [
    ("members", "/members", "members", "wk_g_members"),
    ("stages", "/stages", "stages", "wk_g_stages"),
    ("custom_attributes", "/custom_attributes", "custom_attributes", "wk_g_custom_attributes"),
    ("disqualification_reasons", "/disqualification_reasons", "disqualification_reasons",
     "wk_g_disq_reasons"),
    ("subscriptions", "/subscriptions", "subscriptions", "wk_g_subscriptions"),
    ("recruiters", "/recruiters", "recruiters", "wk_g_recruiters"),
]


def rows_of(items, parent=None):
    out = []
    for it in items:
        if isinstance(it, dict):
            out.append((s(it.get("id") or it.get("code") or it.get("shortcode"), 128),
                        s(parent, 128), j(it)))
    return out


def sync(since=None, do_refs=False):
    started = datetime.utcnow()
    total = 0
    with sqlserver.connect(timeout=300) as conn:
        cur = conn.cursor()
        for stmt in DDL.strip().split(";"):
            if stmt.strip():
                cur.execute(stmt)
        conn.commit()

        for entity, path, key, table, param in INCREMENTAL:
            generic_table(conn, table)
            window = since or get_watermark(conn, entity)
            stamp = window.strftime("%Y-%m-%dT%H:%M:%SZ")
            log(f"{entity}: changes since {stamp}")
            t0, n, err = time.time(), 0, None
            # Capture the cutoff BEFORE fetching. Advancing to "now" afterwards
            # would skip anything written while the fetch was running.
            cutoff = datetime.utcnow()
            try:
                for page in pages(f"{path}?{param}={stamp}", key):
                    n += upsert(conn, table, rows_of(page))
                    if n and n % 1000 < 100:
                        log(f"  ...{n:,}")
            except Exception as exc:  # noqa: BLE001 — one entity must not stop the rest
                err = f"{exc.__class__.__name__}: {exc}"
                log(f"  FAILED {err[:160]}")
            secs = time.time() - t0
            if err:
                set_watermark(conn, entity, window + OVERLAP, n, "FAILED", err)
            else:
                set_watermark(conn, entity, cutoff, n, "OK")
            record_run(conn, entity, window, n, secs, "FAILED" if err else "OK", err)
            log(f"  {entity}: {n:,} upserted in {secs:.0f}s")
            total += n

        if do_refs:
            for entity, path, key, table in REFERENCE:
                generic_table(conn, table)
                t0, n = time.time(), 0
                for page in pages(path, key):
                    n += upsert(conn, table, rows_of(page))
                set_watermark(conn, entity, datetime.utcnow(), n, "OK")
                record_run(conn, entity, started, n, time.time() - t0, "OK")
                log(f"  {entity}: {n:,} refreshed")
                total += n

    log(f"done — {total:,} rows upserted in {(datetime.utcnow()-started).total_seconds():.0f}s")
    return total


def status():
    with sqlserver.connect(timeout=120) as conn:
        cur = conn.cursor(as_dict=True)
        cur.execute("""SELECT entity, last_synced_utc, rows_last_run, last_run_utc, status
                       FROM dbo.wk_sync_watermark ORDER BY entity""")
        rows = cur.fetchall()
        print(f"\n  {'ENTITY':<26} {'LAST SYNCED (UTC)':<21} {'ROWS':>8}  STATUS")
        print("  " + "-" * 66)
        for r in rows:
            print(f"  {r['entity']:<26} {str(r['last_synced_utc'])[:19]:<21} "
                  f"{r['rows_last_run'] or 0:>8,}  {r['status']}")
        cur.execute("""SELECT TOP 8 run_utc, entity, rows_upserted, seconds, status
                       FROM dbo.wk_sync_history ORDER BY run_utc DESC""")
        hist = cur.fetchall()
        if hist:
            print(f"\n  recent runs")
            for h in hist:
                print(f"    {str(h['run_utc'])[:19]}  {h['entity']:<20} "
                      f"{h['rows_upserted']:>7,} rows  {h['seconds']:>6.0f}s  {h['status']}")
        print()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--since", help="ISO date, overrides the watermark")
    ap.add_argument("--status", action="store_true")
    ap.add_argument("--full-refs", action="store_true",
                    help="also re-pull members/stages/attributes")
    a = ap.parse_args()
    if not (TOKEN and SUBDOMAIN):
        print("WORKABLE_TOKEN / WORKABLE_SUBDOMAIN missing")
        return 1
    if not config.SQL_ENABLED:
        print("SQL not configured")
        return 1
    if a.status:
        status(); return 0
    since = None
    if a.since:
        since = datetime.fromisoformat(a.since.replace("Z", ""))
    sync(since=since, do_refs=a.full_refs)
    return 0


if __name__ == "__main__":
    sys.exit(main())
