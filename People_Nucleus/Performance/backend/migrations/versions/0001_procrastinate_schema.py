"""Procrastinate job queue schema (version 3.10.0).

The SQL is a frozen copy of the schema shipped with Procrastinate 3.10.0, so a
fresh database gets exactly this schema whatever version is installed later.
Upgrading Procrastinate needs a new migration that applies its upgrade scripts
(procrastinate/sql/migrations) for the versions in between.

Revision ID: 0001
Revises:
Create Date: 2026-10-05
"""

from collections.abc import Sequence
from pathlib import Path

from alembic import op

revision: str = "0001"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA_SQL = Path(__file__).resolve().parent.parent / "sql" / "procrastinate_3.10.0_schema.sql"


def upgrade() -> None:
    # Run on the raw psycopg connection with no parameters, so '%' and ':' in
    # the PL/pgSQL bodies are not taken as placeholders.
    raw = op.get_bind().connection.driver_connection
    raw.execute(SCHEMA_SQL.read_text(encoding="utf-8"))


def downgrade() -> None:
    op.execute(
        """
        DROP TABLE IF EXISTS procrastinate_periodic_defers, procrastinate_events,
            procrastinate_jobs, procrastinate_workers CASCADE;
        DO $$
        DECLARE f record;
        BEGIN
            FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p
                     JOIN pg_namespace n ON n.oid = p.pronamespace
                     WHERE n.nspname = current_schema() AND p.proname LIKE 'procrastinate%'
            LOOP
                EXECUTE 'DROP FUNCTION ' || f.sig || ' CASCADE';
            END LOOP;
        END $$;
        DROP TYPE IF EXISTS procrastinate_job_to_defer_v1, procrastinate_job_status,
            procrastinate_job_event_type CASCADE;
        """
    )
