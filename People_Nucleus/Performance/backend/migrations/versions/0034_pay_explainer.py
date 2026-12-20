"""The Pay Explainer (plan R3-5B; plain BRD sections 11 and 13; Developer BRD
AGT-06 *; owner's answers A-282 to A-286).

- agent_call and agent_suggestion agent 'pay_explainer'; agent_suggestion
  output kind 'pay_answer'.
- pay_query: one question and the answer shown, with the facts it used, the
  calculations they were read from and how it was answered. Refuses UPDATE and
  TRUNCATE; DELETE stays for removing a test plan year, which cascades.

Numbered 0034 beside plan R3-4C's 0033 (A-286): this one revises 0032 until
0033 reaches `main`; whoever merges second changes `down_revision`.

Revision ID: 0034
Revises: 0032
Create Date: 2026-11-10
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0034"
down_revision: str | Sequence[str] | None = "0032"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_AGENTS = "agent IN ('goal', 'feedback', 'voice', 'forecast', 'calibration')"
NEW_AGENTS = "agent IN ('goal', 'feedback', 'voice', 'forecast', 'calibration', 'pay_explainer')"
AGENT_TABLES = ("agent_call", "agent_suggestion")
OLD_OUTPUT_KINDS = (
    "output_kind IN ('kpi_draft', 'summary_draft', 'tone_rewrite', 'slot_suggestion', "
    "'agenda', 'elt_note', 'discussion_prompts')"
)
NEW_OUTPUT_KINDS = OLD_OUTPUT_KINDS.replace(
    "'discussion_prompts')", "'discussion_prompts', 'pay_answer')"
)
TABLE = "pay_query"


def upgrade() -> None:
    """Upgrade schema."""
    for table in AGENT_TABLES:
        op.drop_constraint(op.f(f"ck_{table}_agent"), table, type_="check")
        op.create_check_constraint(op.f(f"ck_{table}_agent"), table, NEW_AGENTS)
    op.drop_constraint(op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", type_="check")
    op.create_check_constraint(
        op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", NEW_OUTPUT_KINDS
    )

    op.create_table(
        TABLE,
        sa.Column("id", sa.UUID(), server_default=sa.text("gen_random_uuid()"), nullable=False),
        sa.Column("plan_year", sa.Integer(), nullable=False),
        sa.Column("asker_ref", sa.String(length=64), nullable=False),
        sa.Column("subject_ref", sa.String(length=64), nullable=False),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("kind", sa.String(length=8), nullable=False),
        sa.Column("answer", sa.Text(), nullable=False),
        sa.Column("refusal_code", sa.String(length=16), nullable=True),
        sa.Column("sources", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("confidence_level", sa.String(length=8), nullable=True),
        sa.Column("confidence_reason", sa.Text(), nullable=True),
        sa.Column("provider", sa.String(length=32), nullable=True),
        sa.Column("model", sa.String(length=64), nullable=True),
        sa.Column("calculation_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("agent_call_id", sa.BigInteger(), nullable=True),
        sa.Column(
            "asked_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("clock_timestamp()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "kind IN ('answered', 'plain', 'refused')", name=op.f("ck_pay_query_kind")
        ),
        sa.CheckConstraint(
            "refusal_code IN ('compare', 'someone_else', 'future', 'opinion', 'instructions', "
            "'model') OR refusal_code IS NULL",
            name=op.f("ck_pay_query_refusal_code"),
        ),
        sa.CheckConstraint(
            "(kind = 'refused') = (refusal_code IS NOT NULL)", name=op.f("ck_pay_query_refused")
        ),
        sa.ForeignKeyConstraint(
            ["plan_year"],
            ["plan_year.year"],
            name=op.f("fk_pay_query_plan_year_plan_year"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["agent_call_id"], ["agent_call.id"], name=op.f("fk_pay_query_agent_call_id_agent_call")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pay_query")),
    )
    op.create_index("ix_pay_query_asker", TABLE, ["asker_ref", "asked_at"], unique=False)
    op.execute(
        f"CREATE TRIGGER {TABLE}_no_update BEFORE UPDATE ON {TABLE} "
        "FOR EACH ROW EXECUTE FUNCTION reject_change_append_only()"
    )
    op.execute(
        f"CREATE TRIGGER {TABLE}_no_truncate BEFORE TRUNCATE ON {TABLE} "
        "FOR EACH STATEMENT EXECUTE FUNCTION reject_change_append_only()"
    )


def downgrade() -> None:
    """Downgrade schema. Fails while a Pay Explainer call is logged: none is
    deleted here (the call log is append-only), as migration 0030."""
    # Its triggers go with it.
    op.drop_index("ix_pay_query_asker", table_name=TABLE)
    op.drop_table(TABLE)
    op.drop_constraint(op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", type_="check")
    op.create_check_constraint(
        op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", OLD_OUTPUT_KINDS
    )
    for table in AGENT_TABLES:
        op.drop_constraint(op.f(f"ck_{table}_agent"), table, type_="check")
        op.create_check_constraint(op.f(f"ck_{table}_agent"), table, OLD_AGENTS)
