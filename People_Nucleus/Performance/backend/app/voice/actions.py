"""The voice assistant's actions: the one list of everything it may do
(A-87; Kalbe Raza's note, 16 Oct 2026). Review it here, in one sitting.

Each action is an existing portal function, run as the speaking person
through `AccessMapPolicy`, exactly as a click would run it. The model only
chooses an action from this list and fills in its arguments; this module
checks them and runs it. Nothing here changes the person's data: level 1
reads and navigates, level 2 hands the person's words to a form that drafts
(the Goal Agent, the feedback form, the booking form), and the person
presses the button. Levels 3 (the person's own items) and 4 (someone
else's, one at a time) only prepare a signed confirmation card
(`proposals.py`); the person taps Confirm and the browser calls the
existing endpoint as them. Anything else that changes data goes to
`not_by_voice`, which opens the right screen. The Feedback Agent's tone
check and suggested times (A-115) are kept as agent suggestions, as when
the form asks for them.

What an action returns to the model is compact data (`Outcome.data`): ids,
names, states and every figure the person may see on screen, as the API
gives it (A-152), never transcripts. Text people wrote is read when the
person asks for it: feedback the screens show them (`feedback_words`, A-154)
and a sent ELT note's text, to its readers. Text people
wrote reaches the model only as data, inside the brain's data tags, and can
never choose an action.
"""

import calendar
import logging
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.agents import acceptance, feedback_agent, forecast_agent, forecast_routes, registry
from app.agents import runtime as agent_runtime
from app.checkins import check_ins as check_in_service
from app.checkins import feedback as feedback_service
from app.goals import kpis as kpi_service
from app.goals import parents, views
from app.goals import progress as kpi_progress
from app.goals import team_kpis as team_kpi_service
from app.goals.models import Kpi
from app.platform import break_glass, notifications, reporting, runtime_settings
from app.platform.access import Action, Actor, Role
from app.platform.access_policy import KIND_CALCULATION_CHECKS, KIND_PLAN_YEAR, AccessMapPolicy
from app.platform.models import AccessMapEntry
from app.platform.problems import ProblemError
from app.platform.units import person_name, plain, to_percent, unit_name
from app.platform.working_days import PAKISTAN
from app.reward import plan_years, replay
from app.reward import routes as reward_routes
from app.scorecards import locks, results, results_routes
from app.scorecards import service as scorecard_service
from app.scorecards.models import Scorecard
from app.voice import names, privacy, proposals

UiKind = Literal[
    "open", "focus_person", "draft_kpi", "give_feedback", "book_check_in", "show_card", "dismiss"
]
WORDS_MAX = 2000  # as the Goal Agent's own limit

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Ui:
    """What the screen does after the answer: always the person's own screen,
    with the person's own access; the browser keeps an allow-list too."""

    kind: UiKind
    target: str  # a path, or a person reference
    words: str | None = None


@dataclass(frozen=True)
class Outcome:
    data: dict[str, Any]  # what the model reads, as JSON
    sources: list[str]  # what it was read from, in words (shown as chips)
    ui: Ui | None = None


@dataclass
class Context:
    policy: AccessMapPolicy
    actor: Actor
    plan_year: int
    # The steps the assistant said it would take for a request in several parts.
    plan: list[str] = field(default_factory=list)
    # The action running, and the names it matched to a different spelling
    # (said, as the portal writes it), for the answer to name them.
    action: str = ""
    names_matched: list[dict[str, str]] = field(default_factory=list)
    # How each name said was looked up this turn.
    lookups: dict[str, names.Match] = field(default_factory=dict)


@dataclass(frozen=True)
class ActionSpec:
    name: str
    level: Literal[1, 2, 3, 4]
    description: str  # for the model: when to use it
    run: Callable[[Context, dict[str, Any]], Outcome]
    params: dict[str, Any] = field(default_factory=dict)  # JSON schema properties
    required: tuple[str, ...] = ()

    def tool(self) -> dict[str, Any]:
        """The action as a tool definition for the model."""
        return {
            "name": self.name,
            "description": self.description,
            "input_schema": {
                "type": "object",
                "properties": self.params,
                "required": list(self.required),
                "additionalProperties": False,
            },
        }


# ---- formatting: the API's own figures, as text ------------------------------------------

STATE_WORDS = {
    "drafted": "draft",
    "submitted": "waiting for agreement",
    "agreed": "active",
    "active": "active",
    "closed": "closed",
}


def _pct(fraction: Decimal | None) -> str | None:
    value = to_percent(fraction)
    return None if value is None else f"{value}%"


def _month(value: date | None) -> str | None:
    return value.strftime("%B %Y") if value else None


def _day(value: datetime | date | None) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        value = value.astimezone(PAKISTAN).date()
    return f"{value.day} {value:%B %Y}"


def _measure(value: Decimal | None, unit: str | None) -> str | None:
    shown = plain(value)
    if shown is None:
        return None
    return f"{shown} {unit}" if unit else str(shown)


def _name(person_ref: str) -> str:
    return person_name(person_ref).display_name


# ---- people: a name said aloud, looked up within the speaker's reach ---------------------


# A spelling the speech-to-text may have changed is asked about first, never
# taken, where it would open someone's pay, rating, bonus, transcript,
# feedback words or past reviews (a logged look at the wrong person).
CONFIRM_NAMES = frozenset(
    {
        "pay_records",
        "bonus",
        "ratings",
        "rating_flags",
        "check_in_transcript",
        "feedback_words",
        "past_years",
    }
)


def _directory(ctx: Context) -> tuple[list[tuple[str, str]], list[str], dict[str, str]]:
    """Everyone in the access map but the speaker, as (reference, name); who
    is nearest the speaker, nearest first (their manager and the people they
    manage, then the rest of their line, then their unit); and how each is
    offered when a name fits several ("Ali Raza (Jazz Mobile, reports to
    you)")."""
    entries = sorted(ctx.policy.session.scalars(select(AccessMapEntry)), key=lambda e: e.person_ref)
    me = ctx.actor.person_ref
    mine = next((e for e in entries if e.person_ref == me), None)
    others = [e for e in entries if e.person_ref != me]
    manages: dict[str | None, list[str]] = {}
    for e in entries:
        manages.setdefault(e.manager_ref, []).append(e.person_ref)
    direct = manages.get(me, [])
    line, queue = [], list(direct)
    while queue:
        ref = queue.pop(0)
        line.append(ref)
        queue += [r for r in manages.get(ref, []) if r not in line]
    manager = mine.manager_ref if mine else None
    unit = [e.person_ref for e in others if mine and e.unit_ref == mine.unit_ref]
    near = list(dict.fromkeys([*([manager] if manager else []), *direct, *line, *unit]))

    def label(e: AccessMapEntry) -> str:
        how = [unit_name(e.unit_ref) or e.unit_ref]
        if e.person_ref == manager:
            how.append("your manager")
        elif e.person_ref in direct:
            how.append("reports to you")
        elif e.person_ref in line:
            how.append("in your line")
        return f"{_name(e.person_ref)} ({', '.join(how)})"

    people = [(e.person_ref, _name(e.person_ref)) for e in others]
    return people, near, {e.person_ref: label(e) for e in others}


def resolve_person(ctx: Context, name: str) -> tuple[str | None, list[str]]:
    """The one person a spoken name means, else who it may mean, as offered
    ("Ali Raza (Jazz Mobile)"). Speech-to-text may spell a name differently
    from the portal ("Hamza Naim" for "Hamza Naeem"): `names.find` matches by
    sound too, and says how sure it is. Looked up among everyone the screens'
    people search finds (the access map, not the speaker); what may be read
    about the person is still decided by each action's own access check."""
    people, near, labels = _directory(ctx)
    found = names.find(name, people, near=near, labels=labels)
    if found.kind == "close" and ctx.action in CONFIRM_NAMES:
        found = names.Match("choose", candidates=[found.ref])  # type: ignore[list-item]
    ctx.lookups[name] = found
    if found.ref is not None:
        if found.kind == "close":
            ctx.names_matched.append({"you_heard": name, "portal_name": _name(found.ref)})
        return found.ref, []
    return None, [labels[ref] for ref in found.candidates]


def _person_unknown(ctx: Context, name: str, candidates: list[str]) -> Outcome:
    """No one person for the name said: who it may mean, to ask about, or
    that nobody fits."""
    found = ctx.lookups.get(name)
    if candidates:
        data: dict[str, Any] = {
            "result": "ambiguous",
            "said": name,
            "candidates": candidates,
            "ask": "Ask which one they mean, naming the candidates; when they answer, call "
            "the action again with that candidate exactly as written here.",
        }
        if found is not None and found.more:
            data["more_with_that_name"] = found.more
            data["ask"] = "Several people have that name: ask for their surname or unit."
        return Outcome(data, ["The people directory"])
    return Outcome(
        {
            "result": "not_found",
            "said": name,
            "ask": "Say nobody by that name was found and ask them to say the full name again.",
        },
        ["The people directory"],
    )


# ---- level 1: read and navigate ---------------------------------------------------------


def _kpi_rows(ctx: Context, owner_ref: str) -> list[dict[str, Any]]:
    session = ctx.policy.session
    rows = []
    for kpi in kpi_service.list_for(ctx.policy, ctx.actor, owner_ref, ctx.plan_year):
        version = views.current_version(kpi)
        latest = kpi_progress.latest_row(session, kpi)
        rows.append(
            {
                "kpi_id": str(kpi.id),
                "name": version.name,
                "state": STATE_WORDS.get(kpi.status, kpi.status),
                "weight": _pct(version.weight),
                "target": _measure(version.target, version.unit),
                "progress_percent_of_target": (
                    f"{p}%" if (p := kpi_progress.of(session, kpi, version)) is not None else None
                ),
                "latest_actual": _measure(latest.actual, version.unit) if latest else None,
                "latest_month": _month(latest.period) if latest else None,
                "confidence": latest.confidence.replace("_", " ") if latest else None,
            }
        )
    return rows


def _other_years(ctx: Context) -> list[int]:
    """The plan years the speaker has goals in, besides this one: an empty
    year then says where the goals are (H9: all of a person's goals in 2026
    while the portal opens on 2027)."""
    years = ctx.policy.session.scalars(
        select(Kpi.plan_year).where(Kpi.owner_person_ref == ctx.actor.person_ref).distinct()
    )
    return sorted(year for year in years if year != ctx.plan_year)


def my_kpis(ctx: Context, _: dict[str, Any]) -> Outcome:
    me = ctx.actor.person_ref
    weights = kpi_service.weights(ctx.policy.session, me, ctx.plan_year)
    rows = _kpi_rows(ctx, me)
    data: dict[str, Any] = {
        "plan_year": ctx.plan_year,
        "kpis": rows,
        "weight_allocated": _pct(weights.allocated),
        "weight_in_drafts": _pct(weights.drafted),
        "weight_unallocated": _pct(max(Decimal(1) - weights.allocated, Decimal(0))),
    }
    if not rows and (Role.GROUP_CEO in ctx.actor.roles or ctx.policy.units_led(ctx.actor)):
        return _scorecard_goals(ctx)
    if not rows:
        data["result"] = "no_kpis_this_year"
        data["years_with_kpis"] = _other_years(ctx)
    return Outcome(
        data,
        [f"Your KPIs for {ctx.plan_year}", "Monthly progress you recorded"],
        Ui("open", f"/?year={ctx.plan_year}"),
    )


def _scorecard_goals(ctx: Context) -> Outcome:
    """The CEO's goals are the JazzWorld scorecard and a unit CXO's their unit
    scorecard (A-107, A-116): the one they enter for the year, or that it is
    not started yet."""
    mine = [
        card
        for card in scorecard_service.list_visible(ctx.policy, ctx.actor, ctx.plan_year)
        if scorecard_service.may_edit_card(ctx.policy, ctx.actor, card)
    ]
    mine.sort(key=lambda card: card.type != "JW")
    if not mine:
        return Outcome(
            {"plan_year": ctx.plan_year, "result": "your_goals_scorecard_not_started"},
            [f"Scorecards for {ctx.plan_year}"],
            Ui("open", f"/scorecards?year={ctx.plan_year}"),
        )
    card = mine[0]
    return Outcome(
        {
            "plan_year": ctx.plan_year,
            "result": "your_goals_are_a_scorecard",
            "scorecard": _scorecard_label(card),
            "state": card.status,
            "weight_total": _pct(scorecard_service.weight_total(card)),
            "lines": [
                {
                    "kpi": line.kpi_name,
                    "weight": _pct(line.weight),
                    "target": _measure(line.target_value, line.unit),
                }
                for line in sorted(card.lines, key=lambda line: line.position)
            ][:20],
        },
        [f"{_scorecard_label(card)}, {ctx.plan_year}"],
        Ui("open", f"/scorecards/{card.id}"),
    )


def whats_waiting(ctx: Context, _: dict[str, Any]) -> Outcome:
    session = ctx.policy.session
    to_agree = [
        {
            "kpi_id": str(kpi.id),
            "kpi": kpi_service.latest(kpi).name,
            "from": _name(kpi.owner_person_ref),
            "kind": "change to agree" if kpi_service.in_force(kpi) else "new KPI to agree",
        }
        for kpi in kpi_service.to_agree(ctx.policy, ctx.actor)
    ]
    requests = feedback_service.requests_for(ctx.policy, ctx.actor)
    asked_of_me = [
        {"from": _name(request.requester_person_ref), "about": _name(request.subject_person_ref)}
        for request, recipient in requests.asked_of_me
        if recipient.answered_item_id is None
    ]
    checks, restatements = _results_waiting(ctx)
    data: dict[str, Any] = {
        "kpis_waiting_for_your_agreement": to_agree,
        "feedback_asked_of_you": asked_of_me,
        "unread_notifications": notifications.unread_count(session, ctx.actor.person_ref),
    }
    sources = ["KPIs waiting for you", "Feedback requests", "Your notifications"]
    if checks or restatements:  # Finance and the Group CFO (A-152)
        data["scorecard_results_waiting_for_your_check"] = checks
        data["restatements_waiting_for_your_approval"] = restatements
        sources.append("Scorecard results waiting for you")
    to_approve, out_of_date = _plan_years_waiting(ctx)
    if to_approve:  # the CPO (R-03)
        data["plan_years_waiting_for_your_approval"] = to_approve
    if out_of_date:  # Rewards
        data["plan_year_approvals_out_of_date"] = out_of_date
    if to_approve or out_of_date:
        sources.append("Reward rules")
    target = "/team" if to_agree else "/notifications"
    if not to_agree and (checks or restatements):
        target = f"/scorecards?year={ctx.plan_year}"
    elif not to_agree and (to_approve or out_of_date):
        target = "/reward-rules"
    return Outcome(data, sources, Ui("open", target))


def _plan_years_waiting(ctx: Context) -> tuple[list[int], list[dict[str, Any]]]:
    """Plan years ready for the CPO's approval, and, for Rewards, approvals a
    later rule change put out of date (plan R3-1A)."""
    session = ctx.policy.session
    approves = plan_years.may(ctx.policy, ctx.actor, Action.APPROVE, KIND_PLAN_YEAR)
    records = plan_years.may(ctx.policy, ctx.actor, Action.EDIT, KIND_PLAN_YEAR)
    if not (approves or records):
        return [], []
    to_approve: list[int] = []
    out_of_date: list[dict[str, Any]] = []
    for py in plan_years.all_years(session):
        if py.status != "draft":
            continue
        if approves and not plan_years.readiness(session, py):
            to_approve.append(py.year)
        if records:
            out_of_date += [
                {"plan_year": py.year, "approval": plan_years.ITEM_LABELS[state.item]}
                for state in plan_years.approval_states(session, py)
                if state.out_of_date
            ]
    return to_approve, out_of_date


def team_overview(ctx: Context, _: dict[str, Any]) -> Outcome:
    rows = views.team_list(ctx.policy, ctx.actor, ctx.plan_year)
    people = [
        {
            "person": _name(row.person_ref),
            "unit": unit_name(row.unit_ref),
            "active_kpis": row.active,
            "waiting_for_agreement": row.submitted,
            "drafts": row.drafted,
            "weight_allocated": _pct(row.allocated),
            "overdue": [
                (
                    f"{item.kpi_name}: waiting for agreement since {_day(item.since)}"
                    if item.code == "waiting_agreement"
                    else f"{item.kpi_name}: no progress for {_month(item.since)}"  # type: ignore[arg-type]
                )
                for item in row.overdue
            ],
            "last_check_in": _day(row.last_check_in),
            "feedback_this_year": row.feedback_count,
        }
        for row in rows[:25]
    ]
    return Outcome(
        {"plan_year": ctx.plan_year, "people": people, "people_in_view": len(rows)},
        [f"Team list for {ctx.plan_year}"],
        Ui("open", "/team"),
    )


def person_progress(ctx: Context, args: dict[str, Any]) -> Outcome:
    said = str(args.get("person", "")).strip()
    ref, candidates = resolve_person(ctx, said)
    if ref is None:
        return _person_unknown(ctx, said, candidates)
    try:
        found = views.alignment(ctx.policy, ctx.actor, ref, ctx.plan_year)
    except ProblemError:
        # Not theirs to read: say so, and show nothing (section 12).
        return Outcome({"result": "not_visible", "person": _name(ref)}, ["Your access"])
    theirs = [
        {
            "kpi": item.version.name,
            "state": STATE_WORDS.get(item.kpi.status, item.kpi.status),
            "weight": _pct(item.weight),
            "progress_percent_of_target": f"{item.progress}%"
            if item.progress is not None
            else None,
            "latest_actual": _measure(item.latest_actual, item.version.unit),
            "target": _measure(item.version.target, item.version.unit),
            "latest_month": _month(item.latest_period),
            "serves_your_goals": [goal.name for goal in item.feeds],
        }
        for item in found.theirs
    ]
    return Outcome(
        {
            "person": _name(ref),
            "plan_year": ctx.plan_year,
            "share_of_their_weight_under_your_goals": _pct(found.linked_weight),
            "their_weight_allocated": _pct(found.allocated),
            "their_kpis": theirs,
        },
        [f"{_name(ref)}'s KPIs for {ctx.plan_year}", "How their goals link to yours"],
        Ui("focus_person", ref),
    )


def my_check_ins(ctx: Context, _: dict[str, Any]) -> Outcome:
    me = ctx.actor.person_ref
    rows = check_in_service.list_for(ctx.policy, ctx.actor, plan_year=ctx.plan_year)[:8]
    items = [
        {
            "with": _name(
                c.employee_person_ref if c.manager_person_ref == me else c.manager_person_ref
            ),
            "when": check_in_service.when_text(c.starts_at),
            "state": c.status,
        }
        for c in rows
    ]
    return Outcome(
        {"plan_year": ctx.plan_year, "check_ins": items},
        [f"Check-ins for {ctx.plan_year}"],
        Ui("open", f"/?year={ctx.plan_year}"),
    )


def morning_brief(ctx: Context, args: dict[str, Any]) -> Outcome:
    mine = my_kpis(ctx, args)
    waiting = whats_waiting(ctx, args)
    data: dict[str, Any] = {"my_kpis": mine.data, "waiting": waiting.data}
    sources = mine.sources + waiting.sources
    team = team_overview(ctx, args)
    if team.data["people"]:
        overdue = [p for p in team.data["people"] if p["overdue"]]
        data["team"] = {
            "people_in_view": team.data["people_in_view"],
            "people_with_overdue_items": overdue[:5],
        }
        sources += team.sources
    return Outcome(data, sources, Ui("open", f"/?year={ctx.plan_year}"))


RuleTopic = Literal[
    "weights",
    "agreeing_kpis",
    "progress",
    "check_ins",
    "feedback",
    "forecast",
    "ratings_and_pay",
    "pay_gate",
    "pay_access",
    "pay_holds",
    "ratings",
    "increment_agent",
    "committee_packs",
]


def _pay_access_words(ctx: Context) -> str:
    """Who sees pay (section 12), with the window and the plan year's release
    dates in force (status only: dates, never anyone's pay)."""
    from app.pay import release

    session = ctx.policy.session
    window = runtime_settings.get(session, "salary_review_window")
    if window is None:
        window_words = "The salary-review window is not set, so it is closed."
    else:
        state = "open" if release.review_window_open(session) else "closed"
        window_words = (
            f"The salary-review window runs from {_day(window.opens)} to "
            f"{_day(window.closes)}; it is {state} now."
        )
    try:
        found = release.dates(session, ctx.plan_year)
    except ProblemError:
        found = None
    dates = []
    for kind in ("ratings", "pay"):
        row = getattr(found, kind) if found else None
        dates.append(
            f"{kind} on {_day(row.release_on)}" if row else f"{kind}: no release date set yet"
        )
    return (
        "Pay is kept apart from performance. Rewards, the CPO and the Group CEO see everyone's "
        "pay; an HRBP and a unit CXO see their unit's; line managers and skip-level managers "
        "see their line's only while the salary-review window is open; the People Committee "
        "sees totals, and the ELT by name; Finance sees pool totals only. Each person sees their "
        f"own once the CPO releases it. {window_words} For {ctx.plan_year}, the CPO's release "
        f"dates are: {'; '.join(dates)}. Every look at someone else's pay is logged."
    )


def _ratings_words(ctx: Context) -> str:
    """How a year's ratings move (A-190 to A-197; the Calibration Authority
    Matrix, A-312 to A-318), with the window and the dispute days in force."""
    session = ctx.policy.session
    window = runtime_settings.get(session, "rating_window")
    if window is None:
        window_words = "The rating window is not set, so it is closed."
    else:
        window_words = f"The rating window runs from {_day(window.opens)} to {_day(window.closes)}."
    days = runtime_settings.get(session, "rating_dispute_working_days")
    return (
        "Everyone with a manager is rated EE, ME, NI or U, unless their HRBP marks them not "
        "rated that year. While the rating window is open each person assesses the how, and "
        "the manager opens the evidence pack and proposes a rating with a reason code and a "
        "comment. The head of department changes and approves the department, asking the "
        "manager about each change; the unit CXO changes and approves the division; at the "
        "leadership table the Group CEO changes ratings and signs off, and the CPO proposes "
        "changes for the unit CXO to agree or the Group CEO to rule on; then the CPO locks "
        "the year once. The HRBP never changes a rating: they acknowledge the changes that "
        "need it and may record a concern for the next stage to close, and no stage closes "
        "while a flag is open. The what score from the KPIs is evidence, never pay. "
        f"{window_words} Ratings show on the CPO's release date; a person may dispute "
        f"theirs within {days} working days. The CPO appoints a panel, an HRBP and a senior "
        "leader not involved in the rating, and the panel's HRBP records the outcome after "
        "hearing the person and the manager; for a head of department or above the Group CEO "
        "decides. The outcome is final. Each stage has a time-box in working days; past it the "
        "owner is told, then the next level and the CPO, and nothing is blocked."
    )


