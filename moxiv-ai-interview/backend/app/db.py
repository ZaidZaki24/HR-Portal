"""
The datastore: JSON documents in SQLite.

Five tables, each a plain id -> document map:

    roles       what candidates can interview for (set up by Nucleus through the admin API)
    interviews  one candidate's session: their details, CV profile, the live
                question/answer history and its status
    results     the evaluation report, written once the interview is scored
    integrity   proctoring signals raised during the interview
    screening_logs  the pre-interview environment verification: every step,
                    each captured image and the final status (environment.py)

Documents rather than columns because an interview is naturally one nested
object (history, task plan, pending question) that is always read whole.

Writes go through one lock. The live interview and the proctoring signals touch
the same interview concurrently, and `mutate()` is what stops one of them
silently overwriting the other: it re-reads the current document inside the
lock, applies the change, and writes it back.
"""
import json
import sqlite3
import threading
from typing import Callable

from app import config
from app.utils import now_iso

TABLES = ("roles", "interviews", "results", "integrity", "screening_logs", "otps", "llm_usage")

_local = threading.local()
_write_lock = threading.RLock()
_initialised = False
_init_lock = threading.Lock()


def _conn() -> sqlite3.Connection:
    c = getattr(_local, "conn", None)
    if c is None:
        c = sqlite3.connect(config.DB_PATH, timeout=30, check_same_thread=False)
        c.execute("PRAGMA journal_mode=WAL")
        c.execute("PRAGMA busy_timeout=30000")
        _local.conn = c
    _init(c)
    return c


def _init(c: sqlite3.Connection) -> None:
    global _initialised
    if _initialised:
        return
    with _init_lock:
        if _initialised:
            return
        for t in TABLES:
            c.execute(f"CREATE TABLE IF NOT EXISTS {t} ("
                      "id TEXT PRIMARY KEY, data TEXT NOT NULL, "
                      "created_at TEXT NOT NULL, updated_at TEXT NOT NULL)")
        c.commit()
        _initialised = True


def _table(name: str) -> str:
    if name not in TABLES:
        raise ValueError(f"unknown table: {name}")
    return name


def get(table: str, doc_id: str) -> dict | None:
    if not doc_id:
        return None
    row = _conn().execute(
        f"SELECT data FROM {_table(table)} WHERE id = ?", (doc_id,)).fetchone()
    return json.loads(row[0]) if row else None


def put(table: str, doc_id: str, doc: dict) -> dict:
    now = now_iso()
    with _write_lock:
        c = _conn()
        c.execute(
            f"INSERT INTO {_table(table)} (id, data, created_at, updated_at) VALUES (?, ?, ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
            (doc_id, json.dumps(doc, ensure_ascii=False), now, now))
        c.commit()
    return doc


def mutate(table: str, doc_id: str, fn: Callable[[dict | None], dict | None]) -> dict | None:
    """
    Atomic read-modify-write. `fn` receives the current document (or None) and
    returns the new one; returning None leaves the row untouched.
    """
    with _write_lock:
        current = get(table, doc_id)
        updated = fn(current)
        if updated is not None:
            put(table, doc_id, updated)
        return updated


def patch(table: str, doc_id: str, fields: dict) -> dict | None:
    """Merge `fields` into an existing document. No-op if it does not exist."""
    def apply(doc):
        if doc is None:
            return None
        doc.update(fields)
        return doc
    return mutate(table, doc_id, apply)


def delete(table: str, doc_id: str) -> None:
    with _write_lock:
        c = _conn()
        c.execute(f"DELETE FROM {_table(table)} WHERE id = ?", (doc_id,))
        c.commit()


def list_all(table: str) -> list[dict]:
    """Every document, newest first."""
    rows = _conn().execute(
        f"SELECT data FROM {_table(table)} ORDER BY created_at DESC").fetchall()
    return [json.loads(r[0]) for r in rows]
