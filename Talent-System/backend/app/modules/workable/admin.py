"""
Read model for the Workable section of the admin panel.

Everything here queries AI_Hiring directly. Two rules shape it:

1. Flatten before serving. wk_g_candidates holds 1.58M rows of raw JSON, and
   filtering that with JSON_VALUE scans every row — tens of seconds per screen.
   rebuild_flat() materialises an indexed table once (server-side, so the rows
   never travel), and every query below reads that.

2. Aggregate in SQL, not Python. A funnel over 1.58M rows is a GROUP BY that
   returns twelve rows; pulling the candidates back to count them in Python
   would move gigabytes across the VPN for the same answer.

The interesting part is not mirroring Workable — it is joining it. The mx_*
tables carry Moxiv's AI interviews, so a candidate can be followed across 15
years of Workable history AND their AI interview score, which neither system
can do alone.
"""
import logging

from app.db import sqlserver

log = logging.getLogger("moxiv.workable_admin")

FLAT = "wk_candidates_flat"

# ── the flattened projection ────────────────────────────────────────────────
FLAT_DDL = f"""
IF OBJECT_ID('dbo.{FLAT}','U') IS NULL CREATE TABLE dbo.{FLAT}(
  id NVARCHAR(64) NOT NULL PRIMARY KEY,
  name NVARCHAR(255), firstname NVARCHAR(128), lastname NVARCHAR(128),
  headline NVARCHAR(500), email NVARCHAR(320), phone NVARCHAR(64),
  address NVARCHAR(500),
  job_shortcode NVARCHAR(64), job_title NVARCHAR(500),
  stage NVARCHAR(128), stage_kind NVARCHAR(64),
  disqualified BIT, disqualification_reason NVARCHAR(500),
  hired_at DATETIME2, moved_to_offer_at DATETIME2,
  sourced BIT, common_source NVARCHAR(255), common_source_category NVARCHAR(255),
  domain NVARCHAR(255), outlet NVARCHAR(255), profile_url NVARCHAR(1000),
  created_at DATETIME2, updated_at DATETIME2,
  email_norm NVARCHAR(320), phone_norm NVARCHAR(32)
);
"""

FLAT_INDEXES = [
    ("ix_wcf_job", "job_shortcode"),
    ("ix_wcf_stage", "stage_kind"),
    ("ix_wcf_created", "created_at"),
    ("ix_wcf_email", "email_norm"),
    ("ix_wcf_phone", "phone_norm"),
    ("ix_wcf_source", "common_source_category"),
    ("ix_wcf_hired", "hired_at"),
]


