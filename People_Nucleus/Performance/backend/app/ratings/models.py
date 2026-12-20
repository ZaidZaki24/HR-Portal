"""Ratings and their stages (plan R3-2A; docs/domain_model.md, "Release 3:
ratings"; plain BRD sections 4 and 8; Developer BRD rating, 5.1 to 5.3 *;
owner's answers A-189 to A-200 of 29 Oct 2026; the Calibration Authority
Matrix, plan R3-2D, A-312 to A-318 of 12 Nov 2026).

- rating: one person's rating of one plan year, the case its stages move
  through (RATING_MACHINE): proposed (S1), department calibrated (S2, the
  HOD), unit calibrated (S3, the division's CXO), ELT calibrated (S4, the
  Group CEO's sign-off), locked (S5, the CPO), acknowledged. "Released" is
  not stored: a locked rating is released once the CPO's ratings release
  date has passed (A-196).
- rating_version: every rating given, with its reason, the step it was
  given in and the "what" score's calculation at that moment (A-190). Never
  updated: a change is a new version, and the first is kept.
- rating_kpi_level: the manager's level for a qualitative KPI (A-190).
- rating_assessment: the "how", self and manager, a level and a comment per
  criterion of the plan year's `manifesto_criteria` (A-191). Each save is
  a new row; the newest of each kind counts.
- rating_exclusion: an HRBP's "not rated this year" and its undoing (A-193).
- rating_department_calibration (A-313): the HOD's approval of their
  department (S2).
- rating_unit_calibration, rating_year_step: the unit CXO's approval of the
  division (S3), the Group CEO's sign-off and the CPO's lock (A-313, A-314).
- rating_send_back (A-316): a rating returned to the stage below, with a
  comment; a return to the manager stays open until they give it again.
- rating_consultation (A-316): the manager's answer on an HOD's change to
  their team (consulted before the department is approved).
- rating_adjustment (A-314): the CPO's proposed change at the leadership
  table, agreed by the unit CXO or ruled on by the Group CEO.
- rating_acknowledgement: the person's acknowledgement and response (A-196).
- rating_dispute: the grievance case (A-197), through RATING_DISPUTE_MACHINE.
- rating_handover: the old manager's note when a person's manager changes
  (A-198), editable until the lock.
- rating_leave: long-leave periods an HRBP records (A-199); no rule acts on them.
- rating_pack_opened, rating_scrutiny, rating_concern, rating_flag (plan
  R3-2D slice 2, the matrix's guardrails): the proposer's opening of the
  evidence pack (P1), the HRBP's acknowledgement of a change that needs it
  (8c), the HRBP's concern carried to the next stage (8d), and the
  Calibration Agent's flags kept as records, each closed by a named person.

Migration 0024's triggers: the never-updated tables refuse UPDATE;
rating_leave, tied to no plan year, refuses DELETE; DELETE stays on the others
for removing a test plan year, which cascades (as pay_release_date).
"""

import uuid
from datetime import date, datetime

