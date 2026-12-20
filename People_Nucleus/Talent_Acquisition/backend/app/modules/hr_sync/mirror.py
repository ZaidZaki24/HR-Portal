"""
The copied HR tables inside the Nucleus database.

Every source table gets its own Nucleus table, named

    hrsrc_<database>__<schema>__<table>       e.g. hrsrc_ihrms__dbo__empbase

holding one row per source row:

    row_key     the source row's primary key (or a hash of the row when it has none)
    data        the row as JSON, column names exactly as in the source
    row_hash    fingerprint of `data`, so unchanged rows are not rewritten
    first_seen  when Nucleus first copied it
    last_seen   the sync run that last wrote it (new or changed)
    removed_at  set when a later full run no longer finds it (kept, not deleted)

Works on Postgres (live) and SQLite (tests / local), through the same pools the
rest of Nucleus uses.
"""
import hashlib
import json
import re
from datetime import date, datetime, time
from decimal import Decimal
from uuid import UUID

from app.db.raw import cursor as _cursor, pg as _pg, ph as _ph


PREFIX = "hrsrc_"


def table_name(database: str, schema: str, name: str) -> str:
    """Stable, safe Nucleus table name for a source table (max 63 chars in Postgres)."""
    def part(s):
        return re.sub(r"[^a-z0-9]+", "_", str(s).lower()).strip("_") or "x"
    base = PREFIX + "__".join(part(p) for p in (database, schema, name))
    if len(base) > 60:
        base = base[:51] + "_" + hashlib.sha1(base.encode()).hexdigest()[:8]
    return base


# ── values ──────────────────────────────────────────────────────────────────
def clean(v):
    """A source value as plain JSON."""
    if v is None or isinstance(v, (bool, int, float)):
        return v
    if isinstance(v, str):
        return v.replace("\x00", "").rstrip()      # CHAR(n) columns arrive space-padded
    if isinstance(v, (datetime, date, time)):
        return v.isoformat()
    if isinstance(v, Decimal):
        if v == v.to_integral_value() and abs(v) < 2 ** 53:
            return int(v)
        return float(v) if abs(v) < 1e15 else str(v)
    if isinstance(v, UUID):
        return str(v)
    if isinstance(v, (bytes, bytearray, memoryview)):
        return None
    return str(v)


def encode(data: dict) -> tuple[str, str]:
    """(the row as JSON text, its fingerprint). Encoded once and reused for the write."""
    raw = json.dumps(data, sort_keys=True, ensure_ascii=False, default=str)
    return raw, hashlib.sha1(raw.encode("utf-8")).hexdigest()


def fingerprint(data: dict) -> str:
    return encode(data)[1]


def row_key(data: dict, key_cols: list[str], digest: str) -> str:
    if key_cols:
        return "|".join("" if data.get(c) is None else str(data.get(c)) for c in key_cols)
    return digest


# ── backend ─────────────────────────────────────────────────────────────────
def _chunks(keys: list[str]):
    """Postgres takes the whole list as one array; SQLite caps bound variables."""
    size = len(keys) if _pg() else 500
    for i in range(0, len(keys), size or 1):
        yield keys[i:i + size]


def _in(keys: list[str]) -> tuple[str, list]:
    """A 'row_key IN (...)' clause for this backend."""
    if _pg():
        return "row_key = ANY(%s)", [list(keys)]
    return "row_key IN (" + ",".join("?" * len(keys)) + ")", list(keys)


_ready: set[str] = set()


def ensure(table: str):
    if table in _ready:
        return
    data_type = "jsonb" if _pg() else "TEXT"
    with _cursor() as cur:
        cur.execute(
            f'CREATE TABLE IF NOT EXISTS "{table}" ('
            "row_key TEXT PRIMARY KEY, "
            f"data {data_type} NOT NULL, "
            "row_hash TEXT NOT NULL, "
            "first_seen TEXT NOT NULL, "
            "last_seen TEXT NOT NULL, "
            "removed_at TEXT)")
    _ready.add(table)


def upsert(table: str, rows: list[tuple[str, "dict | str", str]], run_id: str) -> dict:
    """Write one batch of (row_key, data or its JSON text, row_hash). Only new and
    changed rows are written: an unchanged row costs one read, never a write, so
    a daily run over millions of rows doesn't churn the database. Returns {added, changed}."""
    if not rows:
        return {"added": 0, "changed": 0}
    latest = {}
    for k, data, h in rows:            # duplicate keys in a batch: the last one wins
        latest[k] = (data, h)
    keys = list(latest)
    known = {}
    with _cursor() as cur:
        for part in _chunks(keys):
            where, params = _in(part)
            cur.execute(f'SELECT row_key, row_hash, removed_at FROM "{table}" WHERE {where}', params)
            for k, h, removed in cur.fetchall():
                known[k] = (h, removed)

        write, added, changed = [], 0, 0
        for k, (data, h) in latest.items():
            if k not in known:
                added += 1
                write.append(k)
            elif known[k][0] != h or known[k][1] is not None:     # changed, or back after removal
                changed += 1
                write.append(k)

        p = _ph()
        cast = "::jsonb" if _pg() else ""
        if write:
            params = []
            for k in write:
                d, h = latest[k]
                text = d if isinstance(d, str) else json.dumps(d, ensure_ascii=False, default=str)
                params.append((k, text, h, run_id, run_id))
            cur.executemany(
                f'INSERT INTO "{table}" (row_key, data, row_hash, first_seen, last_seen, removed_at) '
                f"VALUES ({p}, {p}{cast}, {p}, {p}, {p}, NULL) "
                "ON CONFLICT (row_key) DO UPDATE SET data = excluded.data, "
                "row_hash = excluded.row_hash, last_seen = excluded.last_seen, removed_at = NULL",
                params)
    return {"added": added, "changed": changed}