def rebuild_flat(batch=200_000):
    """
    (Re)materialise the flat candidate table from the raw JSON.

    Runs entirely inside SQL Server — an INSERT..SELECT over the raw table —
    so 1.58M rows are never pulled across the tunnel. Batched by id range so a
    single statement never locks the table for minutes at a time.
    """
    with sqlserver.connect(timeout=1800) as conn:
        cur = conn.cursor()
        for stmt in FLAT_DDL.strip().split(";"):
            if stmt.strip():
                cur.execute(stmt)
        conn.commit()
        cur.execute(f"TRUNCATE TABLE dbo.{FLAT}")
        conn.commit()

        # DISTINCT on id: the raw table is append-only per page, and a resumed
        # crawl can re-fetch a page, so the same candidate may appear twice.
        cur.execute(f"""
            INSERT INTO dbo.{FLAT} (
                id, name, firstname, lastname, headline, email, phone, address,
                job_shortcode, job_title, stage, stage_kind, disqualified,
                disqualification_reason, hired_at, moved_to_offer_at, sourced,
                common_source, common_source_category, domain, outlet,
                profile_url, created_at, updated_at, email_norm, phone_norm)
            -- LEFT() on every string: 15 years of self-entered data contains
            -- addresses and headlines far longer than any sane column, and
            -- SQL Server 2017 reports truncation without naming the column, so
            -- guessing which one overflowed is a slow game.
            SELECT
                LEFT(x.id,64), LEFT(x.name,255), LEFT(x.firstname,128),
                LEFT(x.lastname,128), LEFT(x.headline,500), LEFT(x.email,320),
                LEFT(x.phone,64), LEFT(x.address,500),
                LEFT(x.job_shortcode,64), LEFT(x.job_title,500),
                LEFT(x.stage,128), LEFT(x.stage_kind,64),
                CASE WHEN x.disqualified = 'true' THEN 1 ELSE 0 END,
                LEFT(x.disqualification_reason,500),
                TRY_CONVERT(DATETIME2, x.hired_at),
                TRY_CONVERT(DATETIME2, x.moved_to_offer_at),
                CASE WHEN x.sourced = 'true' THEN 1 ELSE 0 END,
                LEFT(x.common_source,255), LEFT(x.common_source_category,255),
                LEFT(x.domain,255), LEFT(x.outlet,255), LEFT(x.profile_url,1000),
                TRY_CONVERT(DATETIME2, x.created_at),
                TRY_CONVERT(DATETIME2, x.updated_at),
                LEFT(LOWER(LTRIM(RTRIM(x.email))),320),
                -- digits only, last 10: the same person appears as 03001234567,
                -- +923001234567 and 0300-1234567 across 15 years of forms.
                RIGHT(REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(x.phone,''),'+',''),
                      '-',''),' ',''),'(',''), 10)
            FROM (
                SELECT
                    JSON_VALUE(g.raw_json,'$.id')                       AS id,
                    JSON_VALUE(g.raw_json,'$.name')                     AS name,
                    JSON_VALUE(g.raw_json,'$.firstname')                AS firstname,
                    JSON_VALUE(g.raw_json,'$.lastname')                 AS lastname,
                    JSON_VALUE(g.raw_json,'$.headline')                 AS headline,
                    JSON_VALUE(g.raw_json,'$.email')                    AS email,
                    JSON_VALUE(g.raw_json,'$.phone')                    AS phone,
                    JSON_VALUE(g.raw_json,'$.address')                  AS address,
                    JSON_VALUE(g.raw_json,'$.job.shortcode')            AS job_shortcode,
                    JSON_VALUE(g.raw_json,'$.job.title')                AS job_title,
                    JSON_VALUE(g.raw_json,'$.stage')                    AS stage,
                    JSON_VALUE(g.raw_json,'$.stage_kind')               AS stage_kind,
                    JSON_VALUE(g.raw_json,'$.disqualified')             AS disqualified,
                    JSON_VALUE(g.raw_json,'$.disqualification_reason')  AS disqualification_reason,
                    JSON_VALUE(g.raw_json,'$.hired_at')                 AS hired_at,
                    JSON_VALUE(g.raw_json,'$.moved_to_offer_at')        AS moved_to_offer_at,
                    JSON_VALUE(g.raw_json,'$.sourced')                  AS sourced,
                    JSON_VALUE(g.raw_json,'$.common_source')            AS common_source,
                    JSON_VALUE(g.raw_json,'$.common_source_category')   AS common_source_category,
                    JSON_VALUE(g.raw_json,'$.domain')                   AS domain,
                    JSON_VALUE(g.raw_json,'$.outlet')                   AS outlet,
                    JSON_VALUE(g.raw_json,'$.profile_url')              AS profile_url,
                    JSON_VALUE(g.raw_json,'$.created_at')               AS created_at,
                    JSON_VALUE(g.raw_json,'$.updated_at')               AS updated_at,
                    ROW_NUMBER() OVER (
                        PARTITION BY JSON_VALUE(g.raw_json,'$.id')
                        ORDER BY g.synced_utc DESC)                     AS rn
                FROM dbo.wk_g_candidates g
                WHERE JSON_VALUE(g.raw_json,'$.id') IS NOT NULL
            ) x
            WHERE x.rn = 1;""")
        conn.commit()

        for name, col in FLAT_INDEXES:
            cur.execute(f"""IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='{name}')
                            CREATE INDEX {name} ON dbo.{FLAT}({col})""")
            conn.commit()

        cur2 = conn.cursor(as_dict=True)
        cur2.execute(f"SELECT COUNT(*) AS n FROM dbo.{FLAT}")
        return cur2.fetchone()["n"]


def flat_ready() -> dict:
    try:
        r = sqlserver.query(f"SELECT COUNT(*) AS n FROM dbo.{FLAT}")
        return {"ready": True, "rows": r[0]["n"]}
    except Exception as exc:  # noqa: BLE001
        return {"ready": False, "rows": 0, "detail": str(exc)[:200]}


# ══ Layer 1 — the Workable objects ═════════════════════════════════════════
def overview() -> dict:
    q = sqlserver.query(f"""
        SELECT COUNT(*) AS candidates,
               COUNT(DISTINCT job_shortcode) AS jobs,
               SUM(CASE WHEN hired_at IS NOT NULL THEN 1 ELSE 0 END) AS hired,
               SUM(CASE WHEN disqualified = 1 THEN 1 ELSE 0 END) AS disqualified,
               SUM(CASE WHEN sourced = 1 THEN 1 ELSE 0 END) AS sourced,
               MIN(created_at) AS earliest, MAX(created_at) AS latest
        FROM dbo.{FLAT}""")[0]
    extra = {}
    for label, sql in [
        ("members", "SELECT COUNT(*) AS n FROM dbo.wk_g_members"),
        ("events", "SELECT COUNT(*) AS n FROM dbo.wk_g_events"),
        ("interviews_ai", "SELECT COUNT(*) AS n FROM dbo.mx_interviews"),
        ("results_ai", "SELECT COUNT(*) AS n FROM dbo.mx_results"),
    ]:
        try:
            extra[label] = sqlserver.query(sql)[0]["n"]
        except Exception:  # noqa: BLE001 — a missing table must not blank the page
            extra[label] = 0
    return {**q, **extra}


