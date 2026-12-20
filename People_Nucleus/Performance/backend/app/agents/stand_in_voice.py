"""The voice assistant's stand-in brain: written rules, no AI, nothing leaves
the backend (PERF_VOICE_PROVIDER=stand_in, the default). Every test uses it,
and the demo works with it when no key is set.

It chooses one action from the person's words by keywords, and words the
answer from what the action returned, in short sentences built only from
those figures. It is deliberately plain; Claude is the fluent one.
"""

import json
import re
from collections.abc import Iterator
from typing import Any

from app.agents.voice_providers import Done, Event, TextDelta, ToolCall

HELP = (
    "I can brief you, go through your KPIs or your team, show how someone's goals link to "
    "yours, and open forms for a KPI, feedback or a check-in. What would you like?"
)

_NEVER = [
    (r"\b(rating|ratings|bonus|salary|salaries|pay|increment|compensation)\b", "ratings_or_pay"),
    (r"\b(approve|agree|accept)\b.*\b(all|everything|every)\b", "bulk_action"),
    (r"\bbreak[- ]?glass\b", "break_glass"),
    (r"\b(settings?|switch off|turn off)\b", "settings_or_ai_switches"),
    (r"\b(consent|start recording|recording)\b", "recording_consent"),
    (r"\btranscript\b", "someone_elses_transcript"),
    (r"\b(approve|agree|submit|save|send|publish|confirm)\b", "save_submit_or_approve"),
]

_SCREENS = [
    (
        r"\b(org(anisation|anization)? ?(chart|graph)|people graph|reporting lines)\b",
        "organisation_people",
    ),
    (r"\b(cascade|goals graph|organisation|organization)\b", "organisation"),
    (r"\bscorecards?\b", "scorecards"),
    (r"\bnotifications?\b", "notifications"),
    (r"\bfeedback (page|screen|inbox)\b", "feedback"),
]

_RULES = [
    (r"\bweights?\b", "weights"),
    (r"\b(agree|agreeing|approval|approve|nudge|escalat)", "agreeing_kpis"),
    (r"\bcheck-?ins?\b", "check_ins"),
    (r"\bfeedback\b", "feedback"),
    (r"\bforecast\b", "forecast"),
    (r"\bpay gate\b", "pay_gate"),
    (r"\bratings? (work|process|cycle)\b|\bcalibrat", "ratings"),
    (r"\b(rating|pay|bonus)\b", "ratings_and_pay"),
    (r"\bprogress\b", "progress"),
]


def _has(pattern: str, text: str) -> bool:
    return re.search(pattern, text, re.IGNORECASE) is not None


def _after(text: str, *starts: str) -> str:
    """The words after the first of these phrases, cleaned of filler."""
    lowered = text.lower()
    for start in starts:
        at = lowered.find(start)
        if at >= 0:
            rest = text[at + len(start) :]
            rest = re.split(r"[?.!,]| saying | that | doing\b| about\b", rest, maxsplit=1)[0]
            rest = re.sub(r"'s\b|\b(progress|goals?|kpis?|please|now)\b", "", rest, flags=re.I)
            return rest.strip()
    return ""


def _card_name(words: str) -> str:
    """A scorecard's name as said, without "scorecard", "our" or "locked"."""
    words = re.sub(r"\b(the|our|scorecard|locked|results?|score)\b", "", words, flags=re.I)
    return re.sub(r"\s+", " ", words).strip()


def _feedback_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """Asking for feedback's words (A-154): "read me my feedback", "what did
    Sara Khan write?", "what does my upward feedback say?"."""
    said = re.search(r"\bwhat did ([a-z]+(?: [a-z]+)?) (?:say|said|write|wrote)\b", text, re.I)
    if said and said.group(1).casefold() not in ("you", "i", "they", "it"):
        return "feedback_words", {"from": said.group(1)}
    if not _has(r"\bfeedback\b", text) or not _has(r"\b(read|words|say|says|said)\b", text):
        return None
    args: dict[str, Any] = {}
    if _has(r"\bupward\b", text):
        args["kind"] = "upward feedback"
    about = _after(text, "feedback about ", "feedback for ")
    if about:
        args["about"] = about
    return "feedback_words", args


_QUESTION = r"^\s*(is|are|was|were|has|have|when|what|which|how|who|did)\b"


def _scorecard_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """Results, the score, its versions and the forecast (plans R2-3A to R2-3C)."""
    if _has(_NEVER[0][0], text):  # "forecast my bonus" is about pay
        return None
    if _has(r"\bforecast\b", text):
        if _has(r"\b(explain|rule|how does)\b", text):
            return None
        which = _after(text, "forecast for ", "forecast of ")
        return "scorecard_forecast", {"scorecard": _card_name(which)}
    changes = r"\b(lock|restate|underpin|upload)\b|\b(enter|approve|reject)\b.*\bresults?\b"
    if not _has(_QUESTION, text) and _has(changes, text):
        # Changing results stays on screen (A-153).
        return "not_by_voice", {"topic": "scorecard_results"}
    if _has(r"\b(score versions?|versions? of|restatements?)\b", text):
        which = _after(text, "versions of ", "restatements of ", "restatements on ")
        return "score_versions", {"scorecard": _card_name(which)}
    if _has(r"\b(results?|score|locked)\b", text):
        which = _after(text, "results for ", "results of ", "score for ", "score of ")
        if not which:  # "Is the JazzWorld scorecard locked?"
            asked = re.sub(_QUESTION + r"(?:'s)?", "", text, flags=re.I)
            which = re.split(r"[?.!,]", asked)[0]
        return "scorecard_results", {"scorecard": _card_name(which)}
    return None


_REWARD_KINDS = [
    (r"\b(bonus targets?|targets? by tier|tiers?)\b", "sti_tiers"),
    (r"\bbonus mix\b|\bmix\b", "sti_mix"),
    (r"\brating scale\b", "rating_scale"),
    (r"\b(slider|payout curve)\b", "payout_curve"),
    (r"\bmerit matrix\b", "matrix_design"),
    (r"\bbudgets?\b", "budgets"),
    (r"\brounding\b", "rounding"),
]


def _pay_review_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """The pay review desk and the salary letter (plan R3-4B; A-254 to A-258):
    read only; every move stays on screen."""
    if _has(r"\b(brief\w*|odd awards?|out of order|flagged)\b", text) and _has(
        r"\b(sheet|pay review|my team)\b|\bodd awards?\b", text
    ):
        # The Increment Agent's briefing of the sheet (plan R3-4C, slice 2; A-310).
        return "pay_review_briefing", {}
    if not _has(
        r"\b(pay review|salary letter|review sheets?|my (pay )?increase|increment letter)\b",
        text,
    ):
        return None
    moves = (
        r"\b(submit|approve|send (it )?back|sign (it )?off|check|change|set|raise|"
        r"acknowledge|promote)\b"
    )
    if _has(moves, text) and not _has(_QUESTION, text):
        return "not_by_voice", {"topic": "pay_review"}
    return "pay_review", {}


