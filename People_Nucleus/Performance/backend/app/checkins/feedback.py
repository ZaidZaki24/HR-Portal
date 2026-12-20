"""Feedback (plain BRD section 6; plan R2-2A): the four kinds, asking named
people for feedback on a KPI, and the twice-yearly upward pulse.

Who may give and see what is the access policy's (`_check_feedback`; C-01,
C-02, C-08 as built until the BRD author rules); this module asks it for
every item and never decides access itself. Owner's answers of 9 and 11 Oct
2026 (docs/open_items.md):

- Feedback is never edited or deleted once given; the giver always sees what
  they gave (A-31). A correction is a new item.
- A peer chooses whether the employee sees their name; the choice starts on
  "shown" and is about the employee only: the manager always sees it (A-48).
- Any feedback may name one of the person's KPIs; none is required. Feedback
  given in answer to a request is tagged to the request's KPI (A-60).
- The KPI's owner or their line manager asks named people (A-34); they are
  reminded after 5 and 10 working days (A-36; `feedback_reminders.py`).
- Upward: two rounds a year whose dates the CPO sets (A-46). One answer per
  direct report per round. The manager sees the answers' texts together, with
  no names or dates, in a shuffled order, and only at three or more answers
  (A-47, C-02). Three is fixed by the BRD, not a setting.
- Notices (A-50): the person it is about, for manager and peer feedback; the
  manager once when a round reaches three answers; nothing for a
  self-reflection or a single upward answer.
"""

import random
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.checkins.models import FeedbackItem, FeedbackRequest, FeedbackRequestRecipient
from app.goals import kpis
from app.goals.models import Kpi
from app.platform import audit, notifications, runtime_settings
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import (
    FEEDBACK_KIND,
    KIND_FEEDBACK_ASK,
    KIND_FEEDBACK_REQUEST,
    KIND_MANAGER_FEEDBACK,
    KIND_PEER_FEEDBACK,
    KIND_SELF_REFLECTION,
    KIND_UPWARD_COMBINED,
    AccessMapPolicy,
)
from app.platform.models import AccessMapEntry
from app.platform.people_source import get_people_directory
from app.platform.problems import FieldError, ProblemError
from app.platform.units import person_name
from app.platform.working_days import PAKISTAN

KINDS = tuple(FEEDBACK_KIND)
UPWARD_MIN_ANSWERS = 3  # section 6; fixed by the BRD, not a setting (C-02)
MAX_ASKED = 20
KIND_LABELS = {
    "self_reflection": "self-reflection",
    "manager": "manager feedback",
    "peer": "peer feedback",
    "upward": "upward feedback",
}


def today_pk(now: datetime | None = None) -> date:
    return (now or datetime.now(UTC)).astimezone(PAKISTAN).date()


def _invalid(code: str, field: str, message: str) -> ProblemError:
    return ProblemError(
        422,
        code,
        "Some answers need changing.",
        [FieldError(field=field, code=code, message=message)],
    )


def resource(kind: str, about_ref: str, giver_ref: str | None) -> Resource:
    return Resource(
        DataClass.FEEDBACK,
        subject_person_ref=about_ref,
        unit_ref=None,
        kind=FEEDBACK_KIND[kind],
        author_person_ref=giver_ref,
    )


def kpi_name(kpi: Kpi) -> str:
    return kpis.latest(kpi).name


# ---- upward rounds (A-46) ----------------------------------------------------------------


@dataclass(frozen=True)
class Round:
    id: str  # "2027-H1"
    opens: date
    closes: date

    def is_open(self, day: date) -> bool:
        return self.opens <= day <= self.closes


def rounds(session: Session) -> list[Round]:
    """The rounds the CPO has set, H1 first."""
    found = []
    for half in (1, 2):
        window = runtime_settings.get(session, f"upward_pulse_h{half}")
        if window is not None:
            found.append(Round(f"{window.opens.year}-H{half}", window.opens, window.closes))
    return found


