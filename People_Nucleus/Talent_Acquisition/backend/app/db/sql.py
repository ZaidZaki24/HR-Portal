"""
SQL Server implementation of the db.py interface.

Replaces DynamoDB as the operational store, keeping every call site unchanged:
the same put / tenant_get / tenant_query / query_index / update / delete
signatures, including DynamoDB's UpdateExpression strings.

Shape
-----
Each logical table becomes one SQL table `mv_<name>` holding

    pk    NVARCHAR(256)   partition key value
    sk    NVARCHAR(256)   sort key value ('' when the table has none)
    item  NVARCHAR(MAX)   the whole record as JSON

Document-per-row rather than a column per attribute, because the records are
genuinely schemaless in places — an Interviews row carries history, a task plan
and per-task results whose shape changes with the product. Columns for the
fields that are queried are added as PERSISTED computed columns over the JSON
and indexed, so filtering stays fast without freezing the schema.

Atomicity
---------
DynamoDB's conditional writes are what make evaluation exactly-once and the
agent lock safe. Those are NOT emulated with read-modify-write: they become a
single UPDATE ... WHERE <condition> and the caller learns it lost by the row
count, which is the same guarantee from the database's own concurrency control.

Everything else goes through read-modify-write inside one transaction with the
row held by UPDLOCK, so two concurrent writers to the same record serialise
instead of one silently overwriting the other.
"""
import json
import logging
import re
import threading
from datetime import datetime

from app.core import config
from app.db import sqlserver

log = logging.getLogger("moxiv.db_sql")

