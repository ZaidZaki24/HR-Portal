"""Confirmation cards for the voice assistant's changes (A-87, levels 3 and 4).

The model never writes. For a change it may only *propose* one of a short
list of moves; this module checks the values, works out what the card says
(read back from the database, never the model's words), and signs the
proposal so it cannot be altered on the way. The person taps Confirm on the
card; the browser then calls the portal's existing endpoint as the person,
exactly as the KPI page's own button does, with an Idempotency-Key and the
X-Perf-Channel: voice header (the audit entry is marked "voice"). That
endpoint checks access and the workflow again, so a card can never do more
than the person could by clicking.

Level 3 changes the person's own items; level 4 affects someone else and is
always one item at a time. A spoken "yes" confirms nothing.
"""

import base64
import hashlib
import hmac
import json
import time
import uuid
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any, Literal

from pydantic import ValidationError

from app.checkins import check_ins as check_in_service
from app.checkins import feedback as feedback_service
from app.config import get_settings
from app.goals import kpis as kpi_service
from app.goals import team_kpis as team_kpi_service
from app.goals import views
from app.goals.content import KpiContent
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import KIND_CHECK_IN, AccessMapPolicy
from app.platform.models import Notification
from app.platform.problems import ProblemError
from app.platform.units import person_name, plain, to_fraction, to_percent, unit_name
from app.platform.working_days import PAKISTAN
from app.scorecards import service as scorecard_service

Kind = Literal[
    "agree_kpi",
    "send_back_kpi",
    "submit_kpi",
    "record_progress",
    "create_scorecard",
    "add_scorecard_line",
    # A-115: changes that were screen-only.
    "ask_feedback",
    "send_feedback",
    "book_check_in",
    "reschedule_check_in",
    "confirm_check_in_summary",
    "change_kpi",
    "give_team_kpi",
    "publish_scorecard",
    "mark_notification_read",
]
LEVEL: dict[str, int] = {
    "submit_kpi": 3,
    "record_progress": 3,
    # Scorecards the person enters themselves (the CEO, a CXO): their own items.
    "create_scorecard": 3,
    "add_scorecard_line": 3,
    "agree_kpi": 4,
    "send_back_kpi": 4,
    "ask_feedback": 3,  # a request in the person's own name
    "send_feedback": 4,  # about someone else
    "book_check_in": 4,
    "reschedule_check_in": 4,
    "confirm_check_in_summary": 3,
    "change_kpi": 3,  # a manager proposing a change to a report's KPI goes through it too
    "give_team_kpi": 4,
    "publish_scorecard": 3,
    "mark_notification_read": 3,
}
ASK_MAX = 5  # people asked on one card, by voice
CHANGE_FIELDS = {
    "baseline": "Baseline",
    "threshold": "Threshold",
    "target": "Target",
    "stretch": "Stretch",
}
LIFETIME_S = 10 * 60
PURPOSE = b"voice-card."  # never a voice session's signature (session.PURPOSE, F-05)
CONFIDENCE = {"on_track": "On track", "at_risk": "At risk", "off_track": "Off track"}


class ProposalError(Exception):
    """The card is forged, expired, or for someone else."""


@dataclass(frozen=True)
class Request:
    method: Literal["POST", "PUT", "PATCH"]
    path: str  # under /api/v1
    body: dict[str, Any]


@dataclass
class Card:
    kind: str
    level: int
    title: str
    facts: list[tuple[str, str]]
    confirm_label: str
    request: Request
    page: str  # where the item lives, opened beside the card
    note: str = ""
    expires_at: int = 0
    proposal: str = ""


# ---- signing ------------------------------------------------------------------------------


def _secret() -> bytes:
    value = get_settings().voice_session_secret
    if value is None or len(value.get_secret_value()) < 16:
        raise ProposalError("Cards are not set up.")
    return value.get_secret_value().encode("utf-8")


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _signature(payload: str) -> str:
    return _b64(hmac.new(_secret(), PURPOSE + payload.encode(), hashlib.sha256).digest())


