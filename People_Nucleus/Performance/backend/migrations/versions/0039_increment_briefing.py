"""The Increment Agent, slice 2 (plan R3-4C; plain BRD sections 10 and 11;
Developer BRD AGT-04 *; owner's answers A-307 to A-311).

- agent_suggestion output kind 'sheet_briefing': the briefing of a pay review
  sheet (shown, never kept or counted, as slice 1's comparison: A-264; the
  check matches the registry, as for every output).

No new table: the briefing and its flags are worked out when read from the
pay review desk's own records and nothing is stored (A-308).

Revision ID: 0039
Revises: 0038
Create Date: 2026-11-11
"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0039"
down_revision: str | Sequence[str] | None = "0038"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_OUTPUT_KINDS = (
    "output_kind IN ('kpi_draft', 'summary_draft', 'tone_rewrite', 'slot_suggestion', "
    "'agenda', 'elt_note', 'discussion_prompts', 'pay_answer', 'options_comparison')"
)
NEW_OUTPUT_KINDS = OLD_OUTPUT_KINDS.replace(
    "'options_comparison')", "'options_comparison', 'sheet_briefing')"
)


def _swap(condition: str, *, not_valid: bool = False) -> None:
    constraint = "ck_agent_suggestion_output_kind"
    op.drop_constraint(op.f(constraint), "agent_suggestion", type_="check")
    if not_valid:
        op.execute(
            f"ALTER TABLE agent_suggestion ADD CONSTRAINT {constraint} CHECK ({condition}) "
            "NOT VALID"
        )
    else:
        op.create_check_constraint(op.f(constraint), "agent_suggestion", condition)


def upgrade() -> None:
    _swap(NEW_OUTPUT_KINDS)


def downgrade() -> None:
    # Any briefing rows stay (the call log is history); the old check comes
    # back NOT VALID so new rows are checked and old ones kept.
    _swap(OLD_OUTPUT_KINDS, not_valid=True)