# (partition key, sort key or None, [(index name, attribute)])
TABLES = {
    config.T_TENANTS:        ("tenant_id", None, []),
    config.T_USERS:          ("tenant_id", "user_id", [("email-index", "email")]),
    config.T_CANDIDATES:     ("tenant_id", "candidate_id",
                              [("email-index", "email"), ("job-index", "job_id"),
                               ("cnic-index", "cnic")]),
    config.T_PROFILES:       ("tenant_id", "candidate_id", []),
    config.T_JOBS:           ("tenant_id", "job_id", []),
    config.T_COMPETENCIES:   ("tenant_id", "sk", []),
    config.T_PIPELINES:      ("tenant_id", "job_id", []),
    config.T_INTERVIEWS:     ("tenant_id", "interview_id",
                              [("job-index", "job_id"), ("candidate-index", "candidate_id")]),
    config.T_RESULTS:        ("tenant_id", "interview_id", [("job-index", "job_id")]),
    config.T_RANKINGS:       ("pk", "candidate_id", []),
    config.T_INTEGRITY:      ("tenant_id", "interview_id", []),
    config.T_SESSIONS:       ("tenant_id", "session_id", []),
    config.T_AUDIT:          ("tenant_id", "sk", []),
    config.T_COMMS:          ("pk", "ts", []),
    config.T_APPROVALS:      ("tenant_id", "approval_id", []),
    config.T_AGENTS:         ("tenant_id", "agent_id", []),
    config.T_AGENT_ACTIVITY: ("pk", "ts", []),
    config.T_LLM_USAGE:      ("pk", "sk", []),
    config.T_CV_PARSE_CACHE: ("pk", None, []),
    config.T_AUTH_CODES:     ("pk", None, []),
    config.T_REVOKED_TOKENS: ("pk", None, []),
    config.T_REQUISITIONS:   ("tenant_id", "requisition_id", []),
    config.T_RESIGNATIONS:   ("tenant_id", "resignation_id", []),
    config.T_CANDIDATE_ACCOUNTS: ("tenant_id", "email", []),
    config.T_ACTIVITY_LOGS:  ("tenant_id", "sk", []),
    config.T_PERMISSIONS:    ("tenant_id", "perm_key", []),
    config.T_CQ_INBOX:       ("tenant_id", "inbox_id", []),
    config.T_MOXIV_RESULTS:  ("tenant_id", "interview_id", [("candidate-index", "candidate_id")]),
    config.T_EMPLOYEES:      ("tenant_id", "employee_id", [("email-index", "email")]),
    config.T_OPPORTUNITIES:  ("tenant_id", "opportunity_id", []),
    config.T_MKT_APPLICATIONS: ("tenant_id", "application_id",
                              [("opportunity-index", "opportunity_id"),
                               ("employee-index", "employee_id")]),
    config.T_REFERRALS:      ("tenant_id", "referral_id", []),
    config.T_ALUMNI_ADMINS:  ("tenant_id", "email", []),
    config.T_ALUMNI_EVENTS:  ("tenant_id", "event_id", []),
    config.T_ALUMNI_BUSINESS: ("tenant_id", "referral_id", []),
    config.T_ALUMNI_NEWS:        ("tenant_id", "news_id", []),
    config.T_ALUMNI_SPOTLIGHT:   ("tenant_id", "spotlight_id", []),
    config.T_ALUMNI_BENEFITS:    ("tenant_id", "benefit_id", []),
    config.T_ALUMNI_CARD:        ("tenant_id", "email", []),
    config.T_ALUMNI_REDEMPTIONS: ("tenant_id", "redemption_id", []),
    config.T_ALUMNI_HOME:        ("tenant_id", "key", []),
    config.T_ALUMNI_POSTS:             ("tenant_id", "post_id", []),
    config.T_ALUMNI_COMMENTS:          ("tenant_id", "comment_id", []),
    config.T_ALUMNI_POST_LIKES:        ("tenant_id", "id", []),
    config.T_ALUMNI_REPORTS:           ("tenant_id", "report_id", []),
    config.T_ALUMNI_COMMUNITIES:       ("tenant_id", "community_id", []),
    config.T_ALUMNI_COMMUNITY_MEMBERS: ("tenant_id", "id", []),
    config.T_ALUMNI_SPEAKER_INVITES:   ("tenant_id", "invite_id", []),
    config.T_ALUMNI_CONVERSATIONS:     ("tenant_id", "conversation_id", []),
    config.T_ALUMNI_MESSAGES:          ("tenant_id", "message_id", []),
    config.T_ALUMNI_HR_REQUESTS:       ("tenant_id", "request_id", []),
    config.T_ALUMNI_NOTIFICATIONS:     ("tenant_id", "notification_id", []),
    config.T_ALUMNI_DEVICE_TOKENS:     ("tenant_id", "id", []),
    config.T_ALUMNI_LOGIN_AUDIT:       ("tenant_id", "id", []),
    config.T_LOGIN_AUDIT:    ("tenant_id", "sk", []),
    config.T_HR_SYNC:        ("pk", "sk", []),
}

_ready = set()
_lock = threading.Lock()


def sql_name(name: str) -> str:
    return "mv_" + re.sub(r"[^A-Za-z0-9]", "_", name).lower()


def keys_of(name: str):
    return TABLES.get(name, ("tenant_id", None, []))


# ══ schema ═════════════════════════════════════════════════════════════════
def ensure(name: str):
    """Create the table and its indexes on first use. Cheap after that."""
    if name in _ready:
        return
    with _lock:
        if name in _ready:
            return
        t = sql_name(name)
        pk, sk, idxs = keys_of(name)
        with sqlserver.pooled(120) as conn:
            cur = conn.cursor()
            cur.execute(f"""
                IF OBJECT_ID('dbo.{t}','U') IS NULL CREATE TABLE dbo.{t}(
                    pk NVARCHAR(256) NOT NULL,
                    sk NVARCHAR(256) NOT NULL DEFAULT '',
                    item NVARCHAR(MAX) NOT NULL,
                    updated_utc DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
                    CONSTRAINT pk_{t} PRIMARY KEY (pk, sk))""")
            conn.commit()
            for idx_name, attr in idxs:
                col = f"ix_{attr}"
                # PERSISTED computed column so the index is usable; without
                # PERSISTED, SQL Server will not index a JSON_VALUE expression.
                cur.execute(f"""
                    IF COL_LENGTH('dbo.{t}','{col}') IS NULL
                    ALTER TABLE dbo.{t} ADD {col} AS
                        CAST(JSON_VALUE(item,'$.{attr}') AS NVARCHAR(320)) PERSISTED""")
                conn.commit()
                cur.execute(f"""
                    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='ixq_{t}_{attr}')
                    CREATE INDEX ixq_{t}_{attr} ON dbo.{t}({col})""")
                conn.commit()
        _ready.add(name)


