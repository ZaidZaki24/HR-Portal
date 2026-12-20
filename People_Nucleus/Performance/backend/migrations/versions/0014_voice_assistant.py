"""The voice assistant (A-86, A-87; owner, 16 Oct 2026).

- agent_call.agent and agent_suggestion.agent allow "voice": each spoken
  turn is logged as a call (A-44), like every other agent.

Revision ID: 0014
Revises: 0013
Create Date: 2026-10-16
"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0014"
down_revision: str | Sequence[str] | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_AGENTS = "agent IN ('goal', 'feedback', 'forecast')"
NEW_AGENTS = "agent IN ('goal', 'feedback', 'voice', 'forecast')"
TABLES = ("agent_call", "agent_suggestion")


def upgrade() -> None:
    """Upgrade schema."""
    for table in TABLES:
        op.drop_constraint(op.f(f"ck_{table}_agent"), table, type_="check")
        op.create_check_constraint(op.f(f"ck_{table}_agent"), table, NEW_AGENTS)


def downgrade() -> None:
    """Downgrade schema. Fails while a voice call is logged: none is deleted
    here (the call log is append-only)."""
    for table in TABLES:
        op.drop_constraint(op.f(f"ck_{table}_agent"), table, type_="check")
        op.create_check_constraint(op.f(f"ck_{table}_agent"), table, OLD_AGENTS)
