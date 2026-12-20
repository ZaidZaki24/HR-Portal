"""What the voice assistant read in a conversation, while it lasts (VR-1;
owner, 21 Oct 2026, A-109).

- voice_conversation: one live voice session's transcript, encrypted with a
  key derived from the session's token (never stored). Deleted when the
  panel closes, when the person opens a new session, and at the latest when
  the session expires (a purge every 5 minutes).

Revision ID: 0017
Revises: 0016
Create Date: 2026-10-21
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0017"
down_revision: str | Sequence[str] | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "voice_conversation",
        sa.Column("key", sa.String(length=64), nullable=False),
        sa.Column("person_ref", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("nonce", sa.LargeBinary(), nullable=False),
        sa.Column("ciphertext", sa.LargeBinary(), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("key", name=op.f("pk_voice_conversation")),
    )
    op.create_index(op.f("ix_voice_conversation_person_ref"), "voice_conversation", ["person_ref"])
    op.create_index(op.f("ix_voice_conversation_expires_at"), "voice_conversation", ["expires_at"])


def downgrade() -> None:
    """Downgrade schema. Live transcripts go with the table."""
    op.drop_index(op.f("ix_voice_conversation_expires_at"), table_name="voice_conversation")
    op.drop_index(op.f("ix_voice_conversation_person_ref"), table_name="voice_conversation")
    op.drop_table("voice_conversation")