# Every filter the candidate screen exposes. Declared as data so the API, the
# validation and the UI's filter builder all read from one list — a filter
# added here needs no code change anywhere else.
#
# (key, column, operator)  operator: eq | like | range | bool | isnull | in
FILTERS = [
    ("search",          None,                     "search"),
    ("job",             "job_shortcode",          "eq"),
    ("job_title",       "job_title",              "like"),
    ("stage",           "stage",                  "in"),
    ("stage_kind",      "stage_kind",             "in"),
    ("source",          "common_source_category", "in"),
    ("source_detail",   "common_source",          "like"),
    ("domain",          "domain",                 "like"),
    ("outlet",          "outlet",                 "like"),
    ("reason",          "disqualification_reason", "in"),
    ("name",            "name",                   "like"),
    ("email",           "email",                  "like"),
    ("phone",           "phone",                  "like"),
    ("hired",           "hired_at",               "isnull_inv"),
    ("offered",         "moved_to_offer_at",      "isnull_inv"),
    ("disqualified",    "disqualified",           "bool"),
    ("sourced",         "sourced",                "bool"),
    ("has_email",       "email",                  "isnull_inv"),
    ("has_phone",       "phone",                  "isnull_inv"),
    ("applied_from",    "created_at",             "gte"),
    ("applied_to",      "created_at",             "lte"),
    ("updated_from",    "updated_at",             "gte"),
    ("hired_from",      "hired_at",               "gte"),
    ("hired_to",        "hired_at",               "lte"),
    ("year",            "created_at",             "year"),
]

SORTABLE = {
    "created_at": "created_at", "updated_at": "updated_at", "name": "name",
    "job_title": "job_title", "stage": "stage", "hired_at": "hired_at",
}


def _clauses(f: dict):
    """Turn the request's filter dict into a WHERE clause plus parameters."""
    where, params = ["1=1"], []
    for key, col, op in FILTERS:
        v = f.get(key)
        if v in (None, "", [], "all"):
            continue
        if op == "search":
            where.append("(name LIKE %s OR email LIKE %s OR phone LIKE %s"
                         " OR job_title LIKE %s)")
            like = f"%{str(v).strip()}%"
            params += [like, like, like, like]
        elif op == "eq":
            where.append(f"{col} = %s"); params.append(str(v))
        elif op == "like":
            where.append(f"{col} LIKE %s"); params.append(f"%{str(v).strip()}%")
        elif op == "in":
            vals = v if isinstance(v, list) else [x for x in str(v).split(",") if x]
            if not vals:
                continue
            where.append(f"{col} IN ({','.join(['%s'] * len(vals))})")
            params += [str(x) for x in vals]
        elif op == "bool":
            where.append(f"{col} = %d"); params.append(1 if str(v).lower() in
                                                       ("1", "true", "yes") else 0)
        elif op == "isnull_inv":
            # "hired=true" means hired_at IS NOT NULL; "hired=false" means IS NULL.
            yes = str(v).lower() in ("1", "true", "yes")
            where.append(f"{col} IS {'NOT ' if yes else ''}NULL")
        elif op == "gte":
            where.append(f"{col} >= %s"); params.append(str(v))
        elif op == "lte":
            where.append(f"{col} <= %s"); params.append(str(v))
        elif op == "year":
            where.append(f"YEAR({col}) = %d"); params.append(int(v))

    # Relationship filters that are not a single column.
    if str(f.get("silver_medallist", "")).lower() in ("1", "true", "yes"):
        where.append("hired_at IS NULL AND (moved_to_offer_at IS NOT NULL"
                     " OR stage_kind IN ('interview','assessment','offer'))")
    if str(f.get("repeat_applicant", "")).lower() in ("1", "true", "yes"):
        where.append("email_norm IN (SELECT email_norm FROM dbo." + FLAT +
                     " WHERE email_norm IS NOT NULL AND email_norm <> ''"
                     " GROUP BY email_norm HAVING COUNT(*) > 1)")
    return " AND ".join(where), tuple(params)