def sign(person_ref: str, kind: str, args: dict[str, Any], now: float | None = None) -> str:
    payload = _b64(
        json.dumps(
            {
                "p": person_ref,
                "k": kind,
                "a": args,
                "e": int((now if now is not None else time.time()) + LIFETIME_S),
                "n": uuid.uuid4().hex[:12],
            },
            separators=(",", ":"),
            sort_keys=True,
        ).encode("utf-8")
    )
    return f"{payload}.{_signature(payload)}"


def open_signed(token: str, person_ref: str, now: float | None = None) -> tuple[str, dict, int]:
    """The kind, arguments and expiry of a card signed for this person."""
    if not token or token.count(".") != 1:
        raise ProposalError("No card.")
    payload, signature = token.split(".")
    if not hmac.compare_digest(signature, _signature(payload)):
        raise ProposalError("The card is not valid.")
    body = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    if body.get("p") != person_ref:
        raise ProposalError("The card is someone else's.")
    if int(body.get("e", 0)) < (now if now is not None else time.time()):
        raise ProposalError("The card has expired.")
    if body.get("k") not in LEVEL or not isinstance(body.get("a"), dict):
        raise ProposalError("The card is not valid.")
    return body["k"], body["a"], int(body["e"])


# ---- what each card says, from the database ---------------------------------------------


def _pct(fraction: Decimal | None) -> str:
    value = to_percent(fraction)
    return f"{value}%" if value is not None else "Not set"


def _measure(value: Decimal | None, unit: str | None) -> str:
    shown = plain(value)
    if shown is None:
        return "Not set"
    return f"{shown} {unit}" if unit else str(shown)


def _kpi(policy: AccessMapPolicy, actor: Actor, kpi_id: Any):
    try:
        return kpi_service.get_visible(policy, actor, uuid.UUID(str(kpi_id)))
    except (ValueError, ProblemError):
        raise ProblemError(404, "not_found", "That KPI is not one you can see.") from None


SCORECARD_KINDS = {
    "JW": "JazzWorld",
    "SBU": "Business unit",
    "FUNCTION": "Corporate function",
}


def _scorecard_card(policy: AccessMapPolicy, actor: Actor, kind: str, args: dict[str, Any]) -> Card:
    """A scorecard card, checked against the database and the person's own
    rights now: the CEO starts the JazzWorld scorecard, a CXO their unit's."""
    if kind == "create_scorecard":
        try:
            year = int(args.get("plan_year"))  # type: ignore[arg-type]
        except (TypeError, ValueError):
            raise ProblemError(422, "bad_value", "Say which year.") from None
        type_ = str(args.get("type", ""))
        unit = args.get("owner_unit_ref") or None
        options = scorecard_service.create_options(policy, actor, year)
        if not any(o.type == type_ and o.owner_unit_ref == unit for o in options):
            raise ProblemError(
                409, "not_possible_now", "That scorecard can't be started by you now."
            )
        name = str(args.get("name", "")).strip()[:120]
        if not name:
            raise ProblemError(422, "name_required", "Say a name for the scorecard.")
        body: dict[str, Any] = {"plan_year": str(year), "type": type_, "name": name}
        if unit:
            body["owner_unit_ref"] = unit
        return Card(
            kind,
            3,
            "Start a scorecard",
            [
                ("Scorecard", name),
                ("Kind", SCORECARD_KINDS.get(type_, type_)),
                ("Unit", unit_name(unit) or "JazzWorld-wide"),
                ("Plan year", str(year)),
            ],
            "Create",
            Request("POST", "/scorecards", body),
            f"/scorecards?year={year}",
            note="It starts as a draft: you add its lines and publish it on its page.",
        )
    # add_scorecard_line
    try:
        card = scorecard_service.get_editable(
            policy, actor, uuid.UUID(str(args.get("scorecard_id")))
        )
    except (ValueError, ProblemError):
        raise ProblemError(404, "not_found", "That is not a scorecard you enter.") from None
    if card.status != "draft":
        raise ProblemError(
            409, "not_possible_now", "Lines are added while the scorecard is a draft."
        )
    kpi_name = str(args.get("kpi_name", "")).strip()[:200]
    try:
        weight = Decimal(str(args.get("weight", "")).replace("%", "").strip())
        target_said = str(args.get("target", "") or "").replace(",", "").strip()
        target = Decimal(target_said) if target_said else None
    except InvalidOperation:
        raise ProblemError(422, "bad_value", "Say the weight and the target as numbers.") from None
    if not weight.is_finite() or (target is not None and not target.is_finite()):
        # "NaN" and "Infinity" parse as decimals (F-04).
        raise ProblemError(422, "bad_value", "Say the weight and the target as numbers.")
    if not kpi_name:
        raise ProblemError(422, "kpi_required", "Say the line's KPI.")
    if not (Decimal(0) < weight <= Decimal(100)):
        raise ProblemError(422, "bad_weight", "The weight is a percentage above 0, up to 100.")
    unit_said = str(args.get("unit", "") or "").strip()[:50]
    body = {"kpi_name": kpi_name, "weight_percent": str(weight)}
    if target is not None:
        body["target_value"] = str(target)
    if unit_said:
        body["unit"] = unit_said
    total = to_percent(scorecard_service.weight_total(card)) or Decimal(0)
    return Card(
        kind,
        3,
        f"Add a line to {card.name}",
        [
            ("Scorecard", card.name),
            ("KPI", kpi_name),
            ("Weight", f"{plain(weight)}%"),
            ("Target", _measure(target, unit_said or None)),
            ("Weight after", f"{plain(total + weight)}% of 100%"),
        ],
        "Add line",
        Request("POST", f"/scorecards/{card.id}/lines", body),
        f"/scorecards/{card.id}",
    )