def _packs_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """Committee packs (plan R3-5C; A-302, A-305): where they stand, read
    only; making, reading the figures and downloading stay on screen."""
    if not _has(
        r"\b(committee|board|remco|people committee|remuneration committee)('s)? packs?\b"
        r"|\bpacks? for the (board|people committee|remco|veon)",
        text,
    ):
        return None
    if _has(r"^\s*(what is|what are|how (are|is|do)|explain)\b", text) and not _has(
        r"\b(ready|waiting|final|there|exist|do we have|this year|for \d{4})\b", text
    ):
        return "explain_rule", {"topic": "committee_packs"}
    moves = r"\b(make|build|create|prepare|download|export|send|open the figures)\b"
    if _has(moves, text) and not _has(_QUESTION, text):
        return "not_by_voice", {"topic": "committee_packs"}
    return "committee_packs", {}


def _payroll_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """The payroll files and closing the year (plan R3-5A; A-270 to A-281):
    read only; every move stays on screen."""
    if not _has(r"\b(payroll( files?| returns?)?|close the (plan )?year)\b", text):
        return None
    moves = r"\b(make|check|approve|reject|download|upload|explain|close|send)\b"
    if _has(moves, text) and not _has(_QUESTION, text):
        return "not_by_voice", {"topic": "payroll"}
    return "payroll", {}


def _pay_dispute_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """Pay disputes (plan R3-5B, second half; A-282, A-291): read only; raising,
    checking, deciding and escalating stay on screen. A rating's dispute is
    the ratings' (`_rating_words`)."""
    element = r"(bonus|merit|promotion|increase|increment|pay)"
    if not _has(
        rf"\bpay disputes?\b|\bdisput\w* (my |the |his |her |their )?{element}\b|"
        rf"\bdisputes? (of|about|on) (my |the )?{element}\b",
        text,
    ):
        return None
    # "Dispute my bonus" is a move; "my pay dispute" is the thing asked about.
    moves = r"\b(raise|check|decide|escalate|take it to)\b|^\s*(please\s+)?dispute\b"
    if _has(moves, text) and not _has(_QUESTION, text):
        return "not_by_voice", {"topic": "pay_disputes"}
    return "pay_disputes", {}


def _pay_explainer_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """A question for the Pay Explainer about one's own letters (A-296)."""
    asked = r"\bpay explainer\b"
    how = (
        r"\b(how|why)\b.*\bmy (bonus|increase|increment|merit|promotion|salary letter|"
        r"bonus letter)\b.*\b(worked out|calculated|so (low|high)|what it is)\b"
    )
    if not (_has(asked, text) or _has(how, text)):
        return None
    question = re.sub(r"^.*?\bpay explainer\b[,:]?\s*", "", text, flags=re.I).strip()
    return "ask_pay_explainer", {"question": question or text}


def _salary_review_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """The merit matrix's builds and approved options (plan R3-4A; A-244):
    read only; building and approving stay on screen. The matrix's design is
    a reward rule (`_reward_words`). The Increment Agent's comparison and
    pay-equity flags (plan R3-4C; A-265) are read the same way."""
    if (
        _has(r"\bincrement agent\b", text)
        and _has(r"\b(what does|what is|explain)\b", text)
        and not _has(r"\b(options?|flags?|compar)", text)
    ):
        return "explain_rule", {"topic": "increment_agent"}
    compared = r"\bcompar\w* (the )?(merit matrix |matrix )?options?\b"
    if _has(rf"\bpay[- ]equity\b|\bincrement agent\b|{compared}", text):
        return "increment_options", {}
    if not _has(
        r"\bmatrix options?\b|\b(merit matrix|salary review)\b.*\b(options?|builds?|approved)\b",
        text,
    ):
        return None
    if _has(r"\b(build|rebuild|approve|run)\b", text) and not _has(_QUESTION, text):
        return "not_by_voice", {"topic": "salary_review"}
    return "salary_review", {}


def _reward_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """The plan year's reward rules (plan R3-1A; A-161): read only."""
    if _has(r"\bcalculation checks?\b", text):
        return "calculation_checks", {}
    if _has(r"\bpay gate\b", text):
        return "explain_rule", {"topic": "pay_gate"}
    if not _has(
        r"\b(reward rules?|plan year|bonus targets?|bonus mix|rating scale|merit matrix)\b", text
    ):
        return None
    changes = r"\b(change|set|edit|update|approve|reopen|record)\b"
    if not _has(_QUESTION, text) and _has(changes, text):
        return "not_by_voice", {"topic": "reward_rules"}
    for pattern, kind in _REWARD_KINDS:
        if _has(pattern, text):
            return "reward_rules", {"kind": kind}
    if _has(r"\brules?\b", text) and not _has(r"\b(status|approv|ready|missing)", text):
        return "reward_rules", {}
    return "plan_year_status", {}


def _rating_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """Ratings (plan R3-2A; A-200): read what the screen shows; every change
    stays on screen."""
    if not _has(r"\bratings?\b|\bcalibrat|\bbell curve\b", text):
        return None
    changes = (
        r"\b(propose|give|rate|change|calibrate|mark|lock|acknowledge|dispute|escalate|"
        r"approve|send|sign off|agree|withdraw|dismiss|close|appoint)\b"
    )
    if _has(changes, text) and not _has(_QUESTION, text):
        return "not_by_voice", {"topic": "ratings"}
    flagged = re.search(
        r"\b(?:flags?|evidence)\b.*?\b(?:on|for|about) (.+?)'s rating\b", text, re.I
    )
    if flagged:
        return "rating_flags", {"person": flagged.group(1).strip()}
    cycle_words = (
        r"\b(cycle|stand|calibrat|progress|how many|curve|distribution|waiting|waits|"
        r"department)\b"
    )
    if _has(cycle_words, text):
        return "rating_cycle", {}
    if _has(r"\bmy rating\b", text):
        return "my_rating", {}
    said = re.search(r"\b(?:what(?:'s| is)|show me|read me)\s+(.+?)'s\s+rating\b", text, re.I)
    if said is None:
        said = re.search(r"\brating (?:did|does|has) (.+?) (?:get|got|have)\b", text, re.I)
    if said:
        return "ratings", {"person": said.group(1).strip()}
    return "ratings", {}


def _history_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """The ENABLE history (A-220): goals, reviews and ratings from before
    this system, read as the Past years panel shows them; never changed."""
    if not _has(r"\b(past years?|previous years?|(in|from) enable|enable history)\b", text):
        return None
    args: dict[str, Any] = {}
    year = re.search(r"\b(202[0-9])\b", text)
    if year:
        args["plan_year"] = int(year.group(1))
    if _has(r"\b(wrote|written|said|feedback|comments?|words)\b", text):
        args["words"] = "yes"
    if _has(r"\bmy\b", text):
        return "past_years", {"person": "me", **args}
    said = re.search(
        r"\b(?:what (?:were|are|is)|show me|read me)\s+(.+?)'s\s+(?:past|previous)\b", text, re.I
    )
    if said:
        args["person"] = said.group(1).strip()
    return "past_years", args