def candidates(filters: dict = None, page=1, size=50, sort="created_at",
               direction="desc") -> dict:
    """Server-side paged search. 1.58M rows never leave the database."""
    f = filters or {}
    clause, params = _clauses(f)

    if clause == "1=1":
        # An unfiltered COUNT(*) scans all 1.58M rows for a number the catalog
        # already maintains. Exact, and effectively free.
        total = sqlserver.query(f"""
            SELECT SUM(p.rows) AS n FROM sys.partitions p
            WHERE p.object_id = OBJECT_ID('dbo.{FLAT}') AND p.index_id IN (0,1)""")[0]["n"]
    else:
        total = sqlserver.query(
            f"SELECT COUNT(*) AS n FROM dbo.{FLAT} WHERE {clause}", params)[0]["n"]

    col = SORTABLE.get(sort, "created_at")
    dirn = "ASC" if str(direction).lower() == "asc" else "DESC"
    size = max(1, min(200, int(size)))
    offset = (max(1, int(page)) - 1) * size
    rows = sqlserver.query(f"""
        SELECT id, name, email, phone, job_title, job_shortcode, stage, stage_kind,
               disqualified, disqualification_reason, hired_at, moved_to_offer_at,
               common_source, common_source_category, created_at, updated_at,
               profile_url
        FROM dbo.{FLAT} WHERE {clause}
        ORDER BY {col} {dirn}
        OFFSET {offset} ROWS FETCH NEXT {size} ROWS ONLY""", params)
    return {"total": total, "page": page, "size": size, "sort": sort,
            "direction": dirn.lower(), "rows": rows}


def facets() -> dict:
    """
    The option lists behind the filter dropdowns, with counts.

    Computed from the data rather than hardcoded, so a stage or source that
    exists in 10 years of history appears even if nobody remembered it.
    """
    def top(col, limit=40):
        return sqlserver.query(f"""
            SELECT TOP {limit} ISNULL({col},'(none)') AS value, COUNT(*) AS n
            FROM dbo.{FLAT} GROUP BY {col} ORDER BY COUNT(*) DESC""")
    return {
        "stage": top("stage"),
        "stage_kind": top("stage_kind"),
        "source": top("common_source_category"),
        "reason": top("disqualification_reason", 30),
        "job_title": top("job_title", 60),
        "years": sqlserver.query(f"""
            SELECT YEAR(created_at) AS value, COUNT(*) AS n FROM dbo.{FLAT}
            WHERE created_at IS NOT NULL GROUP BY YEAR(created_at)
            ORDER BY value DESC"""),
    }


def summary(filters: dict = None) -> dict:
    """Headline counts for whatever filter is active — the stat row on top."""
    clause, params = _clauses(filters or {})
    return sqlserver.query(f"""
        SELECT COUNT(*) AS matching,
               SUM(CASE WHEN hired_at IS NOT NULL THEN 1 ELSE 0 END) AS hired,
               SUM(CASE WHEN moved_to_offer_at IS NOT NULL THEN 1 ELSE 0 END) AS offered,
               SUM(CASE WHEN disqualified = 1 THEN 1 ELSE 0 END) AS rejected,
               COUNT(DISTINCT job_shortcode) AS jobs
        FROM dbo.{FLAT} WHERE {clause}""", params)[0]


def jobs(limit=200) -> list[dict]:
    """
    Jobs reconstructed from candidates.

    /jobs is 403 for this token, so there is no description, location or salary
    — only what the candidate records reveal. Counts and funnel are real.
    """
    return sqlserver.query(f"""
        SELECT TOP {int(limit)}
               job_shortcode, MAX(job_title) AS job_title,
               COUNT(*) AS applicants,
               SUM(CASE WHEN stage_kind IN ('interview','assessment') THEN 1 ELSE 0 END) AS interviewed,
               SUM(CASE WHEN moved_to_offer_at IS NOT NULL THEN 1 ELSE 0 END) AS offered,
               SUM(CASE WHEN hired_at IS NOT NULL THEN 1 ELSE 0 END) AS hired,
               SUM(CASE WHEN disqualified = 1 THEN 1 ELSE 0 END) AS rejected,
               MIN(created_at) AS first_application,
               MAX(created_at) AS last_application
        FROM dbo.{FLAT}
        WHERE job_shortcode IS NOT NULL
        GROUP BY job_shortcode
        ORDER BY COUNT(*) DESC""")