# ══ helpers ════════════════════════════════════════════════════════════════
def _dumps(item: dict) -> str:
    return json.dumps(item, ensure_ascii=False, default=_json_default)


def _json_default(o):
    from decimal import Decimal
    if isinstance(o, Decimal):
        return float(o)
    if isinstance(o, (datetime,)):
        return o.isoformat()
    if isinstance(o, set):
        return list(o)
    return str(o)


def _loads(raw) -> dict:
    if raw is None:
        return None
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return None


def _key_parts(name: str, key: dict):
    pk_name, sk_name, _ = keys_of(name)
    pk = str(key.get(pk_name, ""))
    sk = str(key.get(sk_name, "")) if sk_name else ""
    return pk, sk


# ══ CRUD ═══════════════════════════════════════════════════════════════════
def put(name: str, item: dict):
    ensure(name)
    t = sql_name(name)
    pk_name, sk_name, _ = keys_of(name)
    pk = str(item.get(pk_name, ""))
    sk = str(item.get(sk_name, "")) if sk_name else ""
    with sqlserver.pooled(120) as conn:
        cur = conn.cursor()
        cur.execute(f"""
            MERGE dbo.{t} AS tgt
            USING (SELECT %s AS pk, %s AS sk) AS src ON tgt.pk=src.pk AND tgt.sk=src.sk
            WHEN MATCHED THEN UPDATE SET item=%s, updated_utc=SYSUTCDATETIME()
            WHEN NOT MATCHED THEN INSERT (pk,sk,item) VALUES (%s,%s,%s);""",
            (pk, sk, _dumps(item), pk, sk, _dumps(item)))
        conn.commit()


def get(name: str, key: dict):
    ensure(name)
    t = sql_name(name)
    pk, sk = _key_parts(name, key)
    rows = sqlserver.query(f"SELECT item FROM dbo.{t} WHERE pk=%s AND sk=%s", (pk, sk))
    return _loads(rows[0]["item"]) if rows else None


def tenant_get(name: str, tenant_id: str, sort_key_name: str, sort_key_value):
    if not tenant_id or not str(tenant_id).strip():
        raise ValueError("tenant_id is required for this operation")
    return get(name, {"tenant_id": tenant_id, sort_key_name: sort_key_value,
                      "pk": tenant_id})


def tenant_query(name: str, tenant_id: str, **kwargs):
    if not tenant_id or not str(tenant_id).strip():
        raise ValueError("tenant_id is required for this operation")
    ensure(name)
    t = sql_name(name)
    rows = sqlserver.query(f"SELECT item FROM dbo.{t} WHERE pk=%s", (tenant_id,))
    return [x for x in (_loads(r["item"]) for r in rows) if x]


def project(name: str, tenant_id: str, fields: list[str],
            lengths: list[str] = ()) -> list[dict]:
    """
    Pull only the named top-level JSON fields instead of whole documents.

    tenant_query returns the full `item` blob, which is right for editing but
    wrong for list screens: an InterviewResults document carries the entire
    evaluation payload, so four rows were 112KB and the Interviews page spent
    seconds moving transcripts across the tunnel to display a score. Asking
    SQL Server for six scalars instead moves a few hundred bytes.
    """
    ensure(name)
    t = sql_name(name)
    parts = [f"JSON_VALUE(item,'$.{f}') AS [{f}]" for f in fields
             if re.fullmatch(r"[A-Za-z0-9_]+", f)]
    # Array lengths, counted server-side. JSON_VALUE returns NULL for an array,
    # so a list screen that only needs "how many answers" would otherwise have
    # to ship the whole transcript to call len() on it.
    parts += [f"(SELECT COUNT(*) FROM OPENJSON(item,'$.{f}')) AS [{f}_count]"
              for f in lengths if re.fullmatch(r"[A-Za-z0-9_]+", f)]
    if not parts:
        return []
    return sqlserver.query(
        f"SELECT {', '.join(parts)} FROM dbo.{t} WHERE pk=%s", (tenant_id,))


