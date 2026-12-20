"""
SQL Server access — HR's on-prem `AI_Hiring` database (LHE-HR-HUB-PD1).

Separate from db.py on purpose. DynamoDB stays the system of record for
everything Moxiv owns; this module is a read-oriented window onto HR's existing
warehouse, reached over the corporate VPN from the EC2 instance.

Driver choice: pymssql, NOT pyodbc. pyodbc needs Microsoft's msodbcsql18
installed at the OS level, and the deploy box has no outbound internet, so it
could never be installed there. pymssql ships self-contained manylinux wheels,
which the CI wheelhouse can carry in.

Everything here fails soft. If SQL_ENABLED is false, or the VPN path is down,
callers get a clear error or an empty result — never a hung request thread and
never a 500 from an unrelated endpoint.
"""
import logging
import queue
import threading
from contextlib import contextmanager

from app.core import config

log = logging.getLogger(__name__)

try:
    import pymssql
except ImportError:  # driver not installed yet (e.g. contained box)
    pymssql = None


class SqlUnavailable(RuntimeError):
    """Raised when the database is not configured or cannot be reached."""


def available() -> bool:
    """True when the driver is installed AND credentials are configured."""
    return pymssql is not None and config.SQL_ENABLED


def status() -> dict:
    """
    Cheap, safe description of the connection for /health/sql and the admin UI.
    Never raises, never leaks the password.
    """
    if pymssql is None:
        return {"configured": False, "reachable": False,
                "detail": "pymssql not installed"}
    if not config.SQL_ENABLED:
        return {"configured": False, "reachable": False,
                "detail": "SQL_HOST / SQL_USER / SQL_PASSWORD not set"}

    target = f"{config.SQL_HOST}:{config.SQL_PORT}/{config.SQL_DATABASE}"
    try:
        with connect() as conn:
            cur = conn.cursor()
            cur.execute("SELECT 1")
            cur.fetchone()
        return {"configured": True, "reachable": True, "target": target}
    except Exception as exc:  # noqa: BLE001 — status must never raise
        return {"configured": True, "reachable": False,
                "target": target, "detail": str(exc)[:300]}


@contextmanager
def connect(timeout=None):
    """
    Connection context manager. Always closes, even on error.

        with sqlserver.connect() as conn:
            ...

    `timeout` is the per-QUERY timeout in seconds, not just connect time. The
    default (SQL_TIMEOUT, 10s) is deliberately short so a web request can never
    hang on the VPN — but it is far too short for bulk loads: a multi-row INSERT
    across a tunnel with ~250ms RTT will blow past it and the driver then reports
    the confusing "DBPROCESS is dead or not enabled". Batch jobs should pass a
    generous value.

    Raises SqlUnavailable when the driver is missing or config is incomplete.
    """
    if pymssql is None:
        raise SqlUnavailable("pymssql is not installed")
    if not config.SQL_ENABLED:
        raise SqlUnavailable("SQL_HOST / SQL_USER / SQL_PASSWORD are not set")

    t = timeout or config.SQL_TIMEOUT
    conn = pymssql.connect(
        server=config.SQL_HOST,
        port=str(config.SQL_PORT),
        user=config.SQL_USER,
        password=config.SQL_PASSWORD,
        database=config.SQL_DATABASE,
        timeout=t,
        login_timeout=min(t, 30),
    )
    try:
        yield conn
    finally:
        conn.close()


_pool: "queue.LifoQueue" = queue.LifoQueue()
_pool_size = 0
_pool_lock = threading.Lock()
POOL_MAX = 8


def _new_conn(timeout: int):
    # autocommit so a pooled connection is never handed on with an implicit
    # transaction still open — that would hold locks across unrelated requests.
    # Verified against this server: conn.commit() stays a harmless no-op, and
    # explicit BEGIN/COMMIT/ROLLBACK TRANSACTION (which update_if relies on for
    # its UPDLOCK read-modify-write) behave normally.
    return pymssql.connect(
        server=config.SQL_HOST, port=str(config.SQL_PORT), user=config.SQL_USER,
        password=config.SQL_PASSWORD, database=config.SQL_DATABASE,
        timeout=timeout, login_timeout=min(timeout, 30), autocommit=True,
    )


@contextmanager
def pooled(timeout: int = 120):
    """
    Borrow a connection from a pool SHARED BY ALL THREADS, returning it after.

    This was previously one connection per thread. That looks equivalent but is
    not: FastAPI runs sync endpoints on an anyio worker pool of up to 40
    threads, and it hands each request to whichever thread is free. A thread
    that had never run a query paid a fresh TDS login — several round trips,
    ~1.9s across the tunnel — so latency depended on which worker you landed
    on, and dashboard endpoints drifted from 3s to 8s as the pool spread out.

    A shared pool means a login is paid at most POOL_MAX times for the whole
    process. LIFO because reusing the most recently returned connection keeps
    the working set small; idle ones age out on the next liveness failure.

    The pool is bounded, but a lease is never refused — if all POOL_MAX are
    checked out, an extra connection is made and closed on release rather than
    blocking a request thread behind a lock held across the VPN.
    """
    global _pool_size
    try:
        conn = _pool.get_nowait()
        pooled = True
    except queue.Empty:
        with _pool_lock:
            pooled = _pool_size < POOL_MAX
            if pooled:
                _pool_size += 1
        try:
            conn = _new_conn(timeout)
        except Exception:
            if pooled:
                with _pool_lock:
                    _pool_size -= 1
            raise
    try:
        yield conn
    except Exception:
        # Poison the connection rather than return a possibly-desynced one to
        # the pool: after a failed command the TDS stream may still hold
        # unread results, which would corrupt the *next* borrower's query.
        try:
            conn.close()
        except Exception:  # noqa: BLE001
            pass
        if pooled:
            with _pool_lock:
                _pool_size -= 1
        raise
    else:
        if pooled:
            _pool.put(conn)
        else:
            try:
                conn.close()
            except Exception:  # noqa: BLE001
                pass


def query(sql: str, params: tuple = (), timeout: int = 120) -> list[dict]:
    """
    Run a SELECT and return rows as dicts.

    `params` is passed through to the driver for parameter binding — never
    interpolate values into `sql` yourself.
    """
    if pymssql is None:
        raise SqlUnavailable("pymssql is not installed")
    if not config.SQL_ENABLED:
        raise SqlUnavailable("SQL_HOST / SQL_USER / SQL_PASSWORD are not set")

    # There is deliberately no liveness probe before the query. The old code
    # ran "SELECT 1" on every borrow, which is a whole extra round trip on a
    # ~250ms link — a third of a second added to every single query, and five
    # queries per dashboard endpoint. The retry below already covers a dead
    # connection, so the probe only ever cost time.
    for attempt in (1, 2):
        try:
            with pooled(timeout) as conn:
                cur = conn.cursor(as_dict=True)
                cur.execute(sql, params)
                return cur.fetchall()
        except Exception:
            # One retry on a fresh connection: the tunnel rekeys, and a query
            # that lands mid-rekey should not surface as a broken page. The
            # failed connection was already discarded by the pool.
            if attempt == 2:
                raise
    return []


def tables() -> list[str]:
    """Every base table in AI_Hiring — useful for discovering the schema."""
    rows = query(
        "SELECT TABLE_SCHEMA, TABLE_NAME FROM INFORMATION_SCHEMA.TABLES "
        "WHERE TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_SCHEMA, TABLE_NAME"
    )
    return [f"{r['TABLE_SCHEMA']}.{r['TABLE_NAME']}" for r in rows]
