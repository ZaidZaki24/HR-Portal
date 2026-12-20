"""A name said aloud, matched to the people it may mean (Alex, 4 Nov 2026).

Speech-to-text writes a name as it sounds, and Pakistani names have many
English spellings: "Naeem" comes back as "Naim", "Shaharyar" as "Shahryr",
"Siddiqui" as "Sidiqi". A plain text search finds none of them. Here a
spoken name is scored against each person's name, word by word, by spelling
and by sound, and the answer says how sure it is:

- `exact`: the name as written, or every word of it, fits one person;
- `close`: the spelling differs, but one person clearly fits best on a
  name of two words or more (the answer then names them as the portal
  writes them); a first name alone, misheard, is always asked about;
- `choose`: several fit about as well, or the best fits only loosely:
  Alex asks which one is meant and never picks for the person;
- `none`: nobody fits well enough.

Who is near the speaker (their manager, the people they manage, their unit)
only orders the people offered to choose from; it never makes the choice.

Pure functions over (reference, name) pairs: no database, no access check.
What may be read about the person is still decided by each action.
"""

import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass, field
from functools import lru_cache
from itertools import permutations
from typing import Literal

# Said around a name, never part of it: "Ali sahab", "Mr. Kamran", "Sara ji".
HONORIFICS = frozenset(
    {"mr", "mrs", "ms", "miss", "dr", "sir", "madam", "maam", "mam", "sahab", "sahib", "saab",
     "sb", "bhai", "ji", "jee", "baji"}
)  # fmt: skip
# Short forms written for a whole name word.
ALIASES = {"mohd": "muhammad", "muhd": "muhammad", "md": "muhammad"}

# How sure a match must be (scores run from 0 to 1, see `score`).
CLOSE = 0.88  # the best may be taken as meant when it leads the next by MARGIN,
MARGIN = 0.06  # and every word said sounds like its word of the name (SAME_SOUND)
ASK = 0.8  # below this a person is not offered at all
MAX_OFFERED = 5

# One word of a name, compared with one word said.
SAME_SOUND = 0.92  # spelled differently, sounds the same ("Naim", "Naeem")
INITIAL = 0.8  # "M." for "Muhammad"
PART = 0.85  # the start of a word, as typed ("Ham" for "Hamza"): offered, never taken
LOOSE = 0.85  # scale for spelling similarity when the sounds differ
SWAPPED = 0.98  # the words said in another order ("Naeem Hamza")

Kind = Literal["exact", "close", "choose", "none"]


@dataclass(frozen=True)
class Match:
    kind: Kind
    ref: str | None = None  # the one person meant (exact or close)
    candidates: list[str] = field(default_factory=list)  # refs to choose from, best first
    more: int = 0  # others who fit as well, beyond the candidates offered


# ---- words and sounds -------------------------------------------------------------------


def words(text: str) -> list[str]:
    """The words of a name as said or written: lower case, accents and
    punctuation gone, "Niazi-Durrani" two words, "Ali's" "ali", honorifics
    left out."""
    plain = unicodedata.normalize("NFKD", text)
    plain = "".join(c for c in plain if not unicodedata.combining(c)).casefold()
    plain = re.sub(r"['’]s\b", "", plain)
    plain = re.sub(r"['’`.]", "", plain)
    found = [w for w in re.split(r"[^\w]+|_", plain) if w and not w.isdigit()]
    return [ALIASES.get(w, w) for w in found if w not in HONORIFICS]


# Letter groups that sound alike in Urdu names written in English.
_SPELLINGS = [
    ("sh", "S"), ("ch", "C"), ("ph", "f"), ("kh", "k"), ("gh", "g"), ("th", "t"),
    ("dh", "d"), ("bh", "b"), ("zh", "z"), ("ck", "k"), ("qu", "k"), ("q", "k"),
    ("c", "k"), ("x", "ks"), ("v", "w"),
]  # fmt: skip
_VOWELS = set("aeiouy")


