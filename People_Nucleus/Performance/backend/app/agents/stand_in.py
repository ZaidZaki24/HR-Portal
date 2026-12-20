"""The stand-in provider: written rules, no AI (owner, 8 Oct 2026). It reads
the person's words the same way every time, so the same words always give the
same draft, and nothing leaves the backend. It lets the Goal Agent's screens,
logging and rules be built and tested before a real provider and key exist
(T-04). It is not clever: real drafting quality comes with a real model. The Feedback
Agent's rules are in `stand_in_feedback.py` (plan R2-2C); the Forecast
Agent's note in `stand_in_forecast.py` (plan R2-3C).

Rules:
- "from 12 to 5" gives a baseline and a target; otherwise the first number
  that is not a year or a day of the month is the target.
- The word after the target is its unit ("400 merchants"); "%" or "percent"
  is "%".
- Words such as reduce, cut or lower mean lower is better. With no number,
  words such as launch or deliver, or a "by <date>", mean a milestone;
  anything else is qualitative.
- "by 30 June", "by end of June", "by June", "by year end" and a written date
  (2027-06-30) give the due date, in the plan year unless a year is written.
- Measurable: there is a number, or a milestone has a date. Specific: at
  least four words.
"""

import calendar
import re
from datetime import date
from typing import Any

from app.agents.answers import ascii_digits
from app.agents.gateway import GatewayError, Task
from app.agents.goal_task import GoalDraftRequest

MONTHS = {name.lower(): number for number, name in enumerate(calendar.month_name) if name}
MONTHS.update({name.lower(): number for number, name in enumerate(calendar.month_abbr) if name})
_MONTH = "|".join(sorted(MONTHS, key=len, reverse=True))

