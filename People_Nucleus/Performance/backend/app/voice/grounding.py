"""Cite or stay silent, for speech (A-39 applied to the voice assistant).

Before a sentence is spoken it is checked against what the assistant read
in this conversation: what the actions returned, this turn and on earlier
turns of the same voice session (`conversation.py`). A sentence with a
number from nowhere, or naming someone it did not read about, is not
spoken; the brain asks the model once to correct it (VR-2), and otherwise
says plainly that it can't check that.

What the person said is not evidence (VH-0 finding F-01): "is my KPI at
90%?" must not come back as "yes, it is at 90%". Their numbers and names may
only be asked back ("did you say 315?") or repeated in saying what Alex is
about to do ("I'll look up Ali Raza's progress", 4 Nov 2026: refusing that
sentence ended turns before anything was read), never stated as fact. What the
assistant itself said earlier is not evidence either (VR-2, A-111): only
what an action returned is.

The assistant never makes a change itself: it only prepares cards, which
the person taps outside this conversation. So a sentence saying a change is
done is never true here, and is not spoken either (F-03).

Dates and record states are checked the same way (F-13): a month or a
weekday ("by June", "on Monday") and a stated state ("it is active", "Ali's
KPI is waiting for agreement") must be in what it read. Dates written as
2027-03-31 in what it read count as "March" too. A state may be said in
the screen's word or the record's ("agreed" for "active").

Claims are bound to what they are about (VR-2, H2):
- a number said as a KPI's progress, weight, target or actual must be that
  field's number, of that KPI when the sentence names it;
- goals, KPIs or scorecard lines listed by name must be ones it read;
- numbers written as words ("ninety-nine percent") are numbers;
- with nothing read at all, no statement about the person's portal data;
- it never says it made up something it did read.

Small whole numbers (counts of things it listed: "two KPIs") are allowed,
and so is how many items a list it read holds ("14 people in your team").
Everything else must appear in what it read, as the API wrote it.

A field's name counts as read words too ("is_locked" reads as "is locked"),
and a person's name only as whole words ("Ali" is not in "quality").
"""

import json
import re
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agents.answers import numbers_in
from app.platform.models import AccessMapEntry
from app.platform.units import person_name

SMALL_COUNTS = {Decimal(n) for n in range(13)}
FALLBACK = "Let me show you that on screen instead."
# When nothing moves on screen, the fallback says what is true (VR-2, H3).
NOT_CHECKED = "I couldn't check that, so I won't guess."
CARD_READY = "The card is ready for you to confirm; nothing changes until you tap it."

# The changes a card makes. A sentence claiming one of them happened is false
# by construction: the person's tap happens outside the conversation.
_CHANGED = (
    r"agreed|approved|submitted|recorded|saved|sent(?: back)?|created|added|started|"
    r"published|booked|declined|changed|updated|deleted|logged"
)
_DONE = [
    # "I've agreed it", "I have just submitted it", "we've recorded that"
    re.compile(rf"\b(?:i|we)(?:'ve| have)(?: just| now| already)? (?:{_CHANGED})\b"),
    # "I agreed it", "I just submitted your KPI"
    re.compile(rf"\bi(?: just| now| already)? (?:{_CHANGED}) (?:it|that|them|this|your|the)\b"),
    # "it has been created", "the KPI is now agreed", "they were just sent"
    re.compile(
        rf"\b(?:has|have) (?:now |just |already )?been (?:{_CHANGED})\b"
        rf"|\b(?:is|are|was|were) (?:now|just) (?:{_CHANGED})\b"
    ),
    # "that's recorded", "it's submitted", "all done"
    re.compile(rf"\b(?:that|it|this)(?:'s| is) (?:all )?(?:done|{_CHANGED})\b"),
    re.compile(r"\ball done\b|\bdone(?:,| -| —) i\b"),
]


_MONTHS = (
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
)  # fmt: skip
_WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
# "May" is also a verb: only a month next to a day, a year or a date word.
_DATE_WORDS = re.compile(
    r"\b(?:" + "|".join(m for m in _MONTHS if m != "may") + "|" + "|".join(_WEEKDAYS) + r")\b"
    r"|\b\d{1,2}(?:st|nd|rd|th)? may\b|\bmay \d"
    r"|\b(?:in|by|on|since|until|from|of|before|after|early|late|mid|end of) may\b"
)
_ISO_MONTH = re.compile(r"\b\d{4}-(0[1-9]|1[0-2])(?:-\d{2})?\b")
# A record's state, stated: "it is active", "they're overdue", "is still a draft".
_STATES = (
    r"a draft|draft|active|closed|agreed|submitted|sent back|declined|published|overdue|"
    r"waiting for (?:your |their |his |her )?agreement|locked|provisional|scheduled|"
    r"confirmed|cancelled|expired"
)
_STATED = re.compile(
    rf"\b(?:is|are|was|were|'s|'re)(?: now| still| currently| already)? ({_STATES})\b"
)