# ── rows gone from the source ───────────────────────────────────────────────
# Only needed when a table holds more active rows than the source just returned.
# The keys the source still has are listed in an UNLOGGED scratch table (no
# write-ahead log, not replicated), then every active row not listed is marked
# removed, and the list is cleared.
SEEN = "hrsync_seen"


def _ensure_seen():
    if SEEN in _ready:
        return
    unlogged = "UNLOGGED " if _pg() else ""
    with _cursor() as cur:
        cur.execute(f'CREATE {unlogged}TABLE IF NOT EXISTS "{SEEN}" ('
                    "tbl TEXT NOT NULL, row_key TEXT NOT NULL, PRIMARY KEY (tbl, row_key))")
    _ready.add(SEEN)


def sweep_begin(table: str):
    _ensure_seen()
    p = _ph()
    with _cursor() as cur:
        cur.execute(f'DELETE FROM "{SEEN}" WHERE tbl = {p}', (table,))


def sweep_add(table: str, keys: list[str]):
    if not keys:
        return
    p = _ph()
    with _cursor() as cur:
        cur.executemany(f'INSERT INTO "{SEEN}" (tbl, row_key) VALUES ({p}, {p}) ON CONFLICT DO NOTHING',
                        [(table, k) for k in keys])


def sweep_finish(table: str, when: str) -> int:
    """Mark active rows the source no longer has as removed (never deleted)."""
    p = _ph()
    with _cursor() as cur:
        cur.execute(f'UPDATE "{table}" SET removed_at = {p} WHERE removed_at IS NULL AND NOT EXISTS '
                    f'(SELECT 1 FROM "{SEEN}" s WHERE s.tbl = {p} AND s.row_key = "{table}".row_key)',
                    (when, table))
        gone = max(cur.rowcount or 0, 0)
        cur.execute(f'DELETE FROM "{SEEN}" WHERE tbl = {p}', (table,))
    return gone


def count(table: str) -> int:
    """Rows currently in the source (not removed)."""
    try:
        with _cursor() as cur:
            cur.execute(f'SELECT COUNT(*) FROM "{table}" WHERE removed_at IS NULL')
            return int(cur.fetchone()[0])
    except Exception:  # noqa: BLE001 - table not created yet
        return 0


def rows(table: str, include_removed: bool = False):
    """Yield (data, removed) for every copied row."""
    ensure(table)
    where = "" if include_removed else " WHERE removed_at IS NULL"
    with _cursor() as cur:            # read everything, then let go of the connection / lock
        cur.execute(f'SELECT data, removed_at FROM "{table}"{where}')
        fetched = cur.fetchall()
    for data, removed in fetched:
        if isinstance(data, (str, bytes)):
            data = json.loads(data)
        yield data, removed is not None


def sample(table: str) -> dict | None:
    """One row's data, to detect which columns the copy has without reading it
    all. None when the copy is empty or not created yet."""
    try:
        ensure(table)
        with _cursor() as cur:
            cur.execute(f'SELECT data FROM "{table}" LIMIT 1')
            row = cur.fetchone()
    except Exception:  # noqa: BLE001 — table not created until the first sync
        return None
    if not row:
        return None
    data = row[0]
    if isinstance(data, (str, bytes)):
        data = json.loads(data)
    return data


def rows_where(table: str, column: str, value: str, include_removed: bool = False):
    """Yield (data, removed) for rows whose JSON `column` equals `value`,
    matched trimmed and case-insensitively. A targeted lookup so a caller after
    one person doesn't scan the whole copy. `column` is a source column name
    from the copy's own schema, never user input."""
    ensure(table)
    p = _ph()
    want = str(value or "").strip().lower()
    if _pg():
        cond = f"LOWER(TRIM(data ->> {p})) = {p}"
        params: list = [column, want]
    else:
        key = str(column).replace('"', '""')
        cond = f"LOWER(TRIM(json_extract(data, '$.\"{key}\"'))) = {p}"
        params = [want]
    if not include_removed:
        cond += " AND removed_at IS NULL"
    with _cursor() as cur:
        cur.execute(f'SELECT data, removed_at FROM "{table}" WHERE {cond}', params)
        fetched = cur.fetchall()
    for data, removed in fetched:
        if isinstance(data, (str, bytes)):
            data = json.loads(data)
        yield data, removed is not None
