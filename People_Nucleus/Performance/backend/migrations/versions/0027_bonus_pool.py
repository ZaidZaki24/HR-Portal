"""The bonus pool, the CPO's decision on what remains, and the quarterly accrual
(plan R3-3B; plain BRD section 9; Developer BRD 6.6, STI-07 and STI-08 *;
owner's answers A-228 to A-231).

- sti_pool: the pool a run draws from, per currency: pool at target, funded
  pool and what was used, pointing at its engine calculation.
- sti_pool_decision: the CPO's decision about what remains of a pool, with the
  amount it was about (it moves no money).
- sti_accrual: Finance's quarterly accrual for FP&A, from the Forecast Agent's
  likely score or Finance's own estimate, with the engine calculations.

Every table refuses UPDATE and TRUNCATE; DELETE stays for removing a test
plan year, which cascades (as migration 0025).

Revision ID: 0027
Revises: 0026
Create Date: 2026-11-03
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0027"
down_revision: str | Sequence[str] | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = ("sti_pool", "sti_pool_decision", "sti_accrual")


def _id() -> sa.Column:
    return sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False)


def _at(name: str) -> sa.Column:
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        server_default=sa.text("clock_timestamp()"),
        nullable=False,
    )


def _ref(name: str) -> sa.Column:
    return sa.Column(name, sa.String(length=64), nullable=False)


def _plan_year(table: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["plan_year"],
        ["plan_year.year"],
        name=op.f(f"fk_{table}_plan_year_plan_year"),
        ondelete="CASCADE",
    )


def _run(table: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["run_id"],
        ["sti_run.id"],
        name=op.f(f"fk_{table}_run_id_sti_run"),
        ondelete="CASCADE",
    )


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "sti_pool",
        _id(),
        sa.Column("run_id", sa.UUID(), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("calculation_id", sa.UUID(), nullable=False),
        sa.Column("people", sa.Integer(), nullable=False),
        sa.Column("without_target", sa.Integer(), nullable=False),
        sa.Column("calculated", sa.Integer(), nullable=False),
        sa.Column("pool_at_target_minor", sa.BigInteger(), nullable=False),
        sa.Column("jw_score_percent", sa.Numeric(20, 10), nullable=True),
        sa.Column("funded_minor", sa.BigInteger(), nullable=True),
        sa.Column("utilised_minor", sa.BigInteger(), nullable=False),
        sa.CheckConstraint("currency IN ('PKR', 'USD')", name=op.f("ck_sti_pool_currency")),
        _run("sti_pool"),
        sa.ForeignKeyConstraint(
            ["calculation_id"],
            ["calculation.id"],
            name=op.f("fk_sti_pool_calculation_id_calculation"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sti_pool")),
        sa.UniqueConstraint("run_id", "currency", name=op.f("uq_sti_pool_run_id_currency")),
    )

    op.create_table(
        "sti_pool_decision",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("run_id", sa.UUID(), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.Column("remaining_minor", sa.BigInteger(), nullable=False),
        sa.Column("decision", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        _ref("decided_by"),
        _at("decided_at"),
        sa.CheckConstraint(
            "currency IN ('PKR', 'USD')", name=op.f("ck_sti_pool_decision_currency")
        ),
        sa.CheckConstraint("btrim(decision) <> ''", name=op.f("ck_sti_pool_decision_decision")),
        sa.CheckConstraint("btrim(reason) <> ''", name=op.f("ck_sti_pool_decision_reason")),
        _plan_year("sti_pool_decision"),
        _run("sti_pool_decision"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sti_pool_decision")),
    )
    op.create_index(
        "ix_sti_pool_decision_plan_year",
        "sti_pool_decision",
        ["plan_year", "currency", "decided_at"],
        unique=False,
    )

    op.create_table(
        "sti_accrual",
        _id(),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("quarter", sa.Integer(), nullable=False),
        sa.Column("version_no", sa.Integer(), nullable=False),
        sa.Column("source", sa.String(length=8), nullable=False),
        sa.Column("score_percent", sa.Numeric(20, 10), nullable=False),
        sa.Column("score_detail", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("snapshot_id", sa.UUID(), nullable=False),
        sa.Column("elapsed_days", sa.Integer(), nullable=False),
        sa.Column("amounts", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        _ref("made_by"),
        _at("made_at"),
        sa.CheckConstraint("quarter BETWEEN 1 AND 4", name=op.f("ck_sti_accrual_quarter")),
        sa.CheckConstraint(
            "source IN ('forecast', 'estimate')", name=op.f("ck_sti_accrual_source")
        ),
        sa.CheckConstraint(
            "source <> 'estimate' OR (reason IS NOT NULL AND btrim(reason) <> '')",
            name=op.f("ck_sti_accrual_estimate_reason"),
        ),
        _plan_year("sti_accrual"),
        sa.ForeignKeyConstraint(
            ["snapshot_id"],
            ["sti_snapshot.id"],
            name=op.f("fk_sti_accrual_snapshot_id_sti_snapshot"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sti_accrual")),
        sa.UniqueConstraint(
            "plan_year",
            "quarter",
            "version_no",
            name=op.f("uq_sti_accrual_plan_year_quarter_version_no"),
        ),
    )

    for table in TABLES:
        op.execute(
            f"CREATE TRIGGER {table}_no_update BEFORE UPDATE ON {table} "
            "FOR EACH ROW EXECUTE FUNCTION reject_change_append_only()"
        )
        op.execute(
            f"CREATE TRIGGER {table}_no_truncate BEFORE TRUNCATE ON {table} "
            "FOR EACH STATEMENT EXECUTE FUNCTION reject_change_append_only()"
        )


def downgrade() -> None:
    """Downgrade schema."""
    # Their triggers go with them.
    op.drop_table("sti_accrual")
    op.drop_index("ix_sti_pool_decision_plan_year", table_name="sti_pool_decision")
    op.drop_table("sti_pool_decision")
    op.drop_table("sti_pool")