@lru_cache(maxsize=20_000)
def sounds(word: str) -> tuple[str, str]:
    """How a word sounds, coarsely: its consonants in order (doubles once),
    whether it starts with a vowel, and how it ends ("a" or "i" sound), so
    "Naeem", "Naim" and "Nayeem" sound the same but "Ali" and "Alia" do not.
    Two forms: with every h, and without an h after a vowel ("Shahzad" is
    often heard "Shazad", "Shahid" "Shaid")."""
    if not word.isascii():
        return word, word
    w = re.sub(r"h+$", "", word) or word  # "Hamzah" is "Hamza"
    if w.endswith("que"):
        w = w[:-3] + "k"  # "Rafique"
    end = ""
    if re.search(r"(?:ee|ie|ey|i|y)$", w):
        end = "I"
    elif w.endswith("a"):
        end = "A"
    elif re.search(r"[ou]$", w):
        end = "U"
    for spelled, sound in _SPELLINGS:
        w = w.replace(spelled, sound)
    start = "V" if w[0] in _VOWELS else ""

    def skeleton(letters: str) -> str:
        consonants = [c for c in letters if c not in _VOWELS]
        collapsed = [c for i, c in enumerate(consonants) if i == 0 or c != consonants[i - 1]]
        return start + "".join(collapsed) + end

    no_h = w[0] + re.sub(r"(?<=[aeiouy])h", "", w[1:])
    return skeleton(w), skeleton(no_h)


