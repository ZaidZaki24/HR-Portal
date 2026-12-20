"""Microsoft 365 behind one interface (plan R2-1C; plain BRD section 6;
docs/domain_model.md, "Microsoft 365 interface").

Release 2's check-ins need four things from Microsoft 365: both people's free
and busy times, a Teams meeting with an invite, the meeting's recording and
transcription controls, and the consented transcript. Every module reaches
them only through this interface (`m365_source.get_m365()`). A stand-in sits
behind it until Microsoft access exists (X-19, Proposal B); plan R2-4A adds
the real connector and nothing that calls the interface changes.

- People are named by our person reference (A-57). Matching a person to a
  Microsoft account is the real connector's job.
- What crosses the interface is plain values; nothing here is a table (A-51,
  A-55). The check-in record (plan R2-1A) stores the meeting's reference, join
  link and recording state, and holds the consent this interface asks for.
- `Guarded` wraps whichever source is in use, so these hold whatever the
  calling code or the source does (A-53; section 11: the Feedback Agent never
  records without both people's consent):
    - turning recording on, and reading a transcript, need every
      participant's consent handed in, given and not withdrawn;
    - turning recording off needs none: either person can stop it;
    - recording is not turned on where Teams' own controls do not allow it
      (section 6; FBK-06 *).
- Deleting a transcript asks Microsoft to delete its copy (A-52). Whether
  Microsoft's interface can is U-21, for the real connector.

The interface does not log reads of a transcript; the caller does (plan
R2-1A, section 12).
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime, time
from typing import Literal, Protocol


class M365Error(Exception):
    """Microsoft 365 could not do what was asked (unreachable, refused, not found)."""


class ConsentMissingError(M365Error):
    """Not every participant's consent was handed in, or one was withdrawn."""


class RecordingNotAllowedError(M365Error):
    """Teams' own controls do not allow recording this meeting."""


# ---- what crosses the interface ---------------------------------------------------------


@dataclass(frozen=True)
class BusyTime:
    start: datetime
    end: datetime


@dataclass(frozen=True)
class WorkingHours:
    """A person's working hours as Microsoft 365 holds them."""

    days: tuple[str, ...]  # "mon" … "sun"
    start: time
    end: time
    utc_offset_minutes: int  # of the person's time zone; Pakistan is 300


@dataclass(frozen=True)
class Calendar:
    person_ref: str
    # False when the calendar could not be read (no mailbox, no permission);
    # busy is then empty and says nothing about whether the person is free.
    available: bool
    busy: tuple[BusyTime, ...] = ()
    working_hours: WorkingHours | None = None


@dataclass(frozen=True)
class MeetingRequest:
    organiser_ref: str
    attendee_refs: tuple[str, ...]
    start: datetime
    end: datetime
    subject: str
    # The agenda attached to the invite: KPIs at risk, feedback received since
    # last time, open actions (section 6). Plain text.
    agenda: str = ""


@dataclass(frozen=True)
class Meeting:
    """A Teams meeting. The check-in record stores this (plan R2-1A) and hands
    it back for every later call: the interface keeps nothing itself."""

    meeting_ref: str  # the source's own id for the meeting (graph_event_id *)
    join_url: str
    organiser_ref: str
    attendee_refs: tuple[str, ...]
    start: datetime
    end: datetime
    subject: str

    @property
    def participants(self) -> frozenset[str]:
        return frozenset({self.organiser_ref, *self.attendee_refs})


@dataclass(frozen=True)
class MeetingControls:
    """What Teams allows for this meeting (its per-meeting controls, section 6)."""

    recording_allowed: bool
    transcription_allowed: bool
    reason: str | None = None  # why not, in plain English, when either is off


@dataclass(frozen=True)
class ConsentTap:
    """One person's consent to record: when they gave it, and when they took
    it back if they did."""

    person_ref: str
    given_at: datetime
    withdrawn_at: datetime | None = None


@dataclass(frozen=True)
class Consent:
    taps: tuple[ConsentTap, ...] = ()

    def missing(self, participants: Iterable[str]) -> list[str]:
        """The participants whose consent is not here, or was withdrawn."""
        standing = {t.person_ref for t in self.taps if t.withdrawn_at is None}
        return sorted(set(participants) - standing)


@dataclass(frozen=True)
class Recording:
    meeting_ref: str
    state: Literal["on", "off"]


@dataclass(frozen=True)
class TranscriptLine:
    speaker_ref: str
    offset_seconds: int  # from the start of the recording
    text: str  # as spoken: English or Urdu


@dataclass(frozen=True)
class Transcript:
    meeting_ref: str
    lines: tuple[TranscriptLine, ...]


@dataclass(frozen=True)
class Deletion:
    meeting_ref: str
    deleted: bool
    detail: str | None = None  # why not, when it could not be deleted (U-21)


# ---- the interface ----------------------------------------------------------------------