def build(policy: AccessMapPolicy, actor: Actor, kind: str, args: dict[str, Any]) -> Card:
    """The card for a proposal, as things stand now; 409 when the move is no
    longer possible (agreed meanwhile, say), 422 when a value is wrong."""
    if kind in ("create_scorecard", "add_scorecard_line"):
        return _scorecard_card(policy, actor, kind, args)
    if kind in BUILDERS:
        return BUILDERS[kind](policy, actor, args)
    kpi = _kpi(policy, actor, args.get("kpi_id"))
    allowed = kpi_service.allowed_actions(policy, actor, kpi)
    version = kpi_service.pending(kpi) or kpi_service.latest(kpi)
    owner = person_name(kpi.owner_person_ref).display_name
    page = f"/kpis/{kpi.id}"
    base_facts = [
        ("KPI", version.name),
        ("Weight", _pct(version.weight)),
        ("Target", _measure(version.target, version.unit)),
    ]

    def gone() -> ProblemError:
        return ProblemError(409, "not_possible_now", "That can't be done to this KPI now.")

    if kind == "agree_kpi":
        change = "agree_change" in allowed
        if not change and "agree" not in allowed:
            raise gone()
        return Card(
            kind,
            4,
            f"Agree {owner}'s {'change to their KPI' if change else 'KPI'}",
            [("From", owner), *base_facts],
            "Agree",
            Request("POST", f"/perf/kpis/{kpi.id}/agree", {}),
            page,
            note="Agreeing makes it active at once.",
        )
    if kind == "send_back_kpi":
        decline = "decline_change" in allowed
        if not decline and "request_change" not in allowed:
            raise gone()
        note = str(args.get("note") or "").strip()[:1000]
        if not note:
            raise ProblemError(422, "note_required", "Say what should change.")
        return Card(
            kind,
            4,
            f"{'Decline the change to' if decline else 'Send back'} {owner}'s KPI",
            [("From", owner), *base_facts, ("Your note", note)],
            "Decline" if decline else "Send back",
            Request("POST", f"/perf/kpis/{kpi.id}/request-change", {"reason": note}),
            page,
        )
    if kind == "submit_kpi":
        if "submit" not in allowed:
            raise gone()
        parent = (
            "Linked"
            if version.parent_line_id or version.parent_team_kpi_id or version.parent_kpi_id
            else "No parent yet"
        )
        return Card(
            kind,
            3,
            "Submit your KPI to your line manager",
            [*base_facts, ("Links to", parent)],
            "Submit",
            Request("POST", f"/perf/kpis/{kpi.id}/submit", {}),
            page,
        )
    if kind == "record_progress":
        if "record_progress" not in allowed:
            raise gone()
        try:
            month = date.fromisoformat(str(args.get("month", "")) + "-01")
            actual = Decimal(str(args.get("actual", "")).replace(",", ""))
        except (ValueError, InvalidOperation):
            raise ProblemError(422, "bad_value", "Say the month and the number.") from None
        if not actual.is_finite():
            raise ProblemError(422, "bad_value", "Say the month and the number.")
        if month.year != kpi.plan_year:
            raise ProblemError(422, "bad_month", f"The month must be in {kpi.plan_year}.")
        confidence = str(args.get("confidence") or "on_track")
        if confidence not in CONFIDENCE:
            confidence = "on_track"
        return Card(
            kind,
            3,
            "Record a month's progress",
            [
                ("KPI", version.name),
                ("Month", month.strftime("%B %Y")),
                ("Actual", _measure(actual, version.unit)),
                ("Confidence", CONFIDENCE[confidence]),
            ],
            "Record",
            Request(
                "PUT",
                f"/perf/kpis/{kpi.id}/progress/{month.isoformat()}",
                {"actual": str(actual), "confidence": confidence},
            ),
            page,
        )
    raise ProblemError(422, "unknown_change", "That is not a change the assistant can prepare.")


