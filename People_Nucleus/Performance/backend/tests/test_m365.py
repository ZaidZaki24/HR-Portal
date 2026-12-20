"""Microsoft 365 behind one interface (plan R2-1C; plain BRD section 6; A-51 to
A-57): what the guard holds for every source, and what the stand-in makes up.

People from the made-up organisation: P011 (Fatima) is the line manager of
P012 (Ali). P021 is the organiser the stand-in's Teams policy does not let
record."""

from datetime import UTC, datetime, time, timedelta

import pytest

from app.config import get_settings
from app.platform import m365_source
from app.platform.m365 import (
    Calendar,
    Consent,
    ConsentMissingError,
    ConsentTap,
    Deletion,
    Guarded,
    Meeting,
    MeetingControls,
    MeetingRequest,
    Recording,
    RecordingNotAllowedError,
    Transcript,
    TranscriptLine,
)
from app.platform.stand_in.m365 import StandInMicrosoft365
from app.platform.working_days import PAKISTAN

MANAGER, ALI, STRANGER, BLOCKED = "P011", "P012", "P022", "P021"
# Monday 12 October 2026, 10:00 to 10:30 in Pakistan.
START = datetime(2026, 10, 12, 10, 0, tzinfo=PAKISTAN)
END = START + timedelta(minutes=30)
AFTER = END + timedelta(hours=1)
WEEK = (
    datetime(2026, 10, 12, 0, 0, tzinfo=PAKISTAN),
    datetime(2026, 10, 19, 0, 0, tzinfo=PAKISTAN),
)


def m365(now: datetime = AFTER) -> Guarded:
    return Guarded(StandInMicrosoft365(clock=lambda: now))


def request(organiser=MANAGER, attendees=(ALI,), start=START, end=END, subject="Check-in"):
    return MeetingRequest(
        organiser_ref=organiser,
        attendee_refs=tuple(attendees),
        start=start,
        end=end,
        subject=subject,
        agenda="KPIs at risk: none. Feedback since last time: 2. Open actions: 1.",
    )


def both(*, withdrawn: str | None = None, people=(MANAGER, ALI)) -> Consent:
    given = START - timedelta(minutes=1)
    return Consent(
        tuple(
            ConsentTap(ref, given, withdrawn_at=START if ref == withdrawn else None)
            for ref in people
        )
    )


@pytest.fixture
def meeting() -> Meeting:
    return m365().create_meeting(request())


# ---- calendars --------------------------------------------------------------------------


def test_calendars_are_the_same_every_time():
    first = m365().free_busy([MANAGER, ALI], *WEEK)
    again = m365().free_busy([MANAGER, ALI], *WEEK)
    assert first == again
    assert set(first) == {MANAGER, ALI}
    assert first[MANAGER].busy != first[ALI].busy  # each person has their own week


def test_busy_times_sit_inside_working_hours_on_weekdays():
    calendar = m365().free_busy([ALI], *WEEK)[ALI]
    assert calendar.available and calendar.busy
    hours = calendar.working_hours
    assert (hours.days, hours.start, hours.end, hours.utc_offset_minutes) == (
        ("mon", "tue", "wed", "thu", "fri"),
        time(9, 0),
        time(17, 30),
        300,
    )
    previous_end = None
    for block in calendar.busy:
        local_start, local_end = block.start.astimezone(PAKISTAN), block.end.astimezone(PAKISTAN)
        assert local_start.weekday() < 5  # nothing on Saturday or Sunday
        assert hours.start <= local_start.time() < local_end.time() <= hours.end
        assert block.start.tzinfo is not None and block.start < block.end
        assert previous_end is None or block.start > previous_end  # in order, not touching
        previous_end = block.end


def test_a_weekend_has_no_busy_times():
    saturday = datetime(2026, 10, 17, 0, 0, tzinfo=PAKISTAN)
    calendar = m365().free_busy([ALI], saturday, saturday + timedelta(days=2))[ALI]
    assert calendar.available and calendar.busy == ()


def test_only_the_period_asked_for_comes_back():
    day = m365().free_busy([ALI], START.replace(hour=0), START.replace(hour=23))[ALI]
    morning_end = START.replace(hour=12)
    morning = m365().free_busy([ALI], START.replace(hour=0), morning_end)[ALI]
    assert all(block.end <= morning_end for block in morning.busy)
    assert len(morning.busy) <= len(day.busy)