class Microsoft365(Protocol):
    """What release 2 needs from Microsoft 365. Implemented by the stand-in
    (`stand_in/m365.py`) and, in plan R2-4A, by the real connector. Callers
    get it from `m365_source.get_m365()`, never from a source directly."""

    # Which source answered: what the transcript record stores as its source
    # (plan R2-1A: "stand_in", "microsoft_graph").
    name: str

    def free_busy(
        self, person_refs: Sequence[str], start: datetime, end: datetime
    ) -> dict[str, Calendar]:
        """Each person's busy times between `start` and `end`, with their
        working hours. Every person asked for is in the answer."""
        ...

    def create_meeting(self, request: MeetingRequest) -> Meeting:
        """A Teams meeting in the organiser's calendar; one invite goes to the
        attendees with the agenda attached."""
        ...

    def move_meeting(self, meeting: Meeting, start: datetime, end: datetime) -> Meeting:
        """The same meeting at a new time; the attendees are told (FBK-04 *)."""
        ...

    def cancel_meeting(self, meeting: Meeting, note: str = "") -> None:
        """Withdraw the invite."""
        ...

    def meeting_controls(self, meeting: Meeting) -> MeetingControls:
        """Whether Teams allows recording and transcription for this meeting."""
        ...

    def set_recording(self, meeting: Meeting, on: bool, consent: Consent | None) -> Recording:
        """Turn recording and transcription on or off."""
        ...

    def get_transcript(self, meeting: Meeting, consent: Consent | None) -> Transcript | None:
        """The meeting's transcript; None if there is none (yet)."""
        ...

    def delete_transcript(self, meeting: Meeting) -> Deletion:
        """Ask Microsoft to delete the meeting's transcript (A-52)."""
        ...


# ---- the guard --------------------------------------------------------------------------


def _aware(*moments: datetime) -> None:
    for moment in moments:
        if moment.tzinfo is None or moment.utcoffset() is None:
            raise ValueError("Times given to Microsoft 365 must carry a time zone")


def _period(start: datetime, end: datetime) -> None:
    _aware(start, end)
    if end <= start:
        raise ValueError("The end must be after the start")


def _consented(meeting: Meeting, consent: Consent | None) -> None:
    missing = (consent or Consent()).missing(meeting.participants)
    if missing:
        raise ConsentMissingError(
            "Recording needs every participant's consent; missing or withdrawn for: "
            + ", ".join(missing)
        )


class Guarded:
    """Wraps a source so the rules above hold for every caller and every source."""

    def __init__(self, source: Microsoft365) -> None:
        self._source = source
        self.name = source.name

    def free_busy(
        self, person_refs: Sequence[str], start: datetime, end: datetime
    ) -> dict[str, Calendar]:
        _period(start, end)
        refs = list(dict.fromkeys(person_refs))
        if not refs:
            raise ValueError("Name at least one person")
        return self._source.free_busy(refs, start, end)

    def create_meeting(self, request: MeetingRequest) -> Meeting:
        _period(request.start, request.end)
        if not request.attendee_refs:
            raise ValueError("A meeting needs at least one attendee")
        if len(set(request.attendee_refs)) != len(request.attendee_refs) or (
            request.organiser_ref in request.attendee_refs
        ):
            raise ValueError("Each person is in a meeting once")
        if not request.subject.strip():
            raise ValueError("A meeting needs a subject")
        return self._source.create_meeting(request)

    def move_meeting(self, meeting: Meeting, start: datetime, end: datetime) -> Meeting:
        _period(start, end)
        return self._source.move_meeting(meeting, start, end)

    def cancel_meeting(self, meeting: Meeting, note: str = "") -> None:
        self._source.cancel_meeting(meeting, note)

    def meeting_controls(self, meeting: Meeting) -> MeetingControls:
        return self._source.meeting_controls(meeting)

    def set_recording(self, meeting: Meeting, on: bool, consent: Consent | None) -> Recording:
        if on:
            _consented(meeting, consent)
            controls = self._source.meeting_controls(meeting)
            if not (controls.recording_allowed and controls.transcription_allowed):
                raise RecordingNotAllowedError(
                    controls.reason or "Teams does not allow recording this meeting."
                )
        # Off needs no consent: either person can stop it (section 6).
        return self._source.set_recording(meeting, on, consent)

    def get_transcript(self, meeting: Meeting, consent: Consent | None) -> Transcript | None:
        _consented(meeting, consent)
        transcript = self._source.get_transcript(meeting, consent)
        if transcript is None:
            return None
        # Only the participants' own words: a line from anyone else is dropped.
        lines = tuple(line for line in transcript.lines if line.speaker_ref in meeting.participants)
        return Transcript(meeting_ref=meeting.meeting_ref, lines=lines)

    def delete_transcript(self, meeting: Meeting) -> Deletion:
        return self._source.delete_transcript(meeting)
