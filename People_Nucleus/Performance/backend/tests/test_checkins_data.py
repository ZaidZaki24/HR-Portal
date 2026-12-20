"""Release 2's records (plan R2-1A; docs/domain_model.md, "Release 2"): the
database's own rules, the Check-in machine, and transcripts stored
encrypted, read by the two people in the meeting only, every other read and
every deletion logged (sections 6, 12, 13; SEC-08 *; T-15)."""

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from app.checkins import transcripts
from app.checkins.models import (
    CheckIn,
    CheckInConsent,
    CheckInResponse,
    CheckInSummary,
    FeedbackItem,
    Transcript,
)
from app.config import get_settings
from app.platform import workflow
from app.platform.access import DataClass, Resource
from app.platform.access_policy import COMMIT_READS, KIND_CHECK_IN
from app.platform.models import AuditEntry, WorkflowTransition
from app.platform.problems import ProblemError
from app.scorecards.models import Scorecard, ScorecardActual, ScorecardLine

EMPLOYEE, MANAGER, MANAGERS_MANAGER, COLLEAGUE = "P012", "P011", "P010", "P013"
WORDS = "We agreed the merchant target is at risk in the north. Ali will visit Multan."


def make_check_in(session, employee=EMPLOYEE, manager=MANAGER, status="proposed") -> CheckIn:
    starts = datetime(2027, 3, 10, 5, 0, tzinfo=UTC)
    row = CheckIn(
        employee_person_ref=employee,
        manager_person_ref=manager,
        status=status,
        starts_at=starts,
        ends_at=starts + timedelta(minutes=30),
        created_by=manager,
    )
    session.add(row)
    session.flush()
    return row


def refused_as_append_only(session, statement) -> None:
    with pytest.raises(DBAPIError, match="is append-only"), session.begin_nested():
        session.execute(text(statement))


def last_audit(session, subject_type: str, subject_id: str) -> AuditEntry | None:
    return session.scalars(
        select(AuditEntry)
        .where(AuditEntry.subject_type == subject_type, AuditEntry.subject_id == subject_id)
        .order_by(AuditEntry.id.desc())
    ).first()


# ---- the database's own rules --------------------------------------------------------


def test_a_check_in_is_between_two_people(session):
    with pytest.raises(DBAPIError), session.begin_nested():
        make_check_in(session, employee=EMPLOYEE, manager=EMPLOYEE)


@pytest.mark.parametrize(
    ("kind", "giver", "receiver", "round_", "show_name"),
    [
        ("self_reflection", EMPLOYEE, MANAGER, None, False),  # self means oneself
        ("manager", MANAGER, MANAGER, None, False),  # never about oneself
        ("upward", EMPLOYEE, MANAGER, None, False),  # upward needs its round
        ("peer", COLLEAGUE, EMPLOYEE, "2027-H1", False),  # only upward has a round
        ("manager", MANAGER, EMPLOYEE, None, True),  # hiding a name is the peer's choice
        ("kudos", COLLEAGUE, EMPLOYEE, None, False),  # four kinds only
    ],
)
def test_feedback_items_keep_to_the_four_kinds(session, kind, giver, receiver, round_, show_name):
    with pytest.raises(DBAPIError), session.begin_nested():
        session.add(
            FeedbackItem(
                kind=kind,
                giver_person_ref=giver,
                receiver_person_ref=receiver,
                text="Clear and specific.",
                upward_round=round_,
                show_name=show_name,
            )
        )
        session.flush()


def test_feedback_consent_summaries_and_responses_are_append_only(session):
    # A-31, A-32: nothing given or sent is changed or removed.
    item = FeedbackItem(
        kind="peer",
        giver_person_ref=COLLEAGUE,
        receiver_person_ref=EMPLOYEE,
        text="Your merchant map helped the whole team.",
        show_name=True,
    )
    check_in = make_check_in(session, status="summarised")
    session.add_all(
        [item, CheckInConsent(check_in_id=check_in.id, person_ref=EMPLOYEE, action="given")]
    )
    summary = CheckInSummary(
        check_in_id=check_in.id,
        version_no=1,
        went_well="Merchant onboarding",
        to_improve="Northern coverage",
        sent_by=MANAGER,
    )
    session.add(summary)
    session.flush()
    session.add(
        CheckInResponse(
            check_in_id=check_in.id, summary_id=summary.id, person_ref=EMPLOYEE, kind="confirm"
        )
    )
    session.flush()
    for table in ("feedback_item", "check_in_consent", "check_in_summary", "check_in_response"):
        refused_as_append_only(session, f"UPDATE {table} SET {_some_column(table)}")  # noqa: S608
        refused_as_append_only(session, f"DELETE FROM {table}")  # noqa: S608


