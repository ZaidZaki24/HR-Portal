"""The stand-in's written rules for the Pay Explainer (plan R3-5B): the facts
that answer the question's topic, in the letter's own words and figures.

The same question and facts always give the same answer, nothing leaves the
backend, and every number is copied from a fact. It is the answer when no AI
provider is set, and the plain steps shown when the provider cannot answer or
its answer is withheld (A-285).
"""

import re
from typing import Any

from app.agents.pay_explainer_task import ANSWER_MAX, ExplainRequest, FactLine

# Topic words (lower case) -> the fact keys that answer them, in order. A key
# ending in "." means every fact whose key starts with it.
TOPICS: tuple[tuple[tuple[str, ...], tuple[str, ...]], ...] = (
    (("compa", "ratio"), ("salary.cr", "salary.band", "about.compa_ratio")),
    (("matrix", "cell"), ("salary.rating", "salary.band", "salary.cell", "about.matrix")),
    (
        ("minimum", "floor", "lifted"),
        ("salary.minimum", "salary.cell", "salary.recommended", "about.minimum"),
    ),
    (
        ("manager", "changed", "adjust"),
        ("salary.recommended", "salary.changed", "salary.merit_percent"),
    ),
    (("promot",), ("salary.promotion", "salary.new_base")),
    (("effective", "start", "when", "date"), ("salary.effective", "salary.new_base")),
    (
        ("days", "prorat", "joined", "left", "leave", "fte", "period", "part year", "part-year"),
        ("bonus.period",),
    ),
    (
        ("target", "weight", "score", "achievement"),
        ("bonus.period", "about.bonus"),
    ),
    (
        ("bonus",),
        (
            "bonus.rating",
            "bonus.amount",
            "bonus.salaries",
            "bonus.base",
            "bonus.period",
            "about.bonus",
        ),
    ),
    (
        ("salary", "increase", "raise", "merit", "base pay", "pay rise"),
        (
            "salary.rating",
            "salary.merit_percent",
            "salary.merit_amount",
            "salary.base",
            "salary.new_base",
        ),
    ),
    (("rating",), ("bonus.rating", "salary.rating")),
)


def _matching(facts: tuple[FactLine, ...], patterns: tuple[str, ...]) -> list[FactLine]:
    found: list[FactLine] = []
    for pattern in patterns:
        for fact in facts:
            if (fact.key == pattern or fact.key.startswith(pattern)) and fact not in found:
                found.append(fact)
    return found


def _hit(trigger: str, question: str, words: set[str]) -> bool:
    """A phrase is looked for in the question; a single word at the start of any word."""
    if " " in trigger or "-" in trigger:
        return trigger in question
    return any(word.startswith(trigger) for word in words)


def _chosen(request: ExplainRequest) -> list[FactLine]:
    question = request.question.lower()
    words = set(re.findall(r"[a-z]+", question))
    for triggers, patterns in TOPICS:
        if any(_hit(t, question, words) for t in triggers):
            found = _matching(request.facts, patterns)
            if found:
                return found
    # No topic: the letter's headline figures.
    headline = (
        "bonus.rating",
        "bonus.amount",
        "bonus.salaries",
        "salary.rating",
        "salary.merit_percent",
        "salary.merit_amount",
        "salary.new_base",
    )
    return (
        _matching(request.facts, headline)
        or [f for f in request.facts if not f.key.startswith("about.")][:8]
    )


def answer(request: ExplainRequest) -> dict[str, Any]:
    """The facts that answer the question's topic, one a line, as many as fit."""
    lines: list[str] = []
    used: list[str] = []
    for fact in _chosen(request):
        line = f"{fact.label}: {fact.value.rstrip('.')}"
        if len("\n".join([*lines, line])) > ANSWER_MAX:
            break
        lines.append(line)
        used.append(fact.key)
    return {"answer": "\n".join(lines), "uses": used, "refused": False}