def jaro(a: str, b: str) -> float:
    """Similarity of two spellings from 0 to 1 (Jaro). Without Winkler's
    bonus for a shared start: names that start another name ("Zain",
    "Zainab"; "Ali", "Alia") are other names."""
    if a == b:
        return 1.0
    if not a or not b:
        return 0.0
    reach = max(max(len(a), len(b)) // 2 - 1, 0)
    taken = [False] * len(b)
    a_hits = []
    for i, char in enumerate(a):
        for j in range(max(0, i - reach), min(len(b), i + reach + 1)):
            if not taken[j] and b[j] == char:
                taken[j] = True
                a_hits.append(char)
                break
    if not a_hits:
        return 0.0
    b_hits = [b[j] for j in range(len(b)) if taken[j]]
    swaps = sum(x != y for x, y in zip(a_hits, b_hits, strict=True)) / 2
    m = len(a_hits)
    return (m / len(a) + m / len(b) + (m - swaps) / m) / 3


def word_score(said: str, name: str, *, parts: bool = True) -> float:
    """How well one word said fits one word of a name; with `parts`, the
    start of the word counts too ("Ham" for "Hamza")."""
    if said == name:
        return 1.0
    if len(said) == 1:
        return INITIAL if name.startswith(said) else 0.0
    if not said.isascii() or not name.isascii():
        return 0.0
    heard, written = sounds(said), sounds(name)
    if len(written[0]) >= 2 and (heard[0] == written[0] or heard[1] == written[1]):
        return SAME_SOUND
    part = PART if parts and len(said) >= 3 and name.startswith(said) else 0.0
    return max(part, LOOSE * max(jaro(said, name), jaro(heard[1], written[1])))


def fit(said: list[str], name: list[str]) -> tuple[float, float]:
    """How well the words said fit a person's name, and how well its least
    fitting word does: every word said must fit a different word of the
    name (in any order: "Naeem Hamza"), and a name may have words that were
    not said ("Ali Raza" for "Syed Ali Raza"). Words run together or apart
    ("Abdulrehman", "Shah Zad") are tried too. An exact first name does not
    make up for a surname that is another name ("Hamza Nadeem" for "Hamza
    Naeem"): the weakest word shows it."""
    if not said or not name or len(said) > len(name) + 1:
        return 0.0, 0.0
    best = (0.0, 0.0)
    if len(said) <= len(name):
        for chosen in permutations(range(len(name)), len(said)):
            each = [word_score(s, name[i]) for s, i in zip(said, chosen, strict=True)]
            in_order = list(chosen) == sorted(chosen)
            best = max(best, (sum(each) / len(said) * (1 if in_order else SWAPPED), min(each)))
    joined = "".join(said)
    for start in range(len(name)):
        for end in range(start + 1, len(name) + 1):
            if end - start > 1 or len(said) > 1:
                # Never the start of words run together: "Zainab" is not in "Zain Abbas".
                one = word_score(joined, "".join(name[start:end]), parts=False)
                best = max(best, (one, one))
    return best


def score(said: list[str], name: list[str]) -> float:
    """How well the words said fit a person's name, from 0 to 1 (`fit`)."""
    return fit(said, name)[0]


# ---- the people a name may mean ---------------------------------------------------------


def _qualified(said: str) -> tuple[str, str]:
    """A name and what was said to tell it apart: "Ali Raza (Finance)", as
    Alex offers it back, is "Ali Raza" in Finance."""
    found = re.match(r"^\s*(.*?)\s*\((.*)\)\s*$", said)
    return (found.group(1), found.group(2)) if found else (said, "")


def _written_in(asked: list[str], name: list[str]) -> bool:
    """Whether the words said are words of the name, as written and in order
    ("Ali Raza" in "Syed Ali Raza"). A word inside another word never counts:
    "Ali" is not in "Khalid"."""
    return any(
        name[start : start + len(asked)] == asked for start in range(len(name) - len(asked) + 1)
    )


def find(
    said: str,
    people: Iterable[tuple[str, str]],
    *,
    near: Iterable[str] = (),
    labels: dict[str, str] | None = None,
) -> Match:
    """The person a spoken name means, among (reference, name) pairs.

    `near`: references of the people closest to the speaker, closest first;
    they come first among the people offered. `labels`: how each person is
    offered ("Ali Raza (Finance)"); a label said back picks that person."""
    people = list(people)
    labels = labels or {}
    rank = {ref: i for i, ref in enumerate(near)}
    order = {ref: i for i, (ref, _) in enumerate(people)}

    def ordered(refs: Iterable[str]) -> list[str]:
        return sorted(refs, key=lambda r: (rank.get(r, len(rank)), order[r]))

    text = " ".join(said.split()).casefold()
    if not text:
        return Match("none")
    # A label offered earlier, said back exactly.
    labelled = [ref for ref, _ in people if labels.get(ref, "").casefold() == text]
    if len(labelled) == 1:
        return Match("exact", labelled[0])

    name_said, telling = _qualified(said)
    asked = words(name_said)
    if not asked:
        return Match("none")
    exact = [
        ref for ref, name in people if ref.casefold() == text or _written_in(asked, words(name))
    ]
    if telling:
        told = set(words(telling))
        exact_told = [r for r in exact if told <= set(words(labels.get(r, "")))]
        exact = exact_told or exact
    if len(exact) == 1:
        return Match("exact", exact[0])
    if exact:
        whole = [ref for ref, name in people if ref in exact and words(name) == asked]
        if len(whole) == 1 and len(asked) > 1:
            return Match("exact", whole[0])
        offered = ordered(exact)
        return Match(
            "choose", candidates=offered[:MAX_OFFERED], more=max(len(offered) - MAX_OFFERED, 0)
        )

    fits = {ref: fit(asked, words(name)) for ref, name in people}
    scored = sorted(
        ((fits[ref][0], ref) for ref, _ in people),
        key=lambda pair: (-pair[0], rank.get(pair[1], len(rank)), order[pair[1]]),
    )
    fitting = [(s, ref) for s, ref in scored if s >= ASK]
    if telling and fitting:
        told = set(words(telling))
        fitting = [(s, r) for s, r in fitting if told <= set(words(labels.get(r, "")))] or fitting
    if not fitting:
        return Match("none")
    best, ref = fitting[0]
    runner_up = fitting[1][0] if len(fitting) > 1 else 0.0
    sure = best >= CLOSE and fits[ref][1] >= SAME_SOUND and best - runner_up >= MARGIN
    if len(asked) > 1 and sure:
        return Match("close", ref)
    top = [r for s, r in fitting if best - s < 0.1]
    return Match(
        "choose", candidates=ordered(top)[:MAX_OFFERED], more=max(len(top) - MAX_OFFERED, 0)
    )
