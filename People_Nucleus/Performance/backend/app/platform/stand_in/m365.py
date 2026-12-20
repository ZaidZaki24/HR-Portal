"""The made-up Microsoft 365 behind the `Microsoft365` interface (plan R2-1C).
It lets check-ins be built and tested before Microsoft access exists (X-19,
Proposal B). Nothing here calls Microsoft, and nothing here is real.

It keeps nothing (A-51): every answer is worked out from what it is given, so
the same question always gets the same answer. Two things follow, which the
check-in code must allow for:

- a meeting created here does not then show as busy in these calendars;
- after `delete_transcript` answers "deleted", asking for the transcript again
  would still return it. The check-in record is what remembers the deletion.

What it makes up:

- Calendars: the working hours in `m365_stand_in.json` on weekdays, with a few
  busy blocks that depend on the person and the day. A person who is not in
  the people directory has no calendar ("not available").
- Meetings: a reference worked out from the request, and a join link on a
  reserved `.invalid` address, which can never be a real one.
- Controls: recording is allowed, except for the organisers listed in the
  data file, so the "Teams does not allow it" path can be built.
- Transcripts: one of the scripted conversations in the data file, between the
  organiser and the first attendee, once the meeting's end time has passed.
"""

import hashlib
import json
import uuid
from collections.abc import Callable, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, time, timedelta
from functools import lru_cache
from pathlib import Path

from app.platform.m365 import (
    BusyTime,
    Calendar,
    Consent,
    Deletion,
    Meeting,
    MeetingControls,
    MeetingRequest,
    Recording,
    Transcript,
    TranscriptLine,
    WorkingHours,
)
from app.platform.people_source import get_people_directory
from app.platform.runtime_settings import WEEKDAYS
from app.platform.working_days import PAKISTAN

DATA_FILE = Path(__file__).with_name("m365_stand_in.json")
SLOT = timedelta(minutes=30)
JOIN_URL = "https://teams.stand-in.invalid/meet/{ref}"


@dataclass(frozen=True)
class StandInData:
    working_hours: WorkingHours
    blocked_organisers: frozenset[str]
    blocked_reason: str
    scripts: tuple[tuple[tuple[str, str], ...], ...]