LOWER_IS_BETTER = re.compile(
    r"\b(reduce|reducing|cut|cutting|lower|lowering|decrease|decreasing|fewer|less|"
    r"minimi[sz]e|shorten|shorter|below|under|bring down|drop)\b",
    re.IGNORECASE,
)
MILESTONE = re.compile(
    r"\b(launch|deliver|complete|finish|publish|migrate|implement|roll ?out|go[- ]live|"
    r"set up|open|sign|approve|release)\b",
    re.IGNORECASE,
)
# A number and what follows it: "%", or a word, skipping "new" and the like
# ("400 new merchants" counts merchants).
NUMBER = re.compile(
    r"(?<![\w.])(\d[\d,]*(?:\.\d+)?)"
    r"(\s*%|\s+percent\b|(?:\s+(?:new|more|additional|extra)\b)?\s+[^\W\d_]+)?"
)
_LEADING = re.compile(r"^(?:new|more|additional|extra)\s+", re.IGNORECASE)
FROM_TO = re.compile(
    r"\bfrom\s+(\d[\d,]*(?:\.\d+)?)\s*(%|percent\b)?\s*(?:[^\W\d_]+\s+)?to\s+(\d[\d,]*(?:\.\d+)?)",
    re.IGNORECASE,
)
ISO_DATE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
DAY_MONTH = re.compile(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+({_MONTH})\b(?:\s+(\d{{4}}))?", re.I)
BY_MONTH = re.compile(rf"\bby\s+(?:the\s+)?(?:end\s+of\s+)?({_MONTH})\b(?:\s+(\d{{4}}))?", re.I)
YEAR_END = re.compile(r"\bby\s+(?:the\s+)?(?:year[- ]end|end\s+of\s+(?:the\s+)?year)\b", re.I)
# Words after a number that are not its unit.
NOT_A_UNIT = {
    "in", "by", "to", "of", "the", "per", "and", "or", "for", "from", "at", "on", "a", "an",
    "this", "next", "new", "more", "with", "within", "before", "after", "each", "every",
}  # fmt: skip


def _plain(number: str) -> str:
    return number.replace(",", "")


def _due_date(text: str, plan_year: int) -> tuple[date | None, str | None, set[tuple[int, int]]]:
    """The due date, the words it came from, and where in the text date numbers sit."""
    spans: set[tuple[int, int]] = set()
    try:
        if match := ISO_DATE.search(text):
            spans.add(match.span())
            return date(*(int(g) for g in match.groups())), match.group(), spans
        if match := DAY_MONTH.search(text):
            spans.add(match.span())
            year = int(match.group(3)) if match.group(3) else plan_year
            return (
                date(year, MONTHS[match.group(2).lower()], int(match.group(1))),
                match.group(),
                spans,
            )
        if match := BY_MONTH.search(text):
            spans.add(match.span())
            year = int(match.group(2)) if match.group(2) else plan_year
            month = MONTHS[match.group(1).lower()]
            return date(year, month, calendar.monthrange(year, month)[1]), match.group(), spans
        if match := YEAR_END.search(text):
            return date(plan_year, 12, 31), match.group(), spans
    except ValueError:  # 31 June and the like
        pass
    return None, None, spans


def _is_year(number: str) -> bool:
    return len(number) == 4 and number.isdigit() and 1900 <= int(number) <= 2100


class StandInProvider:
    """Answers each registered task by its own written rules. A task with no
    rules here cannot be answered (a GatewayError), as a provider would fail."""

    name = "stand-in"
    model: str | None = None

    def answer(self, task: Task, request: Any) -> dict[str, Any]:
        from app.agents import (  # noqa: PLC0415 (they read dates with this module)
            stand_in_calibration,
            stand_in_feedback,
            stand_in_forecast,
            stand_in_increment,
            stand_in_pay_explainer,
        )

        rules = {
            "goal.draft": self.goal_draft,
            "feedback.slots": stand_in_feedback.slots,
            "feedback.agenda": stand_in_feedback.agenda,
            "feedback.summary": stand_in_feedback.summary,
            "feedback.tone": stand_in_feedback.tone,
            "forecast.note": stand_in_forecast.note,
            "calibration.prompts": stand_in_calibration.prompts,
            "increment.options": stand_in_increment.options,
            "increment.briefing": stand_in_increment.briefing,
            "pay_explainer.answer": stand_in_pay_explainer.answer,
        }.get(task.name)
        if rules is None:
            raise GatewayError(f"The stand-in has no rules for {task.name}.")
        return rules(request)

    def goal_draft(self, request: GoalDraftRequest) -> dict[str, Any]:
        text = " ".join(ascii_digits(request.text).split())
        sources: dict[str, str] = {"name": "Your own words."}
        answer: dict[str, Any] = {"name": text[:1].upper() + text[1:].rstrip(".")}

        due, due_words, date_spans = _due_date(text, request.plan_year)
        if due is not None:
            answer["due_date"] = due.isoformat()
            sources["due_date"] = f"“{due_words}” in your words."

        def in_a_date(position: int) -> bool:
            return any(start <= position < end for start, end in date_spans)

        target = unit = None
        if match := FROM_TO.search(text):
            answer["baseline"] = _plain(match.group(1))
            sources["baseline"] = f"“from {match.group(1)}” in your words."
            target = match.group(3)
            unit = "%" if match.group(2) else None
            after = NUMBER.match(text, match.start(3))
            if unit is None and after and after.group(2):
                unit = after.group(2)
        else:
            for match in NUMBER.finditer(text):
                follows = _LEADING.sub("", (match.group(2) or "").strip()).lower()
                # "in 2027" is a year; "2000 merchants" is a target.
                year = _is_year(match.group(1)) and (not follows or follows in NOT_A_UNIT)
                if year or in_a_date(match.start()):
                    continue
                target, unit = match.group(1), match.group(2)
                break
        if target is not None:
            answer["target"] = _plain(target)
            sources["target"] = f"The number {target} in your words."
            unit = _LEADING.sub("", (unit or "").strip())
            if unit in ("%", "percent"):
                unit = "%"
            elif unit.lower() in NOT_A_UNIT or unit.lower() in MONTHS:
                unit = ""
            if unit:
                answer["unit"] = unit
                sources["unit"] = f"“{target} {unit}” in your words."

        lower = LOWER_IS_BETTER.search(text)
        milestone = MILESTONE.search(text)
        if target is not None:
            answer["kpi_type"] = "quant_down" if lower else "quant_up"
            sources["kpi_type"] = (
                f"“{lower.group()}” in your words: lower is better."
                if lower
                else "A number with no word for reducing it: higher is better."
            )
        elif milestone or due is not None:
            answer["kpi_type"] = "milestone"
            sources["kpi_type"] = (
                f"“{milestone.group()}” in your words, and no number."
                if milestone
                else "A date and no number."
            )
        else:
            answer["kpi_type"] = "qualitative"
            sources["kpi_type"] = "No number and no date in your words."

        measurable = target is not None or (answer["kpi_type"] == "milestone" and due is not None)
        answer["measurable"] = {
            "result": "pass" if measurable else "flag",
            "detail": "It has a number or a date to check against."
            if measurable
            else "No number or date found. Say how much, or by when.",
        }
        specific = len(text.split()) >= 4
        answer["specific"] = {
            "result": "pass" if specific else "flag",
            "detail": "It says what will be done."
            if specific
            else "Too short to tell what will be done. Say what, and where or for whom.",
        }
        answer["sources"] = sources
        return answer
