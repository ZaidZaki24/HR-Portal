"""Feedback and check-ins (docs/domain_model.md, "Release 2: feedback and
check-ins"). Plan R2-1A defines the records; R2-2A and R2-2B build on them.

Append-only (a trigger rejects UPDATE, DELETE and TRUNCATE, migration 0009):
consent taps, sent summaries, the employee's responses and feedback items.
A change is a new row, so what each person saw and said is kept (A-31, A-32).
Transcripts are the exception: they are deleted when the summary is confirmed
or after `transcript_keep_days` (section 6; P-05), and held encrypted
(app/checkins/transcripts.py; T-15).
"""

import uuid
from datetime import datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Identity,
    Index,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    false,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, created_at, in_list, uuid_pk

# Check-in state machine (CHECKIN_MACHINE in app/platform/workflow.py). No
# cancelled state: a check-in is rescheduled, never cancelled (A-33).
CHECKIN_STATES = ("proposed", "scheduled", "held", "summarised", "confirmed")
# Chosen by the organiser when the meeting starts (section 6; R-02).
CHECKIN_MODES = ("notes_only", "record")
CONSENT_ACTIONS = ("given", "withdrawn")
RESPONSE_KINDS = ("confirm", "comment")
FEEDBACK_KINDS = ("self_reflection", "manager", "peer", "upward")
TRANSCRIPT_SOURCES = ("stand_in", "microsoft_graph")


class CheckIn(Base):
    """One check-in between an employee and their line manager (section 6).

    The manager books it and is its organiser (R-02); `manager_person_ref`
    is who took part, kept even if the employee later changes manager.
    """

    __tablename__ = "check_in"
    __table_args__ = (
        CheckConstraint(in_list("status", CHECKIN_STATES), name="status"),
        CheckConstraint(f"mode IS NULL OR {in_list('mode', CHECKIN_MODES)}", name="mode"),
        CheckConstraint("employee_person_ref <> manager_person_ref", name="two_people"),
        CheckConstraint("ends_at > starts_at", name="ends_after_starts"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    employee_person_ref: Mapped[str] = mapped_column(PersonRef, index=True)
    manager_person_ref: Mapped[str] = mapped_column(PersonRef, index=True)
    status: Mapped[str] = mapped_column(String(16), server_default="proposed")
    starts_at: Mapped[datetime]
    ends_at: Mapped[datetime]
    # The Teams meeting's id from the Microsoft 365 interface (plan R2-1C).
    meeting_ref: Mapped[str | None] = mapped_column(String(256))
    # The Teams join link, and whether recording is on now (plan R2-2B).
    join_url: Mapped[str | None] = mapped_column(Text)
    recording_on: Mapped[bool] = mapped_column(server_default=false())
    mode: Mapped[str | None] = mapped_column(String(16))
    held_at: Mapped[datetime | None]
    confirmed_at: Mapped[datetime | None]
    created_by: Mapped[str] = mapped_column(PersonRef)
    created_at: Mapped[datetime] = created_at()


class CheckInConsent(Base):
    """One consent tap: given or withdrawn. Recording is allowed only while
    both people's latest tap is "given"; either may withdraw at any point
    (section 6; FBK-06 *). Append-only."""

    __tablename__ = "check_in_consent"
    __table_args__ = (
        CheckConstraint(in_list("action", CONSENT_ACTIONS), name="action"),
        Index(None, "check_in_id", "person_ref"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    check_in_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("check_in.id"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    action: Mapped[str] = mapped_column(String(16))
    at: Mapped[datetime] = created_at()


class CheckInSummary(Base):
    """One version of a check-in's summary, as the manager sent it (section
    6): what went well, what to improve, actions with owners and dates, and
    any disagreement in each person's own words (FBK-09 *). Sending again
    after the employee's comment is a new version (A-32). Append-only."""

    __tablename__ = "check_in_summary"
    __table_args__ = (UniqueConstraint("check_in_id", "version_no"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    check_in_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("check_in.id"))
    version_no: Mapped[int]
    went_well: Mapped[str] = mapped_column(Text)
    to_improve: Mapped[str] = mapped_column(Text)
    # [{text, owner_person_ref, due_date}]
    actions: Mapped[list] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    # [{person_ref, words}]
    disagreements: Mapped[list] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))
    # The Feedback Agent's draft it started from, if any (plan R2-2C).
    agent_suggestion_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("agent_suggestion.id"))
    sent_by: Mapped[str] = mapped_column(PersonRef)
    sent_at: Mapped[datetime] = created_at()


class CheckInSummaryKpi(Base):
    """A KPI a summary relates to: confirmed summaries are evidence for the
    rating (section 6; F29)."""

    __tablename__ = "check_in_summary_kpi"

    summary_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("check_in_summary.id"), primary_key=True
    )
    kpi_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("kpi.id"), primary_key=True, index=True)


class CheckInResponse(Base):
    """The employee's answer to a sent summary: confirm (optionally with a
    comment) or comment without confirming (section 6; A-32). Append-only."""

    __tablename__ = "check_in_response"
    __table_args__ = (
        CheckConstraint(in_list("kind", RESPONSE_KINDS), name="kind"),
        CheckConstraint("kind = 'confirm' OR comment IS NOT NULL", name="comment_given"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(always=False), primary_key=True)
    check_in_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("check_in.id"), index=True)
    summary_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("check_in_summary.id"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    kind: Mapped[str] = mapped_column(String(16))
    comment: Mapped[str | None] = mapped_column(Text)
    at: Mapped[datetime] = created_at()


class Transcript(Base):
    """A consented check-in transcript, encrypted with its own key (SEC-08 *;
    T-15). The key is stored wrapped by the master key from the environment;
    deleting the row deletes the key. Used only to draft the summary, then
    deleted (section 6; P-05). Never in the audit log."""

    __tablename__ = "transcript"
    __table_args__ = (CheckConstraint(in_list("source", TRANSCRIPT_SOURCES), name="source"),)

    check_in_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("check_in.id"), primary_key=True)
    ciphertext: Mapped[bytes] = mapped_column(LargeBinary)
    nonce: Mapped[bytes] = mapped_column(LargeBinary)
    wrapped_key: Mapped[bytes] = mapped_column(LargeBinary)
    key_nonce: Mapped[bytes] = mapped_column(LargeBinary)
    # Which master key wrapped the data key, so the master key can be rotated.
    key_id: Mapped[str] = mapped_column(String(64))
    language: Mapped[str | None] = mapped_column(String(16))
    source: Mapped[str] = mapped_column(String(32))
    received_at: Mapped[datetime] = created_at()


class FeedbackRequest(Base):
    """Named people asked for feedback on a KPI (section 6; F23). Asked by
    the KPI's owner or their line manager (A-34)."""

    __tablename__ = "feedback_request"

    id: Mapped[uuid.UUID] = uuid_pk()
    requester_person_ref: Mapped[str] = mapped_column(PersonRef, index=True)
    # The KPI's owner: the person the feedback will be about.
    subject_person_ref: Mapped[str] = mapped_column(PersonRef, index=True)
    kpi_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("kpi.id"), index=True)
    message: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = created_at()


