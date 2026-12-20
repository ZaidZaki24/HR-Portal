"""Plan R2-2C: the Feedback Agent (docs/domain_model.md, "Agents").

- agent_suggestion.output_kind gains the Feedback Agent's four outputs: the
  summary draft and the tone rewrite (counted in the acceptance report, A-67),
  a slot suggestion and the agenda's wording (kept, not counted).

Revision ID: 0013
Revises: 0012
Create Date: 2026-10-11
"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0013"
down_revision: str | Sequence[str] | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_KINDS = "output_kind IN ('kpi_draft')"
NEW_KINDS = (
    "output_kind IN ('kpi_draft', 'summary_draft', 'tone_rewrite', 'slot_suggestion', 'agenda')"
)


def upgrade() -> None:
    """Upgrade schema."""
    op.drop_constraint(op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", type_="check")
    op.create_check_constraint(
        op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", NEW_KINDS
    )


def downgrade() -> None:
    """Downgrade schema. Fails while a Feedback Agent suggestion exists: none
    is deleted here, and a summary may point to its draft."""
    op.drop_constraint(op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", type_="check")
    op.create_check_constraint(
        op.f("ck_agent_suggestion_output_kind"), "agent_suggestion", OLD_KINDS
    )