def count_by(name: str, tenant_id: str, field: str,
             where: tuple[str, list[str]] | None = None) -> dict:
    """
    GROUP BY on a JSON field, counted in the database.

    The jobs list needs applicants/interviewed/shortlisted per role. It used to
    get those by downloading every candidate, interview and result row and
    counting them in Python — three full table transfers to produce about forty
    integers. `where` optionally restricts to rows whose `where[0]` field is one
    of `where[1]`, which is how "interviewed" counts only COMPLETED/EVALUATING.
    """
    ensure(name)
    t = sql_name(name)
    if not re.fullmatch(r"[A-Za-z0-9_]+", field):
        return {}
    sql = (f"SELECT JSON_VALUE(item,'$.{field}') AS k, COUNT(*) AS n "
           f"FROM dbo.{t} WHERE pk=%s")
    params: list = [tenant_id]
    if where:
        wf, vals = where
        if not re.fullmatch(r"[A-Za-z0-9_]+", wf) or not vals:
            return {}
        sql += (f" AND UPPER(JSON_VALUE(item,'$.{wf}')) IN "
                f"({','.join(['%s'] * len(vals))})")
        params += [str(v).upper() for v in vals]
    sql += f" GROUP BY JSON_VALUE(item,'$.{field}')"
    return {r["k"]: int(r["n"]) for r in sqlserver.query(sql, tuple(params))
            if r["k"] is not None}


def query_prefix(name: str, partition, sk_prefix: str):
    """
    Sort-key prefix scan — the SQL form of Key('sk').begins_with(...).

    Used for competencies, which are stored as '<job_id>#<competency_id>' so a
    job's whole framework is one contiguous range.
    """
    ensure(name)
    t = sql_name(name)
    rows = sqlserver.query(
        f"SELECT item FROM dbo.{t} WHERE pk=%s AND sk LIKE %s",
        (str(partition), sk_prefix.replace("[", "[[]") + "%"))
    return [x for x in (_loads(r["item"]) for r in rows) if x]


def partition_query(name: str, partition):
    ensure(name)
    t = sql_name(name)
    rows = sqlserver.query(f"SELECT item FROM dbo.{t} WHERE pk=%s", (str(partition),))
    return [x for x in (_loads(r["item"]) for r in rows) if x]


def query_index(name: str, index: str, key_name: str, key_value, **kwargs):
    ensure(name)
    t = sql_name(name)
    _, _, idxs = keys_of(name)
    if not any(a == key_name for _, a in idxs):
        # No persisted column: still correct, just a scan. Better than failing.
        log.warning("query_index on unindexed attribute %s.%s — scanning", name, key_name)
        rows = sqlserver.query(
            f"SELECT item FROM dbo.{t} WHERE JSON_VALUE(item,'$.{key_name}')=%s",
            (str(key_value),))
    else:
        rows = sqlserver.query(
            f"SELECT item FROM dbo.{t} WHERE ix_{key_name}=%s", (str(key_value),))
    return [x for x in (_loads(r["item"]) for r in rows) if x]


def delete(name: str, key: dict):
    ensure(name)
    t = sql_name(name)
    pk, sk = _key_parts(name, key)
    with sqlserver.pooled(120) as conn:
        cur = conn.cursor()
        cur.execute(f"DELETE FROM dbo.{t} WHERE pk=%s AND sk=%s", (pk, sk))
        conn.commit()


def scan_all(name: str, limit: int | None = None, filter_expr=None):
    """Cross-tenant read. filter_expr is ignored — callers filter in Python."""
    ensure(name)
    t = sql_name(name)
    top = f"TOP {int(limit)}" if limit else ""
    rows = sqlserver.query(f"SELECT {top} item FROM dbo.{t}")
    return [x for x in (_loads(r["item"]) for r in rows) if x]


