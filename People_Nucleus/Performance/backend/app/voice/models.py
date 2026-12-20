"""What the voice assistant read in a conversation, kept only while it lasts
(VR-1; owner, 21 Oct 2026, A-109)."""

from datetime import datetime

from sqlalchemy import LargeBinary, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, created_at


class VoiceConversation(Base):
    """One live voice session's transcript: the person's words, what Alex
    said, and the actions it ran with what they returned. Encrypted with a
    key derived from the session's own token, which is never stored, so the
    row alone cannot be read. Deleted when the panel closes, when the person
    opens a new session (every page load), and at the latest when the
    session expires. Never part of the audit log or the call log."""

    __tablename__ = "voice_conversation"

    # SHA-256 of the voice-session token, never the token itself.
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    person_ref: Mapped[str] = mapped_column(PersonRef, index=True)
    expires_at: Mapped[datetime] = mapped_column(index=True)
    nonce: Mapped[bytes] = mapped_column(LargeBinary)
    ciphertext: Mapped[bytes] = mapped_column(LargeBinary)
    updated_at: Mapped[datetime] = created_at()