def open_round(session: Session, day: date) -> Round | None:
    return next((r for r in rounds(session) if r.is_open(day)), None)


def upward_answers(session: Session, manager_ref: str, round_id: str) -> list[FeedbackItem]:
    return list(
        session.scalars(
            select(FeedbackItem).where(
                FeedbackItem.kind == "upward",
                FeedbackItem.receiver_person_ref == manager_ref,
                FeedbackItem.upward_round == round_id,
            )
        )
    )


def answered_upward(session: Session, giver_ref: str, manager_ref: str, round_id: str) -> bool:
    return bool(
        session.scalar(
            select(func.count()).where(
                FeedbackItem.kind == "upward",
                FeedbackItem.giver_person_ref == giver_ref,
                FeedbackItem.receiver_person_ref == manager_ref,
                FeedbackItem.upward_round == round_id,
            )
        )
    )


# ---- giving ----------------------------------------------------------------------------------


def _kpi_readable(policy: AccessMapPolicy, actor: Actor, owner_ref: str) -> bool:
    """Whether the giver may see the person's goals, by role. Break-glass does
    not count: tagging feedback is not an investigation (A-19)."""
    if owner_ref == actor.person_ref:
        return True
    return owner_ref in policy.people_in(policy.visible(actor, DataClass.GOALS))


def _open_ask(
    session: Session, request_id: uuid.UUID, person_ref: str
) -> tuple[FeedbackRequest, FeedbackRequestRecipient] | None:
    request = session.get(FeedbackRequest, request_id)
    if request is None:
        return None
    recipient = session.scalar(
        select(FeedbackRequestRecipient).where(
            FeedbackRequestRecipient.request_id == request_id,
            FeedbackRequestRecipient.person_ref == person_ref,
        )
    )
    if recipient is None:
        return None
    return request, recipient


def give(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    kind: str,
    about: str,
    text: str,
    kpi_id: uuid.UUID | None = None,
    show_name: bool | None = None,
    request_id: uuid.UUID | None = None,
    now: datetime | None = None,
    check_only: bool = False,
) -> FeedbackItem | None:
    """Give one piece of feedback. `check_only`: every rule is checked and
    nothing is kept (None), for the tone check that comes before sending."""
    session = policy.session
    me = actor.person_ref
    if policy.entry(about) is None:
        raise _invalid("not_yours_to_give", "about", "Choose someone in the organisation.")
    if kind != "peer" and show_name:
        raise _invalid(
            "show_name_peer_only", "show_name", "Only peer feedback can hide or show your name."
        )
    if not policy.check(actor, Action.CREATE, resource(kind, about, me)).allowed:
        raise _invalid(
            "not_yours_to_give", "kind", f"You cannot give {KIND_LABELS[kind]} to this person."
        )

    request = recipient = None
    if request_id is not None:
        found = _open_ask(session, request_id, me)
        if found is None or found[0].subject_person_ref != about:
            raise _invalid("not_asked", "request_id", "You were not asked for this feedback.")
        request, recipient = found
        if recipient.answered_item_id is not None:
            raise ProblemError(409, "already_answered", "You have already answered this request.")
        if kind not in ("peer", "manager"):
            raise _invalid("not_asked", "kind", "Answer a request with peer or manager feedback.")
        kpi_id = request.kpi_id  # A-60: always tagged to the request's KPI

    if kpi_id is not None:
        kpi = session.get(Kpi, kpi_id)
        from_request = request is not None and request.kpi_id == kpi_id
        if (
            kpi is None
            or kpi.owner_person_ref != about
            or not (from_request or _kpi_readable(policy, actor, about))
        ):
            raise _invalid("kpi_not_theirs", "kpi_id", "Choose one of this person's KPIs.")

    round_id = None
    if kind == "upward":
        current = open_round(session, today_pk(now))
        if current is None:
            raise _invalid("no_open_round", "kind", "Upward feedback is not open just now.")
        if answered_upward(session, me, about, current.id):
            raise ProblemError(
                409, "already_answered", "You have already given upward feedback this round."
            )
        round_id = current.id
    if check_only:
        return None

    item = FeedbackItem(
        kind=kind,
        giver_person_ref=me,
        receiver_person_ref=about,
        kpi_id=kpi_id,
        text=text,
        # A-48: a peer's name is shown unless they untick it.
        show_name=(True if show_name is None else show_name) if kind == "peer" else False,
        request_id=request.id if request else None,
        upward_round=round_id,
    )
    session.add(item)
    session.flush()
    if recipient is not None:
        recipient.answered_item_id = item.id
        session.flush()
    audit.record(
        session,
        who=audit.person(me),
        action="create",
        subject_type="feedback_item",
        subject_id=str(item.id),
        # Never the text: the audit log is read more widely than feedback.
        detail={"kind": kind, "about": about, "request_id": str(request.id) if request else None},
    )
    _tell(session, item)
    return item