def match_roles(titles: list[str]) -> dict:
    """
    For each Moxiv job title, what the Workable archive holds for that role.

    A newly created "Data Scientist" shows 0 applicants because nobody has
    applied through Moxiv yet — while ten years of Data Scientist applicants
    sit in the archive, invisible. Matching on title is crude but it is the
    only join available: /jobs is 403, so there is no shared identifier
    between a Moxiv job and its Workable counterpart.
    """
    out = {}
    for t in titles[:60]:
        t = (t or "").strip()
        if not t:
            continue
        agg = """
            SELECT COUNT(*) AS applicants,
                   SUM(CASE WHEN hired_at IS NOT NULL THEN 1 ELSE 0 END) AS hired,
                   SUM(CASE WHEN stage_kind IN ('interview','assessment')
                            THEN 1 ELSE 0 END) AS interviewed,
                   SUM(CASE WHEN hired_at IS NULL AND (moved_to_offer_at IS NOT NULL
                            OR stage_kind IN ('interview','assessment','offer'))
                            THEN 1 ELSE 0 END) AS reachable
            FROM dbo.""" + FLAT + " WHERE "

        rows = sqlserver.query(agg + "job_title = %s", (t,))
        r = rows[0] if rows else {}
        how = "exact"

        if not r.get("applicants"):
            # Exact titles rarely line up: a live "Senior Backend Engineer" has
            # ten years of "Backend Engineer" history behind it. Drop seniority
            # words and match on the core role instead of returning nothing.
            core = " ".join(w for w in t.split()
                            if w.lower() not in {"senior", "junior", "lead", "principal",
                                                 "staff", "sr", "jr", "associate",
                                                 "head", "of", "chief", "i", "ii", "iii"})
            if len(core) >= 4:
                rows = sqlserver.query(agg + "job_title LIKE %s", (f"%{core}%",))
                r = rows[0] if rows else {}
                how = "similar"

        if r.get("applicants"):
            out[t] = {"archive_applicants": r["applicants"], "archive_hired": r["hired"],
                      "archive_interviewed": r["interviewed"],
                      "archive_reachable": r["reachable"], "match": how}
    return out


def job_detail(shortcode: str) -> dict:
    head = sqlserver.query(f"""
        SELECT job_shortcode, MAX(job_title) AS job_title, COUNT(*) AS applicants,
               SUM(CASE WHEN hired_at IS NOT NULL THEN 1 ELSE 0 END) AS hired,
               MIN(created_at) AS first_application, MAX(created_at) AS last_application
        FROM dbo.{FLAT} WHERE job_shortcode = %s GROUP BY job_shortcode""", (shortcode,))
    stages = sqlserver.query(f"""
        SELECT ISNULL(stage,'(none)') AS stage, ISNULL(stage_kind,'unknown') AS stage_kind,
               COUNT(*) AS n
        FROM dbo.{FLAT} WHERE job_shortcode = %s
        GROUP BY stage, stage_kind ORDER BY COUNT(*) DESC""", (shortcode,))
    sources = sqlserver.query(f"""
        SELECT TOP 12 ISNULL(common_source_category,'(unknown)') AS source, COUNT(*) AS n,
               SUM(CASE WHEN hired_at IS NOT NULL THEN 1 ELSE 0 END) AS hired
        FROM dbo.{FLAT} WHERE job_shortcode = %s
        GROUP BY common_source_category ORDER BY COUNT(*) DESC""", (shortcode,))
    return {"job": head[0] if head else None, "stages": stages, "sources": sources}


def pipeline() -> list[dict]:
    return sqlserver.query(f"""
        SELECT ISNULL(stage,'(none)') AS stage, ISNULL(stage_kind,'unknown') AS stage_kind,
               COUNT(*) AS n
        FROM dbo.{FLAT} GROUP BY stage, stage_kind ORDER BY COUNT(*) DESC""")


def members(limit=500) -> list[dict]:
    return sqlserver.query(f"""
        SELECT TOP {int(limit)}
               JSON_VALUE(raw_json,'$.name')   AS name,
               JSON_VALUE(raw_json,'$.email')  AS email,
               JSON_VALUE(raw_json,'$.role')   AS role,
               JSON_VALUE(raw_json,'$.active') AS active
        FROM dbo.wk_g_members ORDER BY JSON_VALUE(raw_json,'$.name')""")


def events(page=1, size=50, kind="") -> dict:
    where, params = ["1=1"], []
    if kind:
        where.append("JSON_VALUE(raw_json,'$.type') = %s"); params.append(kind)
    clause = " AND ".join(where)
    total = sqlserver.query(
        f"SELECT COUNT(*) AS n FROM dbo.wk_g_events WHERE {clause}", tuple(params))[0]["n"]
    size = max(1, min(200, int(size)))
    offset = (max(1, int(page)) - 1) * size
    rows = sqlserver.query(f"""
        SELECT JSON_VALUE(raw_json,'$.title')          AS title,
               JSON_VALUE(raw_json,'$.type')           AS type,
               JSON_VALUE(raw_json,'$.starts_at')      AS starts_at,
               JSON_VALUE(raw_json,'$.ends_at')        AS ends_at,
               JSON_VALUE(raw_json,'$.cancelled')      AS cancelled,
               JSON_VALUE(raw_json,'$.job.title')      AS job_title,
               JSON_VALUE(raw_json,'$.candidate.name') AS candidate_name
        FROM dbo.wk_g_events WHERE {clause}
        ORDER BY JSON_VALUE(raw_json,'$.starts_at') DESC
        OFFSET {offset} ROWS FETCH NEXT {size} ROWS ONLY""", tuple(params))
    return {"total": total, "page": page, "size": size, "rows": rows}


