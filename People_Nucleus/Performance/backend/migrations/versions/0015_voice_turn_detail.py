"""How a voice turn went (voice hardening VH-7, finding F-12).

- agent_call.detail (JSONB, optional): time to first words, model steps,
  the actions' names, why a sentence was withheld, whether the turn was
  interrupted, and an opaque id shared by the turns of one voice session.
  Never what was said.

Revision ID: 0015
Revises: 0014
Create Date: 2026-10-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "0015"
down_revision: str | Sequence[str] | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        "agent_call", sa.Column("detail", postgresql.JSONB(astext_type=sa.Text()), nullable=True)
    )


def downgrade() -> None:
    """Downgrade schema. The details go with the column; the calls stay."""
    op.drop_column("agent_call", "detail")