class FeedbackRequestRecipient(Base):
    """One person asked. Reminders after 5 and 10 working days (A-36) look
    here and in `notification`, as the KPI nudges do (plan 3B)."""

    __tablename__ = "feedback_request_recipient"
    __table_args__ = (UniqueConstraint("request_id", "person_ref"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    request_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("feedback_request.id"))
    person_ref: Mapped[str] = mapped_column(PersonRef, index=True)
    answered_item_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("feedback_item.id"))


class FeedbackItem(Base):
    """One piece of feedback of the four kinds in section 6. Never edited or
    deleted once given; the giver always sees it (A-31). Append-only.

    - self_reflection: giver and receiver are the same person.
    - manager, peer, upward: two different people. For upward, the receiver
      is the giver's manager, and `upward_round` (e.g. "2027-H1") groups the
      twice-yearly pulse whose combined view needs three answers (C-02).
    - `show_name`: the peer's choice whether the employee sees their name.
    """

    __tablename__ = "feedback_item"
    __table_args__ = (
        CheckConstraint(in_list("kind", FEEDBACK_KINDS), name="kind"),
        CheckConstraint(
            "(kind = 'self_reflection') = (giver_person_ref = receiver_person_ref)",
            name="giver_receiver",
        ),
        CheckConstraint("(kind = 'upward') = (upward_round IS NOT NULL)", name="upward_round"),
        CheckConstraint("kind = 'peer' OR NOT show_name", name="show_name_peer_only"),
        Index(None, "receiver_person_ref", "kind"),
        # One upward answer per giver, per manager, per round (plan R2-2A).
        Index(
            "uq_feedback_item_upward_once",
            "giver_person_ref",
            "receiver_person_ref",
            "upward_round",
            unique=True,
            postgresql_where=text("kind = 'upward'"),
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    kind: Mapped[str] = mapped_column(String(16))
    giver_person_ref: Mapped[str] = mapped_column(PersonRef, index=True)
    receiver_person_ref: Mapped[str] = mapped_column(PersonRef)
    kpi_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("kpi.id"), index=True)
    text: Mapped[str] = mapped_column(Text)
    show_name: Mapped[bool] = mapped_column(server_default=false())
    request_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("feedback_request.id"))
    upward_round: Mapped[str | None] = mapped_column(String(16))
    created_at: Mapped[datetime] = created_at()
