"""Feedback resources (docs/api_contract.md, "Feedback"; plan R2-2A).

Who may give and see what is the access policy's; anything the caller may not
see answers 404. Feedback is never edited (A-31), so there is no PUT. Every
write needs an Idempotency-Key (T-14). The Feedback Agent checks tone and
specificity before feedback about someone else is sent (plan R2-2C).
"""

import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, StringConstraints

from app.agents import feedback_agent
from app.agents.routes import AgentConfidence, Source
from app.checkins import feedback
from app.checkins.models import FeedbackRequest, FeedbackRequestRecipient
from app.goals.models import Kpi
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.idempotency import Idempotency, idempotency
from app.platform.people_source import get_people_directory
from app.platform.units import PersonName, person_name, unit_name

router = APIRouter(prefix="/perf", tags=["feedback"])

Kind = Literal["self_reflection", "manager", "peer", "upward"]
TEXT_MAX = 4000
FeedbackText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=TEXT_MAX)
]
Message = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]
PersonRefText = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)
]


class KpiRef(BaseModel):
    id: uuid.UUID
    name: str


class FeedbackItemOut(BaseModel):
    id: uuid.UUID
    kind: Kind
    about: PersonName
    # Null when a peer chose not to show their name to the person it is about (A-48).
    giver: PersonName | None
    # The giver's own choice, shown to them; false for kinds other than peer.
    show_name: bool
    kpi: KpiRef | None
    text: str
    created_at: datetime
    request_id: uuid.UUID | None
    upward_round: str | None
    given_by_me: bool


class FeedbackList(BaseModel):
    items: list[FeedbackItemOut]


class GiveFeedback(BaseModel):
    kind: Kind
    about: PersonRefText
    text: FeedbackText
    kpi_id: uuid.UUID | None = None
    # Peer only. Left out: shown (A-48).
    show_name: bool | None = None
    request_id: uuid.UUID | None = None
    # The tone check the giver has seen (A-66): the feedback is sent as it
    # stands, and whether it is the rewrite, their own words or an edit is
    # recorded. Left out: the check runs first.
    tone_suggestion_id: uuid.UUID | None = None


class ToneFinding(BaseModel):
    about: Literal["tone", "specificity"]
    detail: str


class ToneReview(BaseModel):
    """The Feedback Agent has something to suggest before this feedback is
    sent (F32). Nothing was saved. Send again with `tone_suggestion_id` and
    the text to send: the rewrite, an edit, or the original as written."""

    needs_review: Literal[True] = True
    suggestion_id: uuid.UUID
    findings: list[ToneFinding]
    rewrite: str | None
    sources: list[Source]
    confidence: AgentConfidence
    provider: str


class RoundOut(BaseModel):
    id: str
    opens: date
    closes: date


class UpwardViewOut(BaseModel):
    manager: PersonName
    round: str | None
    answers: int
    min_answers: int
    # The answers' texts, without names or dates, shuffled; null below min_answers (A-47).
    texts: list[str] | None
    rounds: list[str]
    open_round: RoundOut | None


class AskOut(BaseModel):
    request_id: uuid.UUID
    requester: PersonName
    kpi: KpiRef
    message: str | None


class GiveOptions(BaseModel):
    about: PersonName
    kinds: list[Kind]  # what the caller may give this person now
    kpis: list[KpiRef]  # the person's KPIs the caller may see, for the optional tag (A-60)
    open_round: RoundOut | None
    answered_round: bool
    asks: list[AskOut]  # the caller's unanswered asks about this person


class PersonOption(BaseModel):
    person_ref: str
    display_name: str
    unit_name: str | None


class Asked(BaseModel):
    person: PersonName
    answered: bool


class RequestOut(BaseModel):
    id: uuid.UUID
    requester: PersonName
    about: PersonName
    kpi: KpiRef
    message: str | None
    # Everyone asked, for the requester, the KPI's owner and their manager;
    # only the caller's own ask for a person asked.
    asked: list[Asked]
    created_at: datetime
    allowed_actions: list[Literal["answer"]]


class AskedOfMe(BaseModel):
    request_id: uuid.UUID
    requester: PersonName
    about: PersonName
    kpi: KpiRef
    message: str | None
    answered: bool
    created_at: datetime


class RequestLists(BaseModel):
    made: list[RequestOut]
    about_me: list[RequestOut]
    about_my_team: list[RequestOut]
    asked_of_me: list[AskedOfMe]


class AskForFeedback(BaseModel):
    kpi_id: uuid.UUID
    person_refs: list[PersonRefText] = Field(min_length=1, max_length=feedback.MAX_ASKED)
    message: Message | None = None


# ---- shaping ---------------------------------------------------------------------------------