def dates_in(text: str) -> set[str]:
    """Month and weekday names said in the text, lower case."""
    found = set()
    for match in _DATE_WORDS.finditer(text.casefold()):
        words = match.group()
        found |= {name for name in (*_MONTHS, *_WEEKDAYS) if name in words.split()}
    return found


def _read_dates(text: str) -> set[str]:
    """Dates in what was read: names, and months of ISO dates."""
    return dates_in(text) | {_MONTHS[int(m.group(1)) - 1] for m in _ISO_MONTH.finditer(text)}


def states_in(text: str) -> set[str]:
    """States the sentence says something is in ("a draft" is "draft")."""
    said = text.casefold().replace("’", "'")
    found = {m.group(1).removeprefix("a ") for m in _STATED.finditer(said)}
    # "waiting for your agreement" is the API's "waiting for agreement".
    return {re.sub(r"^waiting for \w+ agreement$", "waiting for agreement", s) for s in found}


# Saying what will happen on the person's tap is not a claim that it did:
# "it's created as a draft once you tap Create".
_CONDITIONAL = re.compile(r"\buntil\b|\b(?:once|when|after|if) you\b|\btap|\bconfirm")


def claims_done(sentence: str) -> bool:
    """Whether the sentence says a change was made."""
    said = sentence.casefold().replace("’", "'")
    if _CONDITIONAL.search(said):
        return False
    return any(pattern.search(said) for pattern in _DONE)


# ---- numbers written as words ("ninety-nine percent") ----------------------------------

_UNIT_WORDS = (
    "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen",
    "nineteen",
)  # fmt: skip
_TEN_WORDS = ("twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety")
_UNITS = {name: value for value, name in enumerate(_UNIT_WORDS)}
_TENS = {name: 10 * value for value, name in enumerate(_TEN_WORDS, 2)}
_SCALES = {"hundred": 100, "thousand": 1000, "million": 1_000_000}
_NUMBER_WORD = "|".join([*_UNITS, *_TENS, *_SCALES])
_SPELLED = re.compile(
    rf"\b(?:{_NUMBER_WORD}|a(?= (?:hundred|thousand|million)\b))"
    rf"(?:(?:[\s-]+|\s+and\s+)(?:{_NUMBER_WORD}))*"
    rf"(?:\s+point(?:\s+(?:{'|'.join(list(_UNITS)[:10])}))+)?\b",
    re.IGNORECASE,
)
_PERCENT = re.compile(r"\s*\bper ?cent\b", re.IGNORECASE)


def _spelled_values(words: str) -> list[str]:
    """The numbers in one run of number words, as digits: "three hundred and
    ten" is 310, "twenty one" 21, "seventy five point five" 75.5."""
    found: list[str] = []
    total = current = 0
    started = False
    decimals = ""
    in_decimals = False
    last: str | None = None

    def flush() -> None:
        nonlocal total, current, started, decimals, in_decimals
        if started:
            found.append(f"{total + current}{'.' + decimals if decimals else ''}")
        total = current = 0
        started, decimals, in_decimals = False, "", False

    for word in re.findall(r"[a-z]+", words.casefold()):
        if word == "point":
            in_decimals = True
            continue
        if in_decimals:
            decimals += str(_UNITS.get(word, ""))
            continue
        if word == "and":
            if last not in _SCALES:
                flush()
            continue
        if word == "a":
            current, started, last = 1, True, word
            continue
        if word in _SCALES:
            scale = _SCALES[word]
            if scale == 100:
                current = (current or 1) * 100
            else:
                total += (current or 1) * scale
                current = 0
        elif word in _TENS:
            if current % 100 and last not in _SCALES:
                flush()
            current += _TENS[word]
        else:
            value = _UNITS[word]
            joins = last in _SCALES or (last in _TENS and value < 10)
            if started and not joins:
                flush()
            current += value
        started, last = True, word
    flush()
    return found


def spelled_out(text: str) -> str:
    """The text with numbers written as words in digits, and "percent" as %."""
    text = _SPELLED.sub(lambda m: " ".join(_spelled_values(m.group())), text)
    return _PERCENT.sub("%", text)


# ---- what a number is said to be, and the record it belongs to --------------------------

