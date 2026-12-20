"""
Raw SQL access to the Nucleus database, for the few places that work on whole
tables rather than records (the HR copy tables, the Admin Console database view).

Same connections as the rest of Nucleus: the Postgres pool in production, the
local SQLite file in tests. Everything else should keep using app.db.facade.
"""
from contextlib import contextmanager

from app.core import config


def pg() -> bool:
    return config.DB_BACKEND in ("postgres", "postgresql", "pg")


def ph() -> str:
    """The parameter placeholder for this backend."""
    return "%s" if pg() else "?"


def quote(ident: str) -> str:
    """Double-quote an identifier (schema-qualified 'a.b' becomes "a"."b")."""
    return ".".join('"' + p.replace('"', '""') + '"' for p in str(ident).split("."))


@contextmanager
def cursor():
    """A cursor inside one transaction, committed on success."""
    if pg():
        from app.db import postgres_store
        with postgres_store._get_pool().connection() as conn:
            with conn.transaction(), conn.cursor() as cur:
                yield cur
    else:
        from app.db import sqlite_store
        c = sqlite_store._conn()
        with sqlite_store._wlock:
            cur = c.cursor()
            try:
                yield cur
                c.commit()
            except Exception:
                c.rollback()
                raise