def _tell(session: Session, item: FeedbackItem) -> None:
    """A-50: who is told that feedback was given."""
    if item.kind in ("manager", "peer"):
        named = item.kind == "manager" or item.show_name
        who = person_name(item.giver_person_ref).display_name if named else "A colleague"
        notifications.notify(
            session,
            recipient=item.receiver_person_ref,
            kind="feedback_received",
            title=f"New {KIND_LABELS[item.kind]}",
            body=f"{who} gave you feedback. It is in My performance.",
            link_path="/?view=feedback",
            subject_type="feedback_item",
            subject_id=str(item.id),
        )
    elif item.kind == "upward" and item.upward_round:
        answers = len(upward_answers(session, item.receiver_person_ref, item.upward_round))
        key = f"{item.upward_round}:{item.receiver_person_ref}"
        if answers >= UPWARD_MIN_ANSWERS and not notifications.already_sent(
            session, item.receiver_person_ref, "upward_round_ready", "upward_round", key
        ):
            notifications.notify(
                session,
                recipient=item.receiver_person_ref,
                kind="upward_round_ready",
                title="Your upward feedback is ready to read",
                body=(
                    f"{UPWARD_MIN_ANSWERS} or more of your team have answered this round. "
                    "You see their answers together, without names."
                ),
                link_path="/feedback?tab=upward",
                subject_type="upward_round",
                subject_id=key,
            )


# ---- reading ---------------------------------------------------------------------------------


@dataclass(frozen=True)
class Shown:
    item: FeedbackItem
    giver_shown: bool  # false: a peer hid their name from the person it is about
    kpi_name: str | None


def _may_read(policy: AccessMapPolicy, actor: Actor, item: FeedbackItem) -> bool:
    return policy.check(
        actor, Action.READ, resource(item.kind, item.receiver_person_ref, item.giver_person_ref)
    ).allowed


def readable_about(
    policy: AccessMapPolicy,
    actor: Actor,
    people: set[str] | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
) -> list[FeedbackItem]:
    """Every item the actor may read: what they gave (A-31) and what the
    policy lets them see by role, optionally only about `people` and given in
    [since, until). Newest first."""
    me = actor.person_ref
    candidates: set[str] = set()
    for kind in (KIND_SELF_REFLECTION, KIND_PEER_FEEDBACK, KIND_MANAGER_FEEDBACK):
        candidates |= policy.people_in(policy.visible_feedback(actor, kind))
    if people is not None:
        candidates &= people
    stmt = select(FeedbackItem).where(
        or_(FeedbackItem.receiver_person_ref.in_(candidates), FeedbackItem.giver_person_ref == me)
    )
    if people is not None:
        stmt = stmt.where(FeedbackItem.receiver_person_ref.in_(people))
    if since is not None:
        stmt = stmt.where(FeedbackItem.created_at >= since)
    if until is not None:
        stmt = stmt.where(FeedbackItem.created_at < until)
    stmt = stmt.order_by(FeedbackItem.created_at.desc(), FeedbackItem.id)
    return [item for item in session_scalars(policy, stmt) if _may_read(policy, actor, item)]