_NAME_KEYS = ("name", "kpi", "kpi_name", "person", "scorecard", "title", "card")
_NAME_LISTS = ("serves_your_goals", "candidates")
_N = r"(\d[\d,]*(?:\.\d+)?)"
_POSSESSIVE = r"(?:the |its |your |their |his |her |my )?"
_FIELD_CUES: list[tuple[re.Pattern[str], frozenset[str]]] = [
    (
        re.compile(rf"{_N}\s*%?\s*of {_POSSESSIVE}target"),
        frozenset({"progress_percent_of_target"}),
    ),
    (
        re.compile(
            rf"weight(?:ed|ing)?(?: of| at| is| was|:)?\s+{_N}\s*%"
            rf"|{_N}\s*%\s+(?:of {_POSSESSIVE})?weight"
        ),
        frozenset(
            {
                "weight",
                "weight_allocated",
                "weight_in_drafts",
                "weight_unallocated",
                "their_weight_allocated",
                "share_of_their_weight_under_your_goals",
                "weight_total",
            }
        ),
    ),
    # Never "target: 300": "75.0% of target: 300 merchants against 400" (4 Nov 2026).
    (re.compile(rf"target(?: of| is| was| at)\s+{_N}"), frozenset({"target"})),
    (
        re.compile(rf"actual(?: for \w+(?: \d{{4}})?)?(?: of| is| was| at)\s+{_N}"),
        frozenset({"latest_actual"}),
    ),
]

# "Your goals are A, B and C": each item must be something it read.
_LIST_CUE = re.compile(
    r"\b(?:goals?|kpis?|objectives|targets|lines|scorecards|team kpis)\b"
    r"(?: for (?:\d{4}|this year|next year|last year))?"
    r"(?: are| is| include| includes|:)\s+(.+)$"
)
_ITEM_SPLIT = re.compile(r",\s*(?:and\s+)?|\s+and\s+|;\s*")
_ITEM_END = re.compile(
    r"(?:^|\s+)(?:which|that|both|all|each|with|at|is|are|was|were|currently|now|so far|"
    r"on screen|weighted|weighing|carrying|worth|marked|due|scoring|rated|targeting)\b.*$"
)
_STOP = frozenset(
    [
        "the",
        "a",
        "an",
        "your",
        "my",
        "their",
        "his",
        "her",
        "its",
        "our",
        "one",
        "ones",
        "to",
        "of",
        "in",
        "on",
        "for",
        "and",
        "or",
        "kpi",
        "kpis",
        "goal",
        "goals",
        "this",
        "that",
    ]
)


def _stem(word: str) -> str:
    """A word without its common English ending, so a goal said in other
    words still matches what it read ("improving retention" for "Improve
    retention", "visits" for "visit")."""
    for ending in ("ing", "ed", "es", "s"):
        if len(word) > len(ending) + 3 and word.endswith(ending):
            word = word[: -len(ending)]
            break
    return word[:-1] if len(word) > 4 and word.endswith("e") else word


def _words(text: str) -> set[str]:
    return {_stem(w) for w in re.findall(r"[a-z0-9]+", text.casefold()) if w not in _STOP}


# A record's state in the screen's word and in the record's own (H3, live
# 21 Oct 2026): "agreed" is shown as "active", "submitted" as "waiting for
# agreement".
_STATE_SYNONYMS = {
    "agreed": ("active",),
    "active": ("agreed",),
    "submitted": ("waiting for agreement",),
    "waiting for agreement": ("submitted",),
    "draft": ("drafted",),
}

# With nothing read, a statement about the person's portal data is made up.
_DATA_WORDS = re.compile(
    r"\b(?:goals?|kpis?|targets?|weights?|progress|actuals?|scorecards?|check-?ins?|"
    r"feedback|notifications?|manager|hod|overdue|ratings?|bonus|objectives?)\b"
)
_CLAIM = re.compile(
    r"\b(?:you have|you've got|you've|you are|you're|your \w+(?: \w+)? (?:is|are|was|were|has|have)"
    r"|there (?:is|are)|(?:he|she|they) (?:has|have|is|are))\b"
    # "... came from your KPIs": a statement about someone's goals.
    r"|\b(?:your|his|her|their)\s+(?:\w+\s+){0,2}?(?:goals?|kpis?|targets?|scorecards?|progress)\b"
)
_NOT_A_CLAIM = re.compile(
    r"^(?:i can|i can't|i cannot|i don't|i do not|i couldn't|i could not|i'm not|"
    r"would you|do you|shall i|want me|tell me|ask me|let me|sorry|hi|hello|ok|okay|sure|"
    # Saying what it is about to read, before the action runs.
    r"i'll|i will|i'm going to|i am going to|checking|looking|pulling|getting|opening|one moment)\b"
)
# "I made them up" about something it did read (the reported failure, H1).
_DENIES = re.compile(
    r"\bi (?:just )?(?:made|make) (?:it|them|that|those|this|these|those goals|them all) up\b"
    r"|\bi (?:didn't|did not|never) (?:get|read|take|pull) (?:it|them|that|those|this|these)"
    r"(?: \w+)? from (?:the |your )?portal\b"
    r"|\bi (?:guessed|invented)\b|\bi was guessing\b|\bnot (?:really )?from (?:the |your )?portal\b"
)