def _some_column(table: str) -> str:
    return {
        "feedback_item": "text = 'changed'",
        "check_in_consent": "action = 'withdrawn'",
        "check_in_summary": "went_well = 'changed'",
        "check_in_response": "comment = 'changed'",
    }[table]


def test_a_comment_needs_words(session):
    check_in = make_check_in(session, status="summarised")
    summary = CheckInSummary(
        check_in_id=check_in.id, version_no=1, went_well="a", to_improve="b", sent_by=MANAGER
    )
    session.add(summary)
    session.flush()
    with pytest.raises(DBAPIError), session.begin_nested():
        session.add(
            CheckInResponse(
                check_in_id=check_in.id, summary_id=summary.id, person_ref=EMPLOYEE, kind="comment"
            )
        )
        session.flush()


def _line(session) -> ScorecardLine:
    card = Scorecard(plan_year=2031, type="JW", name="JazzWorld 2031", created_by="P001")
    session.add(card)
    session.flush()
    line = ScorecardLine(
        scorecard_id=card.id, position=1, kpi_name="Revenue", weight=Decimal(1), created_by="P001"
    )
    session.add(line)
    session.flush()
    return line


def _result(line, **overrides) -> ScorecardActual:
    values = {
        "line_id": line.id,
        "period_start": date(2031, 1, 1),
        "period_end": date(2031, 1, 31),
        "basis": "period",
        "value": Decimal("95000000"),
        "tier": "closed",
        "source": "finance",
        "maker_person_ref": "P041",
        "check_state": "waiting",
    }
    return ScorecardActual(**(values | overrides))


def test_a_scorecard_result_keeps_kind_source_and_maker_checker(session):
    line = _line(session)
    session.add(_result(line))
    session.add(
        _result(
            line,
            tier="provisional",
            source="data_warehouse",
            basis="ytd",
            maker_person_ref=None,
            check_state="not_needed",
            period_start=date(2031, 2, 3),
            period_end=date(2031, 2, 3),
        )
    )
    session.add(
        _result(
            line, check_state="approved", checker_person_ref="P040", checked_at=datetime.now(UTC)
        )
    )
    session.flush()


@pytest.mark.parametrize(
    "overrides",
    [
        {"check_state": "approved", "checker_person_ref": "P041"},  # maker checks own entry
        {"check_state": "approved"},  # approved by nobody
        {"source": "manual_template", "maker_person_ref": None},  # a template names its maker
        {"tier": "manual"},  # manual is a source, not a kind (section 7)
        {"basis": "quarter"},  # A-35: the period's own figure or the year so far
        {"period_end": date(2030, 12, 31)},  # ends before it starts
    ],
)
def test_a_scorecard_result_breaking_section_7_is_refused(session, overrides):
    line = _line(session)
    with pytest.raises(DBAPIError), session.begin_nested():
        session.add(_result(line, **overrides))
        session.flush()


# ---- the Check-in machine ----------------------------------------------------------------


def check_in_resource(check_in: CheckIn) -> Resource:
    return Resource(
        DataClass.FEEDBACK,
        subject_person_ref=check_in.employee_person_ref,
        unit_ref=None,
        kind=KIND_CHECK_IN,
        author_person_ref=check_in.manager_person_ref,
    )


def move(session, policy, actor_for, check_in, name, who, reason=None):
    state = workflow.apply(
        session,
        policy,
        workflow.CHECKIN_MACHINE,
        subject_id=check_in.id,
        state=check_in.status,
        name=name,
        actor=actor_for(who) if who else None,
        resource=check_in_resource(check_in),
        reason=reason,
    )
    check_in.status = state
    return state