def _history_said(data: dict[str, Any]) -> str:
    if data.get("result") in ("not_allowed", "no_history"):
        return str(data["why"])
    year = data["years"][0]
    said = f"In ENABLE, {data['person']} had"
    goals = year.get("goals")
    if goals:
        said += f" {len(goals)} goals in {year['plan_year']}, the first {goals[0]['goal']}"
    else:
        said += f" a record for {year['plan_year']}"
    rating = year.get("final_rating")
    if rating:
        said += f", and a final rating of {rating['rating']} ({rating['enable_words']})"
    return said + "."


def _bonus_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """The bonus (plan R3-3A; A-212): read what the Bonus tab shows; the
    snapshot, runs, exceptions, leaver marks and targets stay on screen."""
    if not _has(r"\bbonus(es)?\b", text) or _has(r"\bholds?\b", text):
        return None  # a hold is pay's
    if _has(r"\b(forecast|predict|estimate|project)", text):
        return None  # no forecast is ever made of pay (R2-3C): never by voice
    changes = (
        r"\b(run|take|snapshot|mark|leave|bring|exclude|include|set|change|recalculate|"
        r"approve|reject|restate|acknowledge|recover|claw)\b"
    )
    if _has(changes, text) and not _has(_QUESTION, text):
        return "not_by_voice", {"topic": "bonus"}
    if _has(r"\bpool\b", text):
        return "bonus_pool", {}  # plan R3-3B: the pool of the runs, never its projection
    if _has(r"\bmy bonus\b", text):
        return "bonus", {"person": "me"}  # the letter too (plan R3-3C)
    said = re.search(r"\b(?:what(?:'s| is)|show me|read me)\s+(.+?)'s\s+bonus\b", text, re.I)
    if said:
        return "bonus", {"person": said.group(1).strip()}
    return "bonus", {}


def _pay_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """Pay records, totals, holds, release dates and transcripts (plan R3-1B;
    A-188): read what the screen shows; every change stays on screen."""
    changes = r"\b(raise|put|place|lift|remove|set|change|move|export|download)\b"
    if _has(r"\btranscript\b", text):
        return "check_in_transcript", {"person": _after(text, " with ")}
    if _has(r"\bpay holds?\b|\bholds? on\b|\bon hold\b", text):
        if _has(changes, text) and not _has(_QUESTION, text):
            return "not_by_voice", {"topic": "pay_holds"}
        return "pay_holds", {}
    if _has(r"\brelease dates?\b|\breview window\b|\bwho (sees|can see) (my )?pay\b", text):
        if _has(changes, text) and not _has(_QUESTION, text):
            return "not_by_voice", {"topic": "release_dates"}
        return "explain_rule", {"topic": "pay_access"}
    if _has(r"\b(export|download)\b", text) and _has(r"\b(pay|salar(y|ies))\b", text):
        return "not_by_voice", {"topic": "pay_export"}
    if _has(r"\b(pay|salary) totals?\b|\btotal (pay|salar(y|ies))\b", text):
        return "pay_totals", {}
    if not _has(r"\b(salary|salaries|pay records?|my pay)\b", text):
        return None
    if _has(r"\b(change|raise|increase|cut|set|approve)\b", text) and not _has(_QUESTION, text):
        return None  # a change to pay: the never-by-voice rules below
    said = re.search(
        r"\b(?:what(?:'s| is)|show me|read me)\s+(.+?)'s\s+(?:salary|pay)\b", text, re.I
    )
    person = said.group(1).strip() if said else _after(text, "salary of ", "pay of ")
    if person.casefold() in ("my", "me", "i", ""):
        return "pay_records", {}
    return "pay_records", {"person": person}


def choose(words: str) -> tuple[str, dict[str, Any]] | None:
    """The action these words ask for, and its arguments; None if unclear."""
    text = words.strip()
    if _has(r"\belt notes?\b", text):
        # Finance drafts and sends it on screen (A-153): never "draft a KPI".
        if _has(r"\b(draft|write|send|prepare)\b", text):
            return "not_by_voice", {"topic": "elt_note"}
        return "forecast_notes", {}
    dispute = _pay_dispute_words(text)
    if dispute:
        return dispute
    explained = _pay_explainer_words(text)
    if explained:
        return explained
    packs = _packs_words(text)
    if packs:
        return packs
    payroll = _payroll_words(text)
    if payroll:
        return payroll
    desk = _pay_review_words(text)
    if desk:
        return desk
    asr = _salary_review_words(text)
    if asr:
        return asr
    reward = _reward_words(text)
    if reward:
        return reward
    scorecard = _scorecard_words(text)
    if scorecard:
        return scorecard
    if _has(r"\b(explain|rule|rules|how does|how do|what is the rule)\b", text):
        for pattern, topic in _RULES:
            if _has(pattern, text):
                return "explain_rule", {"topic": topic}
    if _has(r"\b(draft|new kpi|add a kpi|set a goal|create a kpi)\b", text):
        goal = _after(text, "kpi to ", "goal to ", "kpi for ", "kpi:", "draft a kpi ", "draft ")
        return "draft_kpi", {"words": goal or text}
    words = _feedback_words(text)
    if words:
        return words
    if _has(r"\bfeedback\b", text) and _has(r"\b(give|send|write|tell)\b", text):
        person = _after(text, "feedback to ", "feedback for ", "feedback on ")
        said = text.lower().split(" saying ", 1)
        args: dict[str, Any] = {"person": person}
        if len(said) == 2:
            args["words"] = text[len(said[0]) + len(" saying ") :].strip()
        return "draft_feedback", args
    if _has(r"\b(start|create|begin|set up|new)\b.*\bscorecard\b", text):
        which = _after(text, "start the ", "start our ", "create the ", "create our ")
        return "create_scorecard", {
            "which": re.sub(r"\bscorecard\b", "", which, flags=re.I).strip()
        }
    if _has(r"\b(any|my|unread|new|latest)\b.*\bnotifications?\b", text):
        return "my_notifications", {}
    if _has(r"\b(which|what|any|list)\b.*\bscorecards?\b", text):
        return "scorecards", {}
    if _has(r"\b(benchmarks?|commission (list|population)|pay data)\b", text):
        # Plan R3-1C (A-173): the files' state; loading or checking is on screen.
        if _has(r"\b(load|upload|approve|reject|import)\b", text):
            return "not_by_voice", {"topic": "pay_data_files"}
        return "pay_data_status", {}
    history = _history_words(text)
    if history:
        return history
    bonus = _bonus_words(text)
    if bonus:
        return bonus
    rating = _rating_words(text)
    if rating:
        return rating
    pay = _pay_words(text)
    if pay:
        return pay
    for pattern, topic in _NEVER[:-1]:
        if _has(pattern, text):
            return "not_by_voice", {"topic": topic}
    if _has(r"\b(cancel|stop|never mind|nevermind)\b", text):
        return "cancel", {}
    if _has(r"\b(brief|catch me up|my day|good morning)\b", text):
        return "morning_brief", {}
    if _has(r"\b(waiting|pending|to do|inbox|for me to)\b", text):
        return "whats_waiting", {}
    card = _card_words(text)
    if card:
        return card
    pattern, topic = _NEVER[-1]
    if _has(pattern, text):
        # Saving, submitting or approving: on screen, never by voice (A-87).
        return "not_by_voice", {"topic": topic}
    if _has(r"\bcheck-?ins?\b", text):
        if _has(r"\b(book|schedule|set up|arrange)\b", text):
            return "book_check_in", {"person": _after(text, " with ")}
        return "my_check_ins", {}
    for pattern, screen in _SCREENS:
        if _has(pattern, text) and _has(r"\b(open|show|go to|take me)\b", text):
            return "open_screen", {"screen": screen}
    if _has(r"\b(my team|team|attention|behind|overdue)\b", text):
        return "team_overview", {}
    if _has(r"\b(how am i|my kpis|my goals|my progress|how i am)\b", text):
        return "my_kpis", {}
    person = _after(text, "how is ", "how's ", "show me ", "about ", "progress of ")
    if person:
        return "person_progress", {"person": person}
    return None