from sqlalchemy import (
    CheckConstraint,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models_base import Base, PersonRef, created_at, in_list, uuid_pk

RATING_CODES = ("EE", "ME", "NI", "U")  # section 8; not expanded (I-9)
# The Rating machine (section 8; Developer BRD 5.1 *): "released" is the date.
RATING_STATES = (
    "proposed",
    "dept_calibrated",
    "unit_calibrated",
    "elt_calibrated",
    "locked",
    "acknowledged",
)
# Who gave a version, as a step of the cycle (A-313, A-197). "skip_level" is
# kept for versions given before plan R3-2D removed that step (A-194).
RATING_STEPS = (
    "proposal",
    "skip_level",
    "department",
    "unit",
    "elt",
    "adjust",  # the CPO's proposed change, carried out by the unit CXO or the Group CEO (A-314)
    "dispute",
    "escalation",
)
# The matrix's fixed reason codes (section 8a; A-316). PROTECT is set by a
# long-leave rule only (none is on, O3); SENDBACK marks a return, no change.
REASON_CODES = (
    "EVID-KPI",
    "EVID-HOW",
    "EVID-NEW",
    "CONSIST",
    "DIST",
    "SCOPE",
    "PROTECT",
    "SENDBACK",
)
# A proposal rests on the evidence or the role's scope; a change may also
# bring a rating in line with peers or follow leadership's distribution.
PROPOSAL_REASON_CODES = ("EVID-KPI", "EVID-HOW", "EVID-NEW", "SCOPE")
CHANGE_REASON_CODES = ("EVID-KPI", "EVID-HOW", "EVID-NEW", "CONSIST", "DIST", "SCOPE")
SEND_BACK_TO = ("proposal", "department", "unit")
CONSULTATION_ANSWERS = ("agree", "disagree")
ADJUSTMENT_STATES = ("open", "referred", "agreed", "upheld", "declined", "withdrawn")
# A qualitative KPI's level (A-190), read off the year's slider.
KPI_LEVELS = ("below_threshold", "threshold", "target", "stretch")
ASSESSMENT_KINDS = ("self", "manager")
YEAR_STEPS = ("elt_calibrated", "locked")
# A-321: raised (waiting for the CPO's panel, or for the Group CEO where the
# person is a head of department or above), panel (appointed, hearing),
# closed (the outcome recorded, final). "decided" and "escalated" are A-197's,
# kept for cases from before: a decided case is over, an escalated one waits
# like a raised one.
DISPUTE_STATES = ("raised", "panel", "decided", "escalated", "closed")
DISPUTE_OPEN = ("raised", "panel", "escalated")
DISPUTE_OUTCOMES = ("stands", "changed")
# "A kind such as maternity" (A-199): built as proposed.
LEAVE_KINDS = ("maternity", "paternity", "medical", "other")

# The matrix's guardrails (plan R3-2D slice 2). Why a version needs the
# HRBP's acknowledgement (8c): two or more points, to or from U, DIST, further
# from the what score than the proposal, long leave recorded in the year.
SCRUTINY_REASONS = ("two_points", "to_or_from_u", "dist", "against_evidence", "long_leave")
# Where a rating sat when a flag was raised or a concern recorded, and the
# stage a concern travels to (the one whose owner closes it, 8d).
GUARDRAIL_STAGES = ("proposal", "department", "unit", "leadership")
CONCERN_STAGES = ("department", "unit", "leadership", "lock")
FLAG_KINDS = ("above_evidence", "below_evidence", "repeat", "override", "thin_evidence")
# open; closed by a named person (acted_on, dismissed) with one line; or
# cleared by the system once its facts no longer hold.
FLAG_STATES = ("open", "acted_on", "dismissed", "cleared")
FLAG_NOTE_MAX = 300  # "one line"
REASON_MAX = 1000
RESPONSE_MAX = 2000  # A-196
HANDOVER_MAX = 4000  # A-198
COMMENT_MAX = 2000


def _filled(column: str) -> str:
    return f"btrim({column}) <> ''"


class Rating(Base):
    __tablename__ = "rating"
    __table_args__ = (
        UniqueConstraint("plan_year", "person_ref"),
        CheckConstraint(in_list("status", RATING_STATES), name="status"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    status: Mapped[str] = mapped_column(String(16), server_default="proposed")
    # The "what" score worked out again when the CPO locked the year (A-190).
    locked_what_calculation_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("calculation.id")
    )
    created_at: Mapped[datetime] = created_at()


class RatingVersion(Base):
    __tablename__ = "rating_version"
    __table_args__ = (
        UniqueConstraint("rating_id", "version_no"),
        CheckConstraint(in_list("code", RATING_CODES), name="code"),
        CheckConstraint(in_list("step", RATING_STEPS), name="step"),
        CheckConstraint(_filled("reason"), name="reason"),
        CheckConstraint(
            f"reason_code IS NULL OR {in_list('reason_code', REASON_CODES)}", name="reason_code"
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    rating_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("rating.id", ondelete="CASCADE"))
    version_no: Mapped[int]
    code: Mapped[str] = mapped_column(String(2))
    reason: Mapped[str] = mapped_column(Text)
    step: Mapped[str] = mapped_column(String(16))
    # None: the "what" score could not be worked out then (no slider for the year).
    what_calculation_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("calculation.id"))
    changed_by: Mapped[str] = mapped_column(PersonRef)
    changed_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())
    # A-316: one of REASON_CODES; None on versions given before plan R3-2D and
    # on dispute decisions.
    reason_code: Mapped[str | None] = mapped_column(String(16))


class RatingKpiLevel(Base):
    __tablename__ = "rating_kpi_level"
    __table_args__ = (
        CheckConstraint(in_list("level", KPI_LEVELS), name="level"),
        CheckConstraint(_filled("reason"), name="reason"),
        Index(None, "kpi_id", "set_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    kpi_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("kpi.id", ondelete="CASCADE"))
    level: Mapped[str] = mapped_column(String(16))
    reason: Mapped[str] = mapped_column(Text)
    set_by: Mapped[str] = mapped_column(PersonRef)
    set_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())


class RatingAssessment(Base):
    __tablename__ = "rating_assessment"
    __table_args__ = (
        CheckConstraint(in_list("kind", ASSESSMENT_KINDS), name="kind"),
        Index(None, "plan_year", "person_ref", "kind", "saved_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    person_ref: Mapped[str] = mapped_column(PersonRef)  # who is assessed
    kind: Mapped[str] = mapped_column(String(8))
    author_person_ref: Mapped[str] = mapped_column(PersonRef)
    # The manifesto_criteria version the form was built from.
    criteria_version: Mapped[int]
    # [{"criterion": code, "level": code, "comment": text}], in the criteria's order.
    answers: Mapped[list] = mapped_column(JSONB)
    saved_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())


class RatingExclusion(Base):
    __tablename__ = "rating_exclusion"
    __table_args__ = (
        CheckConstraint(_filled("reason"), name="reason"),
        Index(None, "plan_year", "person_ref", "set_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    excluded: Mapped[bool]  # False: the exclusion is undone
    reason: Mapped[str] = mapped_column(Text)
    set_by: Mapped[str] = mapped_column(PersonRef)
    set_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())


class RatingDepartmentCalibration(Base):
    """The HOD's approval of their department (S2, A-313). A department may
    be approved again for ratings returned to it; each approval is a row."""

    __tablename__ = "rating_department_calibration"
    __table_args__ = (Index(None, "plan_year", "hod_person_ref"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    hod_person_ref: Mapped[str] = mapped_column(PersonRef)
    people: Mapped[int]  # how many ratings the approval moved
    marked_by: Mapped[str] = mapped_column(PersonRef)
    marked_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())


class RatingUnitCalibration(Base):
    """The unit CXO's approval of the division (S3; A-195, A-313). A unit may
    be marked again for ratings that reached it after its first mark; each
    mark is a row."""

    __tablename__ = "rating_unit_calibration"
    __table_args__ = (Index(None, "plan_year", "unit_ref"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    unit_ref: Mapped[str] = mapped_column(String(64))
    people: Mapped[int]  # how many ratings the mark moved
    marked_by: Mapped[str] = mapped_column(PersonRef)
    marked_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())


class RatingYearStep(Base):
    """The Group CEO's sign-off of the leadership table (step elt_calibrated;
    again for ratings that reached it after the first, A-314) and the CPO's
    lock, once (A-195)."""

    __tablename__ = "rating_year_step"
    __table_args__ = (
        CheckConstraint(in_list("step", YEAR_STEPS), name="step"),
        Index(
            "uq_rating_year_step_one_lock",
            "plan_year",
            unique=True,
            postgresql_where="step = 'locked'",
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    step: Mapped[str] = mapped_column(String(16))
    people: Mapped[int]
    marked_by: Mapped[str] = mapped_column(PersonRef)
    marked_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())


class RatingSendBack(Base):
    """A rating returned from the stage it was at to the one below it, with a
    comment (A-316). Only the ratings returned reopen. A return to the
    manager (`to_stage` proposal) is open until the manager gives the rating
    again; the others move the rating's status back."""

    __tablename__ = "rating_send_back"
    __table_args__ = (
        CheckConstraint(in_list("to_stage", SEND_BACK_TO), name="to_stage"),
        CheckConstraint(_filled("comment"), name="comment"),
        Index(None, "rating_id", "sent_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    rating_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("rating.id", ondelete="CASCADE"))
    from_status: Mapped[str] = mapped_column(String(16))
    to_stage: Mapped[str] = mapped_column(String(16))
    comment: Mapped[str] = mapped_column(Text)
    sent_by: Mapped[str] = mapped_column(PersonRef)
    sent_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())


class RatingConsultation(Base):
    """The direct manager is consulted on an HOD's change to their team's
    rating (the matrix's C at S2, A-316): the department is not approved
    while the newest such change waits for the manager's answer."""

    __tablename__ = "rating_consultation"
    __table_args__ = (
        CheckConstraint(
            f"answer IS NULL OR {in_list('answer', CONSULTATION_ANSWERS)}", name="answer"
        ),
        CheckConstraint("(answer IS NULL) = (answered_at IS NULL)", name="answered"),
        CheckConstraint(
            f"comment IS NULL OR (btrim(comment) <> '' AND length(comment) <= {COMMENT_MAX})",
            name="comment",
        ),
        Index(None, "manager_person_ref"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    version_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("rating_version.id", ondelete="CASCADE"), unique=True
    )
    manager_person_ref: Mapped[str] = mapped_column(PersonRef)
    asked_at: Mapped[datetime] = created_at()
    answer: Mapped[str | None] = mapped_column(String(16))
    comment: Mapped[str | None] = mapped_column(Text)
    answered_at: Mapped[datetime | None]


class RatingAdjustment(Base):
    """The CPO's proposed change at the leadership table (S4, A-314). It
    takes effect when the unit CXO agrees (open -> agreed) or, where they
    disagree or no unit CXO covers the person, by the Group CEO's ruling
    (referred -> upheld or declined). Both positions are kept."""

    __tablename__ = "rating_adjustment"
    __table_args__ = (
        CheckConstraint(in_list("status", ADJUSTMENT_STATES), name="status"),
        CheckConstraint(in_list("code", RATING_CODES), name="code"),
        CheckConstraint(in_list("reason_code", CHANGE_REASON_CODES), name="reason_code"),
        CheckConstraint(_filled("comment"), name="comment"),
        CheckConstraint("cxo_comment IS NULL OR cxo_answered_at IS NOT NULL", name="cxo_answer"),
        CheckConstraint(
            "(ruled_by IS NULL) = (ruled_at IS NULL) AND (ruled_by IS NULL) = "
            "(ruling_comment IS NULL)",
            name="ruling",
        ),
        CheckConstraint(
            "(status IN ('agreed', 'upheld')) = (version_id IS NOT NULL)", name="version"
        ),
        Index(None, "rating_id", "proposed_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    rating_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("rating.id", ondelete="CASCADE"))
    status: Mapped[str] = mapped_column(String(16), server_default="open")
    # The rating's version when proposed: it is carried out only if that still stands.
    against_version_no: Mapped[int]
    code: Mapped[str] = mapped_column(String(2))
    reason_code: Mapped[str] = mapped_column(String(16))
    comment: Mapped[str] = mapped_column(Text)
    proposed_by: Mapped[str] = mapped_column(PersonRef)
    proposed_at: Mapped[datetime] = created_at()
    # The unit CXO asked to agree; None when it goes straight to the Group CEO.
    cxo_person_ref: Mapped[str | None] = mapped_column(PersonRef)
    cxo_comment: Mapped[str | None] = mapped_column(Text)
    cxo_answered_at: Mapped[datetime | None]
    ruled_by: Mapped[str | None] = mapped_column(PersonRef)
    ruling_comment: Mapped[str | None] = mapped_column(Text)
    ruled_at: Mapped[datetime | None]
    withdrawn_at: Mapped[datetime | None]
    # The version that carried it out (agreed or upheld).
    version_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("rating_version.id", ondelete="CASCADE")
    )


class RatingAcknowledgement(Base):
    __tablename__ = "rating_acknowledgement"
    __table_args__ = (
        CheckConstraint(
            f"response IS NULL OR (btrim(response) <> '' AND length(response) <= {RESPONSE_MAX})",
            name="response",
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    rating_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("rating.id", ondelete="CASCADE"), unique=True
    )
    response: Mapped[str | None] = mapped_column(Text)
    acknowledged_at: Mapped[datetime] = created_at()


class RatingDispute(Base):
    """One dispute per rating (A-197, A-321). Each stage fills its columns once."""

    __tablename__ = "rating_dispute"
    __table_args__ = (
        CheckConstraint(in_list("status", DISPUTE_STATES), name="status"),
        CheckConstraint(_filled("reason"), name="reason"),
        CheckConstraint(
            "(decided_by IS NULL) = (decided_at IS NULL) AND (decided_by IS NULL) = "
            "(outcome IS NULL) AND (decided_by IS NULL) = "
            "(btrim(coalesce(decision_reason, '')) = '') "
            "AND (status NOT IN ('decided', 'escalated') OR decided_by IS NOT NULL)",
            name="decided",
        ),
        CheckConstraint(
            "(escalated_at IS NOT NULL) = (btrim(coalesce(escalation_reason, '')) <> '')",
            name="escalated",
        ),
        CheckConstraint(
            "(final_by IS NULL) = (final_at IS NULL) AND (final_by IS NULL) = "
            "(final_outcome IS NULL) AND (final_by IS NULL) = (final_reason IS NULL)",
            name="final",
        ),
        CheckConstraint("(status = 'closed') = (final_by IS NOT NULL)", name="closed"),
        CheckConstraint(
            "(panel_hrbp_person_ref IS NULL) = (panel_leader_person_ref IS NULL) "
            "AND (panel_hrbp_person_ref IS NULL) = (panel_appointed_by IS NULL) "
            "AND (panel_hrbp_person_ref IS NULL) = (panel_appointed_at IS NULL) "
            "AND (status <> 'panel' OR panel_hrbp_person_ref IS NOT NULL) "
            "AND (panel_hrbp_person_ref IS NULL "
            "OR panel_hrbp_person_ref <> panel_leader_person_ref)",
            name="panel",
        ),
        CheckConstraint(
            "(statement_by IS NULL) = (statement_at IS NULL) AND (statement_by IS NULL) = "
            "(btrim(coalesce(statement, '')) = '')",
            name="statement",
        ),
        CheckConstraint(
            f"{in_list('outcome', DISPUTE_OUTCOMES)} OR outcome IS NULL", name="outcome"
        ),
        CheckConstraint(
            f"{in_list('final_outcome', DISPUTE_OUTCOMES)} OR final_outcome IS NULL",
            name="final_outcome",
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    rating_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("rating.id", ondelete="CASCADE"), unique=True
    )
    status: Mapped[str] = mapped_column(String(16), server_default="raised")
    # The person's case: which evidence they think was missed (A-321).
    reason: Mapped[str] = mapped_column(Text)
    raised_at: Mapped[datetime] = created_at()
    # A-197 (cases from before A-321): the HRBP's record of the decision taken
    # with the skip-level, named; and the person's escalation to the CPO.
    decided_by: Mapped[str | None] = mapped_column(PersonRef)
    skip_level_person_ref: Mapped[str | None] = mapped_column(PersonRef)
    outcome: Mapped[str | None] = mapped_column(String(16))
    decision_reason: Mapped[str | None] = mapped_column(Text)
    decided_at: Mapped[datetime | None]
    escalation_reason: Mapped[str | None] = mapped_column(Text)
    escalated_at: Mapped[datetime | None]
    # A-321, A-322: the panel the CPO appoints, an HRBP and a senior leader.
    panel_hrbp_person_ref: Mapped[str | None] = mapped_column(PersonRef)
    panel_leader_person_ref: Mapped[str | None] = mapped_column(PersonRef)
    panel_appointed_by: Mapped[str | None] = mapped_column(PersonRef)
    panel_appointed_at: Mapped[datetime | None]
    # The manager's statement (the matrix's S8: the manager gives a statement).
    statement: Mapped[str | None] = mapped_column(Text)
    statement_by: Mapped[str | None] = mapped_column(PersonRef)
    statement_at: Mapped[datetime | None]
    # The outcome, final: recorded by the panel's HRBP, or by the Group CEO for a
    # head of department or above (A-321); the CPO's on an A-197 escalation.
    final_by: Mapped[str | None] = mapped_column(PersonRef)
    final_outcome: Mapped[str | None] = mapped_column(String(16))
    final_reason: Mapped[str | None] = mapped_column(Text)
    final_at: Mapped[datetime | None]


class RatingHandover(Base):
    """A manager change seen by the daily access refresh (A-198): the person,
    who managed them before (the writer) and after, and the note."""

    __tablename__ = "rating_handover"
    __table_args__ = (
        CheckConstraint(
            f"note IS NULL OR (btrim(note) <> '' AND length(note) <= {HANDOVER_MAX})",
            name="note",
        ),
        CheckConstraint("(note IS NULL) = (written_at IS NULL)", name="written"),
        Index(None, "plan_year", "person_ref"),
        Index(None, "writer_person_ref"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    writer_person_ref: Mapped[str] = mapped_column(PersonRef)  # the old manager
    new_manager_person_ref: Mapped[str | None] = mapped_column(PersonRef)
    asked_at: Mapped[datetime] = created_at()
    note: Mapped[str | None] = mapped_column(Text)
    written_at: Mapped[datetime | None]


class RatingLeave(Base):
    __tablename__ = "rating_leave"
    __table_args__ = (
        CheckConstraint(in_list("kind", LEAVE_KINDS), name="kind"),
        CheckConstraint("ends_on >= starts_on", name="dates"),
        CheckConstraint(
            "(withdrawn_by IS NULL) = (withdrawn_at IS NULL) AND (withdrawn_by IS NULL) = "
            "(btrim(coalesce(withdraw_reason, '')) = '')",
            name="withdrawn",
        ),
        CheckConstraint("recorded_by <> person_ref", name="not_self"),
        Index(None, "person_ref"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    person_ref: Mapped[str] = mapped_column(PersonRef)
    kind: Mapped[str] = mapped_column(String(16))
    starts_on: Mapped[date]
    ends_on: Mapped[date]
    note: Mapped[str | None] = mapped_column(Text)
    recorded_by: Mapped[str] = mapped_column(PersonRef)
    recorded_at: Mapped[datetime] = created_at()
    withdrawn_by: Mapped[str | None] = mapped_column(PersonRef)
    withdrawn_at: Mapped[datetime | None]
    withdraw_reason: Mapped[str | None] = mapped_column(Text)


# ---- the guardrails (plan R3-2D slice 2) ---------------------------------------------------


class RatingPackOpened(Base):
    """Evidence before opinion (the matrix's P1): the proposer opened the
    person's evidence pack before proposing. One row per year, person and
    proposer; kept as written."""

    __tablename__ = "rating_pack_opened"
    __table_args__ = (UniqueConstraint("plan_year", "person_ref", "opened_by"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    plan_year: Mapped[int] = mapped_column(ForeignKey("plan_year.year", ondelete="CASCADE"))
    person_ref: Mapped[str] = mapped_column(PersonRef)
    opened_by: Mapped[str] = mapped_column(PersonRef)
    opened_at: Mapped[datetime] = created_at()


class RatingScrutiny(Base):
    """A version the HRBP covering the person must acknowledge (8c): they
    cannot refuse it, and the next stage's approval waits for it."""

    __tablename__ = "rating_scrutiny"
    __table_args__ = (
        CheckConstraint(
            "cardinality(reasons) > 0 AND reasons <@ ARRAY["
            + ", ".join(f"'{r}'" for r in SCRUTINY_REASONS)
            + "]::varchar[]",
            name="reasons",
        ),
        CheckConstraint(
            "(acknowledged_by IS NULL) = (acknowledged_at IS NULL)", name="acknowledged"
        ),
        CheckConstraint(
            f"comment IS NULL OR (acknowledged_at IS NOT NULL AND btrim(comment) <> '' "
            f"AND length(comment) <= {COMMENT_MAX})",
            name="comment",
        ),
        Index(None, "rating_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    rating_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("rating.id", ondelete="CASCADE"))
    version_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("rating_version.id", ondelete="CASCADE"), unique=True
    )
    reasons: Mapped[list[str]] = mapped_column(ARRAY(String(32)))
    raised_at: Mapped[datetime] = created_at()
    acknowledged_by: Mapped[str | None] = mapped_column(PersonRef)
    acknowledged_at: Mapped[datetime | None]
    comment: Mapped[str | None] = mapped_column(Text)


class RatingConcern(Base):
    """The HRBP's concern on a rating (8d): recorded at one stage, it
    travels to the next, whose owner closes it with a note before that stage
    closes."""

    __tablename__ = "rating_concern"
    __table_args__ = (
        CheckConstraint(in_list("raised_at_stage", GUARDRAIL_STAGES), name="raised_at_stage"),
        CheckConstraint(in_list("for_stage", CONCERN_STAGES), name="for_stage"),
        CheckConstraint(
            f"btrim(concern) <> '' AND length(concern) <= {COMMENT_MAX}", name="concern"
        ),
        CheckConstraint(
            "(closed_by IS NULL) = (closed_at IS NULL) AND (closed_by IS NULL) = "
            "(close_note IS NULL)",
            name="closed",
        ),
        CheckConstraint(
            f"close_note IS NULL OR (btrim(close_note) <> '' AND length(close_note) <= "
            f"{COMMENT_MAX})",
            name="close_note",
        ),
        Index(None, "rating_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    rating_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("rating.id", ondelete="CASCADE"))
    raised_by: Mapped[str] = mapped_column(PersonRef)
    raised_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())
    raised_at_stage: Mapped[str] = mapped_column(String(16))
    for_stage: Mapped[str] = mapped_column(String(16))
    concern: Mapped[str] = mapped_column(Text)
    closed_by: Mapped[str | None] = mapped_column(PersonRef)
    closed_at: Mapped[datetime | None]
    close_note: Mapped[str | None] = mapped_column(Text)


class RatingFlag(Base):
    """One of the Calibration Agent's flags on a rating, kept as a record:
    raised by the year's `calibration_flags` rules (never a model), closed by
    a named person (acted on or dismissed, one line), or cleared once its
    facts no longer hold. A closed flag opens again only when its facts
    change (a new fingerprint). No stage closes with an open one."""

    __tablename__ = "rating_flag"
    __table_args__ = (
        CheckConstraint(in_list("kind", FLAG_KINDS), name="kind"),
        CheckConstraint(in_list("status", FLAG_STATES), name="status"),
        CheckConstraint(in_list("stage", GUARDRAIL_STAGES), name="stage"),
        CheckConstraint(
            "(status = 'open') = (closed_at IS NULL) AND "
            "(status IN ('acted_on', 'dismissed')) = (closed_by IS NOT NULL) AND "
            "(closed_by IS NULL) = (note IS NULL)",
            name="closed",
        ),
        CheckConstraint(
            f"note IS NULL OR (btrim(note) <> '' AND length(note) <= {FLAG_NOTE_MAX})",
            name="note",
        ),
        Index(None, "rating_id", "kind"),
        Index(
            "uq_rating_flag_open",
            "rating_id",
            "kind",
            unique=True,
            postgresql_where=text("status = 'open'"),
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    rating_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("rating.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(32))
    words: Mapped[str] = mapped_column(Text)
    sources: Mapped[list[str]] = mapped_column(JSONB)
    fingerprint: Mapped[str] = mapped_column(String(64))
    stage: Mapped[str] = mapped_column(String(16))
    raised_at: Mapped[datetime] = mapped_column(server_default=func.clock_timestamp())
    status: Mapped[str] = mapped_column(String(16), server_default="open")
    closed_by: Mapped[str | None] = mapped_column(PersonRef)
    closed_at: Mapped[datetime | None]
    note: Mapped[str | None] = mapped_column(Text)
