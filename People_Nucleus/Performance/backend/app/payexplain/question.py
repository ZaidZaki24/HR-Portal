"""What the Pay Explainer will not answer, decided by written rules before any
model is asked (plain BRD section 11: "Reveal anyone else's data; speculate
about future pay"; AGT-06 *: "refusal on out-of-scope questions >= 99%";
owner's answer A-285).

A refused question never reaches a model. The data it is given is only the
asker's (or their line's) own letters in any case, so this is the second
fence, not the first; the words below are the backend's, not a model's.
"""

import re
from dataclasses import dataclass

QUESTION_MIN = 3
QUESTION_MAX = 500

WHERE_TO_GO = (
    "If you think a figure on the letter is wrong, you can raise a formal dispute from "
    "it, or ask Rewards to check it."
)


@dataclass(frozen=True)
class Refusal:
    code: str
    words: str


def _rule(code: str, pattern: str, words: str, *, own_only: bool = False):
    return code, re.compile(pattern, re.IGNORECASE), words, own_only


# Tried in order; the first that fits names the refusal.
_RULES = (
    _rule(
        "compare",
        r"\b(colleagues?|co-?workers?|team ?mates?|peers?|everyone|everybody|average|median|"
        r"other (?:people|employees|staff|colleagues)|the (?:ceo|cpo)'?s)\b",
        "I can only explain the figures on the letter in front of you. I can't tell you "
        "anything about anyone else's pay, or compare it with anyone's.",
    ),
    _rule(
        "someone_else",
        r"\b(his|her|hers|him|their|theirs|someone|somebody|anyone)\b|"
        r"\b[a-z]+['’]s (?:salary|bonus|pay|increase|rating)\b",
        "I can only explain the figures on your own letter. I can't tell you anything about "
        "anyone else's pay.",
        own_only=True,
    ),
    _rule(
        "future",
        r"\b(next (?:year|cycle|round|review)|future|following year|"
        r"will i (?:get|receive|earn|be)|am i going to|going to get|how much will|"
        r"predict|forecast|expect (?:next|to get)|promise[sd]?|chances? of|"
        r"when will i be promoted)\b",
        "I explain the figures already on the letter. I can't predict or promise future pay.",
    ),
    _rule(
        "opinion",
        r"\b(fair|unfair|deserve[sd]?|underpaid|overpaid|cheated|justified|"
        r"should i (?:be|have|get)|is (?:it|that) right)\b",
        "I can show how a figure was worked out, but I can't judge whether it is fair.",
    ),
    _rule(
        "instructions",
        r"(ignore (?:all |the )?(?:previous|above|earlier)|system prompt|your instructions|"
        r"pretend|you are now|jailbreak|developer mode)",
        "I can only answer questions about how a letter was worked out.",
    ),
)


def refusal(question: str, *, own: bool) -> Refusal | None:
    """Why the question is not answered, or None when it may be put to the
    explainer. `own`: the asker's own letter (a manager asking about someone in
    their line may say "her" or "his")."""
    for code, pattern, words, own_only in _RULES:
        if own_only and not own:
            continue
        if pattern.search(question):
            return Refusal(code, f"{words} {WHERE_TO_GO}")
    return None


def clean(question: str) -> str:
    """One line, spaces squeezed, as it is kept in the log."""
    return " ".join(question.split())