# ---- A-115: the changes that were screen-only -------------------------------------------


def _gone(what: str = "That can't be done now.") -> ProblemError:
    return ProblemError(409, "not_possible_now", what)


def _uuid(value: Any, what: str) -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except ValueError:
        raise ProblemError(404, "not_found", f"That is not {what} you can see.") from None


def _name(person_ref: str) -> str:
    return person_name(person_ref).display_name


def when_spoken(moment: datetime) -> str:
    """A time as Alex may say it: weekday, date and hour, Pakistan time."""
    local = moment.astimezone(PAKISTAN)
    return f"{local:%A} {local.day} {local:%B %Y}, {local:%H:%M}"


def _moment(value: Any) -> datetime:
    try:
        moment = datetime.fromisoformat(str(value))
    except ValueError:
        raise ProblemError(422, "bad_time", "Say the day and time.") from None
    return moment if moment.tzinfo else moment.replace(tzinfo=PAKISTAN)


def _times(args: dict[str, Any]) -> tuple[datetime, datetime]:
    starts, ends = _moment(args.get("starts_at")), _moment(args.get("ends_at"))
    if ends <= starts:
        raise ProblemError(422, "ends_before_starts", "The end must be after the start.")
    if starts <= datetime.now(PAKISTAN):
        raise ProblemError(422, "in_the_past", "That time has passed.")
    return starts, ends


def _number(value: Any, what: str) -> Decimal:
    try:
        number = Decimal(str(value).replace(",", "").replace("%", "").strip())
    except InvalidOperation:
        raise ProblemError(422, "bad_value", f"Say the {what} as a number.") from None
    if not number.is_finite():
        raise ProblemError(422, "bad_value", f"Say the {what} as a number.")
    return number