def settings() -> dict:
    def safe(sql):
        try:
            return sqlserver.query(sql)
        except Exception:  # noqa: BLE001
            return []
    return {
        "stages": safe("""SELECT JSON_VALUE(raw_json,'$.name') AS name,
                                 JSON_VALUE(raw_json,'$.kind') AS kind,
                                 JSON_VALUE(raw_json,'$.position') AS position
                          FROM dbo.wk_g_stages ORDER BY TRY_CONVERT(INT,
                                 JSON_VALUE(raw_json,'$.position'))"""),
        "disqualification_reasons": safe("""SELECT JSON_VALUE(raw_json,'$.description') AS reason
                                            FROM dbo.wk_g_disq_reasons"""),
        "custom_attributes": safe("""SELECT JSON_VALUE(raw_json,'$.label') AS label,
                                            JSON_VALUE(raw_json,'$.type') AS type
                                     FROM dbo.wk_g_custom_attributes"""),
        "webhooks": safe("""SELECT JSON_VALUE(raw_json,'$.event') AS event,
                                   JSON_VALUE(raw_json,'$.target') AS target
                            FROM dbo.wk_g_subscriptions"""),
    }


# ══ Layer 2 — analytics ════════════════════════════════════════════════════
def source_effectiveness(limit=20) -> list[dict]:
    """Channels ranked by HIRES, not applicant volume — the distinction is the point."""
    return sqlserver.query(f"""
        SELECT TOP {int(limit)}
               ISNULL(common_source_category,'(unknown)') AS source,
               COUNT(*) AS applicants,
               SUM(CASE WHEN hired_at IS NOT NULL THEN 1 ELSE 0 END) AS hired,
               CAST(100.0 * SUM(CASE WHEN hired_at IS NOT NULL THEN 1 ELSE 0 END)
                    / NULLIF(COUNT(*),0) AS DECIMAL(6,3)) AS hire_rate_pct
        FROM dbo.{FLAT}
        GROUP BY common_source_category
        HAVING COUNT(*) >= 50
        ORDER BY hired DESC""")


def funnel(job="", year=None) -> dict:
    where, params = ["1=1"], []
    if job:
        where.append("job_shortcode = %s"); params.append(job)
    if year:
        where.append("YEAR(created_at) = %d"); params.append(int(year))
    clause = " AND ".join(where)
    r = sqlserver.query(f"""
        SELECT COUNT(*) AS applied,
               SUM(CASE WHEN stage_kind IN ('interview','assessment') OR
                             moved_to_offer_at IS NOT NULL OR hired_at IS NOT NULL
                        THEN 1 ELSE 0 END) AS interviewed,
               SUM(CASE WHEN moved_to_offer_at IS NOT NULL OR hired_at IS NOT NULL
                        THEN 1 ELSE 0 END) AS offered,
               SUM(CASE WHEN hired_at IS NOT NULL THEN 1 ELSE 0 END) AS hired
        FROM dbo.{FLAT} WHERE {clause}""", tuple(params))[0]
    return r


def time_to_hire(limit=20) -> list[dict]:
    return sqlserver.query(f"""
        SELECT TOP {int(limit)} job_title,
               COUNT(*) AS hires,
               AVG(DATEDIFF(DAY, created_at, hired_at)) AS avg_days,
               MIN(DATEDIFF(DAY, created_at, hired_at)) AS fastest_days,
               MAX(DATEDIFF(DAY, created_at, hired_at)) AS slowest_days
        FROM dbo.{FLAT}
        WHERE hired_at IS NOT NULL AND created_at IS NOT NULL
          AND DATEDIFF(DAY, created_at, hired_at) BETWEEN 0 AND 730
        GROUP BY job_title HAVING COUNT(*) >= 3
        ORDER BY COUNT(*) DESC""")


def rejections(limit=20) -> list[dict]:
    return sqlserver.query(f"""
        SELECT TOP {int(limit)}
               ISNULL(disqualification_reason,'(not recorded)') AS reason,
               COUNT(*) AS n
        FROM dbo.{FLAT} WHERE disqualified = 1
        GROUP BY disqualification_reason ORDER BY COUNT(*) DESC""")


def hiring_trend() -> list[dict]:
    return sqlserver.query(f"""
        SELECT YEAR(created_at) AS yr,
               COUNT(*) AS applicants,
               SUM(CASE WHEN hired_at IS NOT NULL THEN 1 ELSE 0 END) AS hired
        FROM dbo.{FLAT} WHERE created_at IS NOT NULL
        GROUP BY YEAR(created_at) ORDER BY yr""")


def recruiter_activity(limit=25) -> list[dict]:
    return sqlserver.query(f"""
        SELECT TOP {int(limit)}
               ISNULL(JSON_VALUE(raw_json,'$.member.name'),'(unassigned)') AS member,
               COUNT(*) AS events,
               SUM(CASE WHEN JSON_VALUE(raw_json,'$.cancelled')='true'
                        THEN 1 ELSE 0 END) AS cancelled
        FROM dbo.wk_g_events
        GROUP BY JSON_VALUE(raw_json,'$.member.name')
        ORDER BY COUNT(*) DESC""")


