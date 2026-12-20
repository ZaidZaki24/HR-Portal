"""The Increment Agent, slice 1 (plan R3-4C; plain BRD sections 10 and 11;
Developer BRD AGT-04 *; owner's answers A-262 to A-268).

- plan_rule_version kind increment_flags: the pay-equity flags' rules
  (A-263, A-267); a plan year may be approved without it.
- agent_call and agent_suggestion agent 'increment'; agent_suggestion output
  kind 'options_comparison' (shown, never kept or counted: A-264; the check
  matches the registry, as for every output).

No new table: the comparison and the flags are worked out when read and
nothing is stored (A-264, A-266).

Numbered 0035 after plan R3-5B's 0034: R3-4C held 0033 (A-277) but merged
second, and A-286 has the second renumber theirs.

Revision ID: 0035
Revises: 0034
Create Date: 2026-11-06
"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0035"
down_revision: str | Sequence[str] | None = "0034"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_RULE_KINDS = (
    "kind IN ('rating_scale', 'sti_tiers', 'sti_mix', 'payout_curve', 'matrix_design', "
    "'budgets', 'rounding', 'manifesto_criteria', 'sti_eligibility', 'asr_eligibility', "
    "'calibration_flags')"
)
NEW_RULE_KINDS = OLD_RULE_KINDS.replace(
    "'calibration_flags')", "'calibration_flags', 'increment_flags')"
)
OLD_AGENTS = "agent IN ('goal', 'feedback', 'voice', 'forecast', 'calibration', 'pay_explainer')"
NEW_AGENTS = OLD_AGENTS.replace("'pay_explainer')", "'pay_explainer', 'increment')")
AGENT_TABLES = ("agent_call", "agent_suggestion")
OLD_OUTPUT_KINDS = (
    "output_kind IN ('kpi_draft', 'summary_draft', 'tone_rewrite', 'slot_suggestion', "
    "'agenda', 'elt_note', 'discussion_prompts', 'pay_answer')"
)
NEW_OUTPUT_KINDS = OLD_OUTPUT_KINDS.replace("'pay_answer')", "'pay_answer', 'options_comparison')")


def _swap(table: str, name: str, condition: str, *, not_valid: bool = False) -> None:
    constraint = f"ck_{table}_{name}"
    op.drop_constraint(op.f(constraint), table, type_="check")
    if not_valid:
        op.execute(f"ALTER TABLE {table} ADD CONSTRAINT {constraint} CHECK ({condition}) NOT VALID")
    else:
        op.create_check_constraint(op.f(constraint), table, condition)


def upgrade() -> None:
    _swap("plan_rule_version", "kind", NEW_RULE_KINDS)
    for table in AGENT_TABLES:
        _swap(table, "agent", NEW_AGENTS)
    _swap("agent_suggestion", "output_kind", NEW_OUTPUT_KINDS)


def downgrade() -> None:
    # The call log refuses DELETE (0010) and is history: any Increment Agent
    # rows stay, so the old checks come back NOT VALID (new rows are checked,
    # old ones kept). Rule versions of the new kind go with it.
    _swap("agent_suggestion", "output_kind", OLD_OUTPUT_KINDS, not_valid=True)
    for table in AGENT_TABLES:
        _swap(table, "agent", OLD_AGENTS, not_valid=True)
    op.execute("DELETE FROM plan_rule_version WHERE kind = 'increment_flags'")
    _swap("plan_rule_version", "kind", OLD_RULE_KINDS)