def _ask_card(policy: AccessMapPolicy, actor: Actor, args: dict[str, Any]) -> Card:
    kpi = _kpi(policy, actor, args.get("kpi_id"))
    if "ask_feedback" not in kpi_service.allowed_actions(policy, actor, kpi):
        raise _gone("You can't ask for feedback on this KPI.")
    refs = list(dict.fromkeys(str(ref) for ref in args.get("person_refs") or []))
    if not refs:
        raise ProblemError(422, "people_required", "Say whom to ask.")
    if len(refs) > ASK_MAX:
        raise ProblemError(422, "too_many", f"Ask at most {ASK_MAX} people at a time by voice.")
    if any(policy.entry(ref) is None or ref == actor.person_ref for ref in refs):
        raise ProblemError(422, "not_in_organisation", "Ask people in the organisation.")
    message = str(args.get("message") or "").strip()[:1000]
    version = kpi_service.in_force(kpi) or kpi_service.latest(kpi)
    facts = [("KPI", version.name)]
    if kpi.owner_person_ref != actor.person_ref:
        facts.append(("Whose", _name(kpi.owner_person_ref)))
    facts.append(("Ask", ", ".join(_name(ref) for ref in refs)))
    if message:
        facts.append(("Message", message))
    body: dict[str, Any] = {"kpi_id": str(kpi.id), "person_refs": refs}
    if message:
        body["message"] = message
    return Card(
        "ask_feedback",
        3,
        "Ask for feedback",
        facts,
        "Ask",
        Request("POST", "/perf/feedback-requests", body),
        "/feedback",
        note="They get a notice; reminders follow after 5 and 10 working days.",
    )


def _feedback_card(policy: AccessMapPolicy, actor: Actor, args: dict[str, Any]) -> Card:
    """Feedback the person gives, in their own words (A-115). The tone check
    has run when `tone_suggestion_id` is set; otherwise it runs when they tap
    Send, and if it has suggestions nothing is sent."""
    about = str(args.get("about", ""))
    kind = str(args.get("kind", ""))
    text = str(args.get("text", "")).strip()[:4000]
    if kind not in ("peer", "manager", "upward"):
        raise ProblemError(422, "bad_kind", "Say which kind of feedback.")
    if not text:
        raise ProblemError(422, "words_required", "Say the feedback in your own words.")
    kpi_id = _uuid(args["kpi_id"], "a KPI") if args.get("kpi_id") else None
    hide = kind == "peer" and bool(args.get("hide_name"))
    # Every rule the endpoint checks, now: nothing is kept (check_only).
    feedback_service.give(
        policy,
        actor,
        kind=kind,
        about=about,
        text=text,
        kpi_id=kpi_id,
        show_name=False if hide else None,
        check_only=True,
    )
    body: dict[str, Any] = {"kind": kind, "about": about, "text": text}
    facts = [("To", _name(about)), ("Kind", feedback_service.KIND_LABELS[kind])]
    if kpi_id is not None:
        kpi = _kpi(policy, actor, kpi_id)
        body["kpi_id"] = str(kpi_id)
        facts.append(("About KPI", (kpi_service.in_force(kpi) or kpi_service.latest(kpi)).name))
    if hide:
        body["show_name"] = False
        facts.append(("Your name", "Hidden from them"))
    checked = args.get("tone_suggestion_id")
    if checked:
        body["tone_suggestion_id"] = str(_uuid(checked, "a tone check"))
    facts.append(("Your words", text))
    return Card(
        "send_feedback",
        4,
        f"Send feedback to {_name(about)}",
        facts,
        "Send",
        Request("POST", "/perf/feedback", body),
        "/feedback",
        note=(
            "The tone check has run; it is sent as shown."
            if checked
            else "The Feedback Agent checks the tone when you tap Send; if it suggests "
            "changes, nothing is sent."
        ),
    )


def _may_book(policy: AccessMapPolicy, actor: Actor, employee_ref: str) -> bool:
    return policy.entry(employee_ref) is not None and (
        policy.check(
            actor,
            Action.CREATE,
            Resource(DataClass.FEEDBACK, employee_ref, None, KIND_CHECK_IN, actor.person_ref),
        ).allowed
    )