def test_a_check_in_goes_from_proposed_to_confirmed(session, policy, actor_for):
    check_in = make_check_in(session)
    steps = [
        ("schedule", MANAGER, None, "scheduled"),
        ("reschedule", MANAGER, None, "scheduled"),  # FBK-04 *
        ("hold", MANAGER, None, "held"),
        ("send_summary", MANAGER, None, "summarised"),
        ("comment", EMPLOYEE, "Add the Multan visit", "summarised"),  # A-32
        ("resend_summary", MANAGER, None, "summarised"),
        ("confirm", EMPLOYEE, None, "confirmed"),
    ]
    for name, who, reason, expected in steps:
        assert move(session, policy, actor_for, check_in, name, who, reason) == expected, name
    moves = session.scalars(
        select(WorkflowTransition.to_state)
        .where(WorkflowTransition.subject_id == check_in.id)
        .order_by(WorkflowTransition.id)
    ).all()
    assert moves == [s[3] for s in steps]


def test_the_manager_books_a_check_in(session, policy, actor_for):
    new = CheckIn(
        id=uuid.uuid4(),
        employee_person_ref=EMPLOYEE,
        manager_person_ref=MANAGER,
        starts_at=datetime(2027, 3, 10, tzinfo=UTC),
        ends_at=datetime(2027, 3, 10, 1, tzinfo=UTC),
        created_by=MANAGER,
        status="proposed",
    )
    resource = check_in_resource(new)
    machine = workflow.CHECKIN_MACHINE
    assert (
        workflow.apply(
            session,
            policy,
            machine,
            subject_id=new.id,
            state=None,
            name="propose",
            actor=actor_for(MANAGER),
            resource=resource,
        )
        == "proposed"
    )
    # R-02: not the employee.
    with pytest.raises(ProblemError) as refused:
        workflow.apply(
            session,
            policy,
            machine,
            subject_id=new.id,
            state=None,
            name="propose",
            actor=actor_for(EMPLOYEE),
            resource=resource,
        )
    assert refused.value.status == 403


def test_the_meeting_ending_marks_it_held(session, policy, actor_for):
    check_in = make_check_in(session, status="scheduled")
    assert move(session, policy, actor_for, check_in, "hold_by_system", None) == "held"


@pytest.mark.parametrize(
    ("name", "who", "status"),
    [
        ("schedule", MANAGERS_MANAGER, 403),  # sees it, but is not the organiser
        ("schedule", COLLEAGUE, 404),  # may not even see it
        ("send_summary", EMPLOYEE, 403),
    ],
)
def test_only_the_organiser_runs_a_check_in(session, policy, actor_for, name, who, status):
    check_in = make_check_in(session, status="proposed" if name == "schedule" else "held")
    with pytest.raises(ProblemError) as refused:
        move(session, policy, actor_for, check_in, name, who)
    assert refused.value.status == status


def test_moves_from_the_wrong_state_and_comments_without_words_are_refused(
    session, policy, actor_for
):
    check_in = make_check_in(session, status="held")
    with pytest.raises(ProblemError) as wrong_state:
        move(session, policy, actor_for, check_in, "confirm", EMPLOYEE)
    assert (wrong_state.value.status, wrong_state.value.code) == (409, "invalid_transition")
    check_in.status = "summarised"
    with pytest.raises(ProblemError) as no_words:
        move(session, policy, actor_for, check_in, "comment", EMPLOYEE)
    assert (no_words.value.status, no_words.value.code) == (422, "reason_required")


def test_there_is_no_cancel(session):
    # A-33: a check-in is rescheduled, never cancelled.
    assert "cancelled" not in workflow.CHECKIN_MACHINE.states()
    with pytest.raises(ValueError, match="no move 'cancel'"):
        workflow.CHECKIN_MACHINE.transition("cancel")


# ---- transcripts ---------------------------------------------------------------------------