def explain_rule(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The portal's rules in plain words, each from a run-time setting or the
    BRD (traceable, as CLAUDE.md asks). Figures come from the settings in force."""
    session = ctx.policy.session
    topic = args.get("topic")
    get = lambda key: runtime_settings.get(session, key)  # noqa: E731
    rules: dict[str, tuple[str, str]] = {
        "weights": (
            f"Each KPI carries between {_pct(get('kpi_weight_min'))} and "
            f"{_pct(get('kpi_weight_max'))} of a person's weight, and a person's KPIs "
            "add up to 100%. Drafts do not count until submitted.",
            "Run-time settings for KPI weights (P-01; plain BRD section 5)",
        ),
        "agreeing_kpis": (
            "Each KPI is submitted to the line manager, who agrees it or sends it back "
            "with a note; agreeing makes it active at once. If it waits more than "
            f"{get('kpi_nudge_after_working_days')} working days the manager is nudged, "
            f"and after {get('kpi_escalate_after_working_days')} their own manager is told.",
            "Run-time settings for nudges (P-02); owner decision DM-08",
        ),
        "progress": (
            "Each month the owner records the actual for each active KPI, with a confidence "
            "and evidence. The portal shows the latest actual against the target; it is not "
            "a score.",
            "Plain BRD section 5; owner decision A-84",
        ),
        "check_ins": (
            f"A manager holds at least {get('checkins_min_per_quarter')} check-in a quarter "
            "with each direct report. Recording needs both people's consent; the employee "
            f"confirms the summary within {get('summary_confirm_working_days')} working days.",
            "Run-time settings for check-ins (P-03, P-04); plain BRD section 6",
        ),
        "feedback": (
            "There are four kinds: self-reflection, manager, peer and upward. Upward "
            "feedback is only shown combined, once three or more people have answered.",
            "Plain BRD section 6; owner decisions C-02, A-47",
        ),
        "forecast": (
            f"From {calendar.month_name[get('forecast_first_month')]}, the Scorecard Forecast "
            "Agent projects where each scorecard will land at year-end, from Finance's "
            "approved closed months and last year's pattern for the same measure. It shows "
            "a likely value, a range and what each month must bring for the target. It is "
            "never used for pay; Finance's official forecast remains the reference number.",
            "Plain BRD section 7; run-time setting forecast_first_month; A-138 to A-148",
        ),
        "pay_gate": (
            "Nothing about pay is calculated until the CPO has approved the plan year's rules, "
            "the Group CFO has locked every published scorecard of the year, and the CPO has "
            "locked the ratings.",
            "Plain BRD section 4; owner decisions R-03, A-160",
        ),
        "ratings_and_pay": (
            "Ratings, bonus and salary review are decided by people, later in the year, "
            "and stay hidden from employees until the CPO's release date. I read you only "
            "what your screen shows you, and I never change them.",
            "Plain BRD sections 3, 7 and 12; owner decision A-188",
        ),
        "pay_access": (
            _pay_access_words(ctx),
            "Plain BRD section 12; owner decisions A-178, A-179",
        ),
        "ratings": (
            _ratings_words(ctx),
            "Plain BRD section 8; owner decisions A-190 to A-197, A-312 to A-318",
        ),
        "increment_agent": (
            "The Increment Agent explains the merit matrix options in plain words, with every "
            "figure copied from the options' calculations, and counts pay-equity flags: people "
            "in the same job, grade and rating whose compa-ratios sit far apart, and people "
            "rated well but paid well under the reference. It also briefs a manager on their "
            "pay review sheet and flags increases that are out of order. To the matrix's "
            "readers it never names anyone; on a sheet it names only people whose pay the "
            "reader may read, on screen. It never uses gender, age or other protected "
            "characteristics, never changes a number, never says what to set and never chooses "
            "an option: the CPO approves one.",
            "Plain BRD sections 10 and 11; owner decisions A-262 to A-268 and A-307 to A-310",
        ),
        "committee_packs": (
            "Rewards or the CPO makes a pack for the Board, the People Committee or VEON's "
            "remuneration committee once the CPO has locked the year's ratings and every "
            "published scorecard is locked. A pack holds the bonus pool, the rating "
            "distribution against the curve, the merit matrix, the fairness test, the cycle's "
            "figures and total compensation, each as it stood when the pack was made and "
            "marked final or not, and it never changes. Only the People Committee's and VEON "
            "RemCo's packs name ELT members. Rewards, the CPO and the Group CEO read every "
            "pack, the People Committee its own, Finance none; every download asks a reason "
            "and is logged. I can tell you which packs exist and where each section stands; "
            "their figures stay on screen.",
            "Plain BRD sections 12 and 14; owner decisions A-298 to A-306",
        ),
        "pay_holds": (
            "Compliance can put a person's bonus, increment or both on hold while a compliance "
            "or disciplinary case is open. The numbers are still calculated, but not released "
            "or sent to payroll until Compliance lifts the hold. Compliance, Rewards, the CPO "
            "and the Group CEO see holds; the person is not told.",
            "Plain BRD sections 4 and 9; owner decisions A-182 to A-184",
        ),
    }
    if topic not in rules:
        return Outcome({"result": "unknown_topic", "topics": list(rules)}, ["The portal's rules"])
    text, source = rules[topic]
    return Outcome({"topic": topic, "rule": text}, [source])


SCREENS = {
    "my_performance": "/",
    "team": "/team",
    "organisation": "/organisation",
    "organisation_people": "/organisation?view=people",
    "scorecards": "/scorecards",
    "feedback": "/feedback",
    "notifications": "/notifications",
    "add_kpi": "/kpis/new",
    "oversight": "/oversight",
    "pay_data": "/pay-data",
    "reward_rules": "/reward-rules",
    "pay": "/pay",
    "pay_holds": "/pay?tab=holds",
    "pay_bonus": "/pay?tab=bonus",
    "ratings": "/ratings",
}


def open_screen(ctx: Context, args: dict[str, Any]) -> Outcome:
    screen = args.get("screen")
    if screen not in SCREENS:
        return Outcome({"result": "unknown_screen", "screens": list(SCREENS)}, ["The portal"])
    path = SCREENS[screen]
    if screen in ("organisation", "organisation_people", "scorecards", "add_kpi"):
        path = f"{path}{'&' if '?' in path else '?'}year={ctx.plan_year}"
    return Outcome({"opened": screen}, ["The portal"], Ui("open", path))


# ---- planning: a request in several parts ------------------------------------------------

PLAN_MAX = 6


def plan(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The steps the assistant will take, shown to the person as it works.
    It changes nothing: each step is still one action from this list."""
    steps = [
        str(step).strip()[:80]
        for step in (args.get("steps") or [])
        if isinstance(step, str) and step.strip()
    ][:PLAN_MAX]
    if not steps:
        return Outcome({"result": "need_steps"}, [])
    ctx.plan[:] = steps  # the turn's own list, shared by every action of the turn
    return Outcome({"result": "plan_shown", "steps": steps, "next": "Do each step now."}, [])


# ---- scorecards, team KPIs, notifications, people ---------------------------------------

SCORECARD_TYPES = {
    "JW": "JazzWorld scorecard",
    "SBU": "business unit scorecard",
    "FUNCTION": "corporate function scorecard",
    "VEON_HQ": "VEON Group scorecard",
}


def _scorecard_label(card: Any) -> str:
    unit = unit_name(card.owner_unit_ref) if card.owner_unit_ref else None
    return f"{card.name} ({unit})" if unit else card.name


def scorecards(ctx: Context, _: dict[str, Any]) -> Outcome:
    policy, actor, year = ctx.policy, ctx.actor, ctx.plan_year
    cards = scorecard_service.list_visible(policy, actor, year)
    options = scorecard_service.create_options(policy, actor, year)
    return Outcome(
        {
            "plan_year": year,
            "scorecards": [
                {
                    "name": card.name,
                    "kind": SCORECARD_TYPES.get(card.type, card.type),
                    "unit": unit_name(card.owner_unit_ref) if card.owner_unit_ref else None,
                    "state": card.status,
                    "lines": len(card.lines),
                    "weight_total": _pct(scorecard_service.weight_total(card)),
                }
                for card in cards
            ],
            "you_may_start": [
                {
                    "kind": SCORECARD_TYPES.get(option.type, option.type),
                    "unit": unit_name(option.owner_unit_ref) if option.owner_unit_ref else None,
                }
                for option in options
            ],
        },
        [f"Scorecards for {year}"],
        Ui("open", f"/scorecards?year={year}"),
    )


def _scorecard_named(ctx: Context, said: str, editable: bool = False) -> tuple[Any, list[str]]:
    cards = scorecard_service.list_visible(ctx.policy, ctx.actor, ctx.plan_year)
    if editable:
        cards = [c for c in cards if scorecard_service.may_edit_card(ctx.policy, ctx.actor, c)]
    words = said.strip().casefold()
    if len(cards) == 1 and not words:
        return cards[0], []
    found = [
        c
        for c in cards
        if words
        and (
            words in c.name.casefold()
            or words in (unit_name(c.owner_unit_ref) or "").casefold()
            or (words in ("jazzworld", "jazz world", "company") and c.type == "JW")
        )
    ]
    if len(found) == 1:
        return found[0], []
    return None, [_scorecard_label(c) for c in (found or cards)][:5]


def scorecard_detail(ctx: Context, args: dict[str, Any]) -> Outcome:
    said = str(args.get("scorecard", ""))
    card, candidates = _scorecard_named(ctx, said)
    if card is None:
        return Outcome(
            {
                "result": "which_scorecard" if candidates else "none_visible",
                "candidates": candidates,
            },
            [f"Scorecards for {ctx.plan_year}"],
        )
    return Outcome(
        {
            "scorecard": _scorecard_label(card),
            "state": card.status,
            "results": "locked" if scorecard_service.is_locked(card) else "not locked",
            "weight_total": _pct(scorecard_service.weight_total(card)),
            "lines": [
                {
                    "kpi": line.kpi_name,
                    "weight": _pct(line.weight),
                    "target": _measure(line.target_value, line.unit),
                }
                for line in sorted(card.lines, key=lambda line: line.position)
            ][:20],
        },
        [f"{_scorecard_label(card)}, {ctx.plan_year}"],
        Ui("open", f"/scorecards/{card.id}"),
    )


# ---- results, the score, the lock and the forecast (plans R2-3A to R2-3C) ----------------
# Alex says every figure the speaker may see on the scorecard's screen (A-152), read
# through the same functions the screen's API uses. What changes results (entering,
# checking, the lock, restatements, the underpin) and the ELT note stay on screen (A-153).


def _percent(value: Decimal | None) -> str | None:
    return None if value is None else f"{plain(value)}%"


def _period(start: date, end: date) -> str:
    if start.day == 1 and start.month == end.month and start.year == end.year:
        return _month(start)  # type: ignore[return-value]
    return f"{_day(start)} to {_day(end)}"


RESULT_STATUS = {
    "scored": "scored",
    "levels_missing": "not scored: levels missing",
    "no_full_year": "not scored yet: no full-year number",
    "no_result": "no result yet",
}


def _result(row: Any, unit: str | None) -> dict[str, Any] | None:
    if row is None:
        return None
    return {
        "actual": _measure(row.value, unit),
        "period": _period(row.period_start, row.period_end),
        "basis": "year to date" if row.basis == "ytd" else "period",
        "tier": row.tier,
        "check": row.check_state,
    }


def _published_card(ctx: Context, args: dict[str, Any]) -> tuple[Any, Outcome | None]:
    """The scorecard named (JazzWorld when none is), or the answer saying why not."""
    said = str(args.get("scorecard", "") or "").strip() or "jazzworld"
    card, candidates = _scorecard_named(ctx, said)
    if card is None:
        return None, Outcome(
            {
                "result": "which_scorecard" if candidates else "none_visible",
                "candidates": candidates,
            },
            [f"Scorecards for {ctx.plan_year}"],
        )
    if card.status != "published":
        return None, Outcome(
            {"scorecard": _scorecard_label(card), "result": "not_published"},
            [f"{_scorecard_label(card)}, {ctx.plan_year}"],
            Ui("open", f"/scorecards/{card.id}"),
        )
    return card, None


def scorecard_results(ctx: Context, args: dict[str, Any]) -> Outcome:
    card, refused = _published_card(ctx, args)
    if refused:
        return refused
    found = results_routes.card_out(
        ctx.policy, ctx.actor, results.card_results(ctx.policy, ctx.actor, card)
    )
    lines = {line.id: line for line in card.lines}
    label = _scorecard_label(card)
    score = found.score
    data: dict[str, Any] = {
        "scorecard": label,
        "score": _percent(score.score_percent),
        "final_score": _percent(score.final_percent),
        "underpin_penalty": _percent(score.underpin_percent),
        "scored_lines": score.scored_lines,
        "line_count": score.line_count,
        "payout_curve_version": score.rule_version,
        "latest_result_arrived": _day(found.latest_arrived_at),
        "results": (
            {
                "state": "locked",
                "locked_on": _day(found.lock.locked_at),
                "locked_by": found.lock.locked_by.display_name,
                "score_version": found.lock.version_no,
            }
            if found.lock
            else {"state": "not locked"}
        ),
    }
    if found.waiting_count is not None:  # Finance only
        data["waiting_for_a_check"] = found.waiting_count
    if found.lock_blockers:  # the Group CFO only, until the lock
        data["before_the_lock"] = found.lock_blockers.model_dump()
    if found.underpin:
        data["underpin"] = {
            "penalty": _percent(found.underpin.penalty_percent),
            "approved_by": found.underpin.approved_by,
            "reference": found.underpin.approval_reference,
        }
    data["lines"] = []
    for out in found.lines[:20]:
        line = lines[out.line_id]
        waiting = [r for r in out.history if r.check_state == "waiting"]
        item: dict[str, Any] = {
            "kpi": line.kpi_name,
            "target": _measure(line.target_value, line.unit),
            "status": RESULT_STATUS[out.status],
            "year_result": _result(out.year_result, line.unit),
            "latest_actual": _measure(out.latest.value, line.unit) if out.latest else None,
            "latest": _result(out.latest, line.unit),
            "progress_percent_of_target": _percent(out.reached_percent),
            "achievement": _percent(out.achievement_percent),
            "credit": _percent(out.credit_percent),
        }
        if waiting:
            item["waiting_for_a_check"] = [_result(r, line.unit) for r in waiting[:3]]
        data["lines"].append(item)
    return Outcome(
        data, [f"Results of {label}, {ctx.plan_year}"], Ui("open", f"/scorecards/{card.id}")
    )


def score_versions(ctx: Context, args: dict[str, Any]) -> Outcome:
    card, refused = _published_card(ctx, args)
    if refused:
        return refused
    label = _scorecard_label(card)
    found = locks.versions(ctx.policy.session, card)
    if not found:
        return Outcome(
            {"scorecard": label, "result": "not_locked"},
            [f"Results of {label}, {ctx.plan_year}"],
            Ui("open", f"/scorecards/{card.id}"),
        )
    names = {str(line.id): line.kpi_name for line in card.lines}
    units = {line.id: line.unit for line in card.lines}
    versions = []
    for i, version in enumerate(found[:10]):
        out = results_routes.version_out(
            version, found[i + 1] if i + 1 < len(found) else None, names
        )
        versions.append(
            {
                "version": out.version_no,
                "kind": out.kind,
                "score": _percent(out.score_percent),
                "underpin_penalty": _percent(out.underpin_percent),
                "final_score": _percent(out.final_percent),
                "previous_final_score": _percent(out.previous_final_percent),
                "payout_curve_version": out.rule_version,
                "reason": out.reason,
                "by": out.created_by.display_name,
                "on": _day(out.created_at),
                "lines_changed": [
                    {
                        "kpi": line.kpi_name,
                        "actual": _measure(line.value, units.get(line.line_id)),
                        "credit": _percent(line.credit_percent),
                        "previous_actual": _measure(line.previous_value, units.get(line.line_id)),
                        "previous_credit": _percent(line.previous_credit_percent),
                    }
                    for line in out.lines
                    if line.changed
                ],
            }
        )
    return Outcome(
        {"scorecard": label, "versions": versions},
        [f"Score versions of {label}"],
        Ui("open", f"/scorecards/{card.id}"),
    )


BANDS = {"on_track": "on track", "at_risk": "at risk", "off_track": "off track"}
REFERENCE = "Never used for pay; Finance's official forecast remains the reference number."


def scorecard_forecast(ctx: Context, args: dict[str, Any]) -> Outcome:
    card, refused = _published_card(ctx, args)
    if refused:
        return refused
    label = _scorecard_label(card)
    shown = forecast_routes.forecast_out(
        forecast_agent.view(ctx.policy, ctx.actor, card), ctx.policy
    )
    month = lambda m: forecast_agent.month_label(m, card.plan_year)  # noqa: E731
    data: dict[str, Any] = {
        "scorecard": label,
        "results": "locked" if scorecard_service.is_locked(card) else "not locked",
        "track_record": [
            {
                "after_close_of": month(row.as_of_month),
                "projected_score": _percent(row.likely_percent),
                "range": [_percent(row.low_percent), _percent(row.high_percent)],
                "final_score": _percent(row.final_percent),
                "error_points": None if row.error_points is None else str(plain(row.error_points)),
                "final_in_range": row.in_range,
            }
            for row in shown.track_record
        ],
    }
    if not forecast_agent.enabled(ctx.policy, ctx.actor):
        data |= {"result": "forecast_off", "why": shown.message}
    elif not shown.available:
        data |= {"result": "forecast_not_started", "starts_after": month(shown.first_month)}
    else:
        score = shown.projected_score
        data |= {
            "result": "forecast",
            "after_close_of": month(shown.as_of_month),
            "projected_score": _percent(score.likely_percent) if score else None,
            "projected_range": [_percent(score.low_percent), _percent(score.high_percent)]
            if score
            else None,
            "lines_forecast": shown.lines_forecast,
            "line_count": shown.line_count,
            "method_version": shown.method_version,
            "reference": REFERENCE,
            "lines": [
                {
                    "kpi": line.kpi_name,
                    "likely": _measure(line.likely, line.unit),
                    "range": [_measure(line.low, line.unit), _measure(line.high, line.unit)],
                    "year_counted": line.year_counted,
                    "likely_achievement": _percent(line.likely_achievement_percent),
                    "likely_credit": _percent(line.likely_credit_percent),
                    "band": BANDS.get(line.band or "", "no band: levels missing"),
                    "needed_each_month_left": {
                        level: (
                            f"at most {_measure(value, line.unit)}"
                            if line.better == "lower"
                            else _measure(value, line.unit)
                        )
                        for level, value in line.needed.model_dump().items()
                        if value is not None
                    }
                    if line.needed
                    else None,
                    "pattern": f"last year's months ({line.pattern_from})"
                    if line.pattern == "last_year"
                    else "even months",
                    "months_used": line.months_used,
                    "confidence": line.confidence.level,
                    "confidence_why": line.confidence.reason,
                }
                for line in shown.lines[:20]
            ],
        }
        if card.type == "JW" and forecast_agent.may_read_notes(ctx.policy, ctx.actor):
            note = forecast_agent.note_for(ctx.policy.session, card, shown.as_of_month)
            data["elt_note"] = (
                {"for": data["after_close_of"], "sent_on": _day(note.sent_at)}
                if note
                else {
                    "for": data["after_close_of"],
                    "sent_on": None,
                    "who_sends": "Finance, on screen",
                }
            )
    return Outcome(data, [f"Forecast of {label}"], Ui("open", f"/scorecards/{card.id}#forecast"))


NOTE_TEXT_MAX = 4000  # as the note's own limit


def forecast_notes(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The ELT notes sent this plan year (A-143), newest first, with the text
    of the newest, or of the month asked for."""
    year = ctx.plan_year
    if not forecast_agent.may_read_notes(ctx.policy, ctx.actor):
        return Outcome(
            {"result": "not_a_reader", "why": "ELT notes go to the ELT, the CPO and Finance."},
            ["Who reads the ELT note"],
        )
    sent = forecast_agent.notes(ctx.policy, ctx.actor, year)
    asked = MONTHS.get(str(args.get("month", "") or "").strip().casefold())
    chosen = next((n for n in sent if n.as_of_month == asked), None) if asked else None
    chosen = chosen or (sent[0] if sent and not asked else None)
    items = []
    for note in sent[:12]:
        item: dict[str, Any] = {
            "scorecard": _scorecard_label(ctx.policy.session.get(Scorecard, note.scorecard_id)),
            "after_close_of": forecast_agent.month_label(note.as_of_month, year),
            "sent_on": _day(note.sent_at),
            "sent_by": _name(note.sent_by),
        }
        if note is chosen:
            item["text"] = note.text[:NOTE_TEXT_MAX]
        items.append(item)
    data: dict[str, Any] = {"plan_year": year, "notes": items}
    if asked and chosen is None:
        data["result"] = "no_note_for_that_month"
    return Outcome(
        data,
        [f"ELT notes for {year}"],
        Ui("open", f"/scorecards/forecast-notes?year={year}"),
    )


# ---- plan-year rules (plan R3-1A; A-161): read only ---------------------------------------

TIER_WORDS = {
    "PRES": "CXO or President",
    "CFO": "CFO",
    "ELT": "rest of the ELT",
    "ENTITY_ELT": "unit leadership team",
    "L5": "L5",
    "L4": "L4",
    "L1_3": "L1 to L3",
}
PART_WORDS = {
    "JW": "JazzWorld scorecard",
    "SBU": "unit scorecard",
    "FUNCTION": "function scorecard",
    "VEON_HQ": "VEON Group scorecard",
    "INDIVIDUAL": "individual rating",
}
UNIT_KIND_WORDS = {
    "business_unit": "in a business unit",
    "corporate_function": "in a corporate function",
    "any": "anywhere",
}
STATUS_WORDS = {"draft": "draft", "approved": "approved by the CPO", "closed": "closed"}
APPROVAL_STATE_WORDS = {
    "recorded": "recorded",
    "out_of_date": "out of date",
    "missing": "not recorded yet",
}
BODY_WORDS = {"people_committee": "People Committee", "cpo": "CPO", "cfo": "CFO"}


def _pct_text(value: str | None) -> str | None:
    return None if value is None else f"{plain(Decimal(value))}%"


def _money_text(minor: int, currency: str) -> str:
    major = Decimal(minor) / 100
    return (
        f"{currency} {major:,.0f}"
        if major == major.to_integral_value()
        else f"{currency} {major:,.2f}"
    )


def _rule_words(kind: str, content: dict[str, Any], salaries: list[str] | None) -> Any:
    """A rule's content as the screen shows it, in words and the figures as set."""
    if kind == "rating_scale":
        return [
            {
                "rating": row["code"],
                "bonus": _pct_text(row.get("sti_multiplier_percent"))
                or (
                    f"a flat {row['sti_flat_min_salaries']} to {row['sti_flat_max_salaries']} "
                    "salaries"
                    if row.get("sti_flat_min_salaries")
                    else "not set"
                ),
                "salary_review": "eligible" if row["asr_eligible"] else "no increment",
            }
            for row in sorted(content["rows"], key=lambda r: r["order"])
        ]
    if kind == "sti_tiers":
        return [
            {
                "tier": TIER_WORDS[row["tier_code"]],
                "entity": unit_name(row.get("entity_ref")) or "every entity",
                "target": f"{_pct_text(row['target_percent'])} of annual base salary",
                "target_salaries": salaries[i] if salaries else None,
            }
            for i, row in enumerate(content["rows"])
        ]
    if kind == "sti_mix":
        return [
            {
                "tier": TIER_WORDS[row["tier_code"]],
                "where": UNIT_KIND_WORDS[row["unit_kind"]],
                "mix": ", ".join(
                    f"{PART_WORDS[c['component']]} {_pct_text(c['weight_percent'])}"
                    for c in row["components"]
                ),
            }
            for row in content["rows"]
        ]
    if kind == "payout_curve":
        return {
            "below_threshold": _pct_text(content["below_threshold"]),
            "at_threshold": _pct_text(content["at_threshold"]),
            "at_target": _pct_text(content["at_target"]),
            "at_stretch_and_cap": _pct_text(content["at_stretch"]),
            "curve_version": content.get("curve_version"),
        }
    if kind == "matrix_design":
        return {
            "grade_bands": [
                f"{b['code']}: {', '.join(b['grades'])}" for b in content["grade_bands"]
            ],
            "compa_ratio_bands": [b["code"] for b in content["cr_bands"]],
            "minimum_increases": [
                f"{f['grade']} {f['rating']} {_pct_text(f['min_increase_percent'])} below "
                f"compa-ratio {plain(Decimal(f['applies_below_cr']))}"
                for f in content["floors"]
            ],
            "budget_split": [
                f"{s['grade_band']} {_pct_text(s['share_percent'])}"
                for s in content["band_budget_split"]
            ],
            "compa_ratio_against": {
                "market_median": "the market median",
                "range_midpoint": "the internal range midpoint",
            }.get(content.get("cr_reference") or "", "not chosen yet"),
            "benchmark_max_age_months": content["benchmark_max_age_months"],
        }
    if kind == "budgets":
        return [
            {
                "entity": unit_name(row["entity_ref"]) or row["entity_ref"],
                "budget": "salary-review budget"
                if row["type"] == "ASR"
                else "bonus pool at target",
                "amount": _money_text(row["amount_minor"], row["currency"]),
            }
            for row in content["rows"]
        ]
    return {
        "rounding": "half up, only at the end",
        "rupee_places": content["pkr_places"],
        "dollar_places": content["usd_places"],
        "increment_percent_places": content["increment_percent_places"],
    }


def _plan_year_shown(ctx: Context) -> tuple[Any, Outcome | None]:
    """The plan year as the Reward rules screen gives it to the speaker."""
    if not plan_years.may(ctx.policy, ctx.actor, Action.READ, KIND_PLAN_YEAR):
        return None, Outcome({"result": "not_yours_to_see"}, ["Your access"])
    py = plan_years.find(ctx.policy.session, ctx.plan_year)
    if py is None:
        return None, Outcome(
            {"plan_year": ctx.plan_year, "result": "not_set_up"},
            [f"Reward rules, {ctx.plan_year}"],
            Ui("open", "/reward-rules"),
        )
    return reward_routes._detail(ctx.policy, ctx.actor, py), None


def plan_year_status(ctx: Context, _: dict[str, Any]) -> Outcome:
    shown, refused = _plan_year_shown(ctx)
    if refused:
        return refused
    data: dict[str, Any] = {
        "plan_year": shown.plan_year,
        "status": STATUS_WORDS[shown.status],
        "approved_by": shown.approved_by.display_name if shown.approved_by else None,
        "approved_on": _day(shown.approved_at),
        "rules_set": [r.label for r in shown.rules if r.version_no is not None],
        "rules_not_set": [r.label for r in shown.rules if r.version_no is None],
        "pay_gate": {
            "open": shown.gate.ready,
            "checks": [
                {"check": c.name, "passed": c.passed, "why": c.message} for c in shown.gate.checks
            ],
        },
    }
    if shown.approvals is not None:
        data["approvals"] = [
            {
                "item": a.label,
                "state": APPROVAL_STATE_WORDS[a.state],
                "by": BODY_WORDS.get(a.body or ""),
                "reference": a.reference,
                "approved_on": _day(a.approved_on),
            }
            for a in shown.approvals
        ]
    if shown.blockers is not None:
        data["still_needed_before_approval"] = [b.message for b in shown.blockers]
    return Outcome(
        data, [f"Reward rules, {shown.plan_year}"], Ui("open", f"/reward-rules/{shown.plan_year}")
    )


def reward_rules(ctx: Context, args: dict[str, Any]) -> Outcome:
    shown, refused = _plan_year_shown(ctx)
    if refused:
        return refused
    wanted = args.get("kind")
    out = [
        {
            "rule": r.label,
            "version": r.version_no,
            "set": _rule_words(r.kind, r.content, r.target_salaries)  # type: ignore[arg-type]
            if r.content is not None
            else "not set yet",
            "reason": r.reason,
            "by": r.created_by.display_name if r.created_by else None,
        }
        for r in shown.rules
        if wanted in (None, r.kind)
    ]
    if wanted and not out:
        return Outcome({"result": "not_yours_to_see"}, ["Your access"])
    return Outcome(
        {"plan_year": shown.plan_year, "status": STATUS_WORDS[shown.status], "rules": out},
        [f"Reward rules, {shown.plan_year}"],
        Ui("open", f"/reward-rules/{shown.plan_year}"),
    )


def calculation_checks(ctx: Context, _: dict[str, Any]) -> Outcome:
    if not plan_years.may(ctx.policy, ctx.actor, Action.READ, KIND_CALCULATION_CHECKS):
        return Outcome({"result": "not_yours_to_see"}, ["Your access"])
    runs = replay.runs(ctx.policy.session, limit=5)
    return Outcome(
        {
            "checks": [
                {
                    "on": _day(run.started_at),
                    "by": "the nightly check" if run.run_by is None else _name(run.run_by),
                    "replayed": run.sampled,
                    "matched": run.matched,
                    "differed": len(run.differed),
                    "could_not_replay": len(run.skipped),
                }
                for run in runs
            ]
        },
        ["The calculation checks"],
        Ui("open", "/reward-rules/checks"),
    )


def _results_waiting(ctx: Context) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Results waiting for the speaker's check, and restatements waiting for
    their approval (A-125, A-131): Finance and the Group CFO only."""
    checks: list[dict[str, Any]] = []
    restatements: list[dict[str, Any]] = []
    for card in scorecard_service.list_visible(ctx.policy, ctx.actor, ctx.plan_year):
        if card.status != "published" or not results.may_see_unchecked(ctx.policy, ctx.actor, card):
            continue
        found = results.card_results(ctx.policy, ctx.actor, card)
        mine = [
            (lr.line, row)
            for lr in found.lines
            for row in lr.shown
            if row.check_state == "waiting"
            and results.may_approve(ctx.policy, ctx.actor, card, row)
        ]
        label = _scorecard_label(card)
        count = sum(row.tier != "restated" for _, row in mine)
        if count:
            checks.append({"scorecard": label, "results": count})
        restatements += [
            {"scorecard": label, "kpi": line.kpi_name, "actual": _measure(row.value, line.unit)}
            for line, row in mine
            if row.tier == "restated"
        ]
    return checks, restatements


def team_kpis(ctx: Context, _: dict[str, Any]) -> Outcome:
    rows = team_kpi_service.list_visible(ctx.policy, ctx.actor, ctx.plan_year)
    return Outcome(
        {
            "plan_year": ctx.plan_year,
            "team_kpis": [
                {
                    "name": team.name,
                    "given_by": _name(team.owner_person_ref),
                    "unit": unit_name(team.unit_ref) if team.unit_ref else None,
                    "target": _measure(team.target, team.unit),
                }
                for team in rows[:20]
            ],
        },
        [f"Team KPIs for {ctx.plan_year}"],
        Ui("open", "/team"),
    )


def my_notifications(ctx: Context, _: dict[str, Any]) -> Outcome:
    session = ctx.policy.session
    rows = notifications.list_for(session, ctx.actor.person_ref, limit=8)
    return Outcome(
        {
            "unread": notifications.unread_count(session, ctx.actor.person_ref),
            # Titles only: the portal writes them; bodies may quote people.
            "latest": [
                {"title": n.title, "when": _day(n.created_at), "read": n.read_at is not None}
                for n in rows
            ],
        },
        ["Your notifications"],
        Ui("open", "/notifications"),
    )


def find_person(ctx: Context, args: dict[str, Any]) -> Outcome:
    said = str(args.get("person", "")).strip()
    ref, candidates = resolve_person(ctx, said)
    if ref is None:
        return _person_unknown(ctx, said, candidates)
    entry = ctx.policy.entry(ref)
    if entry is None:
        return Outcome({"result": "not_visible", "person": _name(ref)}, ["Your access"])
    manager = entry.manager_ref
    return Outcome(
        {
            "person": _name(ref),
            "unit": unit_name(entry.unit_ref),
            "reports_to": _name(manager) if manager else None,
            "reports_to_you": manager == ctx.actor.person_ref,
        },
        ["The people directory", "Reporting lines"],
        Ui("focus_person", ref),
    )


def reporting_line(ctx: Context, args: dict[str, Any]) -> Outcome:
    """Who is above a person (A-105): their manager, HOD, divisional head and
    the CEO, by name. Names and titles only, as find_person reads them."""
    said = str(args.get("person", "") or "").strip()
    if said:
        ref, candidates = resolve_person(ctx, said)
        if ref is None:
            return _person_unknown(ctx, said, candidates)
    else:
        ref = ctx.actor.person_ref
    if ctx.policy.entry(ref) is None:
        return Outcome({"result": "not_visible", "person": _name(ref)}, ["Your access"])
    line = [
        {"name": above.display_name, "is": " and ".join(above.titles) or "in the line above"}
        for above in reporting.line_above(ctx.policy, ref)
    ]
    return Outcome(
        {"person": "you" if ref == ctx.actor.person_ref else _name(ref), "line_above": line},
        ["The people directory", "Reporting lines"],
        Ui("focus_person", ref),
    )


PEOPLE_MAX = 60  # names in one answer; more are counted, not listed
_ME = {"me", "myself", "i", "you"}


def organisation_people(ctx: Context, args: dict[str, Any]) -> Outcome:
    """Who is in the organisation (A-114, for now): names, units and who each
    person reports to, for everyone in the access map, whoever is asking.
    Wider than the People tab, which shows only the people whose goals the
    viewer may see; names only, never goals, grades or anything else. To be
    revisited before deployment (CLAUDE.md section 8)."""
    session = ctx.policy.session
    entries = list(session.scalars(select(AccessMapEntry)))
    said_unit = str(args.get("unit", "") or "").strip()
    said_manager = str(args.get("reports_to", "") or "").strip()
    focus: Ui | None = None

    if said_manager:
        if said_manager.casefold() in _ME:
            manager: str | None = ctx.actor.person_ref
        else:
            manager, candidates = resolve_person(ctx, said_manager)
            if manager is None:
                return _person_unknown(ctx, said_manager, candidates)
        entries = [e for e in entries if e.manager_ref == manager]
        focus = Ui("focus_person", manager)
        scope: dict[str, Any] = {
            "reports_to": "you" if manager == ctx.actor.person_ref else _name(manager)
        }
    elif said_unit:
        units = {e.unit_ref: unit_name(e.unit_ref) or e.unit_ref for e in entries}
        wanted = said_unit.casefold()
        exact = [ref for ref, name in units.items() if wanted in (name.casefold(), ref.casefold())]
        matched = exact or [ref for ref, name in units.items() if wanted in name.casefold()]
        if len(matched) != 1:
            return Outcome(
                {
                    "result": "which_unit" if matched else "unit_not_found",
                    "said": said_unit,
                    "units": sorted(units[ref] for ref in (matched or units)),
                },
                ["The people directory"],
            )
        entries = [e for e in entries if e.unit_ref == matched[0]]
        scope = {"unit": units[matched[0]]}
    else:
        counts: dict[str, int] = {}
        for e in entries:
            name = unit_name(e.unit_ref) or e.unit_ref
            counts[name] = counts.get(name, 0) + 1
        return Outcome(
            {
                "people_in_organisation": len(entries),
                "units": [{"unit": u, "people": n} for u, n in sorted(counts.items())],
                "next": "Ask for one unit, or for who reports to someone, to hear names.",
            },
            ["The people directory"],
        )

    people = sorted(
        (
            {
                "person": _name(e.person_ref),
                "unit": unit_name(e.unit_ref),
                "reports_to": _name(e.manager_ref) if e.manager_ref else None,
            }
            for e in entries
        ),
        key=lambda p: p["person"],
    )
    return Outcome(
        {**scope, "people_count": len(people), "people": people[:PEOPLE_MAX]},
        ["The people directory", "Reporting lines"],
        focus,
    )


def manager_goals(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The goals of the speaker's direct manager that their own goals can
    link to (A-105), by name only."""
    manager = ctx.policy.manager_of(ctx.actor.person_ref)
    if manager is None:
        return Outcome({"result": "no_manager"}, ["Reporting lines"])
    kinds = {"kpi": "goal", "team_kpi": "team KPI", "scorecard_line": "scorecard line"}
    found = parents.options(ctx.policy, ctx.actor, ctx.plan_year)
    return Outcome(
        {
            "manager": _name(manager),
            "plan_year": ctx.plan_year,
            # Not "goals": these are the manager's, never the speaker's (H9).
            "manager_goals": [{"name": p.name, "kind": kinds[p.type]} for p in found],
            "result": "found" if found else "none_set_yet",
        },
        ["Your manager's goals", "Reporting lines"],
    )


# ---- level 2: draft (nothing is saved) ---------------------------------------------------


def draft_kpi(ctx: Context, args: dict[str, Any]) -> Outcome:
    words = str(args.get("words", "")).strip()[:WORDS_MAX]
    if not words:
        return Outcome({"result": "need_words"}, ["Your words"])
    entity = agent_runtime.entity_of(ctx.policy, ctx.actor)
    goal_agent_on = agent_runtime.enabled(ctx.policy.session, "goal", entity)
    return Outcome(
        {
            "result": "opened",
            "goal_agent": "on" if goal_agent_on else "off",
            "what_happens": (
                "Add a KPI is open with these words and the Goal Agent is drafting it there."
                if goal_agent_on
                else "Add a KPI is open; the Goal Agent is switched off, so the KPI is "
                "entered by hand."
            )
            + " Nothing is saved until you submit it.",
        },
        ["Your words", "The Goal Agent" if goal_agent_on else "Add a KPI"],
        Ui("draft_kpi", f"/kpis/new?year={ctx.plan_year}", words),
    )


def draft_feedback(ctx: Context, args: dict[str, Any]) -> Outcome:
    said = str(args.get("person", "")).strip()
    ref, candidates = resolve_person(ctx, said)
    if ref is None:
        return _person_unknown(ctx, said, candidates)
    words = str(args.get("words", "") or "").strip()[:WORDS_MAX] or None
    return Outcome(
        {
            "result": "opened",
            "person": _name(ref),
            "what_happens": "The feedback form is open. The tone check runs when you press "
            "Send; nothing is sent until then.",
        },
        ["The feedback form"],
        Ui("give_feedback", ref, words),
    )


def book_check_in(ctx: Context, args: dict[str, Any]) -> Outcome:
    said = str(args.get("person", "")).strip()
    ref, candidates = resolve_person(ctx, said)
    if ref is None:
        return _person_unknown(ctx, said, candidates)
    entry = ctx.policy.entry(ref)
    if entry is None or entry.manager_ref != ctx.actor.person_ref:
        # R-02: only the line manager books a check-in.
        return Outcome(
            {
                "result": "not_allowed",
                "person": _name(ref),
                "why": "Only their line manager books it.",
            },
            ["Your access"],
        )
    if args.get("starts_at"):
        # A time is chosen (from check_in_times, A-115): a card to book it.
        try:
            starts = datetime.fromisoformat(str(args["starts_at"]))
            ends = (
                datetime.fromisoformat(str(args["ends_at"]))
                if args.get("ends_at")
                else starts + timedelta(minutes=30)
            )
        except ValueError:
            return Outcome({"result": "say_when"}, ["The booking screen"])
        return _card(
            ctx,
            "book_check_in",
            {"employee_ref": ref, "starts_at": starts.isoformat(), "ends_at": ends.isoformat()},
        )
    return Outcome(
        {
            "result": "opened",
            "person": _name(ref),
            "what_happens": "The booking screen is open with both calendars. Nothing is booked "
            "until you press Book.",
        },
        ["The booking screen"],
        Ui("book_check_in", ref),
    )


NEVER: dict[str, tuple[str, str | None]] = {
    "ratings_or_pay": (
        "Ratings, bonus and pay are decided and changed by people, on screen; I never change "
        "them. I can read you what your screen shows you.",
        None,
    ),
    "save_submit_or_approve": (
        "I can't do that one by voice. I've opened the screen; you press the button there.",
        "/team",
    ),
    "break_glass": ("Break-glass is requested and approved on screen only.", "/oversight"),
    "settings_or_ai_switches": ("Settings and AI switches are changed on screen only.", None),
    "recording_consent": (
        "Each person gives consent to record on their own screen; I can't do it for anyone.",
        None,
    ),
    "someone_elses_transcript": ("I never read anyone's check-in transcript.", None),
    "bulk_action": ("Everything is done one item at a time, never in bulk.", None),
    # A-173: the benchmark, commission lists and the VEON file are loaded and
    # checked on screen only.
    "pay_data_files": ("Pay data files are loaded and checked on screen only.", "/pay-data"),
    # Changes stay on screen (A-153); Alex reads what was sent (A-152).
    "elt_note": (
        "Finance drafts and sends the ELT note on screen, in the JazzWorld scorecard's "
        "Forecast section. I can read you a note that was sent.",
        None,
    ),
    "scorecard_results": (
        "Results are entered, checked, locked and restated on screen, and the underpin is "
        "recorded there. I can read you the results, the score and its versions.",
        None,
    ),
    # Plan R3-1B (A-188): pay changes stay on screen, with no cards.
    "pay_holds": (
        "Compliance raises and lifts pay holds on screen, in Pay, Holds. I can read you the "
        "open holds if you may see them.",
        "/pay?tab=holds",
    ),
    "pay_export": (
        "Pay is exported on screen, in Pay, with a reason; every export is logged.",
        "/pay",
    ),
    "release_dates": (
        "The CPO sets the release dates on screen, on the plan year's page in Reward rules. "
        "I can tell you the dates.",
        "/reward-rules",
    ),
    # Plan R3-2A (A-200): every change to a rating is on screen, with no cards.
    "ratings": (
        "Ratings are proposed, changed, calibrated, locked, acknowledged and disputed on "
        "screen, in Ratings; the how, hand-over notes and leave too. I can read you what your "
        "screen shows.",
        "/ratings",
    ),
    # Plan R3-3A (A-212): the bonus's snapshot, runs and changes are on screen, with no cards.
    "bonus": (
        "Rewards takes the bonus snapshot and runs the bonus on screen, in Pay, Bonus. The "
        "HRBP brings people in, leaves them out and marks leavers there, and Rewards sets a "
        "person's own target there, each with a reason. I can read you what your screen shows.",
        "/pay?tab=bonus",
    ),
    # Plan R3-4A (A-244): the merit matrix is built and approved on screen, with no cards.
    "salary_review": (
        "Rewards builds the merit matrix and the CPO approves an option on screen, in Pay, "
        "Salary review. I can read you the options and what was approved.",
        "/pay?tab=salary-review",
    ),
    # Plan R3-4B (A-254 to A-258): every move on the pay review desk is on screen.
    "pay_review": (
        "Increases are changed, sheets submitted, approved, sent back and checked, the year "
        "signed off, promotions recorded and salary letters acknowledged on screen, in Pay, "
        "Pay review. I can read you what your screen shows.",
        "/pay?tab=pay-review",
    ),
    # Plan R3-5A (A-270 to A-281): the payroll files and closing the year are on screen.
    "payroll": (
        "Rewards makes, checks and downloads the payroll files, uploads the payroll return "
        "and explains its breaks on screen, in Pay, Payroll, and the CPO closes the plan year "
        "there. I can read you where the files stand.",
        "/pay?tab=payroll",
    ),
    # Plan R3-5B, second half (A-282, A-291): every step of a pay dispute is on screen.
    "pay_disputes": (
        "A pay dispute is raised, checked by Rewards, decided by the HRBP, taken to the CPO "
        "and decided there on screen, in Pay, Disputes. I can read you where yours stands.",
        "/pay?tab=disputes",
    ),
    # Plan R3-5C (A-302, A-305): making, reading and downloading a pack are on screen.
    "committee_packs": (
        "Rewards or the CPO makes a committee pack, and its readers open its figures and "
        "download it with a reason, on screen, in Pay, Committee packs. I can tell you which "
        "packs exist and where each section stands.",
        "/pay?tab=packs",
    ),
    # Plan R3-1A (A-161): every change to the plan-year rules is on screen.
    "reward_rules": (
        "Reward rules are changed, approvals recorded, and a plan year approved or reopened "
        "on screen, in Reward rules. I can read you the rules and what is still missing.",
        "/reward-rules",
    ),
}


def not_by_voice(ctx: Context, args: dict[str, Any]) -> Outcome:
    topic = args.get("topic")
    reason, path = NEVER.get(str(topic), NEVER["save_submit_or_approve"])
    # The exact page when there is one (A-115): the KPI they named, or
    # Settings for the CPO, who changes them there.
    said = str(args.get("kpi", "") or "").strip()
    if topic == "save_submit_or_approve" and said:
        among = _kpis_i_may_name(ctx) + kpi_service.to_agree(ctx.policy, ctx.actor)
        kpi, _ = proposals.kpi_named(ctx.policy, ctx.actor, said, among)
        if kpi is not None:
            path = f"/kpis/{kpi.id}"
    if topic == "settings_or_ai_switches" and Role.CPO in ctx.actor.roles:
        path = "/settings"
    if topic == "elt_note":
        card, _ = _scorecard_named(ctx, "jazzworld")
        path = f"/scorecards/{card.id}#forecast" if card else None
    if topic == "scorecard_results":
        path = f"/scorecards?year={ctx.plan_year}"
    return Outcome(
        {"result": "not_by_voice", "why": reason},
        ["What the voice assistant may do"],
        Ui("open", path) if path else None,
    )


# ---- levels 3 and 4: a card the person taps (nothing is saved here) ---------------------

MONTHS = {
    name: number
    for number, name in enumerate(
        [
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
        ],
        start=1,
    )
}


def _card_subject(card: Any) -> str:
    facts = dict(card.facts)
    return facts.get("KPI") or facts.get("Scorecard") or "The item"


def _card(ctx: Context, kind: str, args: dict[str, Any]) -> Outcome:
    try:
        card = proposals.propose(ctx.policy, ctx.actor, kind, args)
    except ProblemError as problem:
        why: dict[str, Any] = {"result": "not_possible", "why": problem.detail or problem.code}
        if problem.errors:
            # The portal's own words for each answer that needs changing.
            why["needs_changing"] = [e.message for e in problem.errors][:5]
        return Outcome(why, ["Your access"])
    return Outcome(
        {
            "result": "card_shown",
            "card": card.title,
            "read_back": dict(card.facts),
            "confirm_button": card.confirm_label,
            "what_happens": f"Nothing is saved until you tap {card.confirm_label} on the card.",
        },
        [f"{_card_subject(card)} as it stands now"],
        Ui("show_card", card.proposal, card.page),
    )


def _which(ctx: Context, said: str, among: list[Any], kind: str, args: dict[str, Any]) -> Outcome:
    kpi, candidates = proposals.kpi_named(ctx.policy, ctx.actor, said, among)
    if kpi is None:
        if not among:
            return Outcome({"result": "nothing_to_do"}, ["Your KPIs"])
        return Outcome({"result": "which_kpi", "candidates": candidates}, ["Your KPIs"])
    return _card(ctx, kind, {**args, "kpi_id": str(kpi.id)})


def agree_kpi(ctx: Context, args: dict[str, Any]) -> Outcome:
    waiting = kpi_service.to_agree(ctx.policy, ctx.actor)
    return _which(ctx, str(args.get("kpi", "")), waiting, "agree_kpi", {})


def send_back_kpi(ctx: Context, args: dict[str, Any]) -> Outcome:
    waiting = kpi_service.to_agree(ctx.policy, ctx.actor)
    note = str(args.get("note", "")).strip()
    return _which(ctx, str(args.get("kpi", "")), waiting, "send_back_kpi", {"note": note})


def submit_kpi(ctx: Context, args: dict[str, Any]) -> Outcome:
    drafts = kpi_service.list_for(
        ctx.policy, ctx.actor, ctx.actor.person_ref, ctx.plan_year, status="drafted"
    )
    return _which(ctx, str(args.get("kpi", "")), drafts, "submit_kpi", {})


def record_progress(ctx: Context, args: dict[str, Any]) -> Outcome:
    mine = [
        k
        for k in kpi_service.list_for(ctx.policy, ctx.actor, ctx.actor.person_ref, ctx.plan_year)
        if k.status in ("agreed", "active")
    ]
    said_month = str(args.get("month", "")).strip().casefold()
    number = MONTHS.get(said_month.split(" ")[0])
    month = f"{ctx.plan_year}-{number:02d}" if number else said_month[:7]
    extra = {
        "month": month,
        "actual": str(args.get("actual", "")),
        "confidence": args.get("confidence"),
    }
    return _which(ctx, str(args.get("kpi", "")), mine, "record_progress", extra)


def create_scorecard(ctx: Context, args: dict[str, Any]) -> Outcome:
    """A card to start a scorecard the speaker enters (the CEO the JazzWorld
    one, a CXO their unit's): a draft, with no lines yet."""
    options = scorecard_service.create_options(ctx.policy, ctx.actor, ctx.plan_year)
    if not options:
        return Outcome(
            {
                "result": "nothing_to_start",
                "why": "There is no scorecard you enter that is not started yet for this year.",
            },
            [f"Scorecards for {ctx.plan_year}"],
            Ui("open", f"/scorecards?year={ctx.plan_year}"),
        )
    said = str(args.get("which", "")).strip().casefold()

    def label(option: Any) -> str:
        unit = unit_name(option.owner_unit_ref) if option.owner_unit_ref else None
        return unit or "JazzWorld"

    chosen = options[0] if len(options) == 1 else None
    if chosen is None and said:
        found = [o for o in options if said in label(o).casefold()]
        chosen = found[0] if len(found) == 1 else None
    if chosen is None:
        return Outcome(
            {"result": "which_scorecard", "candidates": [label(o) for o in options]},
            [f"Scorecards you may start for {ctx.plan_year}"],
        )
    name = str(args.get("name", "")).strip()[:120] or f"{label(chosen)} {ctx.plan_year}"
    return _card(
        ctx,
        "create_scorecard",
        {
            "plan_year": ctx.plan_year,
            "type": chosen.type,
            "owner_unit_ref": chosen.owner_unit_ref,
            "name": name,
        },
    )


def add_scorecard_line(ctx: Context, args: dict[str, Any]) -> Outcome:
    said = str(args.get("scorecard", ""))
    card, candidates = _scorecard_named(ctx, said, editable=True)
    if card is None:
        if not candidates:
            startable = scorecard_service.create_options(ctx.policy, ctx.actor, ctx.plan_year)
            if startable:
                # They enter one, but it isn't started yet: start it first.
                return Outcome(
                    {
                        "result": "not_started_yet",
                        "why": "That scorecard does not exist yet for this year. "
                        "Start it first, then add lines to it.",
                    },
                    [f"Scorecards you may start for {ctx.plan_year}"],
                )
        return Outcome(
            {
                "result": "which_scorecard" if candidates else "none_you_enter",
                "candidates": candidates,
            },
            [f"Scorecards you enter for {ctx.plan_year}"],
        )
    return _card(
        ctx,
        "add_scorecard_line",
        {
            "scorecard_id": str(card.id),
            "kpi_name": str(args.get("kpi", "")).strip()[:200],
            "weight": str(args.get("weight", "")).strip(),
            "target": str(args.get("target", "") or "").strip(),
            "unit": str(args.get("unit", "") or "").strip()[:50],
        },
    )


def cancel(ctx: Context, _: dict[str, Any]) -> Outcome:
    return Outcome({"result": "cancelled", "saved": "nothing"}, [], Ui("dismiss", ""))


# ---- A-115, tier 1: more to read ---------------------------------------------------------

KPI_TYPE_WORDS = {
    "quant_up": "higher is better",
    "quant_down": "lower is better",
    "milestone": "milestone",
    "qualitative": "qualitative, with evidence",
}
VERSION_WORDS = {
    "in_force": "in force",
    "superseded": "replaced by a later version",
    "pending": "waiting for agreement",
    "not_agreed": "never agreed",
}
# What the person may do next, in words (the portal's own lists of moves).
MOVE_WORDS = {
    "edit": "change it",
    "submit": "submit it",
    "discard": "discard it",
    "agree": "agree it",
    "agree_change": "agree the change",
    "request_change": "send it back",
    "decline_change": "decline the change",
    "propose_change": "propose a mid-year change",
    "record_progress": "record a month's progress",
    "ask_feedback": "ask people for feedback on it",
    "schedule": "schedule it",
    "reschedule": "move it",
    "set_mode": "choose notes only or recording",
    "hold": "mark it held",
    "send_summary": "send the summary",
    "draft_summary": "have the Feedback Agent draft the summary",
    "consent": "give consent to record",
    "withdraw_consent": "withdraw consent to record",
    "confirm": "confirm the summary",
    "comment": "comment on the summary",
}
ATTENTION = (
    "off_track",
    "at_risk",
    "no_progress_last_month",
    "waiting_for_agreement",
    "no_check_in_this_quarter",
    "no_kpis",
)


def _moves(allowed: list[str]) -> list[str]:
    # Transcripts are never by voice, so reading one is not offered either.
    return [MOVE_WORDS.get(a, a.replace("_", " ")) for a in allowed if a != "read_transcript"]


def _whose(ctx: Context, args: dict[str, Any]) -> tuple[str | None, Outcome | None]:
    """The person a read is about: the speaker, unless they named someone."""
    said = str(args.get("person", "") or "").strip()
    if not said or said.casefold() in _ME:
        return ctx.actor.person_ref, None
    ref, candidates = resolve_person(ctx, said)
    if ref is None:
        return None, _person_unknown(ctx, said, candidates)
    return ref, None


def kpi_detail(ctx: Context, args: dict[str, Any]) -> Outcome:
    owner, unknown = _whose(ctx, args)
    if owner is None:
        return unknown  # type: ignore[return-value]
    try:
        among = kpi_service.list_for(ctx.policy, ctx.actor, owner, ctx.plan_year)
    except ProblemError:
        return Outcome({"result": "not_visible", "person": _name(owner)}, ["Your access"])
    kpi, candidates = proposals.kpi_named(ctx.policy, ctx.actor, str(args.get("kpi", "")), among)
    if kpi is None:
        return Outcome(
            {"result": "which_kpi" if among else "no_kpis_this_year", "candidates": candidates},
            [f"KPIs for {ctx.plan_year}"],
        )
    session = ctx.policy.session
    me = owner == ctx.actor.person_ref
    version = views.current_version(kpi)
    unit = version.unit
    progress = kpi_progress.of(session, kpi, version)
    data: dict[str, Any] = {
        "kpi": version.name,
        "owner": "you" if me else _name(owner),
        "plan_year": kpi.plan_year,
        "state": STATE_WORDS.get(kpi.status, kpi.status),
        "type": KPI_TYPE_WORDS.get(version.kpi_type, version.kpi_type),
        "weight": _pct(version.weight),
        "baseline": _measure(version.baseline, unit),
        "threshold": _measure(version.threshold, unit),
        "target": _measure(version.target, unit),
        "stretch": _measure(version.stretch, unit),
        "due_date": _day(version.due_date),
        "progress_percent_of_target": f"{progress}%" if progress is not None else None,
        "linked_to_a_parent": bool(
            version.parent_line_id or version.parent_team_kpi_id or version.parent_kpi_id
        ),
        "monthly_progress": [
            {
                "month": _month(row.period),
                "actual": _measure(row.actual, unit),
                "confidence": row.confidence.replace("_", " "),
            }
            for row in kpi_service.progress_rows(session, kpi)[-12:]
        ],
        "you_may": _moves(kpi_service.allowed_actions(ctx.policy, ctx.actor, kpi)),
    }
    if len(kpi.versions) > 1:
        # Mid-year changes: every version is kept (section 5).
        data["versions"] = [
            {
                "version": v.version_no,
                "is": VERSION_WORDS[kpi_service.version_state(kpi, v)],
                "target": _measure(v.target, v.unit),
                "weight": _pct(v.weight),
            }
            for v in kpi.versions
        ]
    if me and kpi.status == "drafted":
        try:
            draft = kpi_service.draft_of(kpi_service.latest(kpi))
            kpi_service.check_submittable(ctx.policy, kpi, draft)
        except ProblemError as problem:
            data["cannot_submit_because"] = [e.message for e in problem.errors] or [
                problem.detail or problem.code
            ]
        else:
            data["ready_to_submit"] = True
    return Outcome(
        data,
        [f"{version.name} as it stands now", "Monthly progress"],
        Ui("open", f"/kpis/{kpi.id}"),
    )


def check_in_detail(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The next check-in (or the latest one), with one person or anyone: when,
    its state, the agenda and the summary, its words included (A-188), as the
    check-in screen shows them. The transcript is check_in_transcript's."""
    me = ctx.actor.person_ref
    rows = check_in_service.list_for(ctx.policy, ctx.actor, plan_year=ctx.plan_year)
    said = str(args.get("person", "") or "").strip()
    if said:
        ref, candidates = resolve_person(ctx, said)
        if ref is None:
            return _person_unknown(ctx, said, candidates)
        rows = [c for c in rows if ref in (c.employee_person_ref, c.manager_person_ref)]
    rows = [c for c in rows if me in (c.employee_person_ref, c.manager_person_ref)] or rows
    if not rows:
        return Outcome(
            {"result": "no_check_ins", "plan_year": ctx.plan_year},
            [f"Check-ins for {ctx.plan_year}"],
        )
    now = datetime.now(PAKISTAN)
    upcoming = sorted((c for c in rows if c.starts_at >= now), key=lambda c: c.starts_at)
    chosen = upcoming[0] if upcoming else rows[0]  # rows: newest first
    session = ctx.policy.session
    other = (
        chosen.employee_person_ref
        if chosen.manager_person_ref == me
        else chosen.manager_person_ref
        if chosen.employee_person_ref == me
        else chosen.employee_person_ref
    )
    data: dict[str, Any] = {
        "with": _name(other),
        "when": proposals.when_spoken(chosen.starts_at),
        "state": chosen.status,
        "upcoming": bool(upcoming),
        "mode": {"record": "recorded, with consent", "notes_only": "notes only"}.get(
            chosen.mode or "", "not chosen yet"
        ),
        "other_check_ins_this_year": len(rows) - 1,
        "you_may": _moves(check_in_service.allowed_actions(ctx.policy, ctx.actor, chosen)),
    }
    if chosen.status in ("proposed", "scheduled"):
        agenda = check_in_service.agenda(session, chosen)
        data["agenda"] = {
            "kpis_at_risk": [
                {"kpi": name, "confidence": conf.replace("_", " ")}
                for _, name, conf in agenda.kpis_at_risk
            ],
            "feedback_since_last_check_in": agenda.feedback_since_last,
            "open_actions": [
                {
                    "action": a.get("text"),
                    "owner": _name(a["owner_person_ref"]),
                    "due": a.get("due_date"),
                }
                for a in agenda.open_actions
            ],
        }
    summary = check_in_service.latest_summary(session, chosen.id)
    if summary is not None:
        data["summary"] = {
            "sent": _day(summary.sent_at),
            "confirmed": chosen.confirmed_at is not None,
            "confirm_by": _day(check_in_service.confirm_by(session, summary))
            if chosen.status == "summarised"
            else None,
            "agreed_actions": [
                {
                    "action": a.get("text"),
                    "owner": _name(a["owner_person_ref"]),
                    "due": a.get("due_date"),
                }
                for a in summary.actions
            ],
            # A-188: the summary's words, as the check-in screen shows them.
            "went_well": summary.went_well,
            "to_improve": summary.to_improve,
            "disagreements": summary.disagreements,
        }
    return Outcome(
        data,
        [f"Check-ins for {ctx.plan_year}", "The check-in's agenda and summary"],
        Ui("open", f"/check-ins/{chosen.id}"),
    )


TRANSCRIPT_MAX = 6000  # characters read in one answer; the rest is on screen


def check_in_transcript(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The transcript of the speaker's latest recorded check-in (with one
    person, if named), for the two people in the meeting only (section 12),
    read through the same function as the screen, which logs every read by
    anyone but the employee. A-188; deleted transcripts no longer exist."""
    from app.checkins import transcripts

    me = ctx.actor.person_ref
    rows = check_in_service.list_for(ctx.policy, ctx.actor, plan_year=ctx.plan_year)
    rows = [c for c in rows if me in (c.employee_person_ref, c.manager_person_ref)]
    said = str(args.get("person", "") or "").strip()
    if said:
        ref, candidates = resolve_person(ctx, said)
        if ref is None:
            return _person_unknown(ctx, said, candidates)
        rows = [c for c in rows if ref in (c.employee_person_ref, c.manager_person_ref)]
    session = ctx.policy.session
    held = [c for c in rows if check_in_service.has_transcript(session, c)]
    if not held:
        return Outcome(
            {
                "result": "no_transcript",
                "why": "Only your own recorded check-ins have one, until the summary is "
                "confirmed or it expires.",
            },
            ["Check-in transcripts"],
        )
    chosen = held[0]  # newest first
    words = transcripts.read(session, ctx.policy, ctx.actor, chosen)
    other = (
        chosen.employee_person_ref if chosen.manager_person_ref == me else chosen.manager_person_ref
    )
    data: dict[str, Any] = {
        "with": _name(other),
        "when": proposals.when_spoken(chosen.starts_at),
        "transcript": words[:TRANSCRIPT_MAX],
    }
    if len(words) > TRANSCRIPT_MAX:
        data["more_on_screen"] = True
    return Outcome(
        data, ["The check-in's transcript"], Ui("open", f"/check-ins/{chosen.id}#transcript")
    )


def my_feedback(ctx: Context, _: dict[str, Any]) -> Outcome:
    """Facts about the speaker's feedback this plan year, never its text: what
    came in (a peer who hid their name stays hidden), what they asked for and
    who has not answered, and for a manager how many upward answers came."""
    me = ctx.actor.person_ref
    session = ctx.policy.session
    shown = feedback_service.list_items(ctx.policy, ctx.actor, plan_year=ctx.plan_year)
    received = [
        s for s in shown if s.item.receiver_person_ref == me and s.item.giver_person_ref != me
    ]
    by_kind: dict[str, int] = {}
    for s in received:
        label = feedback_service.KIND_LABELS.get(s.item.kind, s.item.kind)
        by_kind[label] = by_kind.get(label, 0) + 1
    requests = feedback_service.requests_for(ctx.policy, ctx.actor)
    made = []
    for request in requests.made[:5]:
        asked = feedback_service.recipients(session, request.id)
        kpi = session.get(Kpi, request.kpi_id)
        made.append(
            {
                "kpi": feedback_service.kpi_name(kpi) if kpi else None,
                "asked": [_name(r.person_ref) for r in asked],
                "not_answered_yet": [
                    _name(r.person_ref) for r in asked if r.answered_item_id is None
                ],
                "asked_on": _day(request.created_at),
            }
        )
    data: dict[str, Any] = {
        "plan_year": ctx.plan_year,
        "received": len(received),
        "received_by_kind": by_kind,
        "latest_received": [
            {
                "kind": feedback_service.KIND_LABELS.get(s.item.kind, s.item.kind),
                "from": _name(s.item.giver_person_ref) if s.giver_shown else "name hidden",
                "on": _day(s.item.created_at),
                "about_kpi": s.kpi_name,
            }
            for s in received[:5]
        ],
        "given_by_you": sum(
            1 for s in shown if s.item.giver_person_ref == me and s.item.receiver_person_ref != me
        ),
        "requests_you_made": made,
        "asked_of_you_not_answered": sum(
            1 for _, recipient in requests.asked_of_me if recipient.answered_item_id is None
        ),
        "the_words": "Not in this answer: feedback_words reads them when asked (A-154).",
    }
    if Role.LINE_MANAGER in ctx.actor.roles:
        try:
            view = feedback_service.upward_view(ctx.policy, ctx.actor, me)
        except ProblemError:
            view = None
        if view is not None:
            data["upward"] = {
                "answers_this_round": view.answers,
                "combined_view_ready": view.texts is not None,
                "needs_at_least": feedback_service.UPWARD_MIN_ANSWERS,
            }
    return Outcome(
        data,
        [f"Feedback for {ctx.plan_year}", "Feedback requests"],
        Ui("open", "/feedback"),
    )


FEEDBACK_KINDS = {label: code for code, label in feedback_service.KIND_LABELS.items()}
WORDS_SHOWN = 5


def _giver_named(said: str, shown: Any) -> bool:
    """Whether the giver is the person named; a hidden name never matches,
    so asking by name cannot reveal who hid it."""
    if not shown.giver_shown:
        return False
    name = _name(shown.item.giver_person_ref).casefold()
    return all(part in name.split() for part in said.casefold().split())


def feedback_words(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The words of feedback the speaker may see on their Feedback screens,
    only when they ask for them (A-154): what they received and gave, and for
    a manager what the screens show about their people; upward feedback only
    as the combined view, once enough have answered (A-47). A peer who hid
    their name stays hidden."""
    me = ctx.actor.person_ref
    about_said = str(args.get("about", "") or "").strip()
    about = me
    if about_said and about_said.casefold() not in ("me", "my", "mine", "myself"):
        about, candidates = resolve_person(ctx, about_said)
        if about is None:
            return _person_unknown(ctx, about_said, candidates)
    kind = FEEDBACK_KINDS.get(str(args.get("kind", "") or ""))
    sources = [f"Feedback for {ctx.plan_year}"]
    data: dict[str, Any] = {"plan_year": ctx.plan_year, "about": _name(about)}
    if kind == "upward" and about == me:
        try:
            view = feedback_service.upward_view(ctx.policy, ctx.actor, me)
        except ProblemError:
            view = None
        if view is not None:
            data["upward_combined"] = (
                {"round": view.round_id, "answers": view.answers, "words": view.texts}
                if view.texts is not None
                else {
                    "answers": view.answers,
                    "shown_from": feedback_service.UPWARD_MIN_ANSWERS,
                    "words": "Not shown until enough people have answered.",
                }
            )
            sources.append("Combined upward feedback")
        return Outcome(data, sources, Ui("open", "/feedback"))
    shown = feedback_service.list_items(
        ctx.policy, ctx.actor, about=about, kind=kind, plan_year=ctx.plan_year
    )
    giver = str(args.get("from", "") or "").strip()
    if giver:
        shown = [s for s in shown if _giver_named(giver, s)]
    data["count"] = len(shown)
    data["feedback"] = [
        {
            "kind": feedback_service.KIND_LABELS.get(s.item.kind, s.item.kind),
            "from": _name(s.item.giver_person_ref) if s.giver_shown else "name hidden",
            "about": _name(s.item.receiver_person_ref),
            "on": _day(s.item.created_at),
            "about_kpi": s.kpi_name,
            "words": s.item.text[:WORDS_MAX],
        }
        for s in shown[:WORDS_SHOWN]
    ]
    data["how_to_say_it"] = "Quote the writer's words as theirs; never judge the person."
    return Outcome(data, sources, Ui("open", "/feedback"))


def team_attention(ctx: Context, args: dict[str, Any]) -> Outcome:
    """Who in the speaker's view needs attention, everyone counted (no cap)."""
    focus = args.get("focus") or None
    rows = views.team_list(ctx.policy, ctx.actor, ctx.plan_year)
    if not rows:
        return Outcome({"result": "no_one_in_view"}, [f"Team list for {ctx.plan_year}"])
    session = ctx.policy.session
    now = datetime.now(PAKISTAN)
    quarter = datetime(now.year, 3 * ((now.month - 1) // 3) + 1, 1, tzinfo=PAKISTAN)
    groups: dict[str, list[dict[str, Any]]] = {name: [] for name in ATTENTION}
    for row in rows:
        person = _name(row.person_ref)
        if row.submitted:
            groups["waiting_for_agreement"].append(
                {"person": person, "kpis_waiting": row.submitted}
            )
        if not (row.drafted or row.submitted or row.active):
            groups["no_kpis"].append({"person": person})
        if row.last_check_in is None or row.last_check_in < quarter:
            groups["no_check_in_this_quarter"].append(
                {"person": person, "last_check_in": _day(row.last_check_in)}
            )
        missing = [item.kpi_name for item in row.overdue if item.code == "progress_missing"]
        if missing:
            groups["no_progress_last_month"].append({"person": person, "kpis": missing})
        if focus in (None, "off_track", "at_risk") and row.active:
            for kpi in kpi_service.list_for(ctx.policy, ctx.actor, row.person_ref, ctx.plan_year):
                if kpi.status not in ("agreed", "active"):
                    continue
                latest = kpi_progress.latest_row(session, kpi)
                if latest is not None and latest.confidence in ("off_track", "at_risk"):
                    groups[latest.confidence].append(
                        {
                            "person": person,
                            "kpi": views.current_version(kpi).name,
                            "month": _month(latest.period),
                        }
                    )
    if focus in groups:
        data: dict[str, Any] = {
            "plan_year": ctx.plan_year,
            "focus": focus,
            "count": len(groups[focus]),
            "people": groups[focus][:PEOPLE_MAX],
            "people_in_view": len(rows),
        }
    else:
        data = {
            "plan_year": ctx.plan_year,
            "people_in_view": len(rows),
            **{name: {"count": len(found), "first": found[:10]} for name, found in groups.items()},
        }
    return Outcome(
        data, [f"Team list for {ctx.plan_year}", "Monthly progress"], Ui("open", "/team")
    )


def oversight(ctx: Context, _: dict[str, Any]) -> Outcome:
    """Break-glass requests and the AI acceptance figures, each only where the
    access policy lets the speaker read them; never a request's reason."""
    data: dict[str, Any] = {}
    grants = break_glass.list_for(ctx.policy, ctx.actor)
    if grants or Role.CPO in ctx.actor.roles:
        waiting = [g for g in grants if break_glass.state_of(g) == "requested"]
        data["break_glass"] = {
            "waiting_count": len(waiting),
            "waiting": [
                {
                    "requested_by": _name(g.requester_person_ref),
                    "about": _name(g.subject_person_ref),
                    "you_may_approve": "approve"
                    in break_glass.allowed_actions(ctx.policy, ctx.actor, g),
                }
                for g in waiting[:10]
            ],
            "active_count": sum(1 for g in grants if break_glass.state_of(g) == "active"),
            "approving": "On screen only.",
        }
    found = acceptance.report(ctx.policy, ctx.actor, months=2)
    if found is not None:
        last = acceptance.previous_month(acceptance.month_of(datetime.now(PAKISTAN)))

        def share(counts: Any, part: int) -> str | None:
            value = counts.share(part)
            return f"{value}%" if value is not None else None

        data["ai_acceptance"] = {
            "month": _month(last),
            "agents": [
                {
                    "agent": registry.spec(row.agent).label,
                    "drafts": row.counts.drafts,
                    "accepted": share(row.counts, row.counts.accepted),
                    "edited": share(row.counts, row.counts.edited),
                    "rejected": share(row.counts, row.counts.rejected),
                }
                for row in found.months
                if row.month == last
            ],
        }
    if not data:
        return Outcome(
            {"result": "nothing_for_you", "why": "Oversight is for the CPO, HRBPs and Compliance."},
            ["Your access"],
        )
    return Outcome(data, ["Oversight"], Ui("open", "/oversight"))


def pay_data_status(ctx: Context, _: dict[str, Any]) -> Outcome:
    """Reference files for pay (plan R3-1C; A-173): which benchmark version
    and commission list are in force, how old the survey is, what waits for
    a check, and whether the year's VEON Group scorecard is loaded. Dates and
    counts only: never a salary figure or a name from the commission list."""
    from app.paydata import service as pay_data
    from app.platform.access_policy import KIND_BENCHMARK
    from app.scorecards import veon

    if not pay_data.may(ctx.policy, ctx.actor, Action.READ, KIND_BENCHMARK):
        return Outcome(
            {"result": "not_allowed", "why": "Pay data is for Rewards, the CPO and the Group CEO."},
            ["Your access"],
        )
    session = ctx.policy.session
    today = datetime.now(PAKISTAN).date()
    found = pay_data.status(session, today)
    benchmark = found.benchmark
    limit = pay_data.age_limit(session)
    year, quarter = found.commission_quarter
    data: dict[str, Any] = {
        "benchmark": {
            "in_force": None
            if benchmark is None
            else {
                "version": benchmark.version_no,
                "survey": benchmark.survey_name,
                "survey_date": _day(benchmark.survey_date),
                "age_in_months": pay_data.age_in_months(benchmark.survey_date, today),  # type: ignore[arg-type]
                "older_than_limit": pay_data.too_old(benchmark.survey_date, today, limit.months),  # type: ignore[arg-type]
                "jobs_and_grades": benchmark.row_count,
            },
            "waiting_for_a_check": found.benchmarks_waiting,
            "age_limit_months": limit.months,  # section 15, the year's rule (A-333)
            "age_limit_plan_year": limit.plan_year,
        },
        "commission_list": {
            "quarter": f"Q{quarter} {year}",
            "in_force": None
            if found.commission is None
            else {
                "people": found.commission.row_count,
                "approved_on": _day(found.commission.checked_at),
            },
            "waiting_for_a_check": found.commission_waiting,
        },
        "loading_and_checking": "On screen only.",
    }
    card = veon.find(ctx.policy, ctx.plan_year)
    if card is None or scorecard_service.may_read(ctx.policy, ctx.actor, card):
        data["veon_group_scorecard"] = {
            "plan_year": ctx.plan_year,
            "loaded": card is not None,
            "lines": len(card.lines) if card else 0,
            "has_results": veon.has_results(ctx.policy, card) if card else False,
        }
    return Outcome(data, ["Pay data"], Ui("open", "/pay-data"))


# ---- plan R3-1B and A-188: pay records, holds, release dates; R3-1C's figures ------------

PAY_ROWS_MAX = 60  # people in one answer; more are counted, not listed
RATES_MAX = 60
VOICE_PAGE = "voice:{}"  # the "page" of a look made through Alex (audit log)
WHY_NOT_PAY = {
    "pay_own_before_release": "Your own pay shows once the CPO's pay release date has passed.",
    "pay_line_outside_review_window": (
        "Managers see their line's pay only while the salary-review window is open."
    ),
}


def _pay_row(row: Any) -> dict[str, Any]:
    rec = row.record
    return {
        "name": row.person.display_name,
        "unit": unit_name(row.person.unit_ref),
        "grade": row.person.grade,
        "monthly_base_salary": _money_text(rec.monthly_base, rec.currency),
        "fte": plain(rec.fte),
    }


def pay_records(ctx: Context, args: dict[str, Any]) -> Outcome:
    """Pay records as the Pay screen shows them to the speaker (section 12;
    A-188): one person's in full, or everyone they may see. Every look at
    someone else's is logged, as on screen (A-180)."""
    from app.pay import records

    said = str(args.get("person", "") or "").strip()
    me = ctx.actor.person_ref
    if said.casefold() in _ME or said.casefold() == _name(me).casefold():
        said, ref = _name(me), me  # the search for others leaves the speaker out
    elif said:
        ref, candidates = resolve_person(ctx, said)
        if ref is None:
            return _person_unknown(ctx, said, candidates)
    if said:
        allowed = records.decision(ctx.policy, ctx.actor, ref)
        if not allowed.allowed:
            return Outcome(
                {
                    "result": "not_allowed",
                    "why": WHY_NOT_PAY.get(allowed.reason, "Their pay is not yours to see."),
                },
                ["Your access"],
            )
        try:
            row = records.one(ctx.policy, ctx.actor, ref, VOICE_PAGE.format("pay_records"))
        except ProblemError:
            return Outcome({"result": "no_pay_record", "person": _name(ref)}, ["Pay records"])
        rec = row.record
        data = {
            **_pay_row(row),
            "seen_as": records.RULE_WORDS.get(row.rule, row.rule),
            "segments": [
                {
                    "from": _day(seg.starts_on),
                    "to": _day(seg.ends_on) if seg.ends_on else "now",
                    "unit": unit_name(seg.unit_ref),
                    "grade": seg.grade,
                }
                for seg in rec.segments
            ],
            "unpaid_leave": [
                {"from": _day(u.starts_on), "to": _day(u.ends_on)} for u in rec.unpaid_leave
            ],
        }
        return Outcome(data, ["Pay records"], Ui("open", f"/pay?person={ref}"))
    rows = records.people(ctx.policy, ctx.actor, VOICE_PAGE.format("pay_records"))
    if not rows:
        window = records.decision(ctx.policy, ctx.actor, ctx.actor.person_ref)
        return Outcome(
            {
                "result": "no_pay_visible",
                "why": WHY_NOT_PAY.get(window.reason, "No pay records are yours to see."),
            },
            ["Pay records"],
        )
    data = {
        "people": len(rows),
        "listed": [_pay_row(r) for r in rows[:PAY_ROWS_MAX]],
    }
    if len(rows) > PAY_ROWS_MAX:
        data["more_on_screen"] = len(rows) - PAY_ROWS_MAX
    return Outcome(data, ["Pay records"], Ui("open", "/pay"))


def pay_totals(ctx: Context, _: dict[str, Any]) -> Outcome:
    """Counts and sums of monthly base salary by unit and currency, as the
    Pay screen's totals show them; never a name (A-186)."""
    from app.pay import records

    found = records.totals(ctx.policy, ctx.actor)
    if not found:
        return Outcome(
            {"result": "not_allowed", "why": "Pay totals are not yours to see."}, ["Your access"]
        )
    return Outcome(
        {
            "totals": [
                {
                    "unit": unit_name(t.unit_ref),
                    "currency": t.currency,
                    "people": t.people,
                    "monthly_base_salaries": _money_text(t.monthly_base, t.currency),
                }
                for t in found
            ]
        },
        ["Pay totals"],
        Ui("open", "/pay?tab=totals"),
    )


def pay_holds(ctx: Context, _: dict[str, Any]) -> Outcome:
    """Open pay holds and their cases, for those who see them on screen
    (Compliance, Rewards, the CPO, the Group CEO; A-184). Every look audited."""
    from app.pay import holds

    if not holds.may_read(ctx.policy, ctx.actor):
        return Outcome(
            {
                "result": "not_allowed",
                "why": "Pay holds are for Compliance, Rewards, the CPO and the Group CEO.",
            },
            ["Your access"],
        )
    found = holds.list_holds(ctx.policy, ctx.actor, VOICE_PAGE.format("pay_holds"))
    open_ones = [h for h in found if h.status == "raised"]
    return Outcome(
        {
            "open": [
                {
                    "person": _name(h.person_ref),
                    "holds": holds.APPLIES_WORDS[h.applies_to],
                    "type": holds.TYPE_WORDS[h.hold_type],
                    "case": h.case_reference,
                    "reason": h.reason,
                    "raised_by": _name(h.raised_by),
                    "raised_on": _day(h.raised_at),
                }
                for h in open_ones
            ],
            "lifted_before": len(found) - len(open_ones),
            "rule": "A hold stops release, not the calculation. Compliance raises and lifts "
            "holds on screen.",
        },
        ["Pay holds"],
        Ui("open", "/pay?tab=holds"),
    )


def benchmark_rates(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The market benchmark in force, row by row as Pay data shows it (A-188
    replaces A-173's "never a figure"): P25, P50, P75 and the internal range,
    annual base salary. Optionally one job, by code or title."""
    from app.paydata import service as pay_data
    from app.platform.access_policy import KIND_BENCHMARK

    if not pay_data.may(ctx.policy, ctx.actor, Action.READ, KIND_BENCHMARK):
        return Outcome(
            {"result": "not_allowed", "why": "Pay data is for Rewards, the CPO and the Group CEO."},
            ["Your access"],
        )
    upload = pay_data.benchmark_in_force(ctx.policy.session)
    if upload is None:
        return Outcome({"result": "no_benchmark_in_force"}, ["Pay data"], Ui("open", "/pay-data"))
    said = str(args.get("job", "") or "").strip().casefold()
    rows = [
        r
        for r in pay_data.rates(ctx.policy.session, upload)
        if not said or said in r.job_code.casefold() or said in r.job_title.casefold()
    ]

    def money(value: int | None, currency: str) -> str | None:
        return None if value is None else _money_text(value, currency)

    return Outcome(
        {
            "version": upload.version_no,
            "survey": upload.survey_name,
            "survey_date": _day(upload.survey_date),
            "annual_base_salary": [
                {
                    "job": f"{r.job_code} {r.job_title}",
                    "grade": r.job_grade,
                    "p25": money(r.p25, r.currency),
                    "p50": money(r.p50, r.currency),
                    "p75": money(r.p75, r.currency),
                    "range_mid": money(r.range_mid, r.currency),
                }
                for r in rows[:RATES_MAX]
            ],
            "rows": len(rows),
        },
        ["Pay data: the benchmark in force"],
        Ui("open", f"/pay-data/benchmarks/{upload.id}"),
    )


def commission_list(ctx: Context, _: dict[str, Any]) -> Outcome:
    """Who is on this quarter's sales-commission list in force, with their
    plan, as Pay data shows it (A-188 replaces A-173's "never a name")."""
    from app.paydata import service as pay_data
    from app.platform.access_policy import KIND_COMMISSION_POPULATION

    if not pay_data.may(ctx.policy, ctx.actor, Action.READ, KIND_COMMISSION_POPULATION):
        return Outcome(
            {"result": "not_allowed", "why": "Pay data is for Rewards, the CPO and the Group CEO."},
            ["Your access"],
        )
    session = ctx.policy.session
    year, quarter = pay_data.status(session, datetime.now(PAKISTAN).date()).commission_quarter
    upload = pay_data.commission_in_force(session, year, quarter)
    if upload is None:
        return Outcome(
            {"result": "no_list_in_force", "quarter": f"Q{quarter} {year}"},
            ["Pay data"],
            Ui("open", "/pay-data"),
        )
    members = pay_data.members(session, upload)
    return Outcome(
        {
            "quarter": f"Q{quarter} {year}",
            "people": len(members),
            "listed": [
                {"name": _name(m.person_ref), "plan": m.plan_name} for m in members[:PAY_ROWS_MAX]
            ],
        },
        ["Pay data: the commission list in force"],
        Ui("open", f"/pay-data/commission/{upload.id}"),
    )


# ---- plan R3-2A and A-200: ratings, read as the Ratings screen shows them ----------------

RATING_ROWS_MAX = 60  # people in one answer; more are counted, not listed
VERSIONS_SAID = 5  # the newest changes of one rating
MY_STAGE_WORDS = {
    "not_rated": "You are not rated this year.",
    "in_progress": "Your rating is in progress; it shows on the CPO's release date.",
    "released": "Your rating is released.",
    "acknowledged": "You have acknowledged your rating.",
}
_RATINGS_YEAR = {
    "plan_year": {
        "type": "integer",
        "description": "A plan year, only when they ask about another year's ratings.",
    }
}


def _ratings_year(ctx: Context, args: dict[str, Any]) -> tuple[int, Outcome | None]:
    """The year asked for, else the one the Ratings screen opens on."""
    from app.ratings import cycle

    session = ctx.policy.session
    said = args.get("plan_year")
    year = int(said) if str(said or "").isdigit() else cycle.default_year(session)
    if plan_years.find(session, year) is None:
        return year, Outcome({"result": "year_not_set_up", "plan_year": year}, ["Ratings"])
    return year, None


def _version_said(v: Any) -> dict[str, Any]:
    return {
        "rating": v.code,
        "step": v.step_words,
        "reason": v.reason,
        "by": v.changed_by.display_name,
        "on": _day(v.changed_at),
    }


def _assessment_said(found: Any) -> list[dict[str, str]] | None:
    if found is None:
        return None
    return [
        {"criterion": a.criterion_name, "level": a.level_name, "comment": a.comment}
        for a in found.answers
    ]


def _dispute_said(found: Any) -> dict[str, Any] | None:
    if found is None:
        return None
    from app.ratings import disputes

    data: dict[str, Any] = {"status": found.status_words, "raised_on": _day(found.raised_at)}
    if found.is_open:
        data["outcome_due_by"] = _day(found.outcome_by)
    if found.decided_by_group_ceo:
        data["decided_by"] = "the Group CEO"
    elif found.panel_hrbp and found.panel_leader:
        data["panel"] = [found.panel_hrbp.display_name, found.panel_leader.display_name]
    if found.statement_by:
        data["manager_statement_given"] = True
    if found.outcome:
        # A-197: an HRBP's decision on a case from before the panel.
        data["hrbp_decision"] = disputes.OUTCOME_WORDS[found.outcome]
    if found.final_outcome:
        data["outcome"] = disputes.OUTCOME_WORDS[found.final_outcome]
    return data


def _pct_said(value: Decimal | None) -> str | None:
    return None if value is None else f"{plain(value)}%"


def my_rating(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The speaker's own rating as their Ratings screen shows it (A-196,
    A-200): before the release only that it is in progress."""
    from app.ratings import routes as rating_routes

    year, problem = _ratings_year(ctx, args)
    if problem:
        return problem
    out = rating_routes.mine_out(ctx.policy, ctx.actor, year)
    data: dict[str, Any] = {"plan_year": year, "stage": MY_STAGE_WORDS[out.stage]}
    mine = out.self_assessment
    data["self_assessment"] = f"saved on {_day(mine.saved_at)}" if mine else "not saved yet"
    if out.code:
        data["rating"] = out.code
        data["what_score"] = _pct_said(out.what_score)
        data["changes"] = [_version_said(v) for v in out.versions[:VERSIONS_SAID]]
        data["manager_assessment"] = _assessment_said(out.manager_assessment)
        data["hand_over_notes"] = [h.note for h in out.handovers if h.note]
    if out.acknowledgement:
        data["acknowledged_on"] = _day(out.acknowledgement.acknowledged_at)
    if out.dispute:
        data["dispute"] = _dispute_said(out.dispute)
    elif "dispute" in out.allowed_actions and out.dispute_by:
        data["may_dispute_until"] = _day(out.dispute_by)
    data["on_screen_only"] = "The self-assessment, acknowledging and disputing are on screen."
    return Outcome(data, ["Your rating"], Ui("open", f"/ratings?year={year}"))


def ratings(ctx: Context, args: dict[str, Any]) -> Outcome:
    """Other people's ratings as the Ratings screen shows them to the speaker
    (section 12; A-200): one person's in full, or everyone they may see.
    Every look is logged, as on screen."""
    from app.ratings import cycle, reading
    from app.ratings import routes as rating_routes

    year, problem = _ratings_year(ctx, args)
    if problem:
        return problem
    page = VOICE_PAGE.format("ratings")
    said = str(args.get("person", "") or "").strip()
    me = ctx.actor.person_ref
    if said.casefold() in _ME or said.casefold() == _name(me).casefold():
        return my_rating(ctx, args)
    if said:
        ref, candidates = resolve_person(ctx, said)
        if ref is None:
            return _person_unknown(ctx, said, candidates)
        if not reading.decision(ctx.policy, ctx.actor, ref, year).allowed:
            return Outcome(
                {"result": "not_allowed", "why": "Their rating is not yours to see."},
                ["Your access"],
            )
        try:
            state, allowed = reading.one(ctx.policy, ctx.actor, ref, year, page)
        except ProblemError:
            return Outcome({"result": "no_rating", "person": _name(ref)}, ["Ratings"])
        out = rating_routes.detail_out(ctx.policy, ctx.actor, year, state, allowed.reason)
        data = {
            "plan_year": year,
            "person": out.person.display_name,
            "unit": out.unit_name,
            "stage": out.stage_words,
            "where_it_sits": out.sits_words,
            "head_of_department": out.department_head.display_name if out.department_head else None,
            "rating": out.code,
            "what_score": _pct_said(out.what.score),
            "changes": [_version_said(v) for v in out.versions[:VERSIONS_SAID]],
            "seen_as": out.seen_as,
            "self_assessment": _assessment_said(out.self_assessment),
            "manager_assessment": _assessment_said(out.manager_assessment),
            "hand_over_notes": [h.note for h in out.handovers if h.note],
            "long_leave": [
                {"kind": row.kind_words, "from": _day(row.starts_on), "to": _day(row.ends_on)}
                for row in out.leave
                if not row.withdrawn
            ],
        }
        if out.acknowledgement:
            data["acknowledged"] = {
                "on": _day(out.acknowledgement.acknowledged_at),
                "response": out.acknowledgement.response,
            }
        if out.dispute:
            data["dispute"] = _dispute_said(out.dispute)
        if out.back_with_manager:
            data["sent_back_to_the_manager"] = {
                "by": out.back_with_manager.sent_by.display_name,
                "on": _day(out.back_with_manager.sent_at),
                "comment": out.back_with_manager.comment,
            }
        if out.consultation:
            c = out.consultation
            data["manager_consulted"] = {
                "manager": c.manager.display_name,
                "about_the_change_to": c.code,
                "answer": {"agree": "agrees", "disagree": "does not agree"}.get(
                    c.answer or "", "not answered yet"
                ),
                "comment": c.comment,
            }
        if out.adjustments:
            data["cpo_proposed_changes"] = [
                {
                    "to": a.code,
                    "from": a.from_code,
                    "reason": a.reason_code_words,
                    "status": a.status_words,
                    "on": _day(a.proposed_at),
                }
                for a in out.adjustments[:VERSIONS_SAID]
            ]
        data["on_screen_only"] = (
            "Every change to a rating, sending one back, answering a consultation or a "
            "proposed change is made on screen, in Ratings."
        )
        target = f"/ratings?tab=people&year={year}&person={ref}"
        return Outcome(data, ["Ratings"], Ui("open", target))
    rows = reading.people(ctx.policy, ctx.actor, year, page)
    if not rows:
        return Outcome(
            {"result": "no_ratings_visible", "why": "No one else's rating is yours to see."},
            ["Ratings"],
        )
    session = ctx.policy.session
    released = cycle.released(session, year)
    locked = cycle.is_locked(session, year)

    def listed_one(r: Any) -> dict[str, Any]:
        # As the People list shows them (A-317): a line reader before the lock
        # hears the proposal and the HOD's changes, the stage only as in calibration.
        line_only = r.rule == "rating_line" and not locked
        _versions, code = rating_routes.shown(session, r.state, r.rule, year)
        return {
            "name": _name(r.state.person_ref),
            "stage": rating_routes.stage_shown(r.state.stage(released), line_only)[1],
            "rating": code,
        }

    listed = [
        listed_one(r) for r in sorted(rows, key=lambda r: _name(r.state.person_ref).casefold())
    ]
    data = {"plan_year": year, "people": len(rows), "listed": listed[:RATING_ROWS_MAX]}
    if len(rows) > RATING_ROWS_MAX:
        data["more_on_screen"] = len(rows) - RATING_ROWS_MAX
    return Outcome(data, ["Ratings"], Ui("open", f"/ratings?tab=people&year={year}"))


# ---- plan R3-3A (A-212): the bonus, as the Bonus tab shows it ----------------------------

BONUS_STATUS_WORDS = {
    "eligible": "in the bonus, not calculated yet",
    "not_eligible": "not in the bonus",
    "waiting": "waiting for the HRBP's mark",
    "calculated": "calculated",
    "stopped": "not calculated",
}


def _bonus_year(ctx: Context, args: dict[str, Any]) -> tuple[int, Outcome | None]:
    """The year asked for, else the newest plan year."""
    session = ctx.policy.session
    said = args.get("plan_year")
    years = plan_years.all_years(session)
    if str(said or "").isdigit():
        year = int(said)
    elif years:
        year = years[0].year
    else:
        return 0, Outcome({"result": "no_plan_year"}, ["Bonus"])
    if plan_years.find(session, year) is None:
        return year, Outcome({"result": "year_not_set_up", "plan_year": year}, ["Bonus"])
    return year, None


def _bonus_amount(salaries: Decimal | None, minor: int | None, currency: str | None) -> Any:
    if minor is None or currency is None:
        return None
    return {"salaries": f"{plain(salaries)}", "payout": _money_text(minor, currency)}


def _run_said(mode: str, number: int) -> str:
    kind = {"final": "final", "restatement": "restatement"}.get(mode, "what-if")
    return f"{kind} run {number}"


def _difference_said(minor: int | None, currency: str | None) -> str | None:
    if minor is None or currency is None:
        return None
    if minor == 0:
        return "no change"
    return f"{_money_text(abs(minor), currency)} {'more' if minor > 0 else 'less'}"


def _bonus_approval(ctx: Context, year: int) -> dict[str, Any] | None:
    """Where the year's bonus stands with the People Committee, as the Bonus
    tab shows it (plan R3-3C, A-247): runs and decisions, never a name but
    the decider's."""
    from app.bonus import approval

    session = ctx.policy.session
    if not approval.may_read(ctx.policy, ctx.actor):
        return None
    in_force = approval.in_force(session, year)
    waiting = approval.awaiting(session, year)
    found: dict[str, Any] = {}
    if in_force is not None:
        decided = approval.decision_of(session, in_force)
        found["in_force"] = {
            "run": _run_said(in_force.mode, in_force.run_no),
            "approved_by": _name(decided.decided_by) if decided else None,
            "approved_on": _day(decided.decided_at) if decided else None,
        }
    if waiting is not None:
        found["waiting_for_the_people_committee"] = _run_said(waiting.mode, waiting.run_no)
        if waiting.mode == "restatement":
            found["restatement_differences"] = [
                {
                    "currency": t.currency,
                    "people_up": t.up,
                    "people_down": t.down,
                    "net": _difference_said(t.difference_minor, t.currency),
                }
                for t in approval.totals(session, waiting)
            ]
    if not found:
        found["status"] = "no final run has been put to the People Committee yet"
    return found


def _own_letter(ctx: Context, year: int) -> dict[str, Any]:
    """The speaker's own bonus letter, as the Bonus tab shows it (A-248): only
    once released and nothing keeps it back, without saying why not."""
    from app.bonus import letters

    letter = letters.shown_to_them(ctx.policy.session, year, ctx.actor.person_ref)
    if letter is None:
        return {"status": "no bonus letter of yours shows yet"}
    result = letter.result
    found: dict[str, Any] = {
        "kind": "a restatement of your bonus" if letter.restated else "your bonus letter",
        "from": _run_said(letter.run.mode, letter.run.run_no),
        "approved_on": _day(letter.approval.decided_at),
        "bonus": _bonus_amount(result.salaries, result.payout_minor, result.currency),
        "acknowledged": letter.acknowledgement is not None,
    }
    if letter.restated:
        found["before"] = (
            None
            if result.previous_minor is None or result.currency is None
            else _money_text(result.previous_minor, result.currency)
        )
        found["difference"] = _difference_said(result.difference_minor, result.currency)
    return found


def bonus(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The bonus as the Bonus tab shows it to the speaker (section 12; A-212):
    one person's (name them) with each segment's days and tier and the
    calculation's parts, or everyone they may see. What-if runs only for
    Rewards, the CPO and the Group CEO; every look at someone else's is
    logged, as on screen (A-180)."""
    from app.bonus import reading
    from app.bonus import routes as bonus_routes
    from app.pay import records

    year, problem = _bonus_year(ctx, args)
    if problem:
        return problem
    page = VOICE_PAGE.format("bonus")
    said = str(args.get("person", "") or "").strip()
    me = ctx.actor.person_ref
    ref: str | None = None
    if said.casefold() in _ME or said.casefold() == _name(me).casefold():
        ref = me  # the search for others leaves the speaker out
    elif said:
        ref, candidates = resolve_person(ctx, said)
        if ref is None:
            return _person_unknown(ctx, said, candidates)
    on_screen = (
        "Snapshots, runs, restatements, the HRBP's exceptions and leaver marks, Rewards' "
        "targets, the People Committee's approval, the CPO's decisions on overpaid amounts "
        "and acknowledging a letter are on screen, in Pay, Bonus."
    )
    stands = _bonus_approval(ctx, year)
    if ref is not None:
        allowed = records.decision(ctx.policy, ctx.actor, ref, year)
        if not allowed.allowed:
            return Outcome(
                {
                    "result": "not_allowed",
                    "why": WHY_NOT_PAY.get(allowed.reason, "Their bonus is not yours to see."),
                },
                ["Your access"],
            )
        view = reading.view(ctx.policy, ctx.actor, year, page=page, only={ref})
        if not view.rows:
            return Outcome(
                {"result": "no_bonus_yet", "plan_year": year, "person": _name(ref)}, ["Bonus"]
            )
        out = bonus_routes.person_out(ctx.policy, ctx.actor, view, view.rows[0])
        data: dict[str, Any] = {"plan_year": year, "person": out.person.display_name}
        if out.eligibility:
            data["eligibility"] = {
                "status": BONUS_STATUS_WORDS[out.eligibility.status],
                "reasons": [r.words for r in out.eligibility.reasons],
                "segments": [
                    {
                        "from": _day(s.starts_on),
                        "to": _day(s.ends_on),
                        "days": s.days,
                        "unit": s.unit_name,
                        "tier": s.tier_code,
                    }
                    for s in out.eligibility.segments
                ],
            }
        if out.result:
            res = out.result
            data["run"] = _run_said(res.mode, res.run_no)
            data["status"] = BONUS_STATUS_WORDS[res.status]
            data["reasons"] = [r.words for r in res.reasons]
            data["rating"] = res.rating
            data["bonus"] = _bonus_amount(res.salaries, res.payout_minor, res.currency)
            if res.difference_minor is not None:
                data["difference_from_the_run_restated"] = _difference_said(
                    res.difference_minor, res.currency
                )
            data["segments_worked_out"] = [
                {
                    "tier": s.tier_code,
                    "days": s.days,
                    "target_salaries": None
                    if s.target_salaries is None
                    else f"{s.target_salaries}",
                    "achievement": _pct_said(s.achievement),
                    "parts": [
                        {"part": p.component, "weight": f"{p.weight}%", "score": f"{p.score}%"}
                        for p in s.parts
                    ],
                    "salaries": f"{s.salaries}",
                }
                for s in res.steps
            ]
        if out.blocks:
            data["not_releasable"] = [b.words for b in out.blocks]
        if ref == me:
            data["letter"] = _own_letter(ctx, year)
        if stands is not None:
            data["approval"] = stands
        data["seen_as"] = out.seen_as
        data["on_screen_only"] = on_screen
        target = f"/pay?tab=bonus&year={year}&person={ref}"
        return Outcome(data, ["Bonus"], Ui("open", target))
    view = reading.view(ctx.policy, ctx.actor, year, page=page)
    if not view.rows:
        mine = records.decision(ctx.policy, ctx.actor, me, year)
        return Outcome(
            {
                "result": "no_bonus_visible",
                "plan_year": year,
                "why": WHY_NOT_PAY.get(mine.reason, "No one's bonus is yours to see yet."),
            },
            ["Bonus"],
        )
    listed = []
    for row in view.rows:
        shown = bonus_routes.row_out(ctx.policy, row)
        item = {
            "name": shown.person.display_name,
            "status": BONUS_STATUS_WORDS[shown.status],
            "bonus": _bonus_amount(shown.salaries, shown.payout_minor, shown.currency),
        }
        if shown.difference_minor is not None:
            item["difference"] = _difference_said(shown.difference_minor, shown.currency)
        listed.append(item)
    listed.sort(key=lambda r: r["name"].casefold())
    data = {
        "plan_year": year,
        "run": _run_said(view.shown.mode, view.shown.run_no)
        if view.shown
        else "no run yet: eligibility only",
        "people": len(listed),
        "listed": listed[:PAY_ROWS_MAX],
        "on_screen_only": on_screen,
    }
    if stands is not None:
        data["approval"] = stands
    if len(listed) > PAY_ROWS_MAX:
        data["more_on_screen"] = len(listed) - PAY_ROWS_MAX
    return Outcome(data, ["Bonus"], Ui("open", f"/pay?tab=bonus&year={year}"))


def bonus_pool(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The bonus pool as the Pool section shows it to the speaker (plan R3-3B;
    A-228 to A-231): per currency the pool at target, the JazzWorld score, the
    funded pool, what was used, what remains and what the CPO decided about it.
    Only who reads the pool's totals (section 12), and only the final run for
    Finance and the People Committee. The projection and the quarterly accrual
    are forecasts, so they stay on screen and are never spoken (R2-3C)."""
    from app.bonus import pool as bonus_pools

    year, problem = _bonus_year(ctx, args)
    if problem:
        return problem
    if not bonus_pools.may_read(ctx.policy, ctx.actor):
        return Outcome(
            {
                "result": "not_allowed",
                "why": "The bonus pool's totals are for Rewards, Finance, the CPO, the Group "
                "CEO and the People Committee.",
            },
            ["Your access"],
        )
    view = bonus_pools.view(ctx.policy, ctx.actor, year, None)
    if view.run is None:
        return Outcome({"result": "no_pool_yet", "plan_year": year}, ["Bonus pool"])
    pools = []
    for found in view.pools:
        row = found.pool
        item: dict[str, Any] = {
            "currency": row.currency,
            "people": row.people,
            "pool_at_target": _money_text(row.pool_at_target_minor, row.currency),
            "jazzworld_score": None
            if row.jw_score_percent is None
            else f"{plain(row.jw_score_percent)}%",
            "funded": None
            if row.funded_minor is None
            else _money_text(row.funded_minor, row.currency),
            "used": _money_text(row.utilised_minor, row.currency),
        }
        left = found.remaining_minor
        if left is not None:
            item["remaining" if left >= 0 else "overspent_by"] = _money_text(
                abs(left), row.currency
            )
        if found.decision is not None:
            item["cpo_decision"] = found.decision.decision
        pools.append(item)
    data = {
        "plan_year": year,
        "run": _run_said(view.run.mode, view.run.run_no),
        "pools": pools,
        "on_screen_only": (
            "The projection, the quarterly accrual and the CPO's decision are on screen, in "
            "Pay, Bonus."
        ),
    }
    return Outcome(data, ["Bonus pool"], Ui("open", f"/pay?tab=bonus&year={year}"))


_FILE_STATES = {
    "waiting": "waiting for its check",
    "approved": "approved",
    "rejected": "rejected",
}


def payroll(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The payroll as the Pay, Payroll tab shows the speaker (plan R3-5A;
    A-270 to A-281), through the screen's own function: each file's control
    totals, its check and its reconciliation; for Rewards, the CPO and the
    Group CEO also what each element still owes, who waits and why (each look
    at someone's pay logged, as on screen) and what keeps the year open.
    Finance hears the files' control totals only. Never a line, and never
    changes anything."""
    from app.payroll import routes as payroll_routes
    from app.payroll import service as payroll_service

    year, problem = _bonus_year(ctx, args)
    if problem:
        return replace(problem, sources=["Payroll"])
    if not payroll_service.may_read_totals(ctx.policy, ctx.actor):
        return Outcome(
            {
                "result": "not_allowed",
                "plan_year": year,
                "why": "The payroll files are for Rewards, the CPO and the Group CEO, and "
                "their control totals for Finance.",
            },
            ["Payroll"],
        )
    out = payroll_routes.overview(ctx.policy, ctx.actor, year, "voice:payroll")
    words = payroll_service.ELEMENT_WORDS
    data: dict[str, Any] = {
        "plan_year": year,
        "plan_year_status": out.status,
        "files": [
            {
                "element": words[f.element],
                "currency": f.currency,
                "file": f.file_no,
                "kind": payroll_service.KIND_WORDS[f.kind],
                "people": f.headcount,
                "total": _money_text(f.total_minor, f.currency),
                "state": _FILE_STATES[f.state],
                "returns": f.returns,
                "breaks_to_explain": f.unexplained,
                "reconciled": f.reconciled,
            }
            for f in out.files
        ],
    }
    if out.closed_at is not None and out.closed_by is not None:
        data["closed"] = {"by": out.closed_by.display_name, "on": _day(out.closed_at)}
    if out.sees_lines:
        data["elements"] = [
            {
                "element": words[e.element],
                "not_ready_because": e.blocked_words,
                "owed_and_in_no_file": [
                    {
                        "currency": o.currency,
                        "people": o.people,
                        "total": _money_text(o.total_minor, o.currency),
                    }
                    for o in e.owed
                ],
                "people_waiting": [
                    {"name": w.person.display_name, "why": w.words} for w in e.waiting
                ],
            }
            for e in out.elements
        ]
        data["what_keeps_the_year_open"] = [b.message for b in out.blockers]
    data["on_screen_only"] = (
        "Making, checking and downloading a file, uploading the return, explaining a break "
        "and closing the year are on screen, in Pay, Payroll."
    )
    return Outcome(data, ["Payroll"], Ui("open", f"/pay?tab=payroll&year={year}"))


def ask_pay_explainer(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The Pay Explainer asked for the speaker (plan R3-5B; A-284 to A-287,
    A-296): their spoken question about their own released bonus and salary
    letters goes to the explainer, as the typed box does, and its checked
    answer and the facts it used come back. Kept in `pay_query` like a typed
    question, with the channel in the audit log, and counted toward the 30 a
    day. Never about anyone else."""
    from app.payexplain import service as explain_service
    from app.platform import audit

    year, problem = _bonus_year(ctx, args)
    if problem:
        return replace(problem, sources=["Pay Explainer"])
    question = str(args.get("question") or "").strip()
    token = audit.CHANNEL.set("voice")
    try:
        outcome = explain_service.ask(
            ctx.policy, ctx.actor, year=year, question=question, about=None
        )
    except ProblemError as problem_error:
        if problem_error.status == 404:
            return Outcome(
                {
                    "result": "no_letter",
                    "plan_year": year,
                    "why": "There is no released letter of yours to ask about yet.",
                },
                ["Pay Explainer"],
            )
        return Outcome(
            {"result": "not_possible", "plan_year": year, "why": problem_error.detail or ""},
            ["Pay Explainer"],
        )
    finally:
        audit.CHANNEL.reset(token)
    row = outcome.row
    data: dict[str, Any] = {
        "plan_year": year,
        "kind": {"answered": "answered", "plain": "the letter's own steps", "refused": "refused"}[
            row.kind
        ],
        "answer": row.answer,
        "facts_used": [{"what": s.label, "value": s.value} for s in outcome.sources],
    }
    return Outcome(data, ["Pay Explainer"], Ui("open", f"/pay?tab=bonus&year={year}"))


_DISPUTE_STATES = {
    "raised": "waiting for Rewards' check",
    "checked": "checked by Rewards, waiting for the HRBP's decision",
    "decided": "decided by the HRBP",
    "escalated": "taken to the CPO",
    "closed": "closed by the CPO",
}


def pay_disputes(ctx: Context, args: dict[str, Any]) -> Outcome:
    """Pay disputes as the Pay, Disputes tab shows them to the speaker (plan
    R3-5B, second half; A-282, A-283, A-288 to A-291), through the screen's
    own functions: the speaker's own disputes and what they may still
    dispute; for Rewards, the HRBP covering the person and the CPO, the
    disputes they may read. Never a figure, and never changes anything:
    raising, checking, deciding and escalating are on screen only."""
    from app.paydispute import routes as dispute_routes
    from app.paydispute import service as dispute_service

    year, problem = _bonus_year(ctx, args)
    if problem:
        return replace(problem, sources=["Pay disputes"])
    words = dispute_service.ELEMENT_WORDS
    outcomes = dispute_service.OUTCOME_WORDS

    def shape(d: Any, *, named: bool) -> dict[str, Any]:
        found: dict[str, Any] = {
            "element": words[d.element],
            "state": _DISPUTE_STATES[d.status],
            "keeps_the_line_out_of_payroll": d.is_open,
            "raised_on": _day(d.raised_at),
        }
        if named:
            found["name"] = d.person.display_name
        if d.outcome:
            found["hrbp_decision"] = outcomes[d.outcome]
        if d.final_outcome:
            found["cpo_decision"] = outcomes[d.final_outcome]
        if d.settled_at:
            found["settled_on"] = _day(d.settled_at)
        if d.escalate_by and "escalate" in d.allowed_actions:
            found["may_take_it_to_the_cpo_until"] = d.escalate_by.isoformat()
        return found

    own = dispute_routes.mine_out(ctx.policy, ctx.actor, year)
    data: dict[str, Any] = {
        "plan_year": year,
        "my_disputes": [shape(d, named=False) for d in own.disputes],
        "i_may_still_dispute": [words[e] for e in own.can_dispute],
    }
    if own.dispute_by is not None and own.can_dispute:
        data["last_day_to_dispute"] = own.dispute_by.isoformat()
    others = dispute_service.visible(ctx.policy, ctx.actor, year)
    if others:
        data["disputes_i_handle"] = [
            shape(dispute_routes.dispute_out(ctx.policy, ctx.actor, d), named=True) for d in others
        ]
    data["on_screen_only"] = (
        "Raising a dispute, Rewards' check, the HRBP's decision, taking it to the CPO and "
        "the CPO's decision are on screen, in Pay, Disputes."
    )
    return Outcome(data, ["Pay disputes"], Ui("open", f"/pay?tab=disputes&year={year}"))


def committee_packs(ctx: Context, args: dict[str, Any]) -> Outcome:
    """Where the year's committee packs stand, as the Pay, Committee packs tab
    lists them (plan R3-5C; A-302, A-305): each pack's committee, number,
    maker and date, and whether each section is final; for Rewards and the CPO
    what keeps a pack from being made. Status only: never a figure, a name a
    pack holds or what it is for, and never changes anything."""
    from app.packs import status as pack_status

    year, problem = _bonus_year(ctx, args)
    if problem:
        return replace(problem, sources=["Committee packs"])
    found = pack_status.of_year(ctx.policy, ctx.actor, year)
    if found is None:
        return Outcome(
            {
                "result": "not_allowed",
                "plan_year": year,
                "why": "Committee packs are for Rewards, the CPO and the Group CEO, and the "
                "People Committee's own packs for its members.",
            },
            ["Committee packs"],
        )
    data: dict[str, Any] = {
        "plan_year": year,
        "packs": [
            {
                "committee": p.committee,
                "pack": p.pack_no,
                "made_by": p.made_by,
                "made_on": p.made_on,
                "sections": p.sections,
            }
            for p in found.packs
        ],
    }
    if found.can_make:
        data["not_ready_because"] = found.not_ready
    data["on_screen_only"] = (
        "Making a pack, reading its figures and downloading it, with a reason, are on screen, "
        "in Pay, Committee packs."
    )
    return Outcome(data, ["Committee packs"], Ui("open", f"/pay?tab=packs&year={year}"))


def salary_review(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The merit matrix as the Salary review tab shows it to the speaker (plan
    R3-4A; A-244): the options the CPO approved for each budget and, for
    Rewards, the CPO, the Group CEO and the People Committee, the newest
    build's options with their budget, spend, people and average increase.
    Finance hears the approved totals only. Cells stay on screen, and building
    and approving are on screen only."""
    from app.platform.people_source import get_people_directory
    from app.salary_review import builds as asr
    from app.salary_review import routes as asr_routes

    session = ctx.policy.session
    year, problem = _bonus_year(ctx, args)
    if problem:
        return replace(problem, sources=["Salary review"])
    full = asr.may_read(ctx.policy, ctx.actor)
    if not full and not asr.may_read_totals(ctx.policy, ctx.actor):
        return Outcome(
            {
                "result": "not_allowed",
                "why": "The merit matrix is for Rewards, the CPO, the Group CEO and the People "
                "Committee; Finance sees the approved totals.",
            },
            ["Your access"],
        )
    directory = get_people_directory()

    def entity(ref: str) -> str:
        return directory.entity_name(ref) or ref

    data: dict[str, Any] = {
        "plan_year": year,
        "approved": [
            {
                "budget": f"{entity(a.matrix.entity_ref)}, {a.matrix.currency}",
                "option": a.matrix.option,
                "build": a.build.build_no,
                "budget_amount": _money_text(a.matrix.budget_minor, a.matrix.currency),
                "spend": _money_text(a.matrix.spend_minor, a.matrix.currency),
                "people": a.matrix.people,
                "approved_by": person_name(a.approval.approved_by).display_name,
            }
            for a in asr.approved(session, year)
        ],
    }
    newest = asr.builds_of(session, year)[:1] if full else []
    if newest:
        build = newest[0]
        options = []
        for matrix in asr.matrices_of(session, build):
            spread = asr.calculation_of(session, matrix).output["spread"]
            options.append(
                {
                    "option": matrix.option,
                    "budget": f"{entity(matrix.entity_ref)}, {matrix.currency}",
                    "budget_amount": _money_text(matrix.budget_minor, matrix.currency),
                    "spend": _money_text(matrix.spend_minor, matrix.currency),
                    "within_budget": matrix.within_tolerance,
                    "people": matrix.people,
                    "lifted_to_a_minimum": matrix.lifted_by_floor,
                    "average_increase": None
                    if spread is None
                    else f"{asr_routes.shown(spread['average'])}%",
                }
            )
        data["newest_build"] = {
            "build": build.build_no,
            "kind": "final" if build.mode == "final" else "what-if",
            "people_assessed": build.people,
            "in_the_matrix": build.in_matrix,
            "options": options,
        }
    elif full:
        data["newest_build"] = None
    data["on_screen_only"] = (
        "The cells, building the matrix and approving an option are on screen, in Pay, "
        "Salary review."
    )
    return Outcome(data, ["Salary review"], Ui("open", f"/pay?tab=salary-review&year={year}"))


def pay_review(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The pay review as the Pay review tab shows it to the speaker (plan
    R3-4B; A-254 to A-258), through the screen's own functions: their own
    sheet with each person's recommended and final increase (each look at
    someone's pay logged, as on screen), the sheets waiting for them, where
    each unit stands for Rewards, the CPO and the Group CEO, and their own
    salary letter once it shows. Every move stays on screen."""
    from app.salary_review import desk_routes

    year, problem = _bonus_year(ctx, args)
    if problem:
        return replace(problem, sources=["Pay review"])
    out = desk_routes.overview(ctx.policy, ctx.actor, year)
    sources = ["Pay review"]
    ui = Ui("open", f"/pay?tab=pay-review&year={year}")
    data: dict[str, Any] = {"plan_year": year}
    if out.my_letter is not None:
        letter = out.my_letter
        panel = letter.panel
        data["my_letter"] = {
            "monthly_base_before": _money_text(letter.monthly_base_minor, letter.currency),
            "monthly_base_after": _money_text(letter.new_monthly_base_minor, letter.currency),
            "increase": f"{letter.merit_percent}%",
            "promotion": None
            if letter.promotion_grade is None
            else {
                "to_grade": letter.promotion_grade,
                "increase": f"{letter.promotion_percent}%",
                "amount": _money_text(letter.promotion_minor, letter.currency),
            },
            "starts_on": _day(letter.effective_on),
            "how": {
                "rating": panel.rating,
                "compa_ratio": str(panel.cr),
                "matrix_cell": None if panel.cell_percent is None else f"{panel.cell_percent}%",
                "minimum": None if panel.floor_percent is None else f"{panel.floor_percent}%",
                "recommended": f"{panel.recommended_percent}%",
                "manager_changed_it": panel.changed,
                "manager_reason": panel.change_reason,
                "final": f"{panel.final_percent}%",
            },
            "acknowledged": letter.acknowledged_at is not None,
        }
        sources.append("Your salary letter")
    if out.desk is None:
        if "my_letter" not in data:
            data["result"] = "no_pay_review_yet"
            data["why"] = f"The {year} pay review desk is not open yet."
        return Outcome(data, sources, ui)
    data["window_open"] = out.window_open
    data["signed_off"] = out.signed_off
    mine = []
    for summary in out.my_sheets:
        found = desk_routes.sheet_out(ctx.policy, ctx.actor, year, summary.id, "voice:pay_review")
        mine.append(
            {
                "where": found.next_words,
                "waiting_for": [p.display_name for p in found.waiting_for],
                "sent_back_because": found.sent_back_reason,
                "people": [
                    {
                        "name": r.person.display_name,
                        "rating": r.rating,
                        "recommended": f"{r.recommended_percent}%",
                        "may_set": f"{r.low_percent}% to {r.high_percent}%",
                        "final": f"{r.final_percent}%",
                        "changed_because": r.reason,
                    }
                    for r in found.rows
                ],
                "people_not_shown_now": found.hidden,
                "over_budget": any(b.over for b in found.bars),
            }
        )
    if mine:
        data["my_sheets"] = mine
    if out.waiting_for_me:
        data["waiting_for_me"] = [
            {"manager": s.manager.display_name, "unit": s.unit_name, "people": s.people}
            for s in out.waiting_for_me
        ]
    if out.sees_all:
        data["units"] = [
            {
                "unit": u.unit_name,
                "sheets": u.sheets,
                "not_yet_approved": u.waiting,
                "ready_for_rewards": u.ready,
                "checked": u.checked,
                "over_budget": any(b.over for b in u.bars),
                "ordering_flags": len(u.flags),
            }
            for u in out.units
        ]
        data["bands_over_budget"] = [
            f"{b.entity_name}, {b.grade_band}" for b in out.bands if b.over
        ]
        data["sign_offs"] = [
            {
                "scope": "the year" if s.scope == "year" else "the ELT",
                "by": s.signed_by.display_name,
                "on": _day(s.signed_at),
            }
            for s in out.sign_offs
        ]
        if out.letter_counts is not None:
            data["letters"] = {
                "released": out.letter_counts.released,
                "shown": out.letter_counts.shown,
                "acknowledged": out.letter_counts.acknowledged,
            }
    if not mine and not out.waiting_for_me and not out.sees_all and "my_letter" not in data:
        return Outcome(
            {
                "result": "not_allowed",
                "plan_year": year,
                "why": "The pay review desk is for managers with people in it, those who approve "
                "their sheets, Rewards, the CPO and the Group CEO. Your own salary letter shows "
                "here once it is released.",
            },
            ["Your access"],
        )
    data["on_screen_only"] = (
        "Changing an increase, submitting, approving, sending back, checking, signing off, "
        "promotions and acknowledging a letter are on screen, in Pay, Pay review."
    )
    return Outcome(data, sources, ui)


MOST_BRIEFED = 6  # the sheets waiting for the speaker that are briefed in one answer


def pay_review_briefing(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The Increment Agent's briefing of the speaker's pay review sheets and of
    the sheets waiting for them, as the Pay review tab shows it (plan R3-4C,
    slice 2; A-307 to A-310), through the screen's own function: the
    briefing's sentences and the number of people flagged of each kind, each
    sheet as "yours" or by its unit. Never a name, a compa-ratio or a person's
    increase: who is flagged is on screen. Every look at someone's pay is
    logged as a voice look. The agent changes nothing."""
    from app.agents import increment_agent
    from app.agents import increment_briefing as agent
    from app.salary_review import desk_routes

    year, problem = _bonus_year(ctx, args)
    if problem:
        return replace(problem, sources=["Pay review"])
    ui = Ui("open", f"/pay?tab=pay-review&year={year}")
    out = desk_routes.overview(ctx.policy, ctx.actor, year)
    if out.desk is None:
        return Outcome(
            {
                "result": "no_pay_review_yet",
                "plan_year": year,
                "why": f"The {year} pay review desk is not open yet.",
            },
            ["Pay review"],
            ui,
        )
    wanted = [("yours", s) for s in out.my_sheets] + [
        (s.unit_name, s) for s in out.waiting_for_me[:MOST_BRIEFED]
    ]
    if not wanted:
        return Outcome(
            {
                "result": "not_allowed",
                "plan_year": year,
                "why": "A sheet's briefing is for its manager and those who approve it. You have "
                "no sheet in the pay review, and none waiting for you.",
            },
            ["Your access"],
        )
    sheets: list[dict[str, Any]] = []
    for which, summary in wanted:
        found = agent.briefing(
            ctx.policy, ctx.actor, year, summary.id, page="voice:pay_review_briefing"
        )
        if not found.enabled:
            return Outcome(
                {"result": "switched_off", "why": increment_agent.off_message()},
                ["The Increment Agent"],
                ui,
            )
        counts = {
            kind: len({f.person_ref for f in found.flags if f.kind.startswith(kind)})
            for kind in ("far_apart", "under_the_line", "gets_")
        }
        sheets.append(
            {
                "sheet": which,
                "briefing": [s.text for s in found.sentences],
                "could_not_brief": found.note,
                "people_flagged": {
                    "far_from_their_peers": counts["far_apart"],
                    "under_the_compa_ratio_line": counts["under_the_line"],
                    "in_an_odd_award": counts["gets_"],
                },
                "final": found.final,
            }
        )
    return Outcome(
        {
            "plan_year": year,
            "sheets": sheets,
            "who_is_flagged": "Who is flagged, and why, is on screen, in Pay, Pay review: the "
            "briefing's flags list them. The agent describes and never says what to set.",
        },
        ["Pay review"],
        ui,
    )


def increment_options(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The Increment Agent's comparison of the newest build's options and the
    year's pay-equity flags, as the Salary review tab shows them (plan R3-4C;
    A-264, A-265): for Rewards, the CPO, the Group CEO and the People
    Committee only, through the screen's own function; the flags as counts
    per budget and grade band, never a name, a salary or a compa-ratio. The
    agent changes nothing, and building and approving stay on screen."""
    from app.agents import increment_agent as agent

    session = ctx.policy.session
    year, problem = _bonus_year(ctx, args)
    if problem:
        return replace(problem, sources=["Salary review"])
    if not agent.may_read(ctx.policy, ctx.actor):
        return Outcome(
            {
                "result": "not_allowed",
                "why": "The Increment Agent's comparison is for Rewards, the CPO, the Group CEO "
                "and the People Committee.",
            },
            ["Your access"],
        )
    ui = Ui("open", f"/pay?tab=salary-review&year={year}")
    newest = agent.newest_build(session, year)
    if newest is None:
        return Outcome(
            {"result": "no_build", "plan_year": year, "why": "No merit matrix is built yet."},
            ["Salary review"],
            ui,
        )
    found = agent.explain(ctx.policy, ctx.actor, year, newest.id)
    if not found.enabled:
        return Outcome(
            {"result": "switched_off", "why": agent.off_message()}, ["The Increment Agent"], ui
        )
    flags = found.flags
    rules_found = flags.rules if flags else None
    data: dict[str, Any] = {
        "plan_year": year,
        "build": newest.build_no,
        "kind": "final" if newest.mode == "final" else "what-if",
        "budgets": [
            {
                "budget": agent.budget_name(b.entity_ref, b.currency),
                "comparison": [s.text for s in b.sentences],
                "could_not_compare": b.note,
                "pay_equity_flags": [
                    {
                        "grade_band": f.grade_band,
                        "groups_far_apart": f.cr_gap_groups,
                        "people_in_them": f.cr_gap_people,
                        "people_under_the_line": f.low_cr_people,
                    }
                    for f in b.flags
                ],
            }
            for b in found.budgets
        ],
        "flag_rules": None
        if rules_found is None
        else {
            "far_apart": "the same job, grade and rating with compa-ratios more than "
            f"{plain(rules_found.cr_gap_points)} points apart",
            "under_the_line": f"rated {' or '.join(rules_found.low_cr_ratings)} with a "
            f"compa-ratio under {plain(rules_found.low_cr_line)}",
        },
        "flags_final": None if flags is None or flags.basis is None else flags.basis == "locked",
        "no_flags_because": flags.note if flags else None,
        "on_screen_only": "The cells, building the matrix and approving an option are on "
        "screen, in Pay, Salary review. The agent never chooses an option: the CPO does.",
    }
    return Outcome(data, ["Salary review", "The Increment Agent"], ui)


_TIME_BOX_STATES = {
    "on_time": "within its time-box",
    "overdue": "past its time-box",
    "escalated": "two working days or more past its time-box; the next level and the CPO were told",
}


def rating_cycle(ctx: Context, args: dict[str, Any]) -> Outcome:
    """Where the year's ratings stand, as the Cycle tab shows it: each unit's
    progress, the counts by rating (never a name), the marks and the lock."""
    from app.ratings import cycle
    from app.ratings import routes as rating_routes

    year, problem = _ratings_year(ctx, args)
    if problem:
        return problem
    out = rating_routes.cycle_out(ctx.policy, ctx.actor, year)
    waits = rating_routes.waiting_out(ctx.policy, ctx.actor, year)
    waiting_for_you = {
        "consultations_to_answer": waits.consultations,
        "cpo_proposals_to_answer": waits.adjustments_to_answer,
        "cpo_proposals_to_rule_on": waits.adjustments_to_rule,
        "ratings_sent_back_to_you": waits.sent_back,
        # Plan R3-2D slice 2: what keeps a stage from closing, counts only.
        "changes_to_acknowledge": waits.acknowledgements,
        "hrbp_concerns_to_close": waits.concerns_to_close,
        "flags_to_close": waits.flags_to_close,
        # Slice 3 (A-321): disputes, counts only.
        "dispute_panels_to_appoint": waits.panels_to_appoint,
        "dispute_statements_to_give": waits.statements_to_give,
        "dispute_outcomes_to_record": waits.outcomes_to_record,
    }
    anything_waits = any(waiting_for_you.values())
    if (
        not out.units
        and not out.totals
        and not out.departments
        and not anything_waits
        and not out.time_boxes
    ):
        return Outcome(
            {
                "result": "not_allowed",
                "why": "The cycle's progress is for heads of department, unit CXOs, HRBPs, "
                "Rewards, the CPO, the Group CEO and the People Committee.",
            },
            ["Your access"],
        )
    session = ctx.policy.session
    data: dict[str, Any] = {
        "plan_year": year,
        "rating_window_open": cycle.window_open(session),
        "waiting_for_you": waiting_for_you,
        "your_department": [
            {
                "head": d.head.display_name,
                "rated": d.rated,
                "with_the_manager": d.waiting,
                "waiting_for_your_approval": d.at_department,
                "approved": d.approved,
                "consultations_not_answered": d.consultations_waiting,
                "last_approved": _day(d.last_marked_at) if d.last_marked_at else None,
                "you_may_approve_now": d.can_mark,
            }
            for d in out.departments
        ],
        "units": [
            {
                "unit": u.unit_name,
                "rated": u.rated,
                "with_the_manager_or_the_hod": u.waiting,
                "at_the_unit_stage": u.proposed,
                "unit_calibrated_or_later": u.calibrated,
                "last_marked": _day(u.last_marked_at) if u.last_marked_at else None,
            }
            for u in out.units
        ],
        "counts_by_rating": [
            {"unit": t.unit_name, "EE": t.ee, "ME": t.me, "NI": t.ni, "U": t.u, "none_yet": t.none}
            for t in out.totals
        ],
        "leadership_table": {
            "not_there_yet": out.elt_waiting,
            "cpo_proposals_waiting": out.adjustments_waiting,
            "signed_off_by_the_group_ceo_on": _day(out.elt_marks[0].marked_at)
            if out.elt_marks
            else None,
        },
        "locked_on": _day(out.locked.marked_at) if out.locked else None,
        # Slice 3 (A-319): each stage's time-box the speaker owns or answers for.
        "time_boxes": [
            {
                "stage": b.stage_words,
                "for": b.scope_words,
                "working_days": b.working_days,
                "due_by": _day(b.due_on),
                "state": _TIME_BOX_STATES[b.state],
                "still_waiting": b.waiting,
            }
            for b in out.time_boxes
        ],
        "on_screen_only": "Approving a department or a unit, sending a rating back, answering "
        "a consultation or a proposed change, acknowledging a change, recording or closing a "
        "concern, closing a flag, the Group CEO's sign-off, the lock, appointing a dispute "
        "panel, the manager's statement and a dispute's outcome are on screen.",
    }
    if not out.units and not out.totals:
        data.pop("units")
        data.pop("counts_by_rating")
        data.pop("leadership_table")
    curve = _against_the_curve(ctx, year)
    if curve is not None:
        data["against_the_curve"] = curve
        data["on_screen_only"] = (
            "Changing ratings in the calibration room, approving a department or a unit, "
            "sending a rating back, answering a consultation or a proposed change, the Group "
            "CEO's sign-off and the lock are on screen."
        )
        return Outcome(
            data,
            ["Ratings cycle", "Calibration room"],
            Ui("open", f"/ratings?tab=calibration&year={year}"),
        )
    return Outcome(data, ["Ratings cycle"], Ui("open", f"/ratings?tab=cycle&year={year}"))


def rating_flags(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The Calibration Agent's flags for one person, as the evidence pack
    shows them to whoever has a step in their rating (plan R3-2C; A-250,
    A-251): each flag with its sources, the counts of confirmed feedback and
    check-ins, the what score and the past years. Never the person's own; the
    feedback words stay with feedback_words, the agent's questions on screen.
    The look is logged as a look at the rating."""
    from app.agents import calibration_evidence as evidence
    from app.agents import calibration_routes as evidence_routes
    from app.ratings import guardrails

    year, problem = _ratings_year(ctx, args)
    if problem:
        return problem
    said = str(args.get("person", "") or "").strip()
    if not said or said.casefold() in _ME:
        return Outcome(
            {
                "result": "not_allowed",
                "why": "The evidence pack is for whoever has a step in someone's rating, never "
                "their own. Name the person.",
            },
            ["Your access"],
        )
    ref, candidates = resolve_person(ctx, said)
    if ref is None:
        return _person_unknown(ctx, said, candidates)
    if not evidence.may_see(ctx.policy, ctx.actor, ref, year):
        return Outcome(
            {
                "result": "not_allowed",
                "why": "Their evidence pack is for whoever has a step in their rating.",
            },
            ["Your access"],
        )
    try:
        found = evidence.pack(
            ctx.policy, ctx.actor, year, ref, VOICE_PAGE.format("rating_flags"), prompts=False
        )
    except ProblemError:
        return Outcome({"result": "no_rating", "person": _name(ref)}, ["Ratings"])
    if not found.enabled:
        return Outcome(
            {"result": "switched_off", "why": evidence.off_message()}, ["The Calibration Agent"]
        )
    score = found.what_score
    data: dict[str, Any] = {
        "plan_year": year,
        "person": _name(ref),
        "rating_as_it_stands": found.rating,
        "what_score": None if score is None else str(evidence.calibration.shown(score)),
        "confirmed_feedback_this_year": found.feedback_count,
        "confirmed_check_ins_this_year": found.check_in_count,
        "past_years": [
            {
                "plan_year": p.year,
                "rating": p.code,
                "source": evidence_routes.SOURCE_WORDS[p.source],
            }
            for p in found.history
        ],
        "flag_rules_set": found.rules_version is not None,
        "flags": [
            {
                "flag": evidence_routes.FLAG_WORDS[f.kind],
                "what": f.words,
                "sources": list(f.sources),
            }
            for f in found.flags
        ],
        # Plan R3-2D slice 2: each flag kept as a record, closed by a named person.
        "closed_flags": [
            {
                "flag": evidence_routes.FLAG_WORDS[r.kind],
                "what": r.words,
                "closed_as": guardrails.FLAG_STATUS_WORDS[r.status],
                "closed_by": _name(r.closed_by) if r.closed_by else None,
                "note": r.note,
            }
            for r in reversed(found.flag_records)
            if r.status in guardrails.FLAG_OUTCOMES
        ],
        "you_close_its_flags": found.may_close_flags,
        "on_screen_only": "The feedback words, the check-in summaries and the Calibration "
        "Agent's questions are in the evidence pack on screen; closing a flag and every change "
        "to a rating stay on screen.",
    }
    return Outcome(
        data,
        ["Evidence pack"],
        Ui("open", f"/ratings?tab=people&year={year}&person={ref}"),
    )


def _against_the_curve(ctx: Context, year: int) -> dict[str, Any] | None:
    """For whoever calibrates (plan R3-2B): each group they calibrate against
    the agreed curve, as the calibration room shows it. Counts, never names."""
    from app.ratings import calibration
    from app.ratings import calibration_routes as room

    session = ctx.policy.session
    found = calibration.curve(session, year)
    groups = calibration.groups(ctx.policy, ctx.actor, year) if found else []
    if not groups or found is None:
        return None
    plain = calibration.rules_plain
    out = []
    for group in groups:
        shape = calibration.distribution(
            calibration.counts_of(calibration.group_states(ctx.policy, year, group.unit_ref)), found
        )
        out.append(
            {
                "group": room.group_out(group).name,
                "rated": shape.rated,
                "with_a_rating": shape.with_rating,
                "measured_against_the_curve": shape.applies,
                "on_the_curve": shape.within if shape.applies else None,
                "ratings": [
                    {
                        "rating": s.code,
                        "people": s.count,
                        "percent": str(calibration.shown(s.percent))
                        if s.percent is not None
                        else None,
                        "curve_percent": plain(s.target) if s.target is not None else None,
                        "points_from_the_curve": str(calibration.shown(s.difference))
                        if s.difference is not None
                        else None,
                        "position": room.FLAG_WORDS.get(s.flag) if s.flag else None,
                    }
                    for s in shape.shares
                ],
            }
        )
    return {
        "curve_set": found.targets is not None,
        "curve_only_advises": True,
        "allowed_points_either_side": plain(found.tolerance),
        "smallest_group_measured": found.min_people,
        "groups": out,
    }


# ---- the ENABLE history (A-220, A-221): as the Past years panel shows it ------------------

HISTORY_GOALS_SAID = 12  # goals, or one review's goals, of one year
GOAL_STATUS_WORDS = {
    "approved": "approved",
    "submitted": "submitted, not approved",
    "saved": "saved as a draft",
    "rejected": "rejected",
}
REVIEW_STATUS_WORDS = {
    "closed": "closed",
    "submitted_by_employee": "submitted by the employee, the manager's part not done",
    "saved_by_employee": "saved by the employee, not submitted",
}
HALF_WORDS = {"H1": "mid-year (H1)", "H2": "year-end (H2)"}


def _weight_said(value: Decimal | None) -> str | None:
    return None if value is None else f"{plain(value)}%"


def past_years(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The ENABLE history (2024 to 2026, before this system) as the Past
    years panel shows it to the speaker (A-220, A-221): goals and team goals
    as goals; reviews and final ratings as ratings. The words people wrote
    only when asked for them. Every look at someone else's is logged, as on
    screen. Nothing in it is ever changed."""
    from app.history import reading
    from app.history import routes as history_routes

    said = str(args.get("person", "") or "").strip()
    me = ctx.actor.person_ref
    ref: str | None = me
    if said and said.casefold() not in _ME and said.casefold() != _name(me).casefold():
        ref, candidates = resolve_person(ctx, said)
        if ref is None:
            return _person_unknown(ctx, said, candidates)
    try:
        found = reading.view(ctx.policy, ctx.actor, ref, VOICE_PAGE.format("past_years"))
    except ProblemError:
        return Outcome(
            {"result": "not_allowed", "why": "Their past years are not yours to see."},
            ["Your access"],
        )
    out = history_routes.person_out(found)
    said_year = str(args.get("plan_year", "") or "")
    asked = int(said_year) if said_year.isdigit() else None
    years = [y for y in out.years if not asked or y.plan_year == asked]
    words = args.get("words") == "yes"
    listed = []
    for y in years:
        year: dict[str, Any] = {
            "plan_year": y.plan_year,
            "job_then": ", ".join(x for x in (y.designation, y.grade, y.department) if x) or None,
            "manager_then": y.manager.display_name if y.manager else None,
        }
        if y.goals is not None:
            year["goals"] = [
                {
                    "goal": g.title,
                    "weight": _weight_said(g.weight),
                    "status": GOAL_STATUS_WORDS.get(g.status or "", g.status),
                    **({"description": g.description} if words and g.description else {}),
                }
                for g in y.goals[:HISTORY_GOALS_SAID]
            ]
            if len(y.goals) > HISTORY_GOALS_SAID:
                year["more_goals_on_screen"] = len(y.goals) - HISTORY_GOALS_SAID
            year["team_goals_received"] = [
                {
                    "goal": link.title,
                    "from": link.leader.display_name,
                    "weight": _weight_said(link.member_weight),
                }
                for link in (y.links_received or [])
            ]
        if y.reviews is not None:
            reviews = []
            for r in y.reviews:
                review: dict[str, Any] = {
                    "review": HALF_WORDS[r.half],
                    "status": REVIEW_STATUS_WORDS.get(r.status or "", "not started"),
                    "manager": r.manager.display_name if r.manager else None,
                    "values": r.manager_values_label,
                    "goals": [
                        {
                            "goal": g.title,
                            "manager_level": g.manager_level_label,
                            **(
                                {
                                    "employee_said": g.employee_feedback,
                                    "manager_said": g.manager_feedback,
                                }
                                if words
                                else {}
                            ),
                        }
                        for g in r.goals[:HISTORY_GOALS_SAID]
                    ],
                    "competencies": [
                        {
                            "competency": c.competency,
                            "self": c.employee_score,
                            "manager": c.manager_score,
                        }
                        for c in r.competencies
                    ],
                }
                if words:
                    review["employee_on_values"] = r.employee_values_feedback
                    review["manager_on_values"] = r.manager_values_feedback
                reviews.append(review)
            year["reviews"] = reviews
            # ENABLE's own words beside the code, never expanded here (I-9).
            year["final_rating"] = (
                {"rating": y.rating.code, "enable_words": y.rating.label} if y.rating else None
            )
        listed.append(year)
    if not listed:
        data: dict[str, Any] = {
            "person": out.person.display_name,
            "result": "no_history",
            "why": "Nothing from ENABLE is loaded for them" + (f" for {asked}." if asked else "."),
        }
    else:
        data = {"person": out.person.display_name, "from": "ENABLE", "years": listed}
        if not words:
            data["words_on_request"] = "What people wrote is read only when asked for."
    data["never_changed"] = "The ENABLE history is read only."
    if ref == me:
        target = "/"
    elif found.sees_goals:
        target = f"/?owner={ref}"
    else:
        target = f"/ratings?tab=people&person={ref}"
    return Outcome(data, ["Past years (ENABLE)"], Ui("open", f"{target}#past-years"))


# ---- A-115, tier 2: cards for what was screen-only ---------------------------------------


def _kpis_i_may_name(ctx: Context) -> list[Any]:
    """The speaker's own KPIs and their direct reports' (a manager asks for
    feedback on them, or proposes a change), this plan year."""
    found = list(kpi_service.list_for(ctx.policy, ctx.actor, ctx.actor.person_ref, ctx.plan_year))
    reports = ctx.policy.session.scalars(
        select(AccessMapEntry.person_ref).where(AccessMapEntry.manager_ref == ctx.actor.person_ref)
    )
    for ref in reports:
        found += kpi_service.list_for(ctx.policy, ctx.actor, ref, ctx.plan_year)
    return found


def ask_feedback(ctx: Context, args: dict[str, Any]) -> Outcome:
    people = []
    for said in args.get("people") or []:
        ref, candidates = resolve_person(ctx, said)
        if ref is None:
            return _person_unknown(ctx, said, candidates)
        people.append(ref)
    if not people:
        return Outcome({"result": "say_whom"}, ["Feedback requests"])
    kpi, candidates = proposals.kpi_named(
        ctx.policy, ctx.actor, str(args.get("kpi", "")), _kpis_i_may_name(ctx)
    )
    if kpi is None:
        return Outcome({"result": "which_kpi", "candidates": candidates}, ["Your KPIs"])
    return _card(
        ctx,
        "ask_feedback",
        {
            "kpi_id": str(kpi.id),
            "person_refs": people,
            "message": str(args.get("message", "") or "").strip(),
        },
    )


def send_feedback(ctx: Context, args: dict[str, Any]) -> Outcome:
    """Feedback in the speaker's words (A-115). The Feedback Agent's tone check
    runs first, as on the form; the card then shows the words to be sent."""
    said = str(args.get("person", "")).strip()
    ref, candidates = resolve_person(ctx, said)
    if ref is None:
        return _person_unknown(ctx, said, candidates)
    words = str(args.get("words", "") or "").strip()[:WORDS_MAX]
    if not words:
        return Outcome({"result": "need_words", "person": _name(ref)}, ["Your words"])
    options = feedback_service.give_options(ctx.policy, ctx.actor, ref)
    kinds = [k for k in options.kinds if k != "self_reflection"]
    wanted = str(args.get("kind", "") or "")
    kind = (
        wanted
        if wanted in kinds
        else next((k for k in ("manager", "upward", "peer") if k in kinds), None)
    )
    if kind is None:
        return Outcome(
            {"result": "not_allowed", "person": _name(ref), "why": "You can't give them feedback."},
            ["Your access"],
        )
    kpi_said = str(args.get("kpi", "") or "").strip().casefold()
    kpi_id = next(
        (str(i) for i, name in options.kpis if kpi_said and kpi_said in name.casefold()), None
    )
    checked = str(args.get("tone_check_id", "") or "").strip() or None
    found: dict[str, Any] = {}
    if checked is None:
        review = feedback_agent.check_tone(ctx.policy, ctx.actor, kind, words)
        if review is not None:
            checked = str(review.suggestion.id)
            found = {
                "tone_check": {
                    "tone_check_id": checked,
                    "findings": [{"about": f.about, "detail": f.detail} for f in review.findings],
                    "card_shows": "the suggested rewrite" if review.rewrite else "your words",
                    "to_send_your_own_words": "call send_feedback again with tone_check_id "
                    "and their own words",
                }
            }
            words = review.rewrite or words
    outcome = _card(
        ctx,
        "send_feedback",
        {
            "about": ref,
            "kind": kind,
            "text": words,
            "kpi_id": kpi_id,
            "hide_name": args.get("hide_name") == "yes",
            "tone_suggestion_id": checked,
        },
    )
    if found:
        outcome = replace(outcome, data={**outcome.data, **found})
    return outcome


def check_in_times(ctx: Context, args: dict[str, Any]) -> Outcome:
    """Times the Feedback Agent suggests for a check-in with a direct report
    (A-73); booking one is a card (book_check_in with starts_at)."""
    said = str(args.get("person", "")).strip()
    ref, candidates = resolve_person(ctx, said)
    if ref is None:
        return _person_unknown(ctx, said, candidates)
    entry = ctx.policy.entry(ref)
    if entry is None or entry.manager_ref != ctx.actor.person_ref:
        return Outcome(
            {
                "result": "not_allowed",
                "person": _name(ref),
                "why": "Only their line manager books it.",
            },
            ["Your access"],
        )
    try:
        first = date.fromisoformat(str(args.get("from_day") or ""))
    except ValueError:
        first = datetime.now(PAKISTAN).date()
    found = feedback_agent.suggest_slots(ctx.policy, ctx.actor, ref, first)
    if not found.available or not found.slots:
        return Outcome(
            {"result": "no_suggestions", "person": _name(ref), "why": found.message},
            ["The Feedback Agent"],
            Ui("book_check_in", ref),
        )
    return Outcome(
        {
            "person": _name(ref),
            "times": [
                {
                    "when": proposals.when_spoken(s.start),
                    "starts_at": s.start.isoformat(),
                    "ends_at": s.end.isoformat(),
                }
                for s in found.slots
            ],
            "next": "When they pick one, call book_check_in with its starts_at and ends_at.",
        },
        ["The Feedback Agent", "Both calendars"],
    )


def _organised_with(ctx: Context, said: str) -> tuple[Any, Outcome | None]:
    rows = check_in_service.list_for(ctx.policy, ctx.actor, plan_year=ctx.plan_year)
    mine = [
        c
        for c in rows
        if "reschedule" in check_in_service.allowed_actions(ctx.policy, ctx.actor, c)
    ]
    if said:
        ref, candidates = resolve_person(ctx, said)
        if ref is None:
            return None, _person_unknown(ctx, said, candidates)
        mine = [c for c in mine if c.employee_person_ref == ref]
    if len(mine) != 1:
        return None, Outcome(
            {
                "result": "which_check_in" if mine else "none_to_move",
                "candidates": [
                    f"{_name(c.employee_person_ref)}, {proposals.when_spoken(c.starts_at)}"
                    for c in mine[:5]
                ],
            },
            ["Check-ins you organise"],
        )
    return mine[0], None


def reschedule_check_in(ctx: Context, args: dict[str, Any]) -> Outcome:
    chosen, problem = _organised_with(ctx, str(args.get("person", "") or "").strip())
    if chosen is None:
        return problem  # type: ignore[return-value]
    try:
        starts = datetime.fromisoformat(str(args.get("starts_at", "")))
    except ValueError:
        return Outcome({"result": "say_when"}, ["Check-ins you organise"])
    starts = starts if starts.tzinfo else starts.replace(tzinfo=PAKISTAN)
    ends = starts + (chosen.ends_at - chosen.starts_at)
    if args.get("ends_at"):
        try:
            ends = datetime.fromisoformat(str(args["ends_at"]))
        except ValueError:
            return Outcome({"result": "say_when"}, ["Check-ins you organise"])
    return _card(
        ctx,
        "reschedule_check_in",
        {
            "check_in_id": str(chosen.id),
            "starts_at": starts.isoformat(),
            "ends_at": ends.isoformat(),
        },
    )


def confirm_check_in_summary(ctx: Context, args: dict[str, Any]) -> Outcome:
    rows = check_in_service.list_for(ctx.policy, ctx.actor, plan_year=ctx.plan_year)
    waiting = [
        c for c in rows if "confirm" in check_in_service.allowed_actions(ctx.policy, ctx.actor, c)
    ]
    said = str(args.get("person", "") or "").strip().casefold()
    if said:
        waiting = [c for c in waiting if said in _name(c.manager_person_ref).casefold()]
    if len(waiting) != 1:
        return Outcome(
            {
                "result": "which_summary" if waiting else "nothing_to_confirm",
                "candidates": [
                    f"{_name(c.manager_person_ref)}, {proposals.when_spoken(c.starts_at)}"
                    for c in waiting[:5]
                ],
            },
            ["Check-in summaries waiting for you"],
        )
    return _card(
        ctx,
        "confirm_check_in_summary",
        {"check_in_id": str(waiting[0].id), "comment": str(args.get("comment", "") or "")},
    )


def change_kpi(ctx: Context, args: dict[str, Any]) -> Outcome:
    owner, unknown = _whose(ctx, args)
    if owner is None:
        return unknown  # type: ignore[return-value]
    try:
        among = kpi_service.list_for(ctx.policy, ctx.actor, owner, ctx.plan_year)
    except ProblemError:
        return Outcome({"result": "not_visible", "person": _name(owner)}, ["Your access"])
    values = {
        name: args.get(name)
        for name in ("baseline", "threshold", "target", "stretch", "weight", "due_date", "reason")
    }
    return _which(ctx, str(args.get("kpi", "")), among, "change_kpi", values)


def give_team_kpi(ctx: Context, args: dict[str, Any]) -> Outcome:
    mine = [
        t
        for t in team_kpi_service.list_visible(ctx.policy, ctx.actor, ctx.plan_year)
        if t.owner_person_ref == ctx.actor.person_ref
    ]
    said = str(args.get("team_kpi", "")).strip().casefold()
    found = [t for t in mine if said and said in t.name.casefold()] or (
        mine if len(mine) == 1 else []
    )
    if len(found) != 1:
        return Outcome(
            {
                "result": "which_team_kpi" if mine else "no_team_kpis_you_created",
                "candidates": [t.name for t in (found or mine)][:5],
            },
            [f"Team KPIs you created for {ctx.plan_year}"],
        )
    person = str(args.get("person", "")).strip()
    ref, candidates = resolve_person(ctx, person)
    if ref is None:
        return _person_unknown(ctx, person, candidates)
    return _card(
        ctx,
        "give_team_kpi",
        {"team_kpi_id": str(found[0].id), "person_ref": ref, "weight": args.get("weight")},
    )


def publish_scorecard(ctx: Context, args: dict[str, Any]) -> Outcome:
    card, candidates = _scorecard_named(ctx, str(args.get("scorecard", "")), editable=True)
    if card is None:
        return Outcome(
            {
                "result": "which_scorecard" if candidates else "none_you_enter",
                "candidates": candidates,
            },
            [f"Scorecards you enter for {ctx.plan_year}"],
        )
    return _card(ctx, "publish_scorecard", {"scorecard_id": str(card.id)})


def mark_notification_read(ctx: Context, args: dict[str, Any]) -> Outcome:
    session = ctx.policy.session
    unread = [
        n
        for n in notifications.list_for(session, ctx.actor.person_ref, limit=20)
        if n.read_at is None
    ]
    said = str(args.get("notification", "") or "").strip().casefold()
    found = [n for n in unread if said and said in n.title.casefold()] if said else unread[:1]
    if len(found) != 1:
        return Outcome(
            {
                "result": "which_notification" if unread else "nothing_unread",
                "candidates": [n.title for n in (found or unread)][:5],
            },
            ["Your notifications"],
        )
    return _card(ctx, "mark_notification_read", {"notification_id": str(found[0].id)})


# ---- A-115, tier 3: one item at a time, without stopping ---------------------------------


def review_waiting(ctx: Context, args: dict[str, Any]) -> Outcome:
    """The KPIs waiting for the speaker's agreement, one at a time: the item
    read out and an Agree card; "next" moves on. Never more than one card."""
    waiting = kpi_service.to_agree(ctx.policy, ctx.actor)
    if not waiting:
        return Outcome({"result": "nothing_waiting"}, ["KPIs waiting for you"])
    said = str(args.get("position", "") or "1")
    position = int(said) if said.isdigit() else 1
    if not 1 <= position <= len(waiting):
        return Outcome({"result": "no_more", "waiting": len(waiting)}, ["KPIs waiting for you"])
    kpi = waiting[position - 1]
    version = kpi_service.pending(kpi) or kpi_service.latest(kpi)
    outcome = _card(ctx, "agree_kpi", {"kpi_id": str(kpi.id)})
    return replace(
        outcome,
        data={
            **outcome.data,
            "position": position,
            "of": len(waiting),
            "from": _name(kpi.owner_person_ref),
            "kind": "change to agree" if kpi_service.in_force(kpi) else "new KPI to agree",
            "kpi": version.name,
            "weight": _pct(version.weight),
            "target": _measure(version.target, version.unit),
            "next": "Say the item; after they tap, or if they say next, call review_waiting with "
            "the next position. To send it back, use send_back_kpi with their note.",
        },
    )


# ---- the list ----------------------------------------------------------------------------

_PERSON = {"person": {"type": "string", "description": "The person's name, as said."}}

ACTIONS: dict[str, ActionSpec] = {
    spec.name: spec
    for spec in (
        ActionSpec(
            "plan",
            1,
            "FIRST, when one request asks for two or more things: list the steps you will take, "
            "in order, as short phrases ('Start the JazzWorld scorecard', 'Open the "
            "organisation'). The person sees them. Then do every step.",
            plan,
            {"steps": {"type": "array", "items": {"type": "string"}, "maxItems": PLAN_MAX}},
            ("steps",),
        ),
        ActionSpec(
            "scorecards",
            1,
            "The scorecards the speaker may see this plan year (state, lines, weight total) and "
            "which ones they may still start. Opens Scorecards.",
            scorecards,
        ),
        ActionSpec(
            "scorecard_detail",
            1,
            "One scorecard's lines: KPI, weight and target. Opens it.",
            scorecard_detail,
            {"scorecard": {"type": "string", "description": "Its name or unit, as said."}},
            ("scorecard",),
        ),
        ActionSpec(
            "scorecard_results",
            1,
            "A scorecard's results (JazzWorld when none is named): the score and the final "
            "score after any underpin, how many lines are scored, each line's year result and "
            "latest number with its tier, progress to target, achievement and credit, whether "
            "the results are locked, and for Finance what waits for a check. Opens it. Use for "
            "'our score', 'the results', 'how is JazzWorld doing', 'is it locked'.",
            scorecard_results,
            {"scorecard": {"type": "string", "description": "Its name or unit, as said."}},
        ),
        ActionSpec(
            "score_versions",
            1,
            "A locked scorecard's score versions, newest first: the lock, then each approved "
            "restatement or underpin, with the score, final score, reason, who and when, and "
            "the lines that changed. Opens the scorecard.",
            score_versions,
            {"scorecard": {"type": "string", "description": "Its name or unit, as said."}},
        ),
        ActionSpec(
            "scorecard_forecast",
            1,
            "A scorecard's forecast (JazzWorld when none is named): after which month's close, "
            "the projected score and its range, and each line's likely year value, range, band "
            "(on track, at risk, off track), what each month left must bring for threshold, "
            "target and stretch, and confidence; or when it starts; its track record against "
            "the final score; for JazzWorld, whether Finance has sent that month's ELT note. "
            "Never used for pay. Opens the forecast. Use for 'the forecast', 'where will we "
            "land', 'are we on track for the year'.",
            scorecard_forecast,
            {"scorecard": {"type": "string", "description": "Its name or unit, as said."}},
        ),
        ActionSpec(
            "forecast_notes",
            1,
            "The ELT notes Finance sent this plan year: for which month, when and by whom, with "
            "the text of the newest or of the month asked for. Opens the notes.",
            forecast_notes,
            {"month": {"type": "string", "description": "A month's name, if one was said."}},
        ),
        ActionSpec(
            "feedback_words",
            1,
            "The WORDS of feedback, only when the speaker asks for them ('read me my latest "
            "feedback', 'what did Sara write', 'what does my upward feedback say'): newest first, "
            "who wrote it (or 'name hidden'), when, and the text. 'about' is whose feedback "
            "(empty for the speaker's own); 'from' who gave it; kind upward gives the combined "
            "view. For counts or whether anything is new, use my_feedback instead.",
            feedback_words,
            {
                "about": {"type": "string", "description": "Whose feedback, if not the speaker's."},
                "from": {"type": "string", "description": "Who gave it, if said."},
                "kind": {"type": "string", "enum": list(FEEDBACK_KINDS)},
            },
        ),
        ActionSpec(
            "plan_year_status",
            1,
            "The plan year's reward rules at a glance (plan R3-1A): draft or approved by the "
            "CPO, which rules are set, the three approvals (bonus framework, scorecards, "
            "salary-review budget) recorded or missing or out of date, what is still needed "
            "before the CPO can approve, and the pay gate's checks. Opens Reward rules.",
            plan_year_status,
        ),
        ActionSpec(
            "reward_rules",
            1,
            "The plan year's reward rules as set: rating scale, bonus targets by tier, bonus "
            "mix, slider, merit matrix design, budgets, rounding (only those the speaker may "
            "see), each with its version and reason. Give kind for one. Never anyone's pay.",
            reward_rules,
            {
                "kind": {
                    "type": "string",
                    "enum": [
                        "rating_scale",
                        "sti_tiers",
                        "sti_mix",
                        "payout_curve",
                        "matrix_design",
                        "budgets",
                        "rounding",
                    ],
                }
            },
        ),
        ActionSpec(
            "calculation_checks",
            1,
            "The nightly calculation checks (Rewards and the CPO): when they ran, how many "
            "calculations were replayed, matched, differed or could not be replayed.",
            calculation_checks,
        ),
        ActionSpec(
            "team_kpis",
            1,
            "Team KPIs the speaker may see this plan year: who gave them and the target.",
            team_kpis,
        ),
        ActionSpec(
            "my_notifications",
            1,
            "The speaker's latest notifications (titles) and how many are unread.",
            my_notifications,
        ),
        ActionSpec(
            "find_person",
            1,
            "Who someone is: their unit and who they report to. Opens them in the "
            "organisation graph.",
            find_person,
            _PERSON,
            ("person",),
        ),
        ActionSpec(
            "reporting_line",
            1,
            "Who is above someone: their manager, HOD, divisional head and the CEO. Leave "
            "person empty for the speaker. Use for 'who is my HOD', 'who is my manager', "
            "'who does X report to'.",
            reporting_line,
            _PERSON,
        ),
        ActionSpec(
            "organisation_people",
            1,
            "Who is in the organisation, by name: with no filter, how many people each unit "
            "has; with a unit, its people; with reports_to, that person's direct reports "
            "('me' for the speaker). Names, units and managers only.",
            organisation_people,
            {
                "unit": {"type": "string", "description": "A unit's name, as said."},
                "reports_to": {"type": "string", "description": "A person's name, or 'me'."},
            },
        ),
        ActionSpec(
            "manager_goals",
            1,
            "The goals of the speaker's MANAGER (not the speaker's own) for the plan year: what "
            "the speaker's goals must link to. Use only when they ask about their manager's "
            "goals, or what their goal should support.",
            manager_goals,
        ),
        ActionSpec(
            "morning_brief",
            1,
            "The speaker's brief: their KPIs, what waits for them, and team items that are "
            "overdue. Use for 'brief me', 'catch me up', 'what's my day'.",
            morning_brief,
        ),
        ActionSpec(
            "my_kpis",
            1,
            "The speaker's own goals (the portal calls them KPIs), with state, weight, target, "
            "latest actual and progress. Use for 'my goals', 'my KPIs', 'how am I doing'. "
            "For the CEO or a unit CXO, whose goals are the scorecard they enter, it gives "
            "that scorecard's lines.",
            my_kpis,
        ),
        ActionSpec(
            "whats_waiting",
            1,
            "What waits for the speaker: KPIs to agree, feedback asked of them, unread notices.",
            whats_waiting,
        ),
        ActionSpec(
            "team_overview",
            1,
            "Everyone whose goals the speaker may see, overdue first, with last check-in.",
            team_overview,
        ),
        ActionSpec(
            "person_progress",
            1,
            "One person's KPIs with progress, and how much of their weight serves the "
            "speaker's goals. Opens them in the organisation graph.",
            person_progress,
            _PERSON,
            ("person",),
        ),
        ActionSpec(
            "my_check_ins",
            1,
            "The speaker's check-ins this plan year, with whom and when.",
            my_check_ins,
        ),
        ActionSpec(
            "explain_rule",
            1,
            "Explain one of the portal's rules.",
            explain_rule,
            {"topic": {"type": "string", "enum": list(RuleTopic.__args__)}},
            ("topic",),
        ),
        ActionSpec(
            "open_screen",
            1,
            "Open a screen of the portal.",
            open_screen,
            {"screen": {"type": "string", "enum": list(SCREENS)}},
            ("screen",),
        ),
        ActionSpec(
            "draft_kpi",
            2,
            "Open Add a KPI with the speaker's words so the Goal Agent drafts it. Saves nothing.",
            draft_kpi,
            {"words": {"type": "string", "description": "The goal, in the speaker's words."}},
            ("words",),
        ),
        ActionSpec(
            "draft_feedback",
            2,
            "Open the feedback form for a person, with the speaker's words if they gave any. "
            "Sends nothing.",
            draft_feedback,
            {**_PERSON, "words": {"type": "string"}},
            ("person",),
        ),
        ActionSpec(
            "book_check_in",
            4,  # a card when a time is chosen (A-115); else it opens the form
            "A check-in with one of the speaker's direct reports. With starts_at (and ends_at) "
            "from check_in_times: a card to book that time; without: opens the booking screen. "
            "Books nothing itself.",
            book_check_in,
            {**_PERSON, "starts_at": {"type": "string"}, "ends_at": {"type": "string"}},
            ("person",),
        ),
        ActionSpec(
            "check_in_times",
            1,
            "Times the Feedback Agent suggests for a check-in with one of the speaker's direct "
            "reports, when both are free. Use before book_check_in.",
            check_in_times,
            {**_PERSON, "from_day": {"type": "string", "description": "YYYY-MM-DD, if said."}},
            ("person",),
        ),
        ActionSpec(
            "kpi_detail",
            1,
            "One KPI in full: its values, monthly progress, mid-year versions, what the speaker "
            "may do next, and why their own draft can't be submitted yet. Leave person empty for "
            "the speaker's own.",
            kpi_detail,
            {"kpi": {"type": "string", "description": "The KPI's name, as said."}, **_PERSON},
            ("kpi",),
        ),
        ActionSpec(
            "check_in_detail",
            1,
            "The speaker's next check-in (or latest), with one person or anyone: when, state, "
            "the agenda, and the summary (what went well, to improve, disagreements, agreed "
            "actions, confirm-by date).",
            check_in_detail,
            _PERSON,
        ),
        ActionSpec(
            "my_feedback",
            1,
            "Facts about the speaker's feedback this plan year: how much came in, from whom and "
            "when, requests they made and who hasn't answered. No words: feedback_words reads "
            "them when asked.",
            my_feedback,
        ),
        ActionSpec(
            "team_attention",
            1,
            "Who in the speaker's team needs attention, everyone counted: off track, at risk, no "
            "progress last month, waiting for agreement, no check-in this quarter, no KPIs. "
            "Leave focus empty for all of them.",
            team_attention,
            {"focus": {"type": "string", "enum": list(ATTENTION)}},
        ),
        ActionSpec(
            "oversight",
            1,
            "Break-glass requests waiting and last month's AI acceptance figures, where the "
            "speaker may see them (the CPO, HRBPs, Compliance, the People Committee).",
            oversight,
        ),
        ActionSpec(
            "pay_data_status",
            1,
            "For Rewards, the CPO and the Group CEO: which market benchmark version and "
            "sales-commission list are in force, the survey date and its age, what waits for a "
            "check, and whether the year's VEON Group scorecard is loaded. For the benchmark's "
            "figures use benchmark_rates; for the names on the list, commission_list.",
            pay_data_status,
        ),
        ActionSpec(
            "benchmark_rates",
            1,
            "For Rewards, the CPO and the Group CEO: the market benchmark in force, row by row "
            "(P25, P50, P75 and the internal range midpoint, annual base salary), optionally "
            "for one job by code or title.",
            benchmark_rates,
            {"job": {"type": "string", "description": "A job code or title, if they said one."}},
        ),
        ActionSpec(
            "commission_list",
            1,
            "For Rewards, the CPO and the Group CEO: who is on this quarter's sales-commission "
            "list in force, and on which plan.",
            commission_list,
        ),
        ActionSpec(
            "pay_records",
            1,
            "Pay records the speaker may see on screen: one person's monthly base salary, FTE, "
            "segments and unpaid leave (name them), or everyone they may see. Their own only "
            "after the CPO's release date; a manager's line only during the salary-review "
            "window. Never changes anything.",
            pay_records,
            _PERSON,
        ),
        ActionSpec(
            "pay_totals",
            1,
            "Counts and monthly base salary totals by unit and currency, for those who see "
            "totals (the People Committee, HRBPs and unit CXOs for their units, Rewards, the "
            "CPO, the Group CEO). Never a name.",
            pay_totals,
        ),
        ActionSpec(
            "pay_holds",
            1,
            "For Compliance, Rewards, the CPO and the Group CEO: the open pay holds, whose, on "
            "what (bonus, increment), the case and reason. Raising and lifting stay on screen.",
            pay_holds,
        ),
        ActionSpec(
            "my_rating",
            1,
            "The speaker's own rating as their Ratings screen shows it: before the CPO's "
            "release date only that it is in progress; after it the rating, its reasons, the "
            "what score, the manager's assessment, the acknowledgement and any dispute. Never "
            "changes anything.",
            my_rating,
            _RATINGS_YEAR,
        ),
        ActionSpec(
            "ratings",
            1,
            "Other people's ratings the speaker may see on screen: one person's in full (name "
            "them), with each change and its reason, the what score, the how and any dispute; "
            "or everyone they may see. Never changes anything.",
            ratings,
            {**_PERSON, **_RATINGS_YEAR},
        ),
        ActionSpec(
            "rating_cycle",
            1,
            "Where the year's ratings stand and what waits for the speaker: for heads of "
            "department their department's approval; for unit CXOs, HRBPs, Rewards, the CPO, "
            "the Group CEO and the People Committee each unit's progress, counts by rating "
            "(never a name), the leadership table, the Group CEO's sign-off and the lock; "
            "for managers the consultations and ratings sent back to them; the changes "
            "waiting for the HRBP's acknowledgement, the HRBP's concerns and the flags waiting "
            "for the speaker to close (counts only); the disputes waiting for the speaker (a "
            "panel to appoint, a statement to give, an outcome to record; counts only); each "
            "stage's time-box the speaker owns or answers for, and whether it is late; for "
            "whoever "
            "calibrates, how each group sits against the agreed bell curve, which only "
            "advises. Never changes anything.",
            rating_cycle,
            _RATINGS_YEAR,
        ),
        ActionSpec(
            "rating_flags",
            1,
            "The Calibration Agent's flags on one person's rating (name them), for whoever has a "
            "step in it: a rating far from the what score, the same rating years running, a "
            "change against the evidence, little confirmed feedback; with the counts of "
            "confirmed feedback and check-ins and the past years' ratings. Never one's own. "
            "Never changes anything.",
            rating_flags,
            {**_PERSON, **_RATINGS_YEAR},
        ),
        ActionSpec(
            "bonus",
            1,
            "The bonus as the speaker's Pay, Bonus screen shows it: one person's (name them, or "
            "me) with who is in it, each segment's days and tier and how the result was worked "
            "out; or everyone they may see. Final results follow the pay record rules; what-if "
            "runs only for Rewards, the CPO and the Group CEO. Also where the bonus stands with "
            "the People Committee (the run in force, a run or restatement waiting, the "
            "differences), and the speaker's own bonus letter once released. Never changes "
            "anything: approving, restating, recovering and acknowledging stay on screen.",
            bonus,
            {**_PERSON, **_RATINGS_YEAR},
        ),
        ActionSpec(
            "bonus_pool",
            1,
            "The bonus pool as the speaker's Pay, Bonus screen shows it, for Rewards, Finance, "
            "the CPO, the Group CEO and the People Committee: per currency the pool at target, "
            "the JazzWorld score, the funded pool, what was used, what remains and what the "
            "CPO decided about it. Never the projection or the accrual, and never changes "
            "anything.",
            bonus_pool,
            _RATINGS_YEAR,
        ),
        ActionSpec(
            "salary_review",
            1,
            "The merit matrix as the speaker's Pay, Salary review screen shows it: the option "
            "the CPO approved for each salary-review budget and, for Rewards, the CPO, the Group "
            "CEO and the People Committee, the newest build's options with budget, spend, "
            "people and average increase. Finance hears the approved totals only. Never the "
            "cells, and never changes anything.",
            salary_review,
            _RATINGS_YEAR,
        ),
        ActionSpec(
            "pay_review",
            1,
            "The pay review as the speaker's Pay, Pay review screen shows it: their own sheet "
            "with each person's rating, recommended increase, the range they may set and the "
            "final increase; the sheets waiting for them; for Rewards, the CPO and the Group "
            "CEO where each unit stands, budgets and ordering flags as counts, and the "
            "sign-offs; and their own salary letter once it shows (old and new monthly base, "
            "the increase, any promotion, the start date, how it was worked out). Never "
            "changes anything.",
            pay_review,
            _RATINGS_YEAR,
        ),
        ActionSpec(
            "payroll",
            1,
            "The payroll as the speaker's Pay, Payroll screen shows it: each payroll file "
            "(bonus, merit increase, promotion increase; currency, number, kind, people, "
            "total), whether it waits for its check or is approved or rejected, its returns "
            "and breaks left to explain; for Rewards, the CPO and the Group CEO also what each "
            "element still owes and is in no file, who waits and why, and what keeps the plan "
            "year open. Finance hears the files' totals only. Never a person's line, and never "
            "changes anything.",
            payroll,
            _RATINGS_YEAR,
        ),
        ActionSpec(
            "ask_pay_explainer",
            1,
            "Ask the Pay Explainer the speaker's own question about their released bonus or "
            "salary letter (how it was worked out, what a figure means), in their words; it "
            "answers from the letter's own figures. Only about the speaker's own letters: a "
            "question about anyone else's pay, future pay or fairness is refused.",
            ask_pay_explainer,
            {
                "question": {"type": "string", "description": "The speaker's question."},
                **_RATINGS_YEAR,
            },
            ("question",),
        ),
        ActionSpec(
            "pay_disputes",
            1,
            "Pay disputes as the speaker's Pay, Disputes screen shows them: their own disputes "
            "of their bonus, merit increase or promotion increase (where each stands, the "
            "HRBP's and the CPO's decision, until when they may take it to the CPO), what they "
            "may still dispute and until when; for Rewards, the HRBP covering the person and "
            "the CPO, the disputes they handle, by name. Never a figure, and never changes "
            "anything.",
            pay_disputes,
            _RATINGS_YEAR,
        ),
        ActionSpec(
            "committee_packs",
            1,
            "Where the plan year's committee packs stand, as the speaker's Pay, Committee "
            "packs screen lists them: each pack for the Board, the People Committee or VEON "
            "RemCo with its number, who made it and when, and whether each section (bonus "
            "pool, rating distribution, merit matrix, fairness test, cycle figures, total "
            "compensation) is final; for Rewards and the CPO what keeps a pack from being "
            "made. Status only: never a figure, and never changes anything.",
            committee_packs,
            _RATINGS_YEAR,
        ),
        ActionSpec(
            "increment_options",
            1,
            "The Increment Agent's comparison of the newest merit matrix build's options, in "
            "plain words with the figures from the options' calculations, and its pay-equity "
            "flags as counts per budget and grade band (the same job, grade and rating far "
            "apart in compa-ratio; rated well but under the compa-ratio line), for Rewards, the "
            "CPO, the Group CEO and the People Committee. Never a name, and never changes "
            "anything or chooses an option.",
            increment_options,
            _RATINGS_YEAR,
        ),
        ActionSpec(
            "pay_review_briefing",
            1,
            "The Increment Agent's briefing of the speaker's pay review sheet, and of the "
            "sheets waiting for them to approve, in plain words with the figures from the "
            "sheet's calculations (people, what the recommendations and finals cost, the spread "
            "of increases, who was lifted to a minimum or changed), and how many people are "
            "flagged: far from their peers in compa-ratio, rated well but under the line, or in "
            "an odd award (a higher rating or a lower compa-ratio given less). Counts only; "
            "never a name, a compa-ratio or a person's increase: who is flagged is on screen. "
            "Never says what to set and never changes anything.",
            pay_review_briefing,
            _RATINGS_YEAR,
        ),
        ActionSpec(
            "past_years",
            1,
            "One person's years before this system, from ENABLE (2024 to 2026), as their "
            "Past years panel shows it to the speaker (name them, or me): goals with weights "
            "and status, team goals received, the mid-year and year-end reviews with each "
            "goal's level, values and competencies, and the final rating. Set words only when "
            "they ask what someone wrote. Never changes anything.",
            past_years,
            {
                **_PERSON,
                "plan_year": {
                    "type": "integer",
                    "description": "One year (2024 to 2026), only when they ask about one.",
                },
                "words": {
                    "type": "string",
                    "enum": ["yes"],
                    "description": "yes only when they ask for what people wrote.",
                },
            },
        ),
        ActionSpec(
            "check_in_transcript",
            1,
            "Read the transcript of the speaker's own latest recorded check-in (with one "
            "person, if named), only when they ask for it. Only the two people in the meeting "
            "have it, until it is deleted.",
            check_in_transcript,
            _PERSON,
        ),
        ActionSpec(
            "ask_feedback",
            3,
            "Prepare a card asking up to 5 people for feedback on one KPI (the speaker's own, or "
            "a direct report's). Saves nothing: they tap Ask.",
            ask_feedback,
            {
                "kpi": {"type": "string", "description": "The KPI's name."},
                "people": {"type": "array", "items": {"type": "string"}, "maxItems": 5},
                "message": {"type": "string"},
            },
            ("kpi", "people"),
        ),
        ActionSpec(
            "send_feedback",
            4,
            "Prepare a card to give one person feedback in the speaker's words. The tone check "
            "runs first: say its findings briefly; the card shows the words to be sent. Sends "
            "nothing: they tap Send.",
            send_feedback,
            {
                **_PERSON,
                "words": {"type": "string", "description": "The feedback, in their words."},
                "kind": {"type": "string", "enum": ["peer", "manager", "upward"]},
                "kpi": {"type": "string", "description": "A KPI of theirs it is about, if said."},
                "hide_name": {"type": "string", "enum": ["yes", "no"]},
                "tone_check_id": {"type": "string"},
            },
            ("person", "words"),
        ),
        ActionSpec(
            "reschedule_check_in",
            4,
            "Prepare a card to move a scheduled check-in the speaker organises to a new time. "
            "Saves nothing: they tap Move.",
            reschedule_check_in,
            {
                **_PERSON,
                "starts_at": {"type": "string", "description": "The new start, YYYY-MM-DDTHH:MM."},
                "ends_at": {"type": "string"},
            },
            ("starts_at",),
        ),
        ActionSpec(
            "confirm_check_in_summary",
            3,
            "Prepare a card for the speaker (the employee) to confirm a check-in summary their "
            "manager sent, with a comment if they give one.",
            confirm_check_in_summary,
            {
                "person": {"type": "string", "description": "Their manager's name, if said."},
                "comment": {"type": "string"},
            },
        ),
        ActionSpec(
            "change_kpi",
            3,
            "Prepare a card to change a KPI's numbers: a draft is edited; an active KPI gets a "
            "mid-year change proposal, with a reason. The speaker's own, or a direct report's "
            "(name the person). Saves nothing: they tap the card.",
            change_kpi,
            {
                "kpi": {"type": "string", "description": "The KPI's name."},
                **_PERSON,
                "baseline": {"type": "string"},
                "threshold": {"type": "string"},
                "target": {"type": "string"},
                "stretch": {"type": "string"},
                "weight": {"type": "string", "description": "In percent, e.g. '25'."},
                "due_date": {"type": "string", "description": "YYYY-MM-DD."},
                "reason": {"type": "string", "description": "Why, for a mid-year change."},
            },
            ("kpi",),
        ),
        ActionSpec(
            "give_team_kpi",
            4,
            "Prepare a card to give a team KPI the speaker created to ONE person, with a weight. "
            "Saves nothing: they tap Give.",
            give_team_kpi,
            {
                "team_kpi": {"type": "string", "description": "The team KPI's name."},
                **_PERSON,
                "weight": {"type": "string", "description": "In percent, e.g. '20'."},
            },
            ("team_kpi", "person", "weight"),
        ),
        ActionSpec(
            "publish_scorecard",
            3,
            "Prepare a card to publish a draft scorecard the speaker enters (its lines must "
            "total 100%). Saves nothing: they tap Publish.",
            publish_scorecard,
            {"scorecard": {"type": "string", "description": "Its name or unit."}},
            ("scorecard",),
        ),
        ActionSpec(
            "mark_notification_read",
            3,
            "Prepare a card to mark one unread notification read (the newest, or the one named).",
            mark_notification_read,
            {"notification": {"type": "string", "description": "Words from its title, if said."}},
        ),
        ActionSpec(
            "review_waiting",
            4,
            "Go through the KPIs waiting for the speaker's agreement one at a time: each is read "
            "out with an Agree card. Position 1 first; 'next' is the next position.",
            review_waiting,
            {"position": {"type": "string", "description": "1 for the first."}},
        ),
        ActionSpec(
            "agree_kpi",
            4,
            "Prepare a card to agree ONE KPI waiting for the speaker (their direct report's). "
            "Saves nothing: the speaker taps Agree on the card.",
            agree_kpi,
            {"kpi": {"type": "string", "description": "The KPI's name, or its owner's name."}},
            ("kpi",),
        ),
        ActionSpec(
            "send_back_kpi",
            4,
            "Prepare a card to send ONE waiting KPI back with a note of what should change. "
            "Saves nothing: the speaker taps Send back on the card.",
            send_back_kpi,
            {
                "kpi": {"type": "string", "description": "The KPI's name, or its owner's name."},
                "note": {"type": "string", "description": "What should change, in their words."},
            },
            ("kpi", "note"),
        ),
        ActionSpec(
            "submit_kpi",
            3,
            "Prepare a card to submit one of the speaker's own draft KPIs to their manager.",
            submit_kpi,
            {"kpi": {"type": "string", "description": "The draft KPI's name."}},
            ("kpi",),
        ),
        ActionSpec(
            "record_progress",
            3,
            "Prepare a card to record a month's actual for one of the speaker's active KPIs.",
            record_progress,
            {
                "kpi": {"type": "string"},
                "month": {"type": "string", "description": "A month name, or YYYY-MM."},
                "actual": {"type": "string", "description": "The number they said."},
                "confidence": {"type": "string", "enum": ["on_track", "at_risk", "off_track"]},
            },
            ("kpi", "month", "actual"),
        ),
        ActionSpec(
            "create_scorecard",
            3,
            "Prepare a card to start a scorecard the speaker enters (JazzWorld for the CEO, "
            "their unit's for a CXO), as a draft. Saves nothing: they tap Create on the card.",
            create_scorecard,
            {
                "which": {"type": "string", "description": "'JazzWorld' or the unit's name."},
                "name": {"type": "string", "description": "A name, if they gave one."},
            },
        ),
        ActionSpec(
            "add_scorecard_line",
            3,
            "Prepare a card to add one KPI line to a scorecard the speaker enters. Saves "
            "nothing: they tap Add line on the card.",
            add_scorecard_line,
            {
                "scorecard": {"type": "string", "description": "The scorecard's name or unit."},
                "kpi": {"type": "string", "description": "The line's KPI name."},
                "weight": {"type": "string", "description": "Its weight in percent, e.g. '20'."},
                "target": {"type": "string", "description": "The target number, if said."},
                "unit": {"type": "string", "description": "The target's unit, if said."},
            },
            ("scorecard", "kpi", "weight"),
        ),
        ActionSpec(
            "cancel",
            1,
            "The speaker says stop, cancel or never mind: close any open card; nothing is saved.",
            cancel,
        ),
        ActionSpec(
            "not_by_voice",
            1,
            "Use for any change not on this list (scheduling or holding a check-in, sending a "
            "check-in summary, editing a scorecard line, discarding a draft, drafting or sending "
            "the ELT note, entering, checking, locking or restating results, the underpin, "
            "loading or checking a pay data file, raising or lifting a pay hold, exporting pay, "
            "setting release dates, proposing, changing, calibrating, locking, acknowledging or "
            "disputing a rating, the bonus snapshot or run, a bonus exception, leaver mark or "
            "target, making, checking or downloading a payroll file, its return, explaining a "
            "break, closing the plan year, raising, checking, deciding or escalating a pay "
            "dispute, making or downloading a committee pack) and for any change to ratings or "
            "pay, break-glass, "
            "settings, recording consent, or bulk work. Reading is the read actions' job. Name "
            "the KPI, if one was said, to open its page.",
            not_by_voice,
            {"topic": {"type": "string", "enum": list(NEVER)}, "kpi": {"type": "string"}},
            ("topic",),
        ),
    )
}


# Reading actions take another plan year when the person asks for one ("my
# goals last year"): the call is fixed to the year shown when it started (H9).
YEAR_ACTIONS = (
    "my_kpis",
    "morning_brief",
    "team_overview",
    "person_progress",
    "my_check_ins",
    "scorecards",
    "scorecard_detail",
    "scorecard_results",
    "score_versions",
    "scorecard_forecast",
    "forecast_notes",
    "team_kpis",
    "manager_goals",
    "kpi_detail",
    "check_in_detail",
    "my_feedback",
    "feedback_words",
    "team_attention",
    "plan_year_status",
    "reward_rules",
)
YEARS_BACK = 5
_YEAR = {
    "type": "integer",
    "description": "A plan year, only when they ask about another year than the one shown.",
}
for _reads in YEAR_ACTIONS:
    ACTIONS[_reads] = replace(ACTIONS[_reads], params={**ACTIONS[_reads].params, "year": _YEAR})


class BadArgumentsError(Exception):
    """The model filled an action's arguments with the wrong kind of value."""


def checked_args(spec: ActionSpec, args: Any) -> dict[str, Any]:
    """The arguments as the action's schema says, whatever the model sent:
    unknown names dropped, strings cut to length, a value outside its list of
    choices dropped (each action then says what it accepts), and a value of
    the wrong kind refused. The schema in the tool definition is only advice
    to the model; this is the check that counts."""
    if not isinstance(args, dict):
        raise BadArgumentsError("arguments")
    clean: dict[str, Any] = {}
    for key, value in args.items():
        schema = spec.params.get(key)
        if schema is None or value is None:
            continue
        if schema.get("type") == "array":
            if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
                raise BadArgumentsError(key)
            value = [v[:WORDS_MAX] for v in value[: schema.get("maxItems", PLAN_MAX)]]
        else:
            # A number said aloud may come as a number; anything else is refused.
            if isinstance(value, bool) or not isinstance(value, str | int | float | Decimal):
                raise BadArgumentsError(key)
            value = str(value)[:WORDS_MAX]
            if "enum" in schema and value not in schema["enum"]:
                continue
        clean[key] = value
    return clean


def run(name: str, ctx: Context, args: dict[str, Any]) -> Outcome:
    """Run one action from the list, or say it does not exist."""
    spec = ACTIONS.get(name)
    if spec is None:
        return Outcome({"result": "no_such_action"}, [])
    try:
        clean = checked_args(spec, args)
    except BadArgumentsError as bad:
        return Outcome({"result": "bad_arguments", "argument": str(bad)}, [])
    if "year" in clean:
        said = clean.pop("year")
        wanted = int(said) if str(said).isdigit() else None
        if wanted is None or not ctx.plan_year - YEARS_BACK <= wanted <= ctx.plan_year + 1:
            return Outcome(
                {
                    "result": "year_not_available",
                    "said": said,
                    "years": [ctx.plan_year - YEARS_BACK, ctx.plan_year + 1],
                },
                [],
            )
        if wanted != ctx.plan_year:
            # The same context for another year; a plan stays the turn's own.
            ctx = replace(ctx, plan_year=wanted)
    ctx = replace(ctx, action=name)  # shares the turn's plan and lookups
    matched = len(ctx.names_matched)
    try:
        outcome = spec.run(ctx, clean)
    except ProblemError as problem:
        return Outcome({"result": "not_possible", "status": problem.status}, ["Your access"])
    except SQLAlchemyError:
        raise  # the database is gone or the transaction broke: the whole turn fails
    except Exception as error:  # noqa: BLE001 (VH-8: one failing action is not a failed turn)
        # Never a stack trace (or the data in it) into speech or the log.
        logger.warning("voice: action %s failed: %s", name, type(error).__name__)
        return Outcome({"result": "not_possible"}, [])
    if len(ctx.names_matched) > matched:
        # Said to the person, so a wrong match is heard and corrected.
        outcome = replace(
            outcome, data={**outcome.data, "names_matched": ctx.names_matched[matched:]}
        )
    # A-188: no email, phone number or address ever reaches the model.
    return replace(outcome, data=privacy.scrub(outcome.data))