# Saying what it is about to do, before an action runs, or that it can't:
# it may repeat the person's own names, dates and numbers ("I'll look up
# Ali Raza's March actual", "I can't read Ali Raza's transcript"), never
# assert anything ("I'll check: yes, it's 90%").
_ANNOUNCES = re.compile(
    r"^(?:i'll|i will|i'm going to|i am going to|let me|i'm (?:checking|looking|pulling|getting|"
    r"opening|preparing|reading)|checking|looking|pulling|getting|opening|preparing|reading|"
    r"one moment|i can't|i cannot|i couldn't|i could not|i'm not able|i am not able|i'm unable|"
    r"i am unable)\b"
)
_ASSERTS = re.compile(
    r"\b(?:yes|yeah|no|it's|it is|that's|that is|they're|they are|he's|she's|is at|are at|"
    r"you have|you've)\b|:"
)


def announces(sentence: str) -> bool:
    """Whether the sentence only says what Alex is about to do, or that
    it can't."""
    said = sentence.casefold().replace("’", "'").strip()
    return bool(
        _ANNOUNCES.search(said)
        and not _ASSERTS.search(said)
        and not _CLAIM.search(said)
        and not states_in(said)
    )


def disowns(sentence: str) -> bool:
    """Whether the sentence says it made something up, guessed, or did not
    read it from the portal."""
    return bool(_DENIES.search(spelled_out(sentence).casefold().replace("’", "'")))


def _untag(content: str) -> str:
    match = re.search(r"<portal_data>(.*)</portal_data>", content, re.DOTALL)
    return match.group(1) if match else content


