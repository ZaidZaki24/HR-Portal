"""
PostgreSQL implementation of the db facade interface.

Same document-per-row shape as the SQLite / SQL Server backends (pk, sk,
item JSONB, PRIMARY KEY(pk, sk)) so it is a drop-in for `facade._sql` — the
DynamoDB-UpdateExpression interpreter and JSON helpers from `app.db.sql` are
reused verbatim, so update semantics (list_append, if_not_exists, counters,
REMOVE) match every other backend exactly.

Built for multi-pod / HA from the start:
  * a psycopg3 connection **pool** (many app pods, bounded connections),
  * writes are made atomic **across pods** with a transactional advisory lock
    on the logical row (not a process-local lock like SQLite), so concurrent
    read-modify-write from different pods is safe,
  * the pool reconnects on a dropped connection, so a Postgres failover is a
    brief blip, not an outage.

Connection is 100% config/secret driven (config.pg_dsn()), so the same code
runs against local Postgres, in-cluster HA Postgres, or the Jazz managed DB.
"""
import atexit
import logging

from psycopg_pool import ConnectionPool

from app.core import config
from app.db.sql import (  # noqa: F401 — reuse the shared, backend-agnostic helpers
    TABLES, keys_of, sql_name, _dumps, _loads, _key_parts, _apply_expression,
)

log = logging.getLogger("moxiv.pg")

_pool: ConnectionPool | None = None
_ready: set[str] = set()


def _get_pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            conninfo=config.pg_dsn(),
            min_size=config.PG_POOL_MIN,
            max_size=config.PG_POOL_MAX,
            max_idle=300,
            # check on checkout so a connection dropped by a failover is replaced
            # transparently rather than handed to the caller broken.
            check=ConnectionPool.check_connection,
            kwargs={"autocommit": True},
            name="nucleus-pg",
            open=True,
        )
        atexit.register(_close_pool)  # clean shutdown of the pool's worker thread
        log.info("postgres pool opened (%s..%s)", config.PG_POOL_MIN, config.PG_POOL_MAX)
    return _pool


def _close_pool():
    global _pool
    if _pool is not None:
        try:
            _pool.close()
        except Exception:  # noqa: BLE001
            pass
        _pool = None


def _row_item(v):
    """psycopg returns JSONB as a dict already; tolerate a str too."""
    if v is None or isinstance(v, dict):
        return v
    return _loads(v)


# ══ schema ═════════════════════════════════════════════════════════════════
def ensure(name: str):
    if name in _ready:
        return
    t = sql_name(name)
    with _get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            f'CREATE TABLE IF NOT EXISTS "{t}" ('
            "pk text NOT NULL, sk text NOT NULL DEFAULT '', "
            "item jsonb NOT NULL, PRIMARY KEY (pk, sk))")
    _ready.add(name)


# ══ CRUD ═══════════════════════════════════════════════════════════════════
def put(name: str, item: dict):
    ensure(name)
    t = sql_name(name)
    pk_name, sk_name, _ = keys_of(name)
    pk = str(item.get(pk_name, ""))
    sk = str(item.get(sk_name, "")) if sk_name else ""
    with _get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            f'INSERT INTO "{t}"(pk,sk,item) VALUES(%s,%s,%s::jsonb) '
            "ON CONFLICT (pk,sk) DO UPDATE SET item=excluded.item",
            (pk, sk, _dumps(item)))


def get(name: str, key: dict):
    ensure(name)
    t = sql_name(name)
    pk, sk = _key_parts(name, key)
    with _get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(f'SELECT item FROM "{t}" WHERE pk=%s AND sk=%s', (pk, sk))
        r = cur.fetchone()
    return _row_item(r[0]) if r else None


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
    with _get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(f'SELECT item FROM "{t}" WHERE pk=%s', (tenant_id,))
        rows = cur.fetchall()
    return [x for x in (_row_item(r[0]) for r in rows) if x]


def query_index(name: str, index: str, key_name: str, key_value, **kwargs):
    """No secondary indexes — filter in the JSONB item (indexable later)."""
    ensure(name)
    t = sql_name(name)
    with _get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(f'SELECT item FROM "{t}" WHERE item->>%s = %s',
                    (key_name, str(key_value)))
        rows = cur.fetchall()
    return [x for x in (_row_item(r[0]) for r in rows) if x]


def delete(name: str, key: dict):
    ensure(name)
    t = sql_name(name)
    pk, sk = _key_parts(name, key)
    with _get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(f'DELETE FROM "{t}" WHERE pk=%s AND sk=%s', (pk, sk))


def scan_all(name: str, limit: int | None = None, filter_expr=None):
    ensure(name)
    t = sql_name(name)
    q = f'SELECT item FROM "{t}"' + (f" LIMIT {int(limit)}" if limit else "")
    with _get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(q)
        rows = cur.fetchall()
    return [x for x in (_row_item(r[0]) for r in rows) if x]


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
    with _get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(f'SELECT sk,item FROM "{t}" WHERE pk=%s AND sk LIKE %s',
                    (str(partition), sk_prefix.replace("%", r"\%") + "%"))
        rows = cur.fetchall()
    return [it for it in (_row_item(r[1]) for r in rows) if it]


def partition_query(name: str, partition):
    """Unsorted rows under one pk — the facade sorts + limits."""
    ensure(name)
    t = sql_name(name)
    with _get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(f'SELECT item FROM "{t}" WHERE pk=%s', (str(partition),))
        rows = cur.fetchall()
    return [x for x in (_row_item(r[0]) for r in rows) if x]


# ══ mutating writes (atomic across pods via advisory lock) ═════════════════
def _write(name, key, expr, values, names, condition, mutate):
    ensure(name)
    t = sql_name(name)
    pk, sk = _key_parts(name, key)
    with _get_pool().connection() as conn:
        conn.autocommit = False
        try:
            with conn.cursor() as cur:
                # Serialise read-modify-write on this logical row across ALL pods.
                cur.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (f"{t}|{pk}|{sk}",))
                cur.execute(f'SELECT item FROM "{t}" WHERE pk=%s AND sk=%s', (pk, sk))
                r = cur.fetchone()
                item = _row_item(r[0]) if r else None
                if condition is not None and not condition(item):
                    conn.rollback()
                    return False
                vals = {**values, **(mutate(item) or {})} if mutate else values
                if item is None:
                    pk_name, sk_name, _ = keys_of(name)
                    item = {pk_name: pk}
                    if sk_name:
                        item[sk_name] = sk
                _apply_expression(item, expr, vals, names)
                cur.execute(
                    f'INSERT INTO "{t}"(pk,sk,item) VALUES(%s,%s,%s::jsonb) '
                    "ON CONFLICT (pk,sk) DO UPDATE SET item=excluded.item",
                    (pk, sk, _dumps(item)))
            conn.commit()
            return True
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.autocommit = True


def update(name: str, key: dict, expr: str, values: dict, names: dict | None = None):
    _write(name, key, expr, values, names, condition=None, mutate=None)


def update_if(name: str, key: dict, expr: str, values: dict,
              condition, names: dict | None = None, mutate=None) -> bool:
    return _write(name, key, expr, values, names, condition=condition, mutate=mutate)