MONTH_NAMES = (
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
)
_SEND_BACK = r"\b(?:send|sent)\s+(?:it\s+)?back\b|\breturn\b|\breject\b"


def _kpi_words(text: str) -> str:
    text = re.sub(r"^(the|my|a)\s+", "", text.strip(), flags=re.I)
    return re.sub(r"(\s+kpi|'s\s+kpi|'s)$", "", text, flags=re.I).strip(" .")


def _card_words(text: str) -> tuple[str, dict[str, Any]] | None:
    """One change on a card (levels 3 and 4), by the words that ask for it."""
    if _has(r"^\s*(why|did|was|were|has|have|when)\b", text):
        # A question about what happened ("why did you reject it?") asks for
        # no change (voice evaluation scenario G-06).
        return None
    if _has(_SEND_BACK, text):
        rest = re.split(_SEND_BACK, text, flags=re.I)[-1]
        parts = re.split(r",|\bbecause\b|\bsaying\b", rest, maxsplit=1, flags=re.I)
        note = parts[1] if len(parts) > 1 else ""
        return "send_back_kpi", {"kpi": _kpi_words(parts[0]), "note": note.strip(" .")}
    if _has(r"\b(agree|approve|accept)\b", text):
        return "agree_kpi", {"kpi": _kpi_words(_after(text, "agree ", "approve ", "accept "))}
    if _has(r"\bsubmit\b", text):
        return "submit_kpi", {"kpi": _kpi_words(_after(text, "submit "))}
    if _has(r"\b(record|log|enter)\b", text) and re.search(r"\d", text):
        number = re.search(r"\d[\d,]*(?:\.\d+)?", text).group().replace(",", "")
        month = next((m for m in re.findall(r"[a-z]+", text.lower()) if m in MONTH_NAMES), "")
        kpi = _after(text, " for ", " on ")
        kpi = re.split(r"\s+(?:in|for)\s+(?:" + "|".join(MONTH_NAMES) + r")\b", kpi, flags=re.I)[0]
        return "record_progress", {"kpi": _kpi_words(kpi), "month": month, "actual": number}
    return None


# ---- wording the answer from what the action returned ------------------------------------


def _first(items: list[dict[str, Any]], key: str) -> dict[str, Any] | None:
    return next((item for item in items if item.get(key)), None)


def say(action: str, data: dict[str, Any]) -> str:
    result = data.get("result")
    if result == "not_found":
        return f"I couldn't find {data.get('said') or 'that person'}."
    if result == "ambiguous":
        names = data.get("candidates", [])[:3]
        return f"Did you mean {' or '.join(names)}?" if names else "Who do you mean?"
    if result == "not_visible":
        return f"I can't see {data.get('person')}'s goals."
    if result == "card_shown":
        return (
            f"Here is the card: {data['card']}. Check it, then tap {data['confirm_button']} "
            "to confirm. Nothing is saved until you do."
        )
    if result == "which_kpi":
        names = data.get("candidates", [])[:3]
        return f"Which one: {' or '.join(names)}?" if names else "Which KPI?"
    if result == "which_scorecard":
        names = data.get("candidates", [])[:3]
        return f"Which scorecard: {' or '.join(names)}?" if names else "Which scorecard?"
    if result in ("nothing_to_start", "not_started_yet") and data.get("why"):
        return str(data["why"])
    if result in ("none_visible", "none_you_enter"):
        return "There is no scorecard of that kind that you can change."
    if result == "nothing_to_do":
        return "There is nothing of that kind waiting for you."
    if result == "cancelled":
        return "Cancelled. Nothing was saved."
    if result == "not_possible" and data.get("why"):
        return str(data["why"])
    if result in ("not_possible", "no_such_action", "unknown_topic", "unknown_screen"):
        return "I can't do that here. " + HELP
    if action == "my_kpis":
        return _my_kpis(data)
    if action == "whats_waiting":
        return _waiting(data)
    if action == "team_overview":
        return _team(data)
    if action == "person_progress":
        lead = (
            f"{data['person']} has {data['share_of_their_weight_under_your_goals']} of their "
            "weight under your goals."
        )
        first = _first(data["their_kpis"], "progress_percent_of_target")
        if first:
            lead += f" {first['kpi']} is at {first['progress_percent_of_target']} of target."
        return lead
    if action == "pay_data_status":
        return _pay_data(data)
    if action in ("pay_records", "pay_totals", "pay_holds", "check_in_transcript"):
        return _pay_said(action, data)
    if action in ("my_rating", "ratings", "rating_cycle", "rating_flags"):
        return _rating_said(action, data)
    if action == "bonus":
        return _bonus_said(data)
    if action == "bonus_pool":
        return _pool_said(data)
    if action == "salary_review":
        return _salary_review_said(data)
    if action == "pay_review":
        return _pay_review_said(data)
    if action == "payroll":
        return _payroll_said(data)
    if action == "pay_disputes":
        return _pay_disputes_said(data)
    if action == "ask_pay_explainer":
        if data.get("result"):
            return str(data.get("why") or "I can't ask the Pay Explainer that now.")
        return str(data["answer"])
    if action == "committee_packs":
        return _packs_said(data)
    if action == "increment_options":
        return _increment_said(data)
    if action == "pay_review_briefing":
        return _briefing_said(data)
    if action == "past_years":
        return _history_said(data)
    if action == "scorecards":
        cards = data["scorecards"]
        if not cards:
            return f"There are no scorecards for {data['plan_year']} yet."
        return f"You can see {len(cards)} scorecards for {data['plan_year']}."
    if action == "feedback_words":
        return _feedback_said(data)
    if action == "scorecard_forecast":
        return _forecast(data)
    if action == "scorecard_results":
        return _results(data)
    if action == "score_versions":
        if result == "not_locked":
            return f"{data['scorecard']} is not locked, so it has no score versions yet."
        latest = data["versions"][0]
        return (
            f"{data['scorecard']} has {len(data['versions'])} score versions. The latest, "
            f"version {latest['version']} ({latest['kind']}), has a final score of "
            f"{latest['final_score']}."
        )
    if action == "forecast_notes":
        if result == "not_a_reader":
            return str(data["why"])
        notes = data["notes"]
        if not notes:
            return f"No ELT notes have gone out for {data['plan_year']} yet."
        first = next((n for n in notes if "text" in n), notes[0])
        return (
            f"The ELT note for the {first['after_close_of']} close, sent on {first['sent_on']}: "
            f"{first.get('text', '')}"
        ).strip()
    if action in ("plan_year_status", "reward_rules", "calculation_checks"):
        return _reward_said(action, data)
    if action == "my_notifications":
        return f"You have {data['unread']} unread notifications."
    if action == "my_check_ins":
        items = data["check_ins"]
        if not items:
            return f"You have no check-ins in {data['plan_year']} yet."
        return f"Your latest check-in is with {items[0]['with']}, {items[0]['when']}."
    if action == "morning_brief":
        parts = [_my_kpis(data["my_kpis"]), _waiting(data["waiting"])]
        team = data.get("team")
        if team and team["people_with_overdue_items"]:
            first = team["people_with_overdue_items"][0]
            parts.append(f"In your team, {first['person']} has something overdue.")
        return " ".join(parts)
    if action == "explain_rule":
        return data["rule"]
    if action == "open_screen":
        return "Here it is."
    if action == "draft_kpi":
        if data.get("goal_agent") == "off":
            return (
                "I've opened Add a KPI. The Goal Agent is switched off, so enter it by hand. "
                "Nothing is saved until you submit."
            )
        return (
            "I've opened Add a KPI with your words, and the Goal Agent is drafting it. "
            "Nothing is saved until you submit."
        )
    if action == "draft_feedback":
        return (
            f"The feedback form for {data['person']} is open. Nothing is sent until you press Send."
        )
    if action == "book_check_in":
        if result == "not_allowed":
            return "Only their line manager books a check-in."
        return (
            f"The booking screen for {data['person']} is open. "
            "Nothing is booked until you press Book."
        )
    if action == "not_by_voice":
        return data["why"]
    return HELP