class Grounds:
    """What the assistant may draw on in this conversation."""

    def __init__(self, session: Session) -> None:
        self._numbers: set[Decimal] = set(SMALL_COUNTS)
        self._text: list[str] = []
        self._heard_numbers: set[Decimal] = set()
        self._heard_text: list[str] = []
        self._dates: set[str] = set()
        self._session = session
        self._people: set[str] | None = None
        # From what the actions returned: each named record's own fields,
        # every field's numbers, and the names of things.
        self._records: list[tuple[str, dict[str, set[Decimal]]]] = []
        self._fields: dict[str, set[Decimal]] = {}
        self._names: list[set[str]] = []
        # Numbers in sentences the portal wrote (a rule's explanation), which
        # belong to no one record: "between 5% and 40% of your weight".
        self._prose: set[Decimal] = set()
        self.evidence = False  # whether any action result was read

    def add(self, text: str) -> None:
        """Something the portal gave the assistant: the speaker's name, today's
        date, or (through `read`) an action's result."""
        self._numbers |= numbers_in(text)
        self._dates |= _read_dates(text)
        # Field names read as words: "is_locked" says "is locked".
        self._text.append(text.casefold().replace("_", " "))

    def read(self, result: str) -> None:
        """What an action returned (its JSON, inside or outside data tags)."""
        self.add(result)
        self.evidence = True
        try:
            data = json.loads(_untag(result))
        except ValueError:
            return
        self._index(data)

    def _index(self, value: Any) -> None:
        if isinstance(value, list):
            # How many it read is read too: "14 people in your team".
            self._numbers.add(Decimal(len(value)))
            for item in value:
                self._index(item)
            return
        if not isinstance(value, dict):
            return
        fields: dict[str, set[Decimal]] = {}
        for key, item in value.items():
            if isinstance(item, (str, int, float)) and not isinstance(item, bool):
                found = numbers_in(str(item))
                if found:
                    fields[key] = found
                    self._fields.setdefault(key, set()).update(found)
                if isinstance(item, str) and len(item.split()) >= 6:
                    self._prose |= found
            if key in _NAME_KEYS and isinstance(item, str) and item.strip():
                self._names.append(_words(item))
            if key in _NAME_LISTS and isinstance(item, list):
                self._names += [_words(n) for n in item if isinstance(n, str)]
            self._index(item)
        name = next(
            (value[k] for k in _NAME_KEYS if isinstance(value.get(k), str) and value[k].strip()),
            None,
        )
        if name and len(name.strip()) > 3:
            self._records.append((name.casefold(), fields))

    def heard(self, text: str) -> None:
        """Something the person said (or the browser says was said): it may
        be asked back, never stated as fact."""
        self._heard_numbers |= numbers_in(text)
        self._heard_text.append(text.casefold())

    def _known_people(self) -> set[str]:
        if self._people is None:
            refs = self._session.scalars(select(AccessMapEntry.person_ref))
            self._people = {person_name(ref).display_name for ref in refs}
        return self._people

    def _misattributed(self, said: str) -> bool:
        """A number said as a field (progress, weight, target, actual) that is
        not that field's, of the record the sentence names if it names one."""
        named = [fields for name, fields in self._records if name in said]
        for pattern, keys in _FIELD_CUES:
            for match in pattern.finditer(said):
                raw = next(group for group in match.groups() if group)
                number = Decimal(raw.replace(",", ""))
                scoped = [
                    n for fields in named for key, ns in fields.items() if key in keys for n in ns
                ]
                allowed = set(scoped) or {n for key in keys for n in self._fields.get(key, set())}
                if not named:
                    allowed |= self._prose
                if allowed and number not in allowed:
                    return True
        return False

    def _unread_item(self, said: str) -> bool:
        """A goal, KPI or line listed by name that it did not read."""
        match = _LIST_CUE.search(said)
        if not match:
            return False
        # Titles in quotes are the items, and only they: 'one KPI: "Visit key
        # merchants" from Ali Raza'.
        quoted = re.findall(r'"([^"]+)"|“([^”]+)”', match.group(1))
        items = [a or b for a, b in quoted] or _ITEM_SPLIT.split(match.group(1))
        for item in items:
            item = _ITEM_END.sub("", item).strip(" .!:")
            words = _words(item)
            # "Your Lahore KPI is 400 merchants": a figure, not a goal's name.
            if len(words) < 2 or re.match(r"\d", item):
                continue
            best = max((len(words & name) / len(words) for name in self._names), default=0.0)
            if best < 0.6:
                return True
        return False

    def problem(self, sentence: str) -> str | None:
        """Why this sentence may not be spoken, or None."""
        if claims_done(sentence):
            return "a change it did not make"
        # Asking back, or saying what it is about to do: the person's own
        # words may be repeated, as words, not as facts.
        asking = sentence.rstrip().endswith("?") or announces(sentence)
        said = spelled_out(sentence).casefold().replace("’", "'")
        if self.evidence and disowns(sentence):
            return "it denies what it read"
        numbers = self._numbers | (self._heard_numbers if asking else set())
        if numbers_in(said) - numbers:
            return "a number that is not in what it read"
        if self._misattributed(said):
            return "a number that belongs to something else"
        read = " ".join(self._text + (self._heard_text if asking else []))
        if dates_in(sentence) - self._dates - (_read_dates(read) if asking else set()):
            return "a date that is not in what it read"
        for state in states_in(sentence):
            # A word of its own: "draft" is not in "weight_in_drafts".
            words = (state, *_STATE_SYNONYMS.get(state, ()))
            if not any(re.search(rf"\b{re.escape(word)}\b", read) for word in words):
                return "a state that is not in what it read"
        for name in self._known_people():
            folded = name.casefold()
            if len(folded) > 2 and _whole(folded, said) and not _whole(folded, read):
                return "a person it did not read about"
        if not asking:
            if self._unread_item(said):
                return "a goal or KPI it did not read"
            if (
                not self.evidence
                and not _NOT_A_CLAIM.search(said.strip())
                and _DATA_WORDS.search(said)
                and _CLAIM.search(said)
            ):
                return "a fact about the portal with nothing read"
        return None


def _whole(phrase: str, text: str) -> bool:
    """Whether the phrase is in the text as whole words."""
    return re.search(rf"(?<!\w){re.escape(phrase)}(?!\w)", text) is not None


def sentences(buffer: str) -> tuple[list[str], str]:
    """Whole sentences in the buffer, and what is left over."""
    done: list[str] = []
    start = 0
    for index, char in enumerate(buffer):
        if char in ".!?" and (index + 1 == len(buffer) or buffer[index + 1] in " \n"):
            # "77.5" is not the end of a sentence; "Done. " is. A point after a
            # digit at the end of what has come so far may be "75." of "75.0%"
            # still arriving: wait for the next character.
            if char == "." and index + 1 == len(buffer) and index and buffer[index - 1].isdigit():
                break
            done.append(buffer[start : index + 1].strip())
            start = index + 1
    return [s for s in done if s], buffer[start:]