def _book_card(policy: AccessMapPolicy, actor: Actor, args: dict[str, Any]) -> Card:
    ref = str(args.get("employee_ref", ""))
    if not _may_book(policy, actor, ref):
        raise ProblemError(422, "not_your_report", "Only their line manager books a check-in.")
    starts, ends = _times(args)
    minutes = int((ends - starts).total_seconds() // 60)
    return Card(
        "book_check_in",
        4,
        f"Book a check-in with {_name(ref)}",
        [("With", _name(ref)), ("When", when_spoken(starts)), ("Length", f"{minutes} minutes")],
        "Book",
        Request(
            "POST",
            "/perf/check-ins",
            {"employee_ref": ref, "starts_at": starts.isoformat(), "ends_at": ends.isoformat()},
        ),
        "/team",
        note="It starts as proposed; the Teams invite goes out when you schedule it.",
    )


def _check_in(policy: AccessMapPolicy, actor: Actor, args: dict[str, Any]):
    try:
        return check_in_service.get_visible(
            policy, actor, _uuid(args.get("check_in_id"), "a check-in")
        )
    except ProblemError:
        raise ProblemError(404, "not_found", "That is not a check-in you can see.") from None


def _reschedule_card(policy: AccessMapPolicy, actor: Actor, args: dict[str, Any]) -> Card:
    check_in = _check_in(policy, actor, args)
    if "reschedule" not in check_in_service.allowed_actions(policy, actor, check_in):
        raise _gone("Only the organiser moves a scheduled check-in.")
    starts, ends = _times(args)
    return Card(
        "reschedule_check_in",
        4,
        f"Move your check-in with {_name(check_in.employee_person_ref)}",
        [
            ("With", _name(check_in.employee_person_ref)),
            ("From", when_spoken(check_in.starts_at)),
            ("To", when_spoken(starts)),
        ],
        "Move",
        Request(
            "POST",
            f"/perf/check-ins/{check_in.id}/reschedule",
            {"starts_at": starts.isoformat(), "ends_at": ends.isoformat()},
        ),
        f"/check-ins/{check_in.id}",
        note="The Teams invite moves too.",
    )


def _confirm_summary_card(policy: AccessMapPolicy, actor: Actor, args: dict[str, Any]) -> Card:
    check_in = _check_in(policy, actor, args)
    if "confirm" not in check_in_service.allowed_actions(policy, actor, check_in):
        raise _gone("There is no summary waiting for you to confirm on this check-in.")
    summary = check_in_service.latest_summary(policy.session, check_in.id)
    comment = str(args.get("comment") or "").strip()[:4000]
    facts = [
        ("With", _name(check_in.manager_person_ref)),
        ("Held", when_spoken(check_in.starts_at)),
        ("Agreed actions", str(len(summary.actions)) if summary else "0"),
    ]
    if comment:
        facts.append(("Your comment", comment))
    return Card(
        "confirm_check_in_summary",
        3,
        "Confirm your check-in summary",
        facts,
        "Confirm",
        Request(
            "POST",
            f"/perf/check-ins/{check_in.id}/confirm",
            {"comment": comment} if comment else {},
        ),
        f"/check-ins/{check_in.id}",
        note="Read the summary on its page first. Confirming makes it evidence for its KPIs, "
        "and any recording's transcript is deleted.",
    )


def _body_of(draft: kpi_service.Draft) -> dict[str, Any]:
    """A KPI's content as the API takes it (`KpiBody`)."""
    body: dict[str, Any] = {}
    for name, value in draft.content.model_dump().items():
        if value is None:
            continue
        body[name] = (
            str(value)
            if isinstance(value, Decimal)
            else value.isoformat()
            if isinstance(value, date)
            else value
        )
    if draft.weight is not None:
        body["weight_percent"] = str(to_percent(draft.weight))
    if draft.parent_type and draft.parent_id:
        body["parent"] = {"type": draft.parent_type, "id": str(draft.parent_id)}
    return body


def _change_card(policy: AccessMapPolicy, actor: Actor, args: dict[str, Any]) -> Card:
    """A draft's values edited in place, or a mid-year change to an active KPI
    (with a reason; the agreed version stays in force until it is agreed)."""
    kpi = _kpi(policy, actor, args.get("kpi_id"))
    allowed = kpi_service.allowed_actions(policy, actor, kpi)
    if "edit" in allowed:
        editing, version = True, kpi_service.latest(kpi)
    elif "propose_change" in allowed:
        editing, version = False, kpi_service.in_force(kpi) or kpi_service.latest(kpi)
    else:
        raise _gone("That KPI can't be changed by you now.")
    draft = kpi_service.draft_of(version)
    content = draft.content.model_dump()
    weight = draft.weight
    changes: list[tuple[str, str]] = []
    for field_name, label in CHANGE_FIELDS.items():
        said = args.get(field_name)
        if said in (None, ""):
            continue
        number = _number(said, label.casefold())
        before, after = _measure(content[field_name], version.unit), _measure(number, version.unit)
        changes.append((label, f"{before} to {after}"))
        content[field_name] = number
    if args.get("weight") not in (None, ""):
        percent = _number(args["weight"], "weight")
        changes.append(("Weight", f"{_pct(weight)} to {plain(percent)}%"))
        weight = to_fraction(percent)
    if args.get("due_date") not in (None, ""):
        try:
            due = date.fromisoformat(str(args["due_date"]))
        except ValueError:
            raise ProblemError(422, "bad_value", "Say the due date.") from None
        old = content["due_date"].isoformat() if content["due_date"] else "Not set"
        changes.append(("Due date", f"{old} to {due.isoformat()}"))
        content["due_date"] = due
    if not changes:
        raise ProblemError(422, "nothing_changed", "Say what should change.")
    try:
        new = kpi_service.Draft(KpiContent(**content), weight, draft.parent_type, draft.parent_id)
    except ValidationError:
        raise ProblemError(422, "bad_value", "One of those values can't be used.") from None
    facts = [("KPI", version.name)]
    if kpi.owner_person_ref != actor.person_ref:
        facts.append(("Whose", _name(kpi.owner_person_ref)))
    facts += changes
    page = f"/kpis/{kpi.id}"
    if editing:
        kpi_service.check_draft(policy, kpi, new)
        return Card(
            "change_kpi",
            3,
            "Change your draft KPI",
            facts,
            "Save",
            Request("PATCH", f"/perf/kpis/{kpi.id}", {"content": _body_of(new)}),
            page,
            note="It stays a draft until you submit it.",
        )
    kpi_service.check_submittable(policy, kpi, new)
    reason = str(args.get("reason") or "").strip()[:1000]
    body: dict[str, Any] = {"content": _body_of(new)}
    if reason:
        body["reason"] = reason
        facts.append(("Reason", reason))
    return Card(
        "change_kpi",
        3,
        "Propose a mid-year change",
        facts,
        "Propose",
        Request("POST", f"/perf/kpis/{kpi.id}/changes", body),
        page,
        note="The agreed version stays in force until the manager agrees the change; "
        "both are kept.",
    )


def _give_team_kpi_card(policy: AccessMapPolicy, actor: Actor, args: dict[str, Any]) -> Card:
    try:
        team = team_kpi_service.get_visible(
            policy, actor, _uuid(args.get("team_kpi_id"), "a team KPI")
        )
    except ProblemError:
        raise ProblemError(404, "not_found", "That is not a team KPI you can see.") from None
    if team.owner_person_ref != actor.person_ref:
        raise _gone("Only the person who created this team KPI gives it.")
    ref = str(args.get("person_ref", ""))
    if ref not in team_kpi_service.scope_people(policy, team):
        raise ProblemError(422, "not_in_scope", team_kpi_service.REFUSALS["not_in_scope"])
    already = {
        k.owner_person_ref
        for k, _ in team_kpi_service.given_kpis(policy.session, team)
        if k.status != "closed"
    }
    if ref in already:
        raise ProblemError(422, "already_given", team_kpi_service.REFUSALS["already_given"])
    percent = _number(args.get("weight"), "weight")
    if team_kpi_service.weight_errors(policy.session, percent):
        raise ProblemError(422, "bad_weight", "That weight is outside the limits for one KPI.")
    return Card(
        "give_team_kpi",
        4,
        f"Give {team.name} to {_name(ref)}",
        [
            ("Team KPI", team.name),
            ("To", _name(ref)),
            ("Weight", f"{plain(percent)}%"),
            ("Target", _measure(team.target, team.unit)),
        ],
        "Give",
        Request(
            "POST",
            f"/perf/team-kpis/{team.id}/give",
            {"person_refs": [ref], "weight_percent": str(percent)},
        ),
        "/team",
        note="It arrives submitted, for their line manager to agree.",
    )


def _publish_card(policy: AccessMapPolicy, actor: Actor, args: dict[str, Any]) -> Card:
    try:
        card = scorecard_service.get_editable(
            policy, actor, _uuid(args.get("scorecard_id"), "a scorecard")
        )
    except ProblemError:
        raise ProblemError(404, "not_found", "That is not a scorecard you enter.") from None
    if card.status != "draft":
        raise _gone("It is published already.")
    total = scorecard_service.weight_total(card)
    if not card.lines:
        raise ProblemError(422, "no_lines", "Add a line before publishing it.")
    if total != Decimal(1):
        raise ProblemError(
            422, "weights_not_100", f"Its lines total {_pct(total)}; they must total 100%."
        )
    return Card(
        "publish_scorecard",
        3,
        f"Publish {card.name}",
        [("Scorecard", card.name), ("Lines", str(len(card.lines))), ("Weight total", _pct(total))],
        "Publish",
        Request("POST", f"/scorecards/{card.id}/publish", {}),
        f"/scorecards/{card.id}",
        note="Its lines become parents for people's KPIs.",
    )


def _read_card(policy: AccessMapPolicy, actor: Actor, args: dict[str, Any]) -> Card:
    found = policy.session.get(Notification, _uuid(args.get("notification_id"), "a notice"))
    if found is None or found.recipient_person_ref != actor.person_ref:
        raise ProblemError(404, "not_found", "That is not one of your notifications.")
    if found.read_at is not None:
        raise _gone("It is read already.")
    return Card(
        "mark_notification_read",
        3,
        "Mark a notification read",
        [("Notification", found.title)],
        "Mark read",
        Request("POST", f"/notifications/{found.id}/read", {}),
        "/notifications",
    )


BUILDERS = {
    "ask_feedback": _ask_card,
    "send_feedback": _feedback_card,
    "book_check_in": _book_card,
    "reschedule_check_in": _reschedule_card,
    "confirm_check_in_summary": _confirm_summary_card,
    "change_kpi": _change_card,
    "give_team_kpi": _give_team_kpi_card,
    "publish_scorecard": _publish_card,
    "mark_notification_read": _read_card,
}


def propose(policy: AccessMapPolicy, actor: Actor, kind: str, args: dict[str, Any]) -> Card:
    """A signed card for the person to confirm, or the problem with it."""
    card = build(policy, actor, kind, args)
    card.proposal = sign(actor.person_ref, kind, args)
    _, _, card.expires_at = open_signed(card.proposal, actor.person_ref)
    return card


def reopen(policy: AccessMapPolicy, actor: Actor, token: str) -> Card:
    """The card again, checked against the database now (the browser shows
    this, never anything the model said)."""
    kind, args, expires = open_signed(token, actor.person_ref)
    card = build(policy, actor, kind, args)
    card.proposal, card.expires_at = token, expires
    return card


def kpi_named(
    policy: AccessMapPolicy, actor: Actor, said: str, among: list[Any]
) -> tuple[Any, list[str]]:
    """The one KPI a spoken name means among these, else the candidates' names."""
    words = said.strip().casefold()
    if not words:
        return None, [views.current_version(k).name for k in among][:5]
    exact = [k for k in among if views.current_version(k).name.casefold() == words]
    if len(exact) == 1:
        return exact[0], []
    found = [
        k
        for k in among
        if words in views.current_version(k).name.casefold()
        or words in person_name(k.owner_person_ref).display_name.casefold()
    ]
    if len(found) == 1:
        return found[0], []
    return None, [views.current_version(k).name for k in (found or among)][:5]