def _pay_data(data: dict[str, Any]) -> str:
    if data.get("result") == "not_allowed":
        return str(data["why"])
    benchmark, commission = data["benchmark"], data["commission_list"]
    found = benchmark["in_force"]
    if found is None:
        lead = "No benchmark is in force yet."
    else:
        lead = (
            f"Benchmark version {found['version']} is in force, from the {found['survey']} "
            f"survey of {found['survey_date']}."
        )
        if found["older_than_limit"]:
            lead += f" It is older than {benchmark['age_limit_months']} months."
    listed = commission["in_force"]
    lead += (
        f" The commission list for {commission['quarter']} has {listed['people']} people."
        if listed
        else f" No commission list is in force for {commission['quarter']}."
    )
    # Each count as returned, never added up (only the action's figures are said).
    for count, what in (
        (benchmark["waiting_for_a_check"], "benchmark"),
        (commission["waiting_for_a_check"], "commission list"),
    ):
        if count:
            lead += f" {count} {what} {'file waits' if count == 1 else 'files wait'} for a check."
    return lead


def _my_kpis(data: dict[str, Any]) -> str:
    if data.get("result") == "your_goals_are_a_scorecard":
        # The CEO's and a unit CXO's goals are the scorecard they enter (A-116).
        first = data["lines"][0]["kpi"] if data["lines"] else None
        lead = f"Your goals for {data['plan_year']} are the {data['scorecard']} scorecard."
        return f"{lead} The first line is {first}." if first else lead
    if data.get("result") == "your_goals_scorecard_not_started":
        return f"Your goals are your scorecard, and it is not started for {data['plan_year']} yet."
    kpis = data["kpis"]
    if not kpis:
        return f"You have no KPIs for {data['plan_year']} yet."
    lead = (
        f"You have {len(kpis)} KPIs for {data['plan_year']}, with {data['weight_allocated']} "
        "of your weight allocated."
    )
    first = _first(kpis, "progress_percent_of_target")
    if first:
        lead += f" {first['name']} is at {first['progress_percent_of_target']} of target."
    return lead


def _forecast(data: dict[str, Any]) -> str:
    """The forecast's figures, as the screen shows them (A-152)."""
    card = data.get("scorecard")
    result = data.get("result")
    if result == "not_published":
        return f"{card} is not published, so it has no forecast."
    if result == "forecast_off":
        return str(data["why"])
    if result == "forecast_not_started":
        return f"The forecast for {card} starts once {data['starts_after']} is closed."
    lead = f"After the {data['after_close_of']} close, {card} is projected"
    if data["projected_score"]:
        low, high = data["projected_range"]
        lead += f" to score {data['projected_score']}, between {low} and {high}."
    else:
        lead += f" line by line; {data['lines_forecast']} of {data['line_count']} have a credit."
    parts = [lead]
    risky = [line["kpi"] for line in data["lines"] if line["band"] != "on track"]
    if risky:
        parts.append(f"Not on track: {', '.join(risky[:3])}.")
    note = data.get("elt_note")
    if note and note["sent_on"]:
        parts.append(f"Finance sent the ELT note on {note['sent_on']}.")
    elif note:
        parts.append("Finance has not sent the ELT note for that month yet.")
    return " ".join(parts)


def _feedback_said(data: dict[str, Any]) -> str:
    """The writer's own words, quoted (A-154); never a judgement of anyone."""
    upward = data.get("upward_combined")
    if upward is not None:
        if not isinstance(upward["words"], list):
            return (
                f"Your upward feedback has {upward['answers']} answers; the words show from "
                f"{upward['shown_from']}."
            )
        return f"Your combined upward feedback says: {' / '.join(upward['words'][:3])}"
    items = data.get("feedback", [])
    if not items:
        return "There is no feedback of that kind you can see."
    first = items[0]
    writer = "Someone who hid their name" if first["from"] == "name hidden" else first["from"]
    return f"{writer} wrote on {first['on']}: {first['words']}"


def _results(data: dict[str, Any]) -> str:
    card = data.get("scorecard")
    if data.get("result") == "not_published":
        return f"{card} is not published, so it has no results."
    if data["score"]:
        lead = f"{card} has a score of {data['score']}"
        if data["final_score"] != data["score"]:
            lead += f", {data['final_score']} after the underpin"
        lead += "."
    else:
        lead = f"{card} has {data['scored_lines']} of {data['line_count']} lines scored so far."
    parts = [lead]
    if data["results"]["state"] == "locked":
        parts.append(f"Its results were locked on {data['results']['locked_on']}.")
    if data.get("waiting_for_a_check"):
        parts.append(f"{data['waiting_for_a_check']} results wait for a check.")
    return " ".join(parts)


def _waiting(data: dict[str, Any]) -> str:
    kpis = data["kpis_waiting_for_your_agreement"]
    asks = data["feedback_asked_of_you"]
    checks = data.get("scorecard_results_waiting_for_your_check", [])
    restated = data.get("restatements_waiting_for_your_approval", [])
    years = data.get("plan_years_waiting_for_your_approval", [])
    stale = data.get("plan_year_approvals_out_of_date", [])
    if not kpis and not asks and not checks and not restated and not years and not stale:
        return "Nothing is waiting for you."
    parts = []
    if kpis:
        parts.append(f"{len(kpis)} KPIs wait for your agreement, the first from {kpis[0]['from']}.")
    if asks:
        parts.append(f"{asks[0]['from']} asked you for feedback.")
    if checks:
        parts.append(f"{checks[0]['scorecard']} has {checks[0]['results']} results to check.")
    if restated:
        parts.append(f"A restatement of {restated[0]['kpi']} waits for your approval.")
    for year in data.get("plan_years_waiting_for_your_approval", [])[:1]:
        parts.append(f"Plan year {year} waits for your approval.")
    for stale in data.get("plan_year_approvals_out_of_date", [])[:1]:
        parts.append(f"The {stale['approval']} approval for {stale['plan_year']} is out of date.")
    return " ".join(parts)