def _round(r: feedback.Round | None) -> RoundOut | None:
    return RoundOut(id=r.id, opens=r.opens, closes=r.closes) if r else None


def _item(actor: Actor, shown: feedback.Shown) -> FeedbackItemOut:
    i = shown.item
    mine = i.giver_person_ref == actor.person_ref
    return FeedbackItemOut(
        id=i.id,
        kind=i.kind,  # type: ignore[arg-type]
        about=person_name(i.receiver_person_ref),
        giver=person_name(i.giver_person_ref) if shown.giver_shown else None,
        show_name=i.show_name,
        kpi=KpiRef(id=i.kpi_id, name=shown.kpi_name or "") if i.kpi_id else None,
        text=i.text,
        created_at=i.created_at,
        request_id=i.request_id,
        upward_round=i.upward_round,
        given_by_me=mine,
    )


def _kpi_ref(policy: AccessMapPolicy, kpi_id: uuid.UUID) -> KpiRef:
    kpi = policy.session.get(Kpi, kpi_id)
    return KpiRef(id=kpi_id, name=feedback.kpi_name(kpi) if kpi else "")


def _request(
    policy: AccessMapPolicy, actor: Actor, request: FeedbackRequest, whole: bool = True
) -> RequestOut:
    asked = feedback.recipients(policy.session, request.id)
    mine = [r for r in asked if r.person_ref == actor.person_ref]
    shown = asked if whole else mine
    return RequestOut(
        id=request.id,
        requester=person_name(request.requester_person_ref),
        about=person_name(request.subject_person_ref),
        kpi=_kpi_ref(policy, request.kpi_id),
        message=request.message,
        asked=[
            Asked(person=person_name(r.person_ref), answered=r.answered_item_id is not None)
            for r in shown
        ],
        created_at=request.created_at,
        allowed_actions=["answer"] if mine and mine[0].answered_item_id is None else [],
    )


def _asked_of_me(
    policy: AccessMapPolicy, request: FeedbackRequest, recipient: FeedbackRequestRecipient
) -> AskedOfMe:
    return AskedOfMe(
        request_id=request.id,
        requester=person_name(request.requester_person_ref),
        about=person_name(request.subject_person_ref),
        kpi=_kpi_ref(policy, request.kpi_id),
        message=request.message,
        answered=recipient.answered_item_id is not None,
        created_at=request.created_at,
    )


# ---- feedback ------------------------------------------------------------------------------------


@router.get("/feedback", operation_id="listFeedback")
def list_feedback(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    about: Annotated[str | None, Query(max_length=64)] = None,
    kind: Kind | None = None,
    kpi_id: uuid.UUID | None = None,
    plan_year: Annotated[int | None, Query(ge=2000, le=2100)] = None,
) -> FeedbackList:
    """Feedback the caller may see (section 6; C-01, C-02, C-08 as built),
    plus what they gave (A-31), newest first. A single upward answer is seen
    by its giver only. `plan_year`: only what was given in that year."""
    shown = feedback.list_items(
        policy, actor, about=about, kind=kind, kpi_id=kpi_id, plan_year=plan_year
    )
    return FeedbackList(items=[_item(actor, s) for s in shown])