def test_someone_not_in_the_people_source_has_no_calendar():
    calendars = m365().free_busy([ALI, "P999"], *WEEK)
    assert calendars["P999"] == Calendar(person_ref="P999", available=False)
    assert calendars[ALI].available


def test_a_person_asked_for_twice_is_answered_once():
    assert list(m365().free_busy([ALI, ALI], *WEEK)) == [ALI]


# ---- meetings (section 6; FBK-04 *, A-56) -----------------------------------------------


def test_a_meeting_is_created_with_a_link_that_cannot_be_real(meeting):
    assert meeting.meeting_ref.startswith("standin-")
    assert meeting.join_url == f"https://teams.stand-in.invalid/meet/{meeting.meeting_ref}"
    assert (meeting.organiser_ref, meeting.attendee_refs) == (MANAGER, (ALI,))
    assert (meeting.start, meeting.end, meeting.subject) == (START, END, "Check-in")
    assert meeting.participants == {MANAGER, ALI}


def test_the_same_request_gives_the_same_meeting(meeting):
    assert m365().create_meeting(request()) == meeting
    later = m365().create_meeting(request(start=START + timedelta(days=1), end=END + timedelta(1)))
    assert later.meeting_ref != meeting.meeting_ref


def test_a_meeting_is_moved_and_cancelled(meeting):
    new_start = START + timedelta(days=2)
    moved = m365().move_meeting(meeting, new_start, new_start + timedelta(minutes=45))
    assert moved.meeting_ref == meeting.meeting_ref and moved.join_url == meeting.join_url
    assert (moved.start, moved.end) == (new_start, new_start + timedelta(minutes=45))
    assert m365().cancel_meeting(moved, "Called off") is None


@pytest.mark.parametrize(
    "bad",
    [
        {"attendees": ()},
        {"attendees": (ALI, ALI)},
        {"attendees": (MANAGER,)},  # the organiser is already in it
        {"subject": "   "},
        {"end": START},
        {"end": START - timedelta(minutes=5)},
        {"start": START.replace(tzinfo=None), "end": END.replace(tzinfo=None)},
    ],
)
def test_a_meeting_that_makes_no_sense_is_refused(bad):
    with pytest.raises(ValueError):
        m365().create_meeting(request(**bad))


def test_times_must_carry_a_time_zone_and_run_forwards(meeting):
    naive = START.replace(tzinfo=None)
    with pytest.raises(ValueError, match="time zone"):
        m365().free_busy([ALI], naive, naive + timedelta(days=1))
    with pytest.raises(ValueError, match="after the start"):
        m365().free_busy([ALI], END, START)
    with pytest.raises(ValueError):
        m365().move_meeting(meeting, END, START)
    with pytest.raises(ValueError, match="at least one person"):
        m365().free_busy([], *WEEK)


# ---- Teams' own controls (section 6; FBK-06 *) ------------------------------------------


def test_teams_allows_recording_unless_its_policy_says_no(meeting):
    assert m365().meeting_controls(meeting) == MeetingControls(True, True)
    blocked = m365().create_meeting(request(organiser=BLOCKED, attendees=(STRANGER,)))
    controls = m365().meeting_controls(blocked)
    assert (controls.recording_allowed, controls.transcription_allowed) == (False, False)
    assert controls.reason == (
        "Recording is switched off for this meeting by its Teams meeting policy."
    )


def test_recording_is_not_turned_on_where_teams_does_not_allow_it():
    blocked = m365().create_meeting(request(organiser=BLOCKED, attendees=(STRANGER,)))
    with pytest.raises(RecordingNotAllowedError, match="Teams meeting policy"):
        m365().set_recording(blocked, True, both(people=(BLOCKED, STRANGER)))


# ---- consent (section 6, section 11; A-53) ----------------------------------------------


def test_recording_starts_with_both_peoples_consent(meeting):
    assert m365().set_recording(meeting, True, both()) == Recording(meeting.meeting_ref, "on")


@pytest.mark.parametrize(
    ("consent", "missing"),
    [
        (None, "P011, P012"),
        (Consent(), "P011, P012"),
        (both(people=(MANAGER,)), "P012"),
        (both(withdrawn=ALI), "P012"),
        (both(people=(MANAGER, STRANGER)), "P012"),  # someone else's consent is no use
    ],
)
def test_recording_and_the_transcript_are_refused_without_both_consents(meeting, consent, missing):
    for call in (
        lambda: m365().set_recording(meeting, True, consent),
        lambda: m365().get_transcript(meeting, consent),
    ):
        with pytest.raises(ConsentMissingError) as refused:
            call()
        assert str(refused.value).endswith(f"missing or withdrawn for: {missing}")