def session_scalars(policy: AccessMapPolicy, stmt) -> list[FeedbackItem]:
    return list(policy.session.scalars(stmt))


def list_items(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    about: str | None = None,
    kind: str | None = None,
    kpi_id: uuid.UUID | None = None,
    plan_year: int | None = None,
) -> list[Shown]:
    """`plan_year`: only feedback given in that year, Pakistan time (as the
    team list counts it, A-58), for screens that show one plan year."""
    since = until = None
    if plan_year is not None:
        since = datetime(plan_year, 1, 1, tzinfo=PAKISTAN)
        until = datetime(plan_year + 1, 1, 1, tzinfo=PAKISTAN)
    items = readable_about(policy, actor, {about} if about else None, since=since, until=until)
    if kind is not None:
        items = [i for i in items if i.kind == kind]
    if kpi_id is not None:
        items = [i for i in items if i.kpi_id == kpi_id]
    names = _kpi_names(policy.session, {i.kpi_id for i in items if i.kpi_id})
    return [
        Shown(
            item=i,
            giver_shown=not (
                i.kind == "peer"
                and not i.show_name
                and actor.person_ref == i.receiver_person_ref
                and actor.person_ref != i.giver_person_ref
            ),
            kpi_name=names.get(i.kpi_id) if i.kpi_id else None,
        )
        for i in items
    ]


def _kpi_names(session: Session, ids: set[uuid.UUID]) -> dict[uuid.UUID, str]:
    if not ids:
        return {}
    return {k.id: kpi_name(k) for k in session.scalars(select(Kpi).where(Kpi.id.in_(ids)))}


# ---- the combined upward view (A-47) -----------------------------------------------------------


@dataclass(frozen=True)
class UpwardView:
    manager_ref: str
    round_id: str | None
    answers: int
    texts: list[str] | None  # None below three answers
    rounds: list[str]  # rounds with answers, newest first, and the open one
    open_round: Round | None


def upward_view(
    policy: AccessMapPolicy,
    actor: Actor,
    manager_ref: str,
    round_id: str | None = None,
    now: datetime | None = None,
) -> UpwardView:
    session = policy.session
    decision = policy.check(
        actor,
        Action.READ,
        Resource(DataClass.FEEDBACK, manager_ref, None, KIND_UPWARD_COMBINED, None),
    )
    if not decision.allowed:
        raise ProblemError(404, "not_found")
    current = open_round(session, today_pk(now))
    with_answers = sorted(
        set(
            session.scalars(
                select(FeedbackItem.upward_round).where(
                    FeedbackItem.kind == "upward", FeedbackItem.receiver_person_ref == manager_ref
                )
            )
        ),
        reverse=True,
    )
    known = list(dict.fromkeys(([current.id] if current else []) + with_answers))
    chosen = round_id or (known[0] if known else None)
    answers = upward_answers(session, manager_ref, chosen) if chosen else []
    texts = None
    if len(answers) >= UPWARD_MIN_ANSWERS:
        texts = [a.text for a in sorted(answers, key=lambda a: str(a.id))]
        # Stable for the round, so the order means nothing and stays put.
        random.Random(f"{manager_ref}:{chosen}").shuffle(texts)  # noqa: S311 (an order, not a secret)
    return UpwardView(manager_ref, chosen, len(answers), texts, known, current)


# ---- asking for feedback (A-34) ------------------------------------------------------------------


def _request_resource(request_or_owner: str, requester: str | None) -> Resource:
    return Resource(DataClass.FEEDBACK, request_or_owner, None, KIND_FEEDBACK_REQUEST, requester)