@lru_cache
def load_data(path: Path = DATA_FILE) -> StandInData:
    raw = json.loads(path.read_text(encoding="utf-8"))
    hours = raw["working_hours"]
    return StandInData(
        working_hours=WorkingHours(
            days=tuple(hours["days"]),
            start=time.fromisoformat(hours["start"]),
            end=time.fromisoformat(hours["end"]),
            utc_offset_minutes=int(PAKISTAN.utcoffset(None).total_seconds() // 60),
        ),
        blocked_organisers=frozenset(raw["recording_not_allowed"]["organiser_refs"]),
        blocked_reason=raw["recording_not_allowed"]["reason"],
        scripts=tuple(
            tuple((who, text) for who, text in script["lines"]) for script in raw["scripts"]
        ),
    )


def _number(*parts: object) -> int:
    """The same number every time for the same parts."""
    digest = hashlib.sha256("|".join(str(p) for p in parts).encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big")


def _first_name(person_ref: str) -> str:
    person = get_people_directory().get(person_ref)
    return person.display_name.split()[0] if person else person_ref


def _day_text(day: date) -> str:
    return f"{day.day} {day:%B %Y}"


class StandInMicrosoft365:
    name = "stand_in"

    def __init__(self, clock: Callable[[], datetime] | None = None) -> None:
        self._data = load_data()
        self._clock = clock or (lambda: datetime.now(UTC))

    # ---- calendars ----------------------------------------------------------------------

    def _busy_on(self, person_ref: str, day: date) -> list[BusyTime]:
        hours = self._data.working_hours
        if WEEKDAYS[day.weekday()] not in hours.days:
            return []
        opens = datetime.combine(day, hours.start, PAKISTAN)
        closes = datetime.combine(day, hours.end, PAKISTAN)
        slots = int((closes - opens) / SLOT)
        blocks: list[tuple[int, int]] = []
        for n in range(2 + _number(person_ref, day, "count") % 3):
            first = _number(person_ref, day, n, "start") % slots
            length = 1 + _number(person_ref, day, n, "length") % 2
            blocks.append((first, min(first + length, slots)))
        merged: list[tuple[int, int]] = []
        for first, last in sorted(blocks):
            if merged and first <= merged[-1][1]:
                merged[-1] = (merged[-1][0], max(merged[-1][1], last))
            else:
                merged.append((first, last))
        return [
            BusyTime((opens + first * SLOT).astimezone(UTC), (opens + last * SLOT).astimezone(UTC))
            for first, last in merged
        ]

    def free_busy(
        self, person_refs: Sequence[str], start: datetime, end: datetime
    ) -> dict[str, Calendar]:
        directory = get_people_directory()
        first_day = start.astimezone(PAKISTAN).date()
        last_day = end.astimezone(PAKISTAN).date()
        calendars: dict[str, Calendar] = {}
        for ref in person_refs:
            if directory.get(ref) is None:
                calendars[ref] = Calendar(person_ref=ref, available=False)
                continue
            busy: list[BusyTime] = []
            day = first_day
            while day <= last_day:
                for block in self._busy_on(ref, day):
                    # Only the part inside the period asked for.
                    clipped = BusyTime(max(block.start, start), min(block.end, end))
                    if clipped.start < clipped.end:
                        busy.append(clipped)
                day += timedelta(days=1)
            calendars[ref] = Calendar(
                person_ref=ref,
                available=True,
                busy=tuple(busy),
                working_hours=self._data.working_hours,
            )
        return calendars

    # ---- meetings -----------------------------------------------------------------------

    def create_meeting(self, request: MeetingRequest) -> Meeting:
        # The same request gives the same meeting, so a retry makes no second one.
        ref = "standin-" + str(
            uuid.uuid5(
                uuid.NAMESPACE_URL,
                "|".join(
                    [
                        request.organiser_ref,
                        *sorted(request.attendee_refs),
                        request.start.astimezone(UTC).isoformat(),
                        request.subject,
                    ]
                ),
            )
        )
        return Meeting(
            meeting_ref=ref,
            join_url=JOIN_URL.format(ref=ref),
            organiser_ref=request.organiser_ref,
            attendee_refs=request.attendee_refs,
            start=request.start,
            end=request.end,
            subject=request.subject,
        )

    def move_meeting(self, meeting: Meeting, start: datetime, end: datetime) -> Meeting:
        return replace(meeting, start=start, end=end)

    def cancel_meeting(self, meeting: Meeting, note: str = "") -> None:
        return None

    # ---- recording and the transcript ---------------------------------------------------

    def meeting_controls(self, meeting: Meeting) -> MeetingControls:
        if meeting.organiser_ref in self._data.blocked_organisers:
            return MeetingControls(
                recording_allowed=False,
                transcription_allowed=False,
                reason=self._data.blocked_reason,
            )
        return MeetingControls(recording_allowed=True, transcription_allowed=True)

    def set_recording(self, meeting: Meeting, on: bool, consent: Consent | None) -> Recording:
        return Recording(meeting_ref=meeting.meeting_ref, state="on" if on else "off")

    def get_transcript(self, meeting: Meeting, consent: Consent | None) -> Transcript | None:
        if self._clock() < meeting.end:
            return None  # Teams has nothing until the meeting is over
        script = self._data.scripts[_number(meeting.meeting_ref) % len(self._data.scripts)]
        organiser, attendee = meeting.organiser_ref, meeting.attendee_refs[0]
        held = meeting.start.astimezone(PAKISTAN).date()
        words = {
            "organiser": _first_name(organiser),
            "attendee": _first_name(attendee),
            "in_two_weeks": _day_text(held + timedelta(days=14)),
            "in_a_month": _day_text(held + timedelta(days=30)),
        }
        lines: list[TranscriptLine] = []
        offset = 3
        for who, text in script:
            spoken = text.format(**words)
            lines.append(
                TranscriptLine(
                    speaker_ref=organiser if who == "organiser" else attendee,
                    offset_seconds=offset,
                    text=spoken,
                )
            )
            # About two words a second, and a breath between speakers.
            offset += 2 + len(spoken.split()) // 2
        return Transcript(meeting_ref=meeting.meeting_ref, lines=tuple(lines))

    def delete_transcript(self, meeting: Meeting) -> Deletion:
        return Deletion(meeting_ref=meeting.meeting_ref, deleted=True)