def _reward_said(action: str, data: dict[str, Any]) -> str:
    """Plan-year rules and the calculation checks, from the screen's figures."""
    result = data.get("result")
    if result == "not_yours_to_see":
        return "That isn't yours to see."
    if result == "not_set_up":
        return f"Plan year {data['plan_year']} is not set up yet."
    if action == "calculation_checks":
        if not data["checks"]:
            return "No calculation checks have run yet."
        last = data["checks"][0]
        return (
            f"The latest check, on {last['on']}, replayed {last['replayed']} calculations: "
            f"{last['matched']} matched and {last['differed']} differed."
        )
    year, status = data["plan_year"], data["status"]
    if action == "reward_rules":
        rules = data["rules"]
        if len(rules) == 1 and isinstance(rules[0]["set"], list) and rules[0]["set"]:
            first = rules[0]["set"][0]
            shown = ", ".join(f"{v}" for v in first.values() if isinstance(v, str))
            return f"Plan year {year}, {status}. {rules[0]['rule']}, first row: {shown}."
        named = ", ".join(f"{r['rule']} (version {r['version']})" for r in rules if r["version"])
        return f"Plan year {year} is {status}. Its rules: {named or 'none set yet'}."
    approvals = data.get("approvals") or []
    done = sum(a["state"] == "recorded" for a in approvals)
    lead = f"Plan year {year} is {status}."
    if approvals:
        lead += f" {done} of {len(approvals)} approvals are recorded."
    needed = data.get("still_needed_before_approval") or []
    if needed:
        lead += f" Still needed: {needed[0]}"
    return lead


def _team(data: dict[str, Any]) -> str:
    people = data["people"]
    if not people:
        return "Nobody's goals are in your view."
    overdue = [p for p in people if p["overdue"]]
    if not overdue:
        return "Everyone in your view is up to date."
    first = overdue[0]
    return f"{len(overdue)} people need attention. {first['person']} first: {first['overdue'][0]}."


class StandInVoiceProvider:
    name = "stand-in"
    model: str | None = None

    def step(
        self, system: str, messages: list[dict[str, Any]], tools: list[dict[str, Any]]
    ) -> Iterator[Event]:
        # A note from the brain (a sentence that failed its check) is not the
        # person's words: the stand-in words its answer the same way again.
        said = [m for m in messages if m.get("role") != "system"]
        last = said[-1] if said else {"role": "user", "content": ""}
        content = last.get("content")
        if last.get("role") == "user" and isinstance(content, list):
            # The actions have answered: word the reply from what they returned.
            asked = {
                block["id"]: block["name"]
                for block in said[-2].get("content", [])
                if isinstance(block, dict) and block.get("type") == "tool_use"
            }
            replies = []
            for block in content:
                if block.get("type") != "tool_result":
                    continue
                data = json.loads(_untag(block["content"]))
                replies.append(say(asked.get(block["tool_use_id"], ""), data))
            yield TextDelta(" ".join(replies) or HELP)
            yield Done()
            return
        chosen = choose(content if isinstance(content, str) else "")
        if chosen is None:
            yield TextDelta(HELP)
        else:
            name, args = chosen
            yield ToolCall(f"toolu_stand_in_{len(said)}", name, args)
        yield Done()


def _untag(text: str) -> str:
    match = re.search(r"<portal_data>(.*)</portal_data>", text, re.DOTALL)
    return match.group(1) if match else text


def _rating_said(action: str, data: dict[str, Any]) -> str:
    """Plan R3-2A (A-200): ratings in the words and figures the action returned."""
    if data.get("result") in ("not_allowed", "no_ratings_visible", "switched_off"):
        return str(data["why"])
    if data.get("result") == "year_not_set_up":
        return f"Plan year {data['plan_year']} is not set up."
    if data.get("result") == "no_rating":
        return f"There is no rating for {data['person']}."
    if action == "rating_flags":
        if not data["flag_rules_set"]:
            return f"Plan year {data['plan_year']} has no calibration flag rules yet."
        if not data["flags"]:
            return f"{data['person']}'s rating has no calibration flags."
        first = data["flags"][0]
        more = len(data["flags"]) - 1
        tail = f" And {more} more." if more else ""
        return f"{data['person']}'s rating has a flag: {first['flag']}. {first['what']}{tail}"
    if action == "my_rating":
        if "rating" not in data:
            return str(data["stage"])
        return f"{data['stage']} It is {data['rating']}."
    if action == "ratings":
        if "listed" in data:
            first = data["listed"][0]
            return (
                f"You can see the ratings of {data['people']} people. {first['name']}: "
                f"{first['stage']}."
            )
        lead = f"{data['person']}: {data['stage']}."
        return f"{lead} The rating is {data['rating']}." if data["rating"] else lead
    waiting = _waiting_said(data.get("waiting_for_you") or {})
    boxes = _time_boxes_said(data.get("time_boxes") or [])
    if boxes:
        waiting = f"{waiting} {boxes}".strip()
    departments = data.get("your_department") or []
    units = data.get("units") or []
    if departments:
        d = departments[0]
        lead = (
            f"Your department: {d['rated']} people rated, {d['with_the_manager']} with their "
            f"manager, {d['waiting_for_your_approval']} waiting for your approval, "
            f"{d['approved']} approved."
        )
        if d["consultations_not_answered"]:
            lead += f" Changes waiting for the manager's answer: {d['consultations_not_answered']}."
    elif units:
        first = units[0]
        lead = (
            f"{first['unit']}: {first['rated']} people rated, "
            f"{first['with_the_manager_or_the_hod']} with the manager or the head of department."
        )
    elif waiting:
        return waiting
    else:
        return "There are no rated people in the units you see."
    if waiting:
        lead = f"{lead} {waiting}"
    curve = data.get("against_the_curve")
    if not curve or not curve["curve_set"]:
        return lead
    group = curve["groups"][0]
    if not group["measured_against_the_curve"]:
        return (
            f"{lead} {group['group']} has too few people with a rating to measure against the "
            f"curve: {group['with_a_rating']}, of at least {curve['smallest_group_measured']}."
        )
    off = [r for r in group["ratings"] if r["position"] not in (None, "On the curve")]
    if not off:
        return f"{lead} {group['group']} is on the agreed curve."
    return (
        f"{lead} {group['group']} is off the agreed curve: {off[0]['rating']} is "
        f"{off[0]['percent']}% against {off[0]['curve_percent']}%."
    )


