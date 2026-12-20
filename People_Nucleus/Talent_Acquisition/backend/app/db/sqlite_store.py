"""
Local SQLite implementation of the db facade interface — zero AWS, zero VPN.

Same document-per-row shape as the SQL Server backend (pk, sk, item JSON) but in
a local SQLite file, so `DB_BACKEND=local` runs the whole app offline for
development. Query helpers filter in Python, which is fine at local-dev data
volumes. The DynamoDB-UpdateExpression interpreter and the JSON helpers are
reused verbatim from the SQL Server backend (`app.db.sql`) so update semantics —
list_append, if_not_exists, counters, REMOVE — match exactly on all backends.

This exposes the same names the facade dispatches to, so `facade._sql` can point
here with no other change.
"""
import os
import sqlite3
import threading

from app.core import config
# Reuse the pure helpers from the SQL Server backend (no SQL Server needed to
# import them — pymssql is only touched when sqlserver functions are called).
from app.db.sql import (  # noqa: F401
    TABLES, keys_of, sql_name, _dumps, _loads, _key_parts, _apply_expression,
)

_DB_PATH = os.environ.get("SQLITE_PATH") or os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "moxiv_local.db")

_local = threading.local()
_wlock = threading.Lock()   # serialises writes → makes update/update_if atomic
_ready: set[str] = set()
_ready_lock = threading.Lock()


def _conn() -> sqlite3.Connection:
    c = getattr(_local, "conn", None)
    if c is None:
        c = sqlite3.connect(_DB_PATH, timeout=30, check_same_thread=False)
        c.execute("PRAGMA journal_mode=WAL")
        c.execute("PRAGMA busy_timeout=30000")
        c.row_factory = sqlite3.Row
        _local.conn = c
    return c


def ensure(name: str):
    if name in _ready:
        return
    with _ready_lock:
        if name in _ready:
            return
        t = sql_name(name)
        c = _conn()
        c.execute(f"CREATE TABLE IF NOT EXISTS {t} ("
                  "pk TEXT NOT NULL, sk TEXT NOT NULL DEFAULT '', "
                  "item TEXT NOT NULL, PRIMARY KEY (pk, sk))")
        c.commit()
        _ready.add(name)


# ══ CRUD ═══════════════════════════════════════════════════════════════════
def put(name: str, item: dict):
    ensure(name)
    t = sql_name(name)
    pk_name, sk_name, _ = keys_of(name)
    pk = str(item.get(pk_name, ""))
    sk = str(item.get(sk_name, "")) if sk_name else ""
    with _wlock:
        c = _conn()
        c.execute(f"INSERT INTO {t}(pk,sk,item) VALUES(?,?,?) "
                  "ON CONFLICT(pk,sk) DO UPDATE SET item=excluded.item",
                  (pk, sk, _dumps(item)))
        c.commit()


def get(name: str, key: dict):
    ensure(name)
    t = sql_name(name)
    pk, sk = _key_parts(name, key)
    r = _conn().execute(f"SELECT item FROM {t} WHERE pk=? AND sk=?", (pk, sk)).fetchone()
    return _loads(r["item"]) if r else None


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
    rows = _conn().execute(f"SELECT item FROM {t} WHERE pk=?", (tenant_id,)).fetchall()
    return [x for x in (_loads(r["item"]) for r in rows) if x]


def query_index(name: str, index: str, key_name: str, key_value, **kwargs):
    """No secondary indexes locally — scan the table and match in Python."""
    ensure(name)
    t = sql_name(name)
    rows = _conn().execute(f"SELECT item FROM {t}").fetchall()
    out = []
    for r in rows:
        it = _loads(r["item"])
        if it and str(it.get(key_name, "")) == str(key_value):
            out.append(it)
    return out


def delete(name: str, key: dict):
    ensure(name)
    t = sql_name(name)
    pk, sk = _key_parts(name, key)
    with _wlock:
        c = _conn()
        c.execute(f"DELETE FROM {t} WHERE pk=? AND sk=?", (pk, sk))
        c.commit()


def scan_all(name: str, limit: int | None = None, filter_expr=None):
    ensure(name)
    t = sql_name(name)
    q = f"SELECT item FROM {t}" + (f" LIMIT {int(limit)}" if limit else "")
    rows = _conn().execute(q).fetchall()
    return [x for x in (_loads(r["item"]) for r in rows) if x]


# ══ portable helpers ═══════════════════════════════════════════════════════
def project(name: str, tenant_id: str, fields: list[str], lengths: list[str] = ()):
    out = []
    for it in tenant_query(name, tenant_id):
        row = {f: it.get(f) for f in fields}
        for f in lengths:
            row[f"{f}_count"] = len(it.get(f) or [])
        out.append(row)
    return out


def count_by(name: str, tenant_id: str, field: str, where=None) -> dict:
    out: dict = {}
    for it in tenant_query(name, tenant_id):
        if where and str(it.get(where[0], "")).upper() not in {
                str(v).upper() for v in where[1]}:
            continue
        k = it.get(field)
        if k is not None:
            out[k] = out.get(k, 0) + 1
    return out


def query_prefix(name: str, partition, sk_prefix: str):
    ensure(name)
    t = sql_name(name)
    rows = _conn().execute(f"SELECT sk,item FROM {t} WHERE pk=?", (str(partition),)).fetchall()
    return [it for it in (_loads(r["item"]) for r in rows
                          if str(r["sk"]).startswith(sk_prefix))
            if it]


def partition_query(name: str, partition):
    """Unsorted rows under one pk — the facade sorts + limits."""
    ensure(name)
    t = sql_name(name)
    rows = _conn().execute(f"SELECT item FROM {t} WHERE pk=?", (str(partition),)).fetchall()
    return [x for x in (_loads(r["item"]) for r in rows) if x]


# ══ mutating writes (serialised → atomic) ══════════════════════════════════
def _write(name, key, expr, values, names, condition, mutate):
    ensure(name)
    t = sql_name(name)
    pk, sk = _key_parts(name, key)
    with _wlock:
        c = _conn()
        r = c.execute(f"SELECT item FROM {t} WHERE pk=? AND sk=?", (pk, sk)).fetchone()
        item = _loads(r["item"]) if r else None
        if condition is not None and not condition(item):
            return False
        if mutate:
            values = {**values, **(mutate(item) or {})}
        if item is None:
            pk_name, sk_name, _ = keys_of(name)
            item = {pk_name: pk}
            if sk_name:
                item[sk_name] = sk
        _apply_expression(item, expr, values, names)
        c.execute(f"INSERT INTO {t}(pk,sk,item) VALUES(?,?,?) "
                  "ON CONFLICT(pk,sk) DO UPDATE SET item=excluded.item",
                  (pk, sk, _dumps(item)))
        c.commit()
        return True


def update(name: str, key: dict, expr: str, values: dict, names: dict | None = None):
    _write(name, key, expr, values, names, condition=None, mutate=None)


def update_if(name: str, key: dict, expr: str, values: dict,
              condition, names: dict | None = None, mutate=None) -> bool:
    return _write(name, key, expr, values, names, condition=condition, mutate=mutate)