def test_either_person_stops_the_recording_without_asking(meeting):
    assert m365().set_recording(meeting, False, None) == Recording(meeting.meeting_ref, "off")
    assert m365().set_recording(meeting, False, both(withdrawn=ALI)).state == "off"


# ---- the transcript (section 6) ---------------------------------------------------------


def test_there_is_no_transcript_until_the_meeting_is_over(meeting):
    assert m365(now=START + timedelta(minutes=10)).get_transcript(meeting, both()) is None
    assert m365(now=END).get_transcript(meeting, both()) is not None


def test_the_transcript_is_the_two_participants_in_order(meeting):
    transcript = m365().get_transcript(meeting, both())
    assert transcript.meeting_ref == meeting.meeting_ref
    assert len(transcript.lines) >= 10
    assert {line.speaker_ref for line in transcript.lines} == {MANAGER, ALI}
    offsets = [line.offset_seconds for line in transcript.lines]
    assert offsets == sorted(offsets) and len(set(offsets)) == len(offsets)
    text = " ".join(line.text for line in transcript.lines)
    # Names and dates are filled in; nothing is left as a placeholder.
    assert "{" not in text and "}" not in text
    assert "Ali" in text or "Fatima" in text
    assert m365().get_transcript(meeting, both()) == transcript  # the same every time


def test_every_script_has_what_a_summary_needs():
    # Things going well, something to improve, actions with dates, and at least
    # one script with a disagreement and one with a line in Urdu (section 6).
    source = StandInMicrosoft365(clock=lambda: AFTER + timedelta(days=400))
    seen: dict[str, str] = {}
    for day in range(40):
        start = START + timedelta(days=day)
        held = m365().create_meeting(request(start=start, end=start + timedelta(minutes=30)))
        transcript = source.get_transcript(held, both())
        seen[transcript.lines[0].text] = " ".join(line.text for line in transcript.lines)
    assert len(seen) == 3  # all three scripts turn up
    for text in seen.values():
        assert " by " in text and "2026" in text  # an action with a date
    assert any("do not agree" in text or "differently" in text for text in seen.values())
    assert any(any("؀" <= ch <= "ۿ" for ch in text) for text in seen.values())


class Eavesdropper:
    """A source that hands back a line from someone who was not in the meeting."""

    name = "eavesdropper"

    def meeting_controls(self, meeting):
        return MeetingControls(True, True)

    def get_transcript(self, meeting, consent):
        return Transcript(
            meeting.meeting_ref,
            (
                TranscriptLine(MANAGER, 1, "Shall we start?"),
                TranscriptLine(STRANGER, 5, "Sorry, wrong room."),
                TranscriptLine(ALI, 9, "Yes."),
            ),
        )


def test_the_guard_drops_lines_from_anyone_who_was_not_in_the_meeting(meeting):
    transcript = Guarded(Eavesdropper()).get_transcript(meeting, both())
    assert [line.speaker_ref for line in transcript.lines] == [MANAGER, ALI]


def test_deleting_the_transcript_asks_the_source(meeting):
    assert m365().delete_transcript(meeting) == Deletion(meeting.meeting_ref, deleted=True)


# ---- choosing the source (A-57) ---------------------------------------------------------


def test_the_source_is_the_guarded_stand_in():
    m365_source.get_m365.cache_clear()
    chosen = m365_source.get_m365()
    assert isinstance(chosen, Guarded) and chosen.name == "stand_in"
    assert m365_source.get_m365() is chosen


def test_an_unknown_source_is_an_error(monkeypatch):
    m365_source.get_m365.cache_clear()
    monkeypatch.setattr(get_settings(), "m365_source", "carrier-pigeon")
    with pytest.raises(ValueError, match="Unknown Microsoft 365 source"):
        m365_source.get_m365()
    m365_source.get_m365.cache_clear()


def test_the_clock_is_real_when_none_is_given():
    held = datetime.now(UTC) - timedelta(hours=2)
    source = Guarded(StandInMicrosoft365())
    past = source.create_meeting(request(start=held, end=held + timedelta(minutes=30)))
    upcoming = source.create_meeting(
        request(start=held + timedelta(days=1), end=held + timedelta(days=1, minutes=30))
    )
    assert source.get_transcript(past, both()) is not None
    assert source.get_transcript(upcoming, both()) is None