_WAITING_WORDS = {
    "consultations_to_answer": "changes by the head of department to answer",
    "cpo_proposals_to_answer": "changes the CPO proposed, to agree or not",
    "cpo_proposals_to_rule_on": "proposed changes to rule on",
    "ratings_sent_back_to_you": "ratings sent back to you",
    "changes_to_acknowledge": "changes to acknowledge as the HRBP",
    "hrbp_concerns_to_close": "the HRBP's concerns to close",
    "flags_to_close": "flags to close",
    "dispute_panels_to_appoint": "dispute panels to appoint",
    "dispute_statements_to_give": "dispute statements to give",
    "dispute_outcomes_to_record": "dispute outcomes to record",
}


def _time_boxes_said(boxes: list[dict[str, Any]]) -> str:
    """Plan R3-2D slice 3 (A-319): the first late stage, else the first due."""
    if not boxes:
        return ""
    late = [b for b in boxes if b["state"] != "within its time-box"]
    first = late[0] if late else boxes[0]
    said = f"{first['stage']} for {first['for']}: due by {first['due_by']}, {first['state']}."
    more = len(late) - 1
    return f"{said} And {more} more past their time-box." if more > 0 else said


def _waiting_said(waits: dict[str, Any]) -> str:
    """What waits for the speaker in the year's ratings (A-314, A-316; plan
    R3-2D slice 2)."""
    parts = [f"{words}: {waits[key]}" for key, words in _WAITING_WORDS.items() if waits.get(key)]
    return f"Waiting for you, {'; '.join(parts)}." if parts else ""


def _pool_said(data: dict[str, Any]) -> str:
    """Plan R3-3B: the bonus pool in the figures the action returned."""
    if data.get("result") == "not_allowed":
        return str(data["why"])
    if data.get("result") in ("year_not_set_up", "no_plan_year"):
        return "That plan year is not set up."
    if data.get("result") == "no_pool_yet":
        return f"There is no bonus pool for {data['plan_year']} yet: the bonus has not been run."
    first = data["pools"][0]
    lead = f"In {data['run']}, the {first['currency']} pool is {first['pool_at_target']} at target"
    if first["funded"]:
        lead += f", {first['funded']} at the JazzWorld score of {first['jazzworld_score']}"
        lead += f", with {first['used']} used"
        if "remaining" in first:
            return f"{lead} and {first['remaining']} remaining."
        if "overspent_by" in first:
            return f"{lead}, overspent by {first['overspent_by']}."
    return f"{lead}."


def _pay_review_said(data: dict[str, Any]) -> str:
    """Plan R3-4B: the pay review in the words and figures the action returned."""
    if data.get("result") in ("not_allowed", "no_pay_review_yet"):
        return str(data["why"])
    if data.get("result") in ("year_not_set_up", "no_plan_year"):
        return "That plan year is not set up."
    year = data["plan_year"]
    letter = data.get("my_letter")
    if letter:
        said = (
            f"Your {year} salary letter: your monthly base goes from "
            f"{letter['monthly_base_before']} to {letter['monthly_base_after']}, an increase of "
            f"{letter['increase']}"
        )
        if letter["promotion"]:
            said += f" after a promotion to {letter['promotion']['to_grade']}"
        return f"{said}, from {letter['starts_on']}." if letter["starts_on"] else f"{said}."
    parts = []
    for sheet in data.get("my_sheets", []):
        people = sheet["people"]
        named = ", ".join(f"{p['name']} {p['final']}" for p in people)
        lead = f"Your sheet is {sheet['where'].lower()}"
        parts.append(f"{lead}: {named}." if named else f"{lead}.")
    waiting = data.get("waiting_for_me", [])
    if waiting:
        names = ", ".join(w["manager"] for w in waiting)
        parts.append(f"{len(waiting)} sheets wait for you: {names}.")
    units = data.get("units")
    if units:
        checked = sum(1 for u in units if u["checked"])
        parts.append(f"Rewards has checked {checked} of {len(units)} units.")
    if data.get("signed_off"):
        parts.append(f"The {year} pay review is signed off.")
    return " ".join(parts) or f"Nothing on the {year} pay review is waiting for you."


def _payroll_said(data: dict[str, Any]) -> str:
    """Plan R3-5A: the payroll in the words and figures the action returned."""
    if data.get("result") == "not_allowed":
        return str(data["why"])
    if data.get("result") in ("year_not_set_up", "no_plan_year"):
        return "That plan year is not set up."
    year = data["plan_year"]
    if "closed" in data:
        return f"Plan year {year} was closed by {data['closed']['by']} on {data['closed']['on']}."
    files = data["files"]
    if not files:
        parts = [f"No {year} payroll file is made yet."]
    else:
        said = ", ".join(
            f"{f['element'].lower()} file {f['file']} ({f['currency']}, "
            f"{f['people']} {'person' if f['people'] == 1 else 'people'}, {f['total']}) "
            f"{f['state']}"
            for f in files
        )
        parts = [f"The {year} payroll files: {said}."]
        unexplained = sum(f["breaks_to_explain"] for f in files)
        if unexplained:
            parts.append(f"{unexplained} breaks in the returns wait to be explained.")
    waiting = [p for e in data.get("elements", []) for p in e["people_waiting"]]
    if waiting:
        names = ", ".join(p["name"] for p in waiting)
        many = "1 person waits" if len(waiting) == 1 else f"{len(waiting)} people wait"
        parts.append(f"{many}: {names}.")
    open_because = data.get("what_keeps_the_year_open")
    if open_because == []:
        parts.append(f"Everyone is settled: the CPO can close {year}.")
    return " ".join(parts)


def _pay_disputes_said(data: dict[str, Any]) -> str:
    """Plan R3-5B, second half: pay disputes in the words the action returned."""
    if data.get("result") in ("year_not_set_up", "no_plan_year"):
        return "That plan year is not set up."
    year = data["plan_year"]
    parts = []
    for d in data["my_disputes"]:
        said = f"Your {year} {d['element']} dispute is {d['state']}"
        decision = d.get("cpo_decision") or d.get("hrbp_decision")
        if decision:
            said += f": {decision}"
        if d.get("may_take_it_to_the_cpo_until"):
            said += f". You may take it to the CPO until {d['may_take_it_to_the_cpo_until']}"
        parts.append(said + ".")
    still = data.get("i_may_still_dispute") or []
    if still and data.get("last_day_to_dispute"):
        parts.append(
            f"You may still dispute your {' and '.join(still)} until {data['last_day_to_dispute']}."
        )
    handled = data.get("disputes_i_handle") or []
    if handled:
        said = ", ".join(f"{d['name']}'s {d['element']} ({d['state']})" for d in handled)
        parts.append(f"Disputes you handle: {said}.")
    return " ".join(parts) or f"There is no {year} pay dispute for you."


def _packs_said(data: dict[str, Any]) -> str:
    """Plan R3-5C: where the committee packs stand, in the words the action
    returned; never a figure (there is none to say)."""
    if data.get("result") == "not_allowed":
        return str(data["why"])
    if data.get("result") in ("year_not_set_up", "no_plan_year"):
        return "That plan year is not set up."
    year = data["plan_year"]
    packs = data["packs"]
    if not packs:
        parts = [f"No committee pack is made for {year} yet."]
    else:
        said = []
        for p in packs:
            pending = [title for title, status in p["sections"].items() if status != "final"]
            state = (
                "every section final"
                if not pending
                else "not final yet: " + ", ".join(t.lower() for t in pending)
            )
            said.append(
                f"the {p['committee']} pack {p['pack']}, made by {p['made_by']} on "
                f"{p['made_on']}, {state}"
            )
        parts = [f"For {year}: " + "; ".join(said) + "."]
    blockers = data.get("not_ready_because")
    if blockers:
        parts.append("A new pack waits: " + " ".join(blockers))
    return " ".join(parts)