def ask(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    kpi_id: uuid.UUID,
    person_refs: list[str],
    message: str | None,
) -> FeedbackRequest:
    session = policy.session
    me = actor.person_ref
    kpi = session.get(Kpi, kpi_id)
    if kpi is None or not _kpi_readable(policy, actor, kpi.owner_person_ref):
        raise _invalid("kpi_not_found", "kpi_id", "Choose a KPI you can see.")
    owner = kpi.owner_person_ref
    if not policy.check(actor, Action.CREATE, _request_resource(owner, me)).allowed:
        raise ProblemError(
            403, "forbidden", "Only the KPI's owner or their manager can ask for feedback on it."
        )
    people = list(dict.fromkeys(p.strip() for p in person_refs if p.strip()))
    if not people:
        raise _invalid("validation_failed", "person_refs", "Name at least one person.")
    if len(people) > MAX_ASKED:
        raise _invalid(
            "validation_failed", "person_refs", f"Ask at most {MAX_ASKED} people at once."
        )
    for person in people:
        if policy.entry(person) is None:
            raise _invalid(
                "not_in_organisation", "person_refs", "Everyone asked must be in the organisation."
            )
        if person in (owner, me):
            raise _invalid(
                "asked_oneself",
                "person_refs",
                "Ask other people: not the KPI's owner and not yourself.",
            )

    request = FeedbackRequest(
        requester_person_ref=me, subject_person_ref=owner, kpi_id=kpi.id, message=message or None
    )
    session.add(request)
    session.flush()
    session.add_all(FeedbackRequestRecipient(request_id=request.id, person_ref=p) for p in people)
    session.flush()
    audit.record(
        session,
        who=audit.person(me),
        action="create",
        subject_type="feedback_request",
        subject_id=str(request.id),
        detail={"kpi_id": str(kpi.id), "about": owner, "asked": people},
    )
    name, about_name = kpi_name(kpi), person_name(owner).display_name
    asker = person_name(me).display_name
    for person in people:
        notifications.notify(
            session,
            recipient=person,
            kind="feedback_requested",
            title=f"{asker} asks for your feedback",
            body=f"On {about_name}'s KPI “{name}”.",
            link_path=f"/feedback/new?about={owner}&request={request.id}",
            subject_type="feedback_request",
            subject_id=str(request.id),
        )
    return request


def recipients(session: Session, request_id: uuid.UUID) -> list[FeedbackRequestRecipient]:
    return list(
        session.scalars(
            select(FeedbackRequestRecipient)
            .where(FeedbackRequestRecipient.request_id == request_id)
            .order_by(FeedbackRequestRecipient.person_ref)
        )
    )


def may_read_request(policy: AccessMapPolicy, actor: Actor, request: FeedbackRequest) -> bool:
    return policy.check(
        actor,
        Action.READ,
        _request_resource(request.subject_person_ref, request.requester_person_ref),
    ).allowed


def get_request(
    policy: AccessMapPolicy, actor: Actor, request_id: uuid.UUID
) -> tuple[FeedbackRequest, bool]:
    """The request and whether the caller sees it whole (requester, owner,
    owner's manager) or only as one person asked (their own ask). 404 otherwise."""
    request = policy.session.get(FeedbackRequest, request_id)
    if request is None:
        raise ProblemError(404, "not_found")
    if may_read_request(policy, actor, request):
        return request, True
    if (
        _open_ask(policy.session, request.id, actor.person_ref) is not None
        and policy.check(
            actor,
            Action.READ,
            Resource(DataClass.FEEDBACK, actor.person_ref, None, KIND_FEEDBACK_ASK, None),
        ).allowed
    ):
        return request, False
    raise ProblemError(404, "not_found")


@dataclass(frozen=True)
class Requests:
    made: list[FeedbackRequest]
    about_me: list[FeedbackRequest]
    about_my_team: list[FeedbackRequest]
    asked_of_me: list[tuple[FeedbackRequest, FeedbackRequestRecipient]]