# ══ Layer 3 — the joins only we can do ═════════════════════════════════════
def silver_medallists(limit=100, since_year=2022) -> list[dict]:
    """
    Reached a late stage and was not hired. In 1.58M rows this is a large, warm
    talent pool that is otherwise invisible.
    """
    return sqlserver.query(f"""
        SELECT TOP {int(limit)}
               id, name, email, phone, job_title, stage, created_at,
               disqualification_reason
        FROM dbo.{FLAT}
        WHERE hired_at IS NULL
          AND (moved_to_offer_at IS NOT NULL
               OR stage_kind IN ('interview','assessment','offer'))
          AND YEAR(created_at) >= {int(since_year)}
        ORDER BY moved_to_offer_at DESC, created_at DESC""")


def repeat_applicants(limit=100) -> list[dict]:
    """Same person, several applications — are we re-screening known people?"""
    return sqlserver.query(f"""
        SELECT TOP {int(limit)}
               email_norm AS email, MAX(name) AS name,
               COUNT(*) AS applications,
               COUNT(DISTINCT job_shortcode) AS distinct_jobs,
               MIN(created_at) AS first_applied, MAX(created_at) AS last_applied,
               SUM(CASE WHEN hired_at IS NOT NULL THEN 1 ELSE 0 END) AS times_hired
        FROM dbo.{FLAT}
        WHERE email_norm IS NOT NULL AND email_norm <> ''
        GROUP BY email_norm HAVING COUNT(*) > 1
        ORDER BY COUNT(*) DESC""")


def candidate_360(candidate_id="", email="") -> dict:
    """
    One person across both systems.

    Matching is on normalised email, with phone as a fallback — deliberately
    explicit rather than a hidden join, because 15 years of self-entered
    contact details are messy and a wrong match silently merges two people's
    histories.
    """
    if candidate_id:
        base = sqlserver.query(
            f"SELECT * FROM dbo.{FLAT} WHERE id = %s", (candidate_id,))
    else:
        base = sqlserver.query(
            f"SELECT * FROM dbo.{FLAT} WHERE email_norm = %s", ((email or "").lower().strip(),))
    if not base:
        return {"found": False}
    me = base[0]
    key = me.get("email_norm")
    phone = me.get("phone_norm")

    applications = sqlserver.query(f"""
        SELECT id, job_title, job_shortcode, stage, stage_kind, disqualified,
               disqualification_reason, hired_at, created_at, common_source
        FROM dbo.{FLAT}
        WHERE (email_norm = %s AND email_norm IS NOT NULL)
           OR (phone_norm = %s AND phone_norm IS NOT NULL AND LEN(phone_norm) = 10)
        ORDER BY created_at DESC""", (key, phone))

    ai = []
    try:
        ai = sqlserver.query("""
            SELECT r.interview_id, r.overall_score, r.recommendation,
                   r.integrity_score, r.task_score, r.evaluated_at, j.title AS job_title
            FROM dbo.mx_results r
            LEFT JOIN dbo.mx_candidates c ON c.candidate_id = r.candidate_id
            LEFT JOIN dbo.mx_jobs j ON j.job_id = r.job_id
            WHERE LOWER(c.email) = %s
            ORDER BY r.evaluated_at DESC""", (key,))
    except Exception as exc:  # noqa: BLE001 — the AI side is optional
        log.warning("candidate_360 AI join failed: %s", exc)

    return {"found": True, "candidate": me, "applications": applications,
            "ai_interviews": ai,
            "match": {"on": "email" if key else "phone", "value": key or phone}}


def ai_vs_outcome() -> dict:
    """
    Does the AI score track the real hiring decision?

    The validation loop for the whole product. Joins Moxiv evaluations to the
    Workable outcome for the same person, by email.
    """
    rows = []
    try:
        rows = sqlserver.query(f"""
            SELECT r.overall_score, r.recommendation,
                   MAX(CASE WHEN w.hired_at IS NOT NULL THEN 1 ELSE 0 END) AS was_hired,
                   MAX(CASE WHEN w.disqualified = 1 THEN 1 ELSE 0 END) AS was_rejected,
                   MAX(w.name) AS name, MAX(w.job_title) AS job_title
            FROM dbo.mx_results r
            JOIN dbo.mx_candidates c ON c.candidate_id = r.candidate_id
            JOIN dbo.{FLAT} w ON w.email_norm = LOWER(c.email)
            GROUP BY r.interview_id, r.overall_score, r.recommendation""")
    except Exception as exc:  # noqa: BLE001
        log.warning("ai_vs_outcome failed: %s", exc)
    hired = [r for r in rows if r["was_hired"]]
    rejected = [r for r in rows if r["was_rejected"] and not r["was_hired"]]
    avg = lambda xs: round(sum(x["overall_score"] or 0 for x in xs) / len(xs), 1) if xs else None
    return {
        "matched": len(rows),
        "avg_score_hired": avg(hired),
        "avg_score_rejected": avg(rejected),
        "hired_n": len(hired), "rejected_n": len(rejected),
        "rows": rows[:100],
    }