@router.post(
    "/feedback",
    operation_id="giveFeedback",
    status_code=201,
    responses={200: {"model": ToneReview}},
)
def give_feedback(
    body: GiveFeedback,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> FeedbackItemOut | ToneReview:
    """Give feedback of one kind. `422 not_yours_to_give`, `show_name_peer_only`,
    `kpi_not_theirs`, `no_open_round`, `not_asked`, `not_your_suggestion`,
    `outcome_recorded`; `409 already_answered`. Never edited afterwards (A-31).

    Peer, manager and upward feedback is first checked for tone and
    specificity by the Feedback Agent (F32; A-66, A-72). If it has something
    to suggest, the answer is `200` with a `ToneReview` and nothing is saved;
    otherwise, and whenever the agent is off or cannot answer (A-74), the
    feedback is saved at once (`201`)."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    answers = {
        "kind": body.kind,
        "about": body.about,
        "text": body.text,
        "kpi_id": body.kpi_id,
        "show_name": body.show_name,
        "request_id": body.request_id,
    }
    if body.tone_suggestion_id is None:
        # Every rule first, so a rewrite is never offered for feedback that
        # could not be sent anyway.
        feedback.give(policy, actor, **answers, check_only=True)
        review = feedback_agent.check_tone(policy, actor, body.kind, body.text)
        if review is not None:
            shown = ToneReview(
                suggestion_id=review.suggestion.id,
                findings=[ToneFinding(about=f.about, detail=f.detail) for f in review.findings],  # type: ignore[arg-type]
                rewrite=review.rewrite,
                sources=[Source(part="What was checked", source="Your own words.")],
                confidence=AgentConfidence(
                    level=review.confidence.level, reason=review.confidence.reason
                ),
                provider=review.provider,
            )
            return idem.done(200, shown)  # type: ignore[return-value]
    item = feedback.give(policy, actor, **answers)
    if body.tone_suggestion_id is not None:
        feedback_agent.tone_used(policy, actor, body.tone_suggestion_id, body.text)
    kpi_name = feedback.kpi_name(policy.session.get(Kpi, item.kpi_id)) if item.kpi_id else None
    out = _item(actor, feedback.Shown(item=item, giver_shown=True, kpi_name=kpi_name))
    return idem.done(201, out)  # type: ignore[return-value]


@router.get("/feedback/options", operation_id="getFeedbackOptions")
def get_feedback_options(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    about: Annotated[str, Query(min_length=1, max_length=64)],
) -> GiveOptions:
    """What the caller may give this person now, for the Give feedback form."""
    found = feedback.give_options(policy, actor, about)
    return GiveOptions(
        about=person_name(about),
        kinds=found.kinds,  # type: ignore[arg-type]
        kpis=[KpiRef(id=i, name=n) for i, n in found.kpis],
        open_round=_round(found.open_round),
        answered_round=found.answered_round,
        asks=[
            AskOut(
                request_id=r.id,
                requester=person_name(r.requester_person_ref),
                kpi=KpiRef(id=r.kpi_id, name=name),
                message=r.message,
            )
            for r, name in found.asks
        ],
    )


@router.get("/feedback/people", operation_id="searchFeedbackPeople")
def search_feedback_people(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    q: Annotated[str, Query(max_length=100)] = "",
) -> list[PersonOption]:
    """Colleagues by name, to give feedback to or ask: anyone but the caller,
    at most 20; name and unit only."""
    directory = get_people_directory()
    out = []
    for ref in feedback.people(policy, actor, q):
        person = directory.get(ref)
        if person is not None:
            out.append(
                PersonOption(
                    person_ref=ref,
                    display_name=person.display_name,
                    unit_name=unit_name(person.unit_ref),
                )
            )
    return out


@router.get("/feedback/upward/{manager_ref}", operation_id="getUpwardFeedback")
def get_upward_feedback(
    manager_ref: str,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    round: Annotated[str | None, Query(max_length=16)] = None,  # noqa: A002 (the contract's name)
) -> UpwardViewOut:
    """The combined upward view: that manager only (C-02). The texts, without
    names or dates, appear only at three or more answers (A-47)."""
    view = feedback.upward_view(policy, actor, manager_ref, round)
    return UpwardViewOut(
        manager=person_name(manager_ref),
        round=view.round_id,
        answers=view.answers,
        min_answers=feedback.UPWARD_MIN_ANSWERS,
        texts=view.texts,
        rounds=view.rounds,
        open_round=_round(view.open_round),
    )


# ---- requests (A-34) ---------------------------------------------------------------------


@router.get("/feedback-requests", operation_id="listFeedbackRequests")
def list_feedback_requests(
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> RequestLists:
    """Requests the caller made, requests about them and about their direct
    reports, and what they were asked."""
    found = feedback.requests_for(policy, actor)
    return RequestLists(
        made=[_request(policy, actor, r) for r in found.made],
        about_me=[_request(policy, actor, r) for r in found.about_me],
        about_my_team=[_request(policy, actor, r) for r in found.about_my_team],
        asked_of_me=[_asked_of_me(policy, r, rec) for r, rec in found.asked_of_me],
    )


@router.post("/feedback-requests", operation_id="askForFeedback", status_code=201)
def ask_for_feedback(
    body: AskForFeedback,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    idem: Annotated[Idempotency, Depends(idempotency)],
) -> RequestOut:
    """Ask named people for feedback on a KPI: its owner or their line manager
    (A-34). Reminders follow after 5 and 10 working days (A-36).
    `422 kpi_not_found`, `not_in_organisation`, `asked_oneself`."""
    if (replay := idem.begin(body)) is not None:
        return replay  # type: ignore[return-value]
    request = feedback.ask(
        policy, actor, kpi_id=body.kpi_id, person_refs=body.person_refs, message=body.message
    )
    return idem.done(201, _request(policy, actor, request))  # type: ignore[return-value]


@router.get("/feedback-requests/{request_id}", operation_id="getFeedbackRequest")
def get_feedback_request(
    request_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> RequestOut:
    """One request: whole for the requester, the KPI's owner and their
    manager; a person asked sees their own ask only. 404 for anyone else."""
    request, whole = feedback.get_request(policy, actor, request_id)
    return _request(policy, actor, request, whole)