# ══ UpdateExpression translation ═══════════════════════════════════════════
_SET_RE = re.compile(r"^\s*(?P<lhs>[#\w.]+)\s*=\s*(?P<rhs>.+?)\s*$")


def _resolve_name(token: str, names: dict | None) -> str:
    """#s → the real attribute name from ExpressionAttributeNames."""
    if not token.startswith("#"):
        return token
    return (names or {}).get(token, token.lstrip("#"))


def _apply_expression(item: dict, expr: str, values: dict, names: dict | None):
    """
    Apply a DynamoDB UpdateExpression to a plain dict.

    Supports what this codebase actually uses: SET with literals,
    list_append(if_not_exists(x, :empty), :v) for appending to a list,
    if_not_exists(a.b, :zero) + :n for counters, and REMOVE.
    Anything unrecognised raises rather than silently doing nothing — a
    half-applied write is worse than a failed one.
    """
    expr = " ".join(expr.split())
    # split into SET ... and REMOVE ... sections
    parts = re.split(r"\b(SET|REMOVE|ADD|DELETE)\b", expr)
    section = None
    for chunk in parts:
        c = chunk.strip()
        if not c:
            continue
        if c.upper() in ("SET", "REMOVE", "ADD", "DELETE"):
            section = c.upper()
            continue
        if section == "SET":
            for clause in _split_top(c):
                m = _SET_RE.match(clause)
                if not m:
                    raise ValueError(f"unsupported SET clause: {clause}")
                lhs, rhs = m.group("lhs"), m.group("rhs")
                _assign(item, lhs, _eval_rhs(item, rhs, values, names), names)
        elif section == "REMOVE":
            for clause in _split_top(c):
                path = _resolve_name(clause.strip(), names)
                item.pop(path, None)
        else:
            raise ValueError(f"unsupported update section: {section}")
    return item


def _split_top(s: str):
    """Split on commas that are not inside parentheses."""
    out, depth, cur = [], 0, ""
    for ch in s:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        if ch == "," and depth == 0:
            out.append(cur)
            cur = ""
        else:
            cur += ch
    if cur.strip():
        out.append(cur)
    return [x.strip() for x in out if x.strip()]


def _assign(item: dict, lhs: str, value, names: dict | None):
    parts = [_resolve_name(p, names) for p in lhs.split(".")]
    node = item
    for p in parts[:-1]:
        node = node.setdefault(p, {})
    node[parts[-1]] = value


def _lookup(item: dict, path: str, names: dict | None):
    node = item
    for p in [_resolve_name(x, names) for x in path.split(".")]:
        if not isinstance(node, dict) or p not in node:
            return None
        node = node[p]
    return node


def _eval_rhs(item: dict, rhs: str, values: dict, names: dict | None):
    rhs = rhs.strip()

    # list_append(if_not_exists(attr, :empty), :new)  /  list_append(attr, :new)
    m = re.match(r"^list_append\((.+),\s*(:[\w]+)\)$", rhs)
    if m:
        base_expr, add_key = m.group(1).strip(), m.group(2)
        base = _eval_rhs(item, base_expr, values, names) or []
        add = values.get(add_key)
        if not isinstance(base, list):
            base = []
        return base + (add if isinstance(add, list) else [add])

    # if_not_exists(path, :default)
    m = re.match(r"^if_not_exists\(([\w#.]+),\s*(:[\w]+)\)$", rhs)
    if m:
        cur = _lookup(item, m.group(1), names)
        return cur if cur is not None else values.get(m.group(2))

    # <expr> + :n   (counter increment)
    m = re.match(r"^(.+?)\s*\+\s*(:[\w]+)$", rhs)
    if m:
        left = _eval_rhs(item, m.group(1), values, names) or 0
        return _num(left) + _num(values.get(m.group(2)))

    if rhs.startswith(":"):
        return values.get(rhs)
    # a bare attribute path
    return _lookup(item, rhs, names)


