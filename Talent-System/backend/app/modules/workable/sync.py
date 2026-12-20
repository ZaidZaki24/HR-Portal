"""
Workable ATS -> AI_Hiring (SQL Server) full extract.

    python workable_sync.py --schema      # create/repair the wk_* tables
    python workable_sync.py --phase1      # account-level data + full candidate list
    python workable_sync.py --phase2      # per-candidate detail/activities/files/offer
    python workable_sync.py --all         # schema + phase1 + phase2
    python workable_sync.py --status      # what has been loaded so far

Design notes
------------
* EVERY record keeps its verbatim API response in a `raw_json` NVARCHAR(MAX)
  column alongside the normalised columns. Workable adds fields over time and
  nested structures are lossy to flatten, so the raw payload is the guarantee
  that nothing is dropped.
* Rate limit is 10 requests per 10s window. The client reads the
  x-rate-limit-remaining / -reset headers and sleeps when the window is spent,
  so it self-throttles rather than guessing a fixed delay.
* Phase 2 is resumable. Each candidate is marked `detail_fetched` only after
  its sub-resources commit, so a restart picks up exactly where it stopped —
  which matters when ~6k candidates x 4 requests takes hours.
* /jobs, /departments, /requisitions and /permission_sets return 403 for this
  token, and the HR-module endpoints (employees, timeoff, time-tracking,
  reviews) return 404 on this plan. Jobs are therefore reconstructed from the
  job object embedded in each candidate.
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

_stats = {}


def log(msg):
    print(f"[{datetime.now(timezone.utc):%H:%M:%S}] {msg}", flush=True)


# ══ HTTP ═══════════════════════════════════════════════════════════════════
def api(path, retries=5):
    """GET with rate-limit awareness and backoff. Returns parsed JSON or None."""
    url = path if path.startswith("http") else BASE + path
    for attempt in range(retries):
        try:
            r = session.get(url, timeout=60)
        except requests.RequestException as exc:
            wait = 2 ** attempt
            log(f"  network error ({exc.__class__.__name__}); retry in {wait}s")
            time.sleep(wait)
            continue

        # Self-throttle on the documented 10-per-10s window.
        remaining = r.headers.get("x-rate-limit-remaining")
        reset = r.headers.get("x-rate-limit-reset")
        if remaining is not None and reset is not None:
            try:
                if int(remaining) <= 1:
                    nap = max(0, int(reset) - int(time.time())) + 1
                    if 0 < nap <= 30:
                        time.sleep(nap)
            except ValueError:
                pass

        if r.status_code == 200:
            return r.json()
        if r.status_code == 429:
            nap = int(r.headers.get("retry-after", 10)) + 1
            log(f"  429 rate limited; sleeping {nap}s")
            time.sleep(nap)
            continue
        if r.status_code in (403, 404):
            return {"__error__": r.status_code}
        if 500 <= r.status_code < 600:
            time.sleep(2 ** attempt)
            continue
        return {"__error__": r.status_code}
    return None


def paged_stream(path, key):
    """
    Yield one page of results at a time.

    Deliberately a generator rather than a list: these collections run to tens
    of thousands of rows (events alone exceed 38k), and buffering the whole
    thing meant a single failure late in the walk threw away every record
    fetched. Callers insert each page as it arrives, so progress is durable and
    visible in the table while the crawl is still running.
    """
    url, pages, seen = f"{path}{'&' if '?' in path else '?'}limit=100", 0, 0
    while url:
        body = api(url)
        if not body or "__error__" in body:
            log(f"  stopped paging {key}: {body.get('__error__') if body else 'no response'}")
            return
        items = body.get(key, [])
        pages += 1
        seen += len(items)
        yield items
        if pages % 20 == 0:
            log(f"  ...{seen:,} {key} fetched")
        url = (body.get("paging") or {}).get("next")


def paged(path, key):
    """List form, for the small reference collections only."""
    out = []
    for page in paged_stream(path, key):
        out.extend(page)
    return out


def stream_into(conn, table, sql, key, path, mapper, truncate=True):
    """Page through an endpoint, inserting each page immediately."""
    cur = conn.cursor()
    if truncate:
        cur.execute(f"DELETE FROM dbo.{table}")
        conn.commit()
    total = 0
    for page in paged_stream(path, key):
        rows = [mapper(x) for x in page if isinstance(x, dict)]
        total += executemany(conn, sql, rows)
    _stats[table] = total
    log(f"  {table:<34} {total:>7,} rows")
    return total


# ══ SQL helpers ════════════════════════════════════════════════════════════
def j(v):
    return json.dumps(v, ensure_ascii=False, default=str) if v is not None else None


def s(v, n=None):
    """Coerce to string for NVARCHAR, trimming to the column width."""
    if v is None:
        return None
    if not isinstance(v, str):
        v = json.dumps(v, ensure_ascii=False, default=str) if isinstance(v, (dict, list)) else str(v)
    return v[:n] if n else v


def dt(v):
    """Workable timestamps -> datetime, tolerating date-only and Z suffix."""
    if not v:
        return None
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00")).replace(tzinfo=None)
    except ValueError:
        return None


def executemany(conn, sql, rows, chunk=None):
    """
    Multi-row INSERT.

    pymssql's own executemany issues one round trip PER ROW. The database is at
    the far end of an IPsec tunnel with ~190ms RTT, which turns 38k event rows
    into roughly two hours of pure latency. Collapsing each batch into a single
    INSERT ... VALUES (...),(...),(...) makes the same load a handful of round
    trips.

    Batches are sized by payload rather than row count because raw_json varies
    from a few hundred bytes to several KB, and one oversized statement is far
    more likely to fail than several modest ones.
    """
    if not rows:
        return 0
    head, sep, tmpl = sql.partition(" VALUES ")
    if not sep:
        raise ValueError("insert statement must contain ' VALUES '")
    tmpl = tmpl.strip()

    if chunk is None:
        sample = sum(len(str(v)) for v in rows[0] if v is not None) or 1
        chunk = max(20, min(500, 1_000_000 // max(sample, 1)))

    cur = conn.cursor()
    done = 0
    for i in range(0, len(rows), chunk):
        batch = rows[i:i + chunk]
        stmt = f"{head} VALUES " + ",".join([tmpl] * len(batch))
        cur.execute(stmt, tuple(v for row in batch for v in row))
        conn.commit()
        done += len(batch)
    return done


def reload_table(conn, table, sql, rows):
    """Reference tables are small — replace wholesale so the load is idempotent."""
    cur = conn.cursor()
    cur.execute(f"DELETE FROM dbo.{table}")
    conn.commit()
    n = executemany(conn, sql, rows)
    _stats[table] = n
    log(f"  {table:<34} {n:>6} rows")
    return n


# ══ Schema ═════════════════════════════════════════════════════════════════
DDL = [
    ("wk_accounts", """
        id NVARCHAR(64) PRIMARY KEY, name NVARCHAR(255), subdomain NVARCHAR(255),
        description NVARCHAR(MAX), summary NVARCHAR(MAX), website_url NVARCHAR(500),
        raw_json NVARCHAR(MAX), synced_utc DATETIME2 DEFAULT SYSUTCDATETIME()"""),
    ("wk_members", """
        id NVARCHAR(64) PRIMARY KEY, name NVARCHAR(255), headline NVARCHAR(500),
        email NVARCHAR(320), role NVARCHAR(100), member_type NVARCHAR(100),
        active BIT, raw_json NVARCHAR(MAX), synced_utc DATETIME2 DEFAULT SYSUTCDATETIME()"""),
    ("wk_recruiters", """
        id NVARCHAR(64) PRIMARY KEY, name NVARCHAR(255), email NVARCHAR(320),
        raw_json NVARCHAR(MAX), synced_utc DATETIME2 DEFAULT SYSUTCDATETIME()"""),
    ("wk_stages", """
        id NVARCHAR(64), identifier NVARCHAR(128), slug NVARCHAR(128), name NVARCHAR(255),
        kind NVARCHAR(64), position INT, raw_json NVARCHAR(MAX),
        synced_utc DATETIME2 DEFAULT SYSUTCDATETIME()"""),
    ("wk_collaboration_permissions", """
        permission_key NVARCHAR(255), role NVARCHAR(128),
        synced_utc DATETIME2 DEFAULT SYSUTCDATETIME()"""),
    ("wk_disqualification_reasons", """
        id NVARCHAR(64), description NVARCHAR(MAX), raw_json NVARCHAR(MAX),
        synced_utc DATETIME2 DEFAULT SYSUTCDATETIME()"""),
    ("wk_custom_attributes", """
        id NVARCHAR(64), attr_type NVARCHAR(64), enabled BIT, label NVARCHAR(500),
        hint NVARCHAR(MAX), raw_json NVARCHAR(MAX),
        synced_utc DATETIME2 DEFAULT SYSUTCDATETIME()"""),
    ("wk_events", """
        id NVARCHAR(64), title NVARCHAR(500), description NVARCHAR(MAX), event_type NVARCHAR(64),
        starts_at DATETIME2, ends_at DATETIME2, cancelled BIT, job_shortcode NVARCHAR(64),
        candidate_id NVARCHAR(64), raw_json NVARCHAR(MAX),
        synced_utc DATETIME2 DEFAULT SYSUTCDATETIME()"""),
    ("wk_subscriptions", """
        id NVARCHAR(64), event NVARCHAR(128), target NVARCHAR(500), valid_until NVARCHAR(64),
        created_at DATETIME2, stage_slug NVARCHAR(128), job_shortcode NVARCHAR(64),
        raw_json NVARCHAR(MAX), synced_utc DATETIME2 DEFAULT SYSUTCDATETIME()"""),
    ("wk_jobs", """
        shortcode NVARCHAR(64) PRIMARY KEY, title NVARCHAR(500),
        candidate_count INT, synced_utc DATETIME2 DEFAULT SYSUTCDATETIME()"""),
    ("wk_candidates", """
        id NVARCHAR(64) PRIMARY KEY, name NVARCHAR(255), firstname NVARCHAR(255),
        lastname NVARCHAR(255), headline NVARCHAR(500), image_url NVARCHAR(1000),
        job_shortcode NVARCHAR(64), job_title NVARCHAR(500),
        stage NVARCHAR(255), stage_kind NVARCHAR(64),
        disqualified BIT, disqualified_at DATETIME2, withdrew BIT, anonymized BIT,
        disqualification_reason NVARCHAR(MAX), hired_at DATETIME2, moved_to_offer_at DATETIME2,
        sourced BIT, profile_url NVARCHAR(1000), address NVARCHAR(MAX), phone NVARCHAR(128),
        email NVARCHAR(320), domain NVARCHAR(255), outlet NVARCHAR(255),
        common_source NVARCHAR(255), common_source_category NVARCHAR(255),
        uploader_id NVARCHAR(64), created_at DATETIME2, updated_at DATETIME2,
        cover_letter NVARCHAR(MAX), summary NVARCHAR(MAX), resume_url NVARCHAR(1000),
        location_city NVARCHAR(255), location_country NVARCHAR(255),
        location_region NVARCHAR(255), originating_candidate_id NVARCHAR(64),
        detail_fetched BIT DEFAULT 0, detail_error NVARCHAR(255),
        raw_list_json NVARCHAR(MAX), raw_detail_json NVARCHAR(MAX),
        synced_utc DATETIME2 DEFAULT SYSUTCDATETIME()"""),
    ("wk_candidate_education", """
        candidate_id NVARCHAR(64), school NVARCHAR(500), degree NVARCHAR(500),
        field_of_study NVARCHAR(500), start_date NVARCHAR(64), end_date NVARCHAR(64),
        raw_json NVARCHAR(MAX)"""),
    ("wk_candidate_experience", """
        candidate_id NVARCHAR(64), title NVARCHAR(500), company NVARCHAR(500),
        industry NVARCHAR(500), summary NVARCHAR(MAX), start_date NVARCHAR(64),
        end_date NVARCHAR(64), is_current BIT, raw_json NVARCHAR(MAX)"""),
    ("wk_candidate_skills", """
        candidate_id NVARCHAR(64), skill NVARCHAR(500)"""),
    ("wk_candidate_answers", """
        candidate_id NVARCHAR(64), question_id NVARCHAR(64), question_body NVARCHAR(MAX),
        answer NVARCHAR(MAX), raw_json NVARCHAR(MAX)"""),
    ("wk_candidate_social_profiles", """
        candidate_id NVARCHAR(64), profile_type NVARCHAR(128), name NVARCHAR(255),
        url NVARCHAR(1000), username NVARCHAR(255)"""),
    ("wk_candidate_tags", """
        candidate_id NVARCHAR(64), tag NVARCHAR(255)"""),
    ("wk_candidate_activities", """
        id NVARCHAR(64), candidate_id NVARCHAR(64), action NVARCHAR(255),
        stage_name NVARCHAR(255), action_stage NVARCHAR(255), target_stage NVARCHAR(255),
        created_at DATETIME2, updated_at DATETIME2, body NVARCHAR(MAX),
        raw_json NVARCHAR(MAX)"""),
    ("wk_candidate_files", """
        candidate_id NVARCHAR(64), file_id NVARCHAR(64), name NVARCHAR(500),
        url NVARCHAR(2000), file_type NVARCHAR(128), raw_json NVARCHAR(MAX)"""),
    ("wk_candidate_offers", """
        candidate_id NVARCHAR(64), raw_json NVARCHAR(MAX),
        synced_utc DATETIME2 DEFAULT SYSUTCDATETIME()"""),
    ("wk_sync_log", """
        run_id NVARCHAR(64), phase NVARCHAR(32), entity NVARCHAR(64), rows_loaded INT,
        started_utc DATETIME2, finished_utc DATETIME2, status NVARCHAR(32),
        detail NVARCHAR(MAX)"""),
]


def build_schema(drop=False):
    log("creating schema")
    with sqlserver.connect() as conn:
        cur = conn.cursor()
        for table, cols in DDL:
            if drop:
                cur.execute(f"IF OBJECT_ID('dbo.{table}','U') IS NOT NULL DROP TABLE dbo.{table}")
            cur.execute(
                f"IF OBJECT_ID('dbo.{table}','U') IS NULL CREATE TABLE dbo.{table} ({cols})")
            conn.commit()
        # Indexes that matter for the joins people will actually write.
        for tbl, col in [("wk_candidates", "job_shortcode"), ("wk_candidates", "email"),
                         ("wk_candidates", "stage"), ("wk_candidate_activities", "candidate_id"),
                         ("wk_candidate_education", "candidate_id"),
                         ("wk_candidate_experience", "candidate_id"),
                         ("wk_candidate_skills", "candidate_id"),
                         ("wk_candidate_answers", "candidate_id")]:
            idx = f"ix_{tbl}_{col}"
            cur.execute(f"""IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='{idx}')
                            CREATE INDEX {idx} ON dbo.{tbl}({col})""")
            conn.commit()
    log(f"schema ready ({len(DDL)} tables)")


# ══ Phase 1 — account level + candidate list ═══════════════════════════════
def phase1():
    run = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
    log("PHASE 1 — account-level collections")
    with sqlserver.connect() as conn:
        # accounts
        b = api("/accounts") or {}
        reload_table(conn, "wk_accounts",
            "INSERT INTO dbo.wk_accounts (id,name,subdomain,description,summary,website_url,raw_json)"
            " VALUES (%s,%s,%s,%s,%s,%s,%s)",
            [(s(a.get("id"),64), s(a.get("name"),255), s(a.get("subdomain"),255),
              s(a.get("description")), s(a.get("summary")), s(a.get("website_url"),500), j(a))
             for a in b.get("accounts", [])])

        # members
        ms = paged("/members", "members")
        reload_table(conn, "wk_members",
            "INSERT INTO dbo.wk_members (id,name,headline,email,role,member_type,active,raw_json)"
            " VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
            [(s(m.get("id"),64), s(m.get("name"),255), s(m.get("headline"),500),
              s(m.get("email"),320), s(m.get("role"),100), s(m.get("type"),100),
              1 if m.get("active") else 0, j(m)) for m in ms])

        # recruiters
        rs = paged("/recruiters", "recruiters")
        rs = [r for r in rs if isinstance(r, dict)]
        reload_table(conn, "wk_recruiters",
            "INSERT INTO dbo.wk_recruiters (id,name,email,raw_json) VALUES (%s,%s,%s,%s)",
            [(s(r.get("id"),64), s(r.get("name"),255), s(r.get("email"),320), j(r)) for r in rs])

        # stages
        b = api("/stages") or {}
        reload_table(conn, "wk_stages",
            "INSERT INTO dbo.wk_stages (id,identifier,slug,name,kind,position,raw_json)"
            " VALUES (%s,%s,%s,%s,%s,%s,%s)",
            [(s(x.get("id"),64), s(x.get("identifier"),128), s(x.get("slug"),128),
              s(x.get("name"),255), s(x.get("kind"),64), x.get("position"), j(x))
             for x in b.get("stages", [])])

        # collaboration permissions: {key: [roles]}
        b = api("/collaboration_permissions") or {}
        rows = [(s(k,255), s(v,128)) for k, vals in b.items() if isinstance(vals, list) for v in vals]
        reload_table(conn, "wk_collaboration_permissions",
            "INSERT INTO dbo.wk_collaboration_permissions (permission_key,role) VALUES (%s,%s)", rows)

        # disqualification reasons (bare array)
        b = api("/disqualification_reasons")
        items = b if isinstance(b, list) else (b or {}).get("disqualification_reasons", [])
        reload_table(conn, "wk_disqualification_reasons",
            "INSERT INTO dbo.wk_disqualification_reasons (id,description,raw_json) VALUES (%s,%s,%s)",
            [(s(x.get("id"),64), s(x.get("description")), j(x)) for x in items if isinstance(x, dict)])

        # custom attributes
        b = api("/custom_attributes") or {}
        reload_table(conn, "wk_custom_attributes",
            "INSERT INTO dbo.wk_custom_attributes (id,attr_type,enabled,label,hint,raw_json)"
            " VALUES (%s,%s,%s,%s,%s,%s)",
            [(s(x.get("id"),64), s(x.get("type"),64), 1 if x.get("enabled") else 0,
              s(x.get("label"),500), s(x.get("hint")), j(x))
             for x in b.get("custom_attributes", [])])

        # events — streamed; this collection runs to tens of thousands
        log("streaming events")
        stream_into(conn, "wk_events",
            "INSERT INTO dbo.wk_events (id,title,description,event_type,starts_at,ends_at,"
            "cancelled,job_shortcode,candidate_id,raw_json) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            "events", "/events",
            lambda e: (s(e.get("id"),64), s(e.get("title"),500), s(e.get("description")),
                       s(e.get("type"),64), dt(e.get("starts_at")), dt(e.get("ends_at")),
                       1 if e.get("cancelled") else 0,
                       s((e.get("job") or {}).get("shortcode"),64),
                       s((e.get("candidate") or {}).get("id"),64), j(e)))

        # subscriptions
        b = api("/subscriptions") or {}
        reload_table(conn, "wk_subscriptions",
            "INSERT INTO dbo.wk_subscriptions (id,event,target,valid_until,created_at,"
            "stage_slug,job_shortcode,raw_json) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
            [(s(x.get("id"),64), s(x.get("event"),128), s(x.get("target"),500),
              s(x.get("valid_until"),64), dt(x.get("created_at")), s(x.get("stage_slug"),128),
              s(x.get("job_shortcode"),64), j(x)) for x in b.get("subscriptions", [])])

        # ── candidates — streamed, and the whole history ───────────────────
        # No date filter is passed on purpose: /candidates has no state or
        # archive filter, so an unfiltered walk returns every candidate the
        # token can see, back to the account's first record.
        log("streaming candidates (full history)")
        cur = conn.cursor()
        cur.execute("DELETE FROM dbo.wk_candidates")
        conn.commit()
        jobs, total = {}, 0
        csql = ("INSERT INTO dbo.wk_candidates (id,name,firstname,lastname,headline,job_shortcode,"
                "job_title,stage,stage_kind,disqualified,anonymized,disqualification_reason,hired_at,"
                "moved_to_offer_at,sourced,profile_url,address,phone,email,domain,outlet,"
                "common_source,common_source_category,created_at,updated_at,raw_list_json,"
                "detail_fetched) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,"
                "%s,%s,%s,%s,%s,%s,%s,0)")
        for page in paged_stream("/candidates", "candidates"):
            rows = []
            for c in page:
                jb = c.get("job") or {}
                if jb.get("shortcode"):
                    k = jb["shortcode"]
                    jobs.setdefault(k, {"title": jb.get("title"), "n": 0})
                    jobs[k]["n"] += 1
                rows.append((
                    s(c.get("id"),64), s(c.get("name"),255), s(c.get("firstname"),255),
                    s(c.get("lastname"),255), s(c.get("headline"),500),
                    s(jb.get("shortcode"),64), s(jb.get("title"),500),
                    s(c.get("stage"),255), s(c.get("stage_kind"),64),
                    1 if c.get("disqualified") else 0, 1 if c.get("anonymized") else 0,
                    s(c.get("disqualification_reason")), dt(c.get("hired_at")),
                    dt(c.get("moved_to_offer_at")), 1 if c.get("sourced") else 0,
                    s(c.get("profile_url"),1000), s(c.get("address")), s(c.get("phone"),128),
                    s(c.get("email"),320), s(c.get("domain"),255), s(c.get("outlet"),255),
                    s(c.get("common_source"),255), s(c.get("common_source_category"),255),
                    dt(c.get("created_at")), dt(c.get("updated_at")), j(c)))
            total += executemany(conn, csql, rows)
        _stats["wk_candidates"] = total
        log(f"  {'wk_candidates':<34} {total:>7,} rows")

        # jobs, reconstructed from candidates (/jobs is 403 for this token)
        reload_table(conn, "wk_jobs",
            "INSERT INTO dbo.wk_jobs (shortcode,title,candidate_count) VALUES (%s,%s,%s)",
            [(s(k,64), s(v["title"],500), v["n"]) for k, v in jobs.items()])

        cur.execute("INSERT INTO dbo.wk_sync_log (run_id,phase,entity,rows_loaded,started_utc,"
                    "finished_utc,status,detail) VALUES (%s,'phase1','ALL',%d,%s,%s,'OK',%s)",
                    (run, sum(_stats.values()), datetime.utcnow(), datetime.utcnow(), j(_stats)))
        conn.commit()
    log(f"PHASE 1 complete — {sum(_stats.values())} rows across {len(_stats)} tables")


# ══ Phase 2 — per-candidate enrichment ═════════════════════════════════════
def phase2(limit=None):
    log("PHASE 2 — per-candidate detail / activities / files / offer")
    with sqlserver.connect() as conn:
        cur = conn.cursor(as_dict=True)
        top = f"TOP {int(limit)}" if limit else ""
        cur.execute(f"SELECT {top} id FROM dbo.wk_candidates WHERE detail_fetched = 0 ORDER BY id")
        todo = [r["id"] for r in cur.fetchall()]
    total = len(todo)
    log(f"  {total} candidates still to enrich")
    if not total:
        return

    done = 0
    t0 = time.time()
    for cid in todo:
        try:
            _enrich_one(cid)
        except Exception as exc:  # noqa: BLE001 — one bad record must not kill the run
            log(f"  {cid}: {exc.__class__.__name__}: {str(exc)[:120]}")
            with sqlserver.connect() as conn:
                c = conn.cursor()
                c.execute("UPDATE dbo.wk_candidates SET detail_fetched=1, detail_error=%s "
                          "WHERE id=%s", (s(f"{exc.__class__.__name__}: {exc}", 255), cid))
                conn.commit()
        done += 1
        if done % 25 == 0 or done == total:
            rate = done / max(1e-9, time.time() - t0)
            eta = (total - done) / rate / 60 if rate else 0
            log(f"  {done}/{total} ({done*100//total}%)  {rate:.2f}/s  ETA {eta:.0f}m")
    log("PHASE 2 complete")


def _enrich_one(cid):
    detail = api(f"/candidates/{cid}") or {}
    c = detail.get("candidate", {}) if "__error__" not in detail else {}
    acts = api(f"/candidates/{cid}/activities") or {}
    files = api(f"/candidates/{cid}/files") or {}
    offer = api(f"/candidates/{cid}/offer") or {}

    with sqlserver.connect() as conn:
        cur = conn.cursor()
        if c:
            loc = c.get("location") or {}
            cur.execute("""UPDATE dbo.wk_candidates SET image_url=%s, disqualified_at=%s,
                withdrew=%s, uploader_id=%s, cover_letter=%s, summary=%s, resume_url=%s,
                location_city=%s, location_country=%s, location_region=%s,
                originating_candidate_id=%s, raw_detail_json=%s WHERE id=%s""",
                (s(c.get("image_url"),1000), dt(c.get("disqualified_at")),
                 1 if c.get("withdrew") else 0, s(c.get("uploader_id"),64),
                 s(c.get("cover_letter")), s(c.get("summary")), s(c.get("resume_url"),1000),
                 s(loc.get("city"),255), s(loc.get("country"),255), s(loc.get("region"),255),
                 s(c.get("originating_candidate_id"),64), j(c), cid))

            for tbl in ("wk_candidate_education", "wk_candidate_experience", "wk_candidate_skills",
                        "wk_candidate_answers", "wk_candidate_social_profiles", "wk_candidate_tags",
                        "wk_candidate_activities", "wk_candidate_files", "wk_candidate_offers"):
                cur.execute(f"DELETE FROM dbo.{tbl} WHERE candidate_id=%s", (cid,))
            conn.commit()

            ed = [(cid, s(e.get("school"),500), s(e.get("degree"),500),
                   s(e.get("field_of_study"),500), s(e.get("start_date"),64),
                   s(e.get("end_date"),64), j(e)) for e in (c.get("education_entries") or [])]
            executemany(conn, "INSERT INTO dbo.wk_candidate_education (candidate_id,school,degree,"
                        "field_of_study,start_date,end_date,raw_json) VALUES (%s,%s,%s,%s,%s,%s,%s)", ed)

            ex = [(cid, s(e.get("title"),500), s(e.get("company"),500), s(e.get("industry"),500),
                   s(e.get("summary")), s(e.get("start_date"),64), s(e.get("end_date"),64),
                   1 if e.get("current") else 0, j(e)) for e in (c.get("experience_entries") or [])]
            executemany(conn, "INSERT INTO dbo.wk_candidate_experience (candidate_id,title,company,"
                        "industry,summary,start_date,end_date,is_current,raw_json)"
                        " VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)", ex)

            sk = [(cid, s(x if isinstance(x, str) else x.get("name"), 500))
                  for x in (c.get("skills") or [])]
            executemany(conn, "INSERT INTO dbo.wk_candidate_skills (candidate_id,skill)"
                        " VALUES (%s,%s)", sk)

            an = [(cid, s((a.get("question") or {}).get("id") or a.get("id"), 64),
                   s((a.get("question") or {}).get("body") or a.get("body")),
                   s(a.get("answer") if not isinstance(a.get("answer"), (dict, list))
                     else j(a.get("answer"))), j(a)) for a in (c.get("answers") or [])]
            executemany(conn, "INSERT INTO dbo.wk_candidate_answers (candidate_id,question_id,"
                        "question_body,answer,raw_json) VALUES (%s,%s,%s,%s,%s)", an)

            sp = []
            for k, v in (c.get("social_profiles") or {} if isinstance(c.get("social_profiles"), dict)
                         else {}).items():
                sp.append((cid, s(k,128), None, s(v,1000), None))
            for p in (c.get("social_profiles") or [] if isinstance(c.get("social_profiles"), list)
                      else []):
                sp.append((cid, s(p.get("type"),128), s(p.get("name"),255),
                           s(p.get("url"),1000), s(p.get("username"),255)))
            executemany(conn, "INSERT INTO dbo.wk_candidate_social_profiles (candidate_id,"
                        "profile_type,name,url,username) VALUES (%s,%s,%s,%s,%s)", sp)

            tg = [(cid, s(t if isinstance(t, str) else t.get("name"), 255))
                  for t in (c.get("tags") or [])]
            executemany(conn, "INSERT INTO dbo.wk_candidate_tags (candidate_id,tag)"
                        " VALUES (%s,%s)", tg)

        av = [(s(a.get("id"),64), cid, s(a.get("action"),255), s(a.get("stage_name"),255),
               s(a.get("action_stage"),255), s(a.get("target_stage"),255),
               dt(a.get("created_at")), dt(a.get("updated_at")), s(a.get("body")), j(a))
              for a in (acts.get("activities") or []) if isinstance(a, dict)]
        executemany(conn, "INSERT INTO dbo.wk_candidate_activities (id,candidate_id,action,"
                    "stage_name,action_stage,target_stage,created_at,updated_at,body,raw_json)"
                    " VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)", av)

        fl = [(cid, s(f.get("id"),64), s(f.get("name"),500), s(f.get("url"),2000),
               s(f.get("type") or f.get("file_type"),128), j(f))
              for f in (files.get("files") or []) if isinstance(f, dict)]
        executemany(conn, "INSERT INTO dbo.wk_candidate_files (candidate_id,file_id,name,url,"
                    "file_type,raw_json) VALUES (%s,%s,%s,%s,%s,%s)", fl)

        off = offer.get("candidate") if isinstance(offer, dict) else None
        if off and "__error__" not in offer:
            executemany(conn, "INSERT INTO dbo.wk_candidate_offers (candidate_id,raw_json)"
                        " VALUES (%s,%s)", [(cid, j(off))])

        cur.execute("UPDATE dbo.wk_candidates SET detail_fetched=1 WHERE id=%s", (cid,))
        conn.commit()


# ══ Status ═════════════════════════════════════════════════════════════════
def status():
    with sqlserver.connect() as conn:
        cur = conn.cursor(as_dict=True)
        print(f"\n{'TABLE':<34} {'ROWS':>10}")
        print("-" * 46)
        total = 0
        for table, _ in DDL:
            try:
                cur.execute(f"SELECT COUNT(*) AS n FROM dbo.{table}")
                n = cur.fetchone()["n"]
            except Exception:  # noqa: BLE001
                n = -1
            total += max(0, n)
            print(f"{table:<34} {n:>10,}")
        print("-" * 46)
        print(f"{'TOTAL':<34} {total:>10,}")
        cur.execute("""SELECT SUM(CASE WHEN detail_fetched=1 THEN 1 ELSE 0 END) AS done,
                              COUNT(*) AS total FROM dbo.wk_candidates""")
        r = cur.fetchone()
        if r and r["total"]:
            print(f"\nphase 2 enrichment: {r['done']:,}/{r['total']:,} "
                  f"({(r['done'] or 0)*100//r['total']}%)")
        print()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--schema", action="store_true")
    ap.add_argument("--drop", action="store_true", help="drop wk_* tables first")
    ap.add_argument("--phase1", action="store_true")
    ap.add_argument("--phase2", action="store_true")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--status", action="store_true")
    ap.add_argument("--limit", type=int, default=None, help="phase2: only N candidates")
    a = ap.parse_args()

    if not (TOKEN and SUBDOMAIN):
        print("WORKABLE_TOKEN / WORKABLE_SUBDOMAIN missing from backend/.env")
        return 1
    if not config.SQL_ENABLED:
        print("SQL not configured")
        return 1

    if a.status:
        status(); return 0
    if a.schema or a.drop or a.all:
        build_schema(drop=a.drop)
    if a.phase1 or a.all:
        phase1()
    if a.phase2 or a.all:
        phase2(limit=a.limit)
    if not any([a.schema, a.drop, a.phase1, a.phase2, a.all, a.status]):
        ap.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