def test_a_transcript_is_stored_encrypted_and_read_back(session, policy, actor_for):
    check_in = make_check_in(session, status="held")
    transcripts.store(session, check_in, WORDS, source="stand_in", language="en")
    row = session.get(Transcript, check_in.id)
    assert WORDS.encode() not in row.ciphertext
    assert row.key_id == "test-1"
    assert transcripts.read(session, policy, actor_for(EMPLOYEE), check_in) == WORDS
    created = last_audit(session, "transcript", str(check_in.id))
    assert (created.action, created.actor_kind) == ("create", "system")
    assert WORDS not in str(created.detail)  # the text never goes into the log


def test_the_employee_reading_is_not_logged_but_the_manager_reading_is(session, policy, actor_for):
    check_in = make_check_in(session, status="held")
    transcripts.store(session, check_in, WORDS, source="stand_in")
    before = last_audit(session, "transcript", str(check_in.id)).id

    transcripts.read(session, policy, actor_for(EMPLOYEE), check_in)
    assert last_audit(session, "transcript", str(check_in.id)).id == before
    assert not session.info.get(COMMIT_READS)

    transcripts.read(session, policy, actor_for(MANAGER), check_in)
    entry = last_audit(session, "transcript", str(check_in.id))
    assert (entry.action, entry.actor_person_ref) == ("read", MANAGER)
    assert entry.detail["person"] == EMPLOYEE
    assert session.info.pop(COMMIT_READS) is True


@pytest.mark.parametrize("who", [MANAGERS_MANAGER, "P030", "P002", "P001", COLLEAGUE])
def test_nobody_else_reads_a_transcript(session, policy, actor_for, who):
    check_in = make_check_in(session, status="held")
    transcripts.store(session, check_in, WORDS, source="stand_in")
    with pytest.raises(ProblemError) as refused:
        transcripts.read(session, policy, actor_for(who), check_in)
    assert refused.value.status == 404


def test_a_changed_or_moved_transcript_does_not_open(session, policy, actor_for):
    check_in = make_check_in(session, status="held")
    stored = transcripts.store(session, check_in, WORDS, source="stand_in")
    # Moved onto another check-in between the same two people.
    other = make_check_in(session, status="held")
    session.add(
        Transcript(
            check_in_id=other.id,
            ciphertext=stored.ciphertext,
            nonce=stored.nonce,
            wrapped_key=stored.wrapped_key,
            key_nonce=stored.key_nonce,
            key_id=stored.key_id,
            source="stand_in",
        )
    )
    session.flush()
    with pytest.raises(transcripts.TranscriptKeyError):
        transcripts.read(session, policy, actor_for(EMPLOYEE), other)
    # Changed in place.
    stored.ciphertext = bytes([stored.ciphertext[0] ^ 1]) + stored.ciphertext[1:]
    session.flush()
    with pytest.raises(transcripts.TranscriptKeyError):
        transcripts.read(session, policy, actor_for(EMPLOYEE), check_in)


def test_deleting_a_transcript_removes_it_and_logs_why(session, policy, actor_for):
    check_in = make_check_in(session, status="summarised")
    transcripts.store(session, check_in, WORDS, source="stand_in")
    assert transcripts.delete(session, check_in, reason="confirmed") is True
    assert session.get(Transcript, check_in.id) is None
    entry = last_audit(session, "transcript", str(check_in.id))
    assert (entry.action, entry.reason, entry.detail["deleted"]) == ("change", "confirmed", True)
    with pytest.raises(ProblemError) as gone:
        transcripts.read(session, policy, actor_for(EMPLOYEE), check_in)
    assert gone.value.status == 404
    assert transcripts.delete(session, check_in, reason="expired") is False
    with pytest.raises(ValueError, match="reason"):
        transcripts.delete(session, check_in, reason="tidy-up")


def test_no_master_key_means_no_transcripts(session, monkeypatch):
    monkeypatch.setattr(get_settings(), "transcript_master_key", None)
    check_in = make_check_in(session, status="held")
    with pytest.raises(transcripts.TranscriptKeyError):
        transcripts.store(session, check_in, WORDS, source="stand_in")
    assert session.get(Transcript, check_in.id) is None