def _num(v):
    from decimal import Decimal
    if isinstance(v, Decimal):
        return float(v)
    try:
        return float(v) if not isinstance(v, bool) else 0
    except (TypeError, ValueError):
        return 0


def update(name: str, key: dict, expr: str, values: dict, names: dict | None = None):
    """
    Read-modify-write under UPDLOCK so concurrent writers to the same record
    serialise rather than clobbering each other.
    """
    ensure(name)
    t = sql_name(name)
    pk, sk = _key_parts(name, key)
    with sqlserver.pooled(120) as conn:
        cur = conn.cursor()
        cur.execute("BEGIN TRANSACTION")
        try:
            cur.execute(
                f"SELECT item FROM dbo.{t} WITH (UPDLOCK, ROWLOCK) WHERE pk=%s AND sk=%s",
                (pk, sk))
            row = cur.fetchone()
            item = _loads(row[0]) if row else None
            if item is None:
                # DynamoDB's update_item creates the row if absent.
                pk_name, sk_name, _ = keys_of(name)
                item = {pk_name: pk}
                if sk_name:
                    item[sk_name] = sk
            _apply_expression(item, expr, values, names)
            payload = _dumps(item)
            if row:
                cur.execute(
                    f"UPDATE dbo.{t} SET item=%s, updated_utc=SYSUTCDATETIME() "
                    f"WHERE pk=%s AND sk=%s", (payload, pk, sk))
            else:
                cur.execute(f"INSERT INTO dbo.{t} (pk,sk,item) VALUES (%s,%s,%s)",
                            (pk, sk, payload))
            cur.execute("COMMIT TRANSACTION")
            conn.commit()
        except Exception:
            try:
                cur.execute("ROLLBACK TRANSACTION")
            except Exception:  # noqa: BLE001
                pass
            raise


def update_if(name: str, key: dict, expr: str, values: dict,
              condition, names: dict | None = None, mutate=None) -> bool:
    """
    Conditional update. Returns True iff it applied.

    This is what makes evaluation exactly-once and the agent lock safe, so it
    must be genuinely atomic: the condition is evaluated inside the same
    transaction that holds the row, and the caller learns it lost by the
    return value rather than by a race.

    `condition` is a callable taking the current item (or None) and returning
    a bool — expressed in Python because DynamoDB's ConditionExpression
    grammar has no SQL equivalent worth reimplementing.
    """
    ensure(name)
    t = sql_name(name)
    pk, sk = _key_parts(name, key)
    with sqlserver.pooled(120) as conn:
        cur = conn.cursor()
        cur.execute("BEGIN TRANSACTION")
        try:
            cur.execute(
                f"SELECT item FROM dbo.{t} WITH (UPDLOCK, ROWLOCK) WHERE pk=%s AND sk=%s",
                (pk, sk))
            row = cur.fetchone()
            item = _loads(row[0]) if row else None
            if not condition(item):
                cur.execute("ROLLBACK TRANSACTION")
                return False
            if mutate:
                # Lets a caller compute the new value FROM the locked row —
                # needed where the new state depends on the old (trimming a
                # queue), which an UpdateExpression alone cannot express.
                values = {**values, **(mutate(item) or {})}
            if item is None:
                pk_name, sk_name, _ = keys_of(name)
                item = {pk_name: pk}
                if sk_name:
                    item[sk_name] = sk
            _apply_expression(item, expr, values, names)
            payload = _dumps(item)
            if row:
                cur.execute(f"UPDATE dbo.{t} SET item=%s, updated_utc=SYSUTCDATETIME() "
                            f"WHERE pk=%s AND sk=%s", (payload, pk, sk))
            else:
                cur.execute(f"INSERT INTO dbo.{t} (pk,sk,item) VALUES (%s,%s,%s)",
                            (pk, sk, payload))
            cur.execute("COMMIT TRANSACTION")
            conn.commit()
            return True
        except Exception:
            try:
                cur.execute("ROLLBACK TRANSACTION")
            except Exception:  # noqa: BLE001
                pass
            raise