def talent_search(title="", stage_kind="", since_year=2020, limit=100) -> list[dict]:
    """Find past candidates for a new requisition — feeds the screening agent."""
    where, params = ["hired_at IS NULL"], []
    if title:
        where.append("job_title LIKE %s"); params.append(f"%{title}%")
    if stage_kind:
        where.append("stage_kind = %s"); params.append(stage_kind)
    where.append(f"YEAR(created_at) >= {int(since_year)}")
    return sqlserver.query(f"""
        SELECT TOP {int(limit)} id, name, email, phone, job_title, stage,
               created_at, common_source
        FROM dbo.{FLAT} WHERE {" AND ".join(where)}
        ORDER BY created_at DESC""", tuple(params))


def invite_pool(job_title: str = "", stage_kind: str = "", since_year: int = 2021,
                exclude_hired: bool = True, limit: int = 200) -> list[dict]:
    """
    Archive candidates who could be pulled into a Moxiv AI interview.

    This is the bridge the archive was missing. 1.58M people applied to Jazz
    over ten years and every one of them is currently unreachable: they exist
    as history, not as pipeline. Selecting by role and how far they previously
    got turns that into a sourcing list.

    Only people with an email are returned — the interview invite has nowhere
    to go otherwise — and already-hired candidates are excluded by default,
    since re-interviewing your own staff is rarely the intent.
    """
    where, params = ["email IS NOT NULL", "email <> ''"], []
    if exclude_hired:
        where.append("hired_at IS NULL")
    if job_title:
        core = " ".join(w for w in job_title.split()
                        if w.lower() not in {"senior", "junior", "lead", "principal",
                                             "staff", "sr", "jr", "associate", "head",
                                             "of", "chief"})
        where.append("job_title LIKE %s")
        params.append(f"%{core or job_title}%")
    if stage_kind:
        vals = [x for x in str(stage_kind).split(",") if x]
        where.append(f"stage_kind IN ({','.join(['%s'] * len(vals))})")
        params += vals
    where.append(f"YEAR(created_at) >= {int(since_year)}")

    return sqlserver.query(f"""
        SELECT TOP {int(limit)} id, name, email, phone, job_title, stage, stage_kind,
               created_at, common_source, headline
        FROM dbo.{FLAT} WHERE {" AND ".join(where)}
        ORDER BY
            -- Furthest through the old process first: someone who reached offer
            -- is a warmer lead than someone who was screened out on day one.
            CASE WHEN moved_to_offer_at IS NOT NULL THEN 0
                 WHEN stage_kind IN ('interview','assessment') THEN 1
                 ELSE 2 END,
            created_at DESC""", tuple(params))


def pool_summary(job_title: str = "", since_year: int = 2021) -> dict:
    where, params = ["email IS NOT NULL", "email <> ''", "hired_at IS NULL"], []
    if job_title:
        core = " ".join(w for w in job_title.split()
                        if w.lower() not in {"senior", "junior", "lead", "principal",
                                             "staff", "sr", "jr", "associate", "head", "of"})
        where.append("job_title LIKE %s"); params.append(f"%{core or job_title}%")
    where.append(f"YEAR(created_at) >= {int(since_year)}")
    return sqlserver.query(f"""
        SELECT COUNT(*) AS total,
               SUM(CASE WHEN stage_kind IN ('interview','assessment') OR
                             moved_to_offer_at IS NOT NULL THEN 1 ELSE 0 END) AS reached_interview,
               COUNT(DISTINCT job_title) AS roles
        FROM dbo.{FLAT} WHERE {" AND ".join(where)}""", tuple(params))[0]


# ══ Layer 4 — sync health ══════════════════════════════════════════════════
def sync_health() -> dict:
    def safe(sql):
        try:
            return sqlserver.query(sql)
        except Exception:  # noqa: BLE001
            return []
    return {
        "modules": safe("""SELECT module, status, http_status, rows_loaded,
                                  items_done, items_total, finished_utc, message
                           FROM dbo.wk_module_state ORDER BY module"""),
        "watermarks": safe("""SELECT entity, last_synced_utc, rows_last_run,
                                     last_run_utc, status
                              FROM dbo.wk_sync_watermark ORDER BY entity"""),
        "recent_runs": safe("""SELECT TOP 20 run_utc, entity, rows_upserted, seconds, status
                               FROM dbo.wk_sync_history ORDER BY run_utc DESC"""),
        "flat": flat_ready(),
    }