def requests_for(policy: AccessMapPolicy, actor: Actor) -> Requests:
    session = policy.session
    me = actor.person_ref
    newest = FeedbackRequest.created_at.desc()
    made = list(
        session.scalars(
            select(FeedbackRequest)
            .where(FeedbackRequest.requester_person_ref == me)
            .order_by(newest)
        )
    )
    about_me = list(
        session.scalars(
            select(FeedbackRequest)
            .where(
                FeedbackRequest.subject_person_ref == me, FeedbackRequest.requester_person_ref != me
            )
            .order_by(newest)
        )
    )
    reports = set(
        session.scalars(select(AccessMapEntry.person_ref).where(AccessMapEntry.manager_ref == me))
    )
    team = [
        r
        for r in session.scalars(
            select(FeedbackRequest)
            .where(
                FeedbackRequest.subject_person_ref.in_(reports),
                FeedbackRequest.requester_person_ref != me,
            )
            .order_by(newest)
        )
        if may_read_request(policy, actor, r)
    ]
    asked = list(
        session.execute(
            select(FeedbackRequest, FeedbackRequestRecipient)
            .join(
                FeedbackRequestRecipient, FeedbackRequestRecipient.request_id == FeedbackRequest.id
            )
            .where(FeedbackRequestRecipient.person_ref == me)
            .order_by(newest)
        )
    )
    return Requests(made, about_me, team, asked)


# ---- what the give form offers ---------------------------------------------------------


@dataclass(frozen=True)
class Options:
    about: str
    kinds: list[str]
    kpis: list[tuple[uuid.UUID, str]]
    open_round: Round | None
    answered_round: bool
    asks: list[
        tuple[FeedbackRequest, str]
    ]  # open asks of the caller about this person, with KPI name


def give_options(
    policy: AccessMapPolicy, actor: Actor, about: str, now: datetime | None = None
) -> Options:
    session = policy.session
    if policy.entry(about) is None:
        raise ProblemError(404, "not_found")
    me = actor.person_ref
    current = open_round(session, today_pk(now))
    kinds = []
    for kind in KINDS:
        if not policy.check(actor, Action.CREATE, resource(kind, about, me)).allowed:
            continue
        if kind == "upward" and (
            current is None or answered_upward(session, me, about, current.id)
        ):
            continue
        kinds.append(kind)
    owned = []
    if _kpi_readable(policy, actor, about):
        owned = [
            (k.id, kpi_name(k))
            for k in session.scalars(
                select(Kpi)
                .where(Kpi.owner_person_ref == about, Kpi.status != "closed")
                .order_by(Kpi.plan_year.desc(), Kpi.created_at)
            )
        ]
    asks = []
    for request, recipient in requests_for(policy, actor).asked_of_me:
        if request.subject_person_ref == about and recipient.answered_item_id is None:
            kpi = session.get(Kpi, request.kpi_id)
            asks.append((request, kpi_name(kpi) if kpi else ""))
    return Options(
        about=about,
        kinds=kinds,
        kpis=owned,
        open_round=current,
        answered_round=bool(current and answered_upward(session, me, about, current.id)),
        asks=asks,
    )


def people(policy: AccessMapPolicy, actor: Actor, q: str, limit: int = 20) -> list[str]:
    """Colleagues the caller may give feedback to, by name: anyone in the
    organisation but themselves (section 6: "anyone who wants to")."""
    text = q.strip()
    if not text:
        return []
    found = [
        p.ref for p in get_people_directory().search(text, limit + 1) if p.ref != actor.person_ref
    ]
    known = set(
        policy.session.scalars(
            select(AccessMapEntry.person_ref).where(AccessMapEntry.person_ref.in_(found))
        )
    )
    return [p for p in found if p in known][:limit]
