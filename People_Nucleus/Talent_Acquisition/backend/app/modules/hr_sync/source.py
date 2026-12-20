"""
Read-only access to the HR SQL Server (JPHUB-PD-DB1, config.HR_SRC_*).

Only SELECTs and catalogue reads are ever sent: nothing here can change the
HR databases. One `Source` = one connection to one database, used by a single
sync run; rows are streamed in batches so a large table never sits in memory.

pymssql, not pyodbc, for the same reason as app/db/sqlserver.py: it ships
self-contained wheels the air-gapped image build can carry.
"""
import logging

from app.core import config

log = logging.getLogger("nucleus.hr_sync.source")

try:
    import pymssql
except ImportError:  # pragma: no cover - the image always has it
    pymssql = None

# Column types that are files or opaque binary: not copied (their row still is).
SKIP_TYPES = {"binary", "varbinary", "image", "timestamp", "rowversion",
              "geography", "geometry", "hierarchyid", "sql_variant"}
# SQL Server's own housekeeping tables, never business data.
SYSTEM_TABLES = {"sysdiagrams", "dtproperties", "__efmigrationshistory"}
BATCH = 500        # rows fetched from SQL Server at a time (some rows are large)


class SourceUnavailable(RuntimeError):
    """The HR server isn't configured, or can't be reached."""


def configured() -> bool:
    return pymssql is not None and config.HR_SRC_ENABLED


def q(name: str) -> str:
    """Bracket-quote an identifier (names come from the server's own catalogue)."""
    return "[" + str(name).replace("]", "]]") + "]"


class Source:
    """Context manager: `with Source("iHRMS") as src: ...`."""

    def __init__(self, database: str):
        self.database = database
        self._conn = None

    # ── connection ────────────────────────────────────────────────────────
    def __enter__(self):
        self.open()
        return self

    def __exit__(self, *exc):
        self.close()

    def open(self):
        if pymssql is None:
            raise SourceUnavailable("pymssql is not installed")
        if not config.HR_SRC_ENABLED:
            raise SourceUnavailable("HR_SRC_HOST / HR_SRC_USER / HR_SRC_PASSWORD are not set")
        try:
            self._conn = pymssql.connect(
                server=config.HR_SRC_HOST, port=str(config.HR_SRC_PORT),
                user=config.HR_SRC_USER, password=config.HR_SRC_PASSWORD,
                database=self.database, timeout=config.HR_SYNC_QUERY_TIMEOUT,
                login_timeout=20, autocommit=True, charset="UTF-8",
                appname="Nucleus HR sync (read-only)")
        except Exception as exc:  # noqa: BLE001 - surface a clean, password-free reason
            raise SourceUnavailable(f"Can't connect to {self.database}: {_reason(exc)}") from None

    def close(self):
        if self._conn is not None:
            try:
                self._conn.close()
            except Exception:  # noqa: BLE001
                pass
            self._conn = None

    def reopen(self):
        """After a failed query the connection may be unusable; start clean."""
        self.close()
        self.open()

    def _rows(self, sql: str, params: tuple = ()) -> list[dict]:
        cur = self._conn.cursor(as_dict=True)
        cur.execute(sql, params)
        return cur.fetchall()

    # ── catalogue ─────────────────────────────────────────────────────────
    def tables(self) -> list[dict]:
        """Every table and view: [{schema, name, type: 'table'|'view'}]."""
        rows = self._rows(
            "SELECT TABLE_SCHEMA s, TABLE_NAME n, TABLE_TYPE t FROM INFORMATION_SCHEMA.TABLES "
            "ORDER BY TABLE_SCHEMA, TABLE_NAME")
        return [{"schema": r["s"], "name": r["n"],
                 "type": "view" if r["t"] == "VIEW" else "table"} for r in rows]

    def table_info(self, schema: str, name: str) -> dict:
        """Columns (in order, with type) and the primary-key columns, if any."""
        cols = self._rows(
            "SELECT COLUMN_NAME c, DATA_TYPE t FROM INFORMATION_SCHEMA.COLUMNS "
            "WHERE TABLE_SCHEMA = %s AND TABLE_NAME = %s ORDER BY ORDINAL_POSITION", (schema, name))
        key = self._rows(
            "SELECT k.COLUMN_NAME c FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc "
            "JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE k ON k.CONSTRAINT_NAME = tc.CONSTRAINT_NAME "
            " AND k.TABLE_SCHEMA = tc.TABLE_SCHEMA AND k.TABLE_NAME = tc.TABLE_NAME "
            "WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY' AND tc.TABLE_SCHEMA = %s AND tc.TABLE_NAME = %s "
            "ORDER BY k.ORDINAL_POSITION", (schema, name))
        return {"columns": [{"name": r["c"], "type": str(r["t"]).lower()} for r in cols],
                "key": [r["c"] for r in key]}

    def row_estimates(self) -> dict:
        """{'schema.table': rows} from SQL Server's own statistics (instant, no scan)."""
        try:
            rows = self._rows(
                "SELECT s.name sc, t.name tb, SUM(p.rows) n FROM sys.tables t "
                "JOIN sys.schemas s ON s.schema_id = t.schema_id "
                "JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1) "
                "GROUP BY s.name, t.name")
        except Exception as exc:  # noqa: BLE001 - estimates are a nicety
            log.info("row estimates unavailable in %s: %s", self.database, _reason(exc))
            return {}
        return {f"{r['sc']}.{r['tb']}": int(r["n"] or 0) for r in rows}

    # ── data ──────────────────────────────────────────────────────────────
    def read(self, schema: str, name: str, columns: list[str], limit: int):
        """Yield the rows in batches of dicts. Reads at most limit + 1 rows, so the
        caller can tell a table was bigger than the cap."""
        cols = ", ".join(q(c) for c in columns)
        cur = self._conn.cursor(as_dict=True)
        cur.execute(f"SELECT TOP ({int(limit) + 1}) {cols} FROM {q(schema)}.{q(name)}")
        while True:
            batch = cur.fetchmany(BATCH)
            if not batch:
                return
            yield batch


def _reason(exc: Exception) -> str:
    """A short, password-free description of a driver error."""
    parts = []
    for a in getattr(exc, "args", ()) or ():
        if isinstance(a, (bytes, bytearray)):
            a = bytes(a).decode("utf-8", "replace")
        if a not in (None, ""):
            parts.append(str(a))
    text = " ".join(parts) or type(exc).__name__
    if config.HR_SRC_PASSWORD:
        text = text.replace(config.HR_SRC_PASSWORD, "***")
    return text.replace("\\n", " ").replace("\n", " ")[:300]
