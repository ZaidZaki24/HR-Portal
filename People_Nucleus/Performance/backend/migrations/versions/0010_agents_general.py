"""Plan R2-1B: agents beyond the Goal Agent (docs/domain_model.md, "Agents").

- agent_suggestion: the Feedback and Forecast Agents are allowed (A-41);
  each suggestion says what kind of output it is (A-42, A-43); its input may
  be a reference instead of a copy, so a transcript is never kept here past
  its 30 days (P-05); it points to the call that made it.
- agent_call: one row per call to an agent (A-44; NFR-08 `*`). Append-only,
  like the audit log.

Revision ID: 0010
Revises: 0009
Create Date: 2026-10-09
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0010"
down_revision: str | Sequence[str] | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

AGENTS = "agent IN ('goal', 'feedback', 'forecast')"


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "agent_call",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), nullable=False),
        sa.Column("agent", sa.String(length=16), nullable=False),
        sa.Column("task", sa.String(length=64), nullable=False),
        sa.Column("acting_person_ref", sa.String(length=64), nullable=False),
        sa.Column("entity_ref", sa.String(length=64), nullable=True),
        sa.Column("provider", sa.String(length=64), nullable=True),
        sa.Column("model", sa.String(length=128), nullable=True),
        sa.Column(
            "called_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("latency_ms", sa.Integer(), nullable=True),
        sa.Column("result", sa.String(length=24), nullable=False),
        sa.Column("tokens_in", sa.Integer(), nullable=True),
        sa.Column("tokens_out", sa.Integer(), nullable=True),
        sa.CheckConstraint(AGENTS, name=op.f("ck_agent_call_agent")),
        sa.CheckConstraint(
            "result IN ('answered', 'provider_failed', 'citation_failure', 'switched_off')",
            name=op.f("ck_agent_call_result"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_agent_call")),
    )
    op.create_index("ix_agent_call_called_at_agent", "agent_call", ["called_at", "agent"])
    # Append-only (function from migration 0002).
    op.execute(
        "CREATE TRIGGER agent_call_no_update_delete BEFORE UPDATE OR DELETE ON agent_call "
        "FOR EACH ROW EXECUTE FUNCTION reject_change_append_only()"
    )
    op.execute(
        "CREATE TRIGGER agent_call_no_truncate BEFORE TRUNCATE ON agent_call "
        "FOR EACH STATEMENT EXECUTE FUNCTION reject_change_append_only()"
    )

    op.drop_constraint(op.f("ck_agent_suggestion_agent"), "agent_suggestion", type_="check")
    op.create_check_constraint(op.f("ck_agent_suggestion_agent"), "agent_suggestion", AGENTS)
    op.add_column(
        "agent_suggestion",
        sa.Column(
            "output_kind",
            sa.String(length=32),
            server_default="kpi_draft",  # every suggestion so far is a KPI draft
            nullable=False,
        ),
    )
    op.alter_column("agent_suggestion", "output_kind", server_default=None)
    op.create_check_constraint(
        op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", "output_kind IN ('kpi_draft')"
    )
    op.alter_column("agent_suggestion", "input_text", existing_type=sa.Text(), nullable=True)
    op.add_column(
        "agent_suggestion", sa.Column("input_ref_type", sa.String(length=32), nullable=True)
    )
    op.add_column(
        "agent_suggestion", sa.Column("input_ref_id", sa.String(length=64), nullable=True)
    )
    op.create_check_constraint(
        op.f("ck_agent_suggestion_input"),
        "agent_suggestion",
        "input_text IS NOT NULL OR (input_ref_type IS NOT NULL AND input_ref_id IS NOT NULL)",
    )
    op.add_column("agent_suggestion", sa.Column("agent_call_id", sa.BigInteger(), nullable=True))
    op.create_foreign_key(
        op.f("fk_agent_suggestion_agent_call_id_agent_call"),
        "agent_suggestion",
        "agent_call",
        ["agent_call_id"],
        ["id"],
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint(
        op.f("fk_agent_suggestion_agent_call_id_agent_call"), "agent_suggestion", type_="foreignkey"
    )
    op.drop_column("agent_suggestion", "agent_call_id")
    op.drop_constraint(op.f("ck_agent_suggestion_input"), "agent_suggestion", type_="check")
    op.drop_column("agent_suggestion", "input_ref_id")
    op.drop_column("agent_suggestion", "input_ref_type")
    op.alter_column("agent_suggestion", "input_text", existing_type=sa.Text(), nullable=False)
    op.drop_constraint(op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", type_="check")
    op.drop_column("agent_suggestion", "output_kind")
    op.drop_constraint(op.f("ck_agent_suggestion_agent"), "agent_suggestion", type_="check")
    op.create_check_constraint(
        op.f("ck_agent_suggestion_agent"), "agent_suggestion", "agent IN ('goal')"
    )
    # Dropping the table drops its triggers.
    op.drop_index("ix_agent_call_called_at_agent", table_name="agent_call")
    op.drop_table("agent_call")