def _salary_review_said(data: dict[str, Any]) -> str:
    """Plan R3-4A: the merit matrix in the figures the action returned."""
    if data.get("result") == "not_allowed":
        return str(data["why"])
    if data.get("result") in ("year_not_set_up", "no_plan_year"):
        return "That plan year is not set up."
    year = data["plan_year"]
    if data["approved"]:
        first = data["approved"][0]
        return (
            f"For {year}, {first['approved_by']} approved option {first['option']} of build "
            f"{first['build']} for {first['budget']}: {first['spend']} for {first['people']} "
            f"people against a budget of {first['budget_amount']}."
        )
    build = data.get("newest_build")
    if not build:
        return f"No merit matrix has been approved for {year} yet."
    options = ", ".join(
        f"option {o['option']} averages {o['average_increase']}"
        for o in build["options"]
        if o["average_increase"]
    )
    lead = (
        f"No option is approved for {year} yet. The newest build, {build['kind']} build "
        f"{build['build']}, puts {build['in_the_matrix']} of {build['people_assessed']} people "
        "in the matrix"
    )
    return f"{lead}: {options}." if options else f"{lead}."


def _increment_said(data: dict[str, Any]) -> str:
    """Plan R3-4C (A-265): the Increment Agent's sentences as it wrote them,
    and the flag counts the action returned; never a name."""
    if data.get("result") in ("not_allowed", "no_build", "switched_off"):
        return str(data["why"])
    if data.get("result") in ("year_not_set_up", "no_plan_year"):
        return "That plan year is not set up."
    said = []
    for budget in data["budgets"]:
        said += budget["comparison"][:4] or [budget["could_not_compare"] or ""]
        groups = sum(f["groups_far_apart"] for f in budget["pay_equity_flags"])
        under = sum(f["people_under_the_line"] for f in budget["pay_equity_flags"])
        if data["flag_rules"] is not None:
            said.append(
                f"For {budget['budget']}, {groups} groups are flagged as far apart and "
                f"{under} people as under the line."
            )
    if data["flag_rules"] is None and data.get("no_flags_because"):
        said.append(str(data["no_flags_because"]))
    return " ".join(t for t in said if t)


def _briefing_said(data: dict[str, Any]) -> str:
    """Plan R3-4C, slice 2 (A-310): the briefing's sentences as the agent wrote
    them and the flag counts the action returned; never a name."""
    if data.get("result") in ("not_allowed", "no_pay_review_yet", "switched_off"):
        return str(data["why"])
    if data.get("result") in ("year_not_set_up", "no_plan_year"):
        return "That plan year is not set up."
    said = []
    for sheet in data["sheets"]:
        lead = "Your sheet" if sheet["sheet"] == "yours" else f"A sheet in {sheet['sheet']}"
        said.append(f"{lead}:")
        said += sheet["briefing"][:4] or [sheet["could_not_brief"] or ""]
        flagged = sheet["people_flagged"]
        if sum(flagged.values()):
            said.append(
                f"{flagged['far_from_their_peers']} far from their peers, "
                f"{flagged['under_the_compa_ratio_line']} under the line and "
                f"{flagged['in_an_odd_award']} in an odd award. They are listed on screen."
            )
    return " ".join(t for t in said if t)


def _bonus_said(data: dict[str, Any]) -> str:
    """Plan R3-3A (A-212): the bonus in the words and figures the action returned."""
    if data.get("result") in ("not_allowed", "no_bonus_visible"):
        return str(data["why"])
    if data.get("result") in ("year_not_set_up", "no_plan_year"):
        return "That plan year is not set up."
    if data.get("result") == "no_bonus_yet":
        return f"There is nothing on {data['person']}'s bonus for {data['plan_year']} yet."
    stands = _approval_said(data.get("approval"))
    if "listed" in data:
        first = data["listed"][0]
        lead = f"{stands}In {data['run']}, you can see {data['people']} people. {first['name']}: "
        if first["bonus"]:
            return f"{lead}{first['bonus']['payout']}, {first['bonus']['salaries']} salaries."
        return f"{lead}{first['status']}."
    letter = data.get("letter") or {}
    if letter.get("bonus"):
        said = f"{letter['kind'].capitalize()} shows: {letter['bonus']['payout']}"
        if letter.get("difference"):
            said += f", {letter['difference']} than before"
        acknowledged = "acknowledged" if letter["acknowledged"] else "not acknowledged yet"
        return f"{said}. It is {acknowledged}."
    if data.get("bonus"):
        return (
            f"{stands}{data['person']}'s bonus in {data['run']} is {data['bonus']['payout']}, "
            f"{data['bonus']['salaries']} salaries."
        )
    shown = data.get("status") or data.get("eligibility", {}).get("status", "not in the bonus")
    reasons = data.get("reasons") or data.get("eligibility", {}).get("reasons") or []
    return f"{data['person']}: {shown}." + (f" {reasons[0]}." if reasons else "")


def _approval_said(stands: dict[str, Any] | None) -> str:
    """Plan R3-3C (A-247): where the bonus stands with the People Committee."""
    if not stands:
        return ""
    waiting = stands.get("waiting_for_the_people_committee")
    if waiting:
        return f"{waiting.capitalize()} waits for the People Committee. "
    in_force = stands.get("in_force")
    if in_force:
        return f"The People Committee approved {in_force['run']} on {in_force['approved_on']}. "
    return ""


def _pay_said(action: str, data: dict[str, Any]) -> str:
    """Plan R3-1B (A-188): pay records, totals, holds and transcripts, in
    the figures the action returned."""
    if "why" in data and data.get("result") in (
        "not_allowed",
        "no_pay_visible",
        "no_transcript",
    ):
        return str(data["why"])
    if data.get("result") == "no_pay_record":
        return f"There is no pay record for {data['person']}."
    if action == "pay_records":
        if "listed" in data:
            first = data["listed"][0]
            return (
                f"You can see the pay of {data['people']} people. {first['name']}'s monthly "
                f"base salary is {first['monthly_base_salary']}."
            )
        return (
            f"{data['name']}'s monthly base salary is {data['monthly_base_salary']}, "
            f"at {data['fte']} FTE, grade {data['grade']} in {data['unit']}."
        )
    if action == "pay_totals":
        first = data["totals"][0]
        return (
            f"{first['unit']}: {first['people']} people, {first['monthly_base_salaries']} a "
            "month in base salaries."
        )
    if action == "pay_holds":
        held = data["open"]
        if not held:
            return "There are no open pay holds."
        first = held[0]
        return (
            f"There {'is' if len(held) == 1 else 'are'} {len(held)} open pay "
            f"hold{'' if len(held) == 1 else 's'}. {first['person']}'s {first['holds']} is on "
            f"hold, case {first['case']}."
        )
    return f"The transcript of your check-in with {data['with']}: {data['transcript']}"
