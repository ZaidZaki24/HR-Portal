"""The Calibration Agent through the API (docs/api_contract.md, "Ratings: the
Calibration Agent and the fairness test"; plan R3-2C; A-250, A-251): one
person's evidence pack, and the skew flags of a calibration room's group.

The pack is for whoever has a step in the person's rating; anyone else gets
404. Its parts follow the rules each already has: feedback words and check-in
summaries only to whoever may read them today, counts to everyone the pack is
for. The flags are the rules' and the prompts are questions for a meeting:
neither ever names a rating to give. The skew is asked for beside the room
(GET /ratings/{year}/calibration), never inside it, so the room works the same
with the agent off.
"""

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel

from app.agents import calibration_evidence as evidence
from app.agents import calibration_flag_records  # noqa: F401 (registers the flags' refresher)
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.units import PersonName, person_name, unit_name
from app.ratings import calibration, cycle, guardrails
from app.ratings.calibration_routes import ALL, CalibrationShare, GroupKey, _one
from app.ratings.calibration_routes import FLAG_WORDS as SHARE_FLAG_WORDS
from app.ratings.models import RatingFlag
from app.ratings.routes import Code, WhatOut, Year, what_out

router = APIRouter(prefix="/ratings", tags=["ratings"])

FlagKind = Literal["above_evidence", "below_evidence", "repeat", "override", "thin_evidence"]
FLAG_WORDS = guardrails.FLAG_KIND_WORDS
FEEDBACK_WORDS = {
    "manager": "Manager feedback",
    "peer": "Peer feedback",
    "self_reflection": "Self-reflection",
}
SOURCE_WORDS = {"system": "Locked in this system", "enable": "ENABLE's final rating"}


class EvidenceFeedbackOut(BaseModel):
    id: uuid.UUID
    kind: Literal["manager", "peer", "self_reflection"]
    kind_words: str
    giver: PersonName | None  # None: a peer who hid their name from the person
    kpi_name: str | None
    text: str
    given_at: datetime


class EvidenceCheckInOut(BaseModel):
    id: uuid.UUID
    manager: PersonName
    confirmed_at: datetime | None
    went_well: str
    to_improve: str


class EvidencePastOut(BaseModel):
    plan_year: int
    code: Code
    label: str | None  # ENABLE's own words, never expanded (A-223)
    source: Literal["system", "enable"]
    source_words: str


class EvidenceFlagOut(BaseModel):
    kind: FlagKind
    kind_words: str
    words: str
    sources: list[str]


FlagStatus = Literal["open", "acted_on", "dismissed", "cleared"]


class EvidenceFlagRecordOut(BaseModel):
    """A flag kept as a record (plan R3-2D slice 2): closed by a named person
    with one line, or cleared once its facts no longer hold."""

    id: uuid.UUID
    kind: FlagKind
    kind_words: str
    words: str
    sources: list[str]
    status: FlagStatus
    status_words: str
    raised_at: datetime
    closed_by: PersonName | None
    closed_at: datetime | None
    note: str | None


class EvidencePromptOut(BaseModel):
    flag: FlagKind
    text: str
    source: str


class EvidencePackOut(BaseModel):
    plan_year: int
    person: PersonName
    enabled: bool  # False: the Calibration Agent is off for the caller's entity
    off_message: str | None
    rating: Code | None  # as it stands
    requested: Code | None  # the manager's or the skip-level's newest
    what: WhatOut | None  # the KPI results, as the rating shows them
    what_score: Decimal | None  # the score the flags read, one decimal
    feedback_count: int  # confirmed feedback from others this year, whoever reads the words
    feedback: list[EvidenceFeedbackOut]  # the items the caller may read
    check_in_count: int  # confirmed check-ins this year
    check_ins: list[EvidenceCheckInOut]  # the summaries the caller may read
    history: list[EvidencePastOut]  # the last three years, newest first
    rules_version: int | None  # the year's calibration_flags; None: no flags set
    flags: list[EvidenceFlagOut]  # the open ones
    flag_records: list[EvidenceFlagRecordOut]  # newest first, once a rating is given
    may_close_flags: bool  # the caller holds the rating's stage (slice 2)
    prompts: list[EvidencePromptOut]
    prompts_note: str | None


def pack_out(policy: AccessMapPolicy, found: evidence.Pack) -> EvidencePackOut:
    session = policy.session
    if not found.enabled:
        return EvidencePackOut(
            plan_year=found.plan_year,
            person=person_name(found.person_ref),
            enabled=False,
            off_message=evidence.off_message(),
            rating=None,
            requested=None,
            what=None,
            what_score=None,
            feedback_count=0,
            feedback=[],
            check_in_count=0,
            check_ins=[],
            history=[],
            rules_version=None,
            flags=[],
            flag_records=[],
            may_close_flags=False,
            prompts=[],
            prompts_note=None,
        )
    return EvidencePackOut(
        plan_year=found.plan_year,
        person=person_name(found.person_ref),
        enabled=True,
        off_message=None,
        rating=found.rating,  # type: ignore[arg-type]
        requested=found.requested,  # type: ignore[arg-type]
        what=what_out(session, found.plan_year, found.person_ref, can_level=False),
        what_score=None
        if found.what_score is None
        else evidence.calibration.shown(found.what_score),
        feedback_count=found.feedback_count,
        feedback=[
            EvidenceFeedbackOut(
                id=f.item.id,
                kind=f.item.kind,  # type: ignore[arg-type]
                kind_words=FEEDBACK_WORDS[f.item.kind],
                giver=person_name(f.item.giver_person_ref) if f.giver_shown else None,
                kpi_name=f.kpi_name,
                text=f.item.text,
                given_at=f.item.created_at,
            )
            for f in found.feedback
        ],
        check_in_count=found.check_in_count,
        check_ins=[
            EvidenceCheckInOut(
                id=c.check_in.id,
                manager=person_name(c.check_in.manager_person_ref),
                confirmed_at=c.check_in.confirmed_at,
                went_well=c.went_well,
                to_improve=c.to_improve,
            )
            for c in found.check_ins
        ],
        history=[
            EvidencePastOut(
                plan_year=p.year,
                code=p.code,  # type: ignore[arg-type]
                label=p.label,
                source=p.source,  # type: ignore[arg-type]
                source_words=SOURCE_WORDS[p.source],
            )
            for p in found.history
        ],
        rules_version=found.rules_version,
        flags=[
            EvidenceFlagOut(
                kind=f.kind,  # type: ignore[arg-type]
                kind_words=FLAG_WORDS[f.kind],
                words=f.words,
                sources=list(f.sources),
            )
            for f in found.flags
        ],
        flag_records=[flag_record_out(r) for r in reversed(found.flag_records)],
        may_close_flags=found.may_close_flags,
        prompts=[
            EvidencePromptOut(flag=p.flag, text=p.text, source=p.source)  # type: ignore[arg-type]
            for p in found.prompts
        ],
        prompts_note=found.prompts_note,
    )


def flag_record_out(row: RatingFlag) -> EvidenceFlagRecordOut:
    return EvidenceFlagRecordOut(
        id=row.id,
        kind=row.kind,  # type: ignore[arg-type]
        kind_words=FLAG_WORDS[row.kind],
        words=row.words,
        sources=list(row.sources),
        status=row.status,  # type: ignore[arg-type]
        status_words=guardrails.FLAG_STATUS_WORDS[row.status],
        raised_at=row.raised_at,
        closed_by=person_name(row.closed_by) if row.closed_by else None,
        closed_at=row.closed_at,
        note=row.note,
    )


@router.get("/{plan_year}/people/{person_ref}/evidence", operation_id="getEvidencePack")
def get_evidence_pack(
    plan_year: Year,
    person_ref: str,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> EvidencePackOut:
    """One person's evidence pack, for whoever has a step in their rating;
    404 for anyone else. The look is logged as a look at the rating."""
    found = evidence.pack(policy, actor, plan_year, person_ref, request.url.path)
    return pack_out(policy, found)


@router.get("/{plan_year}/mine/evidence", operation_id="getMyEvidencePack")
def get_my_evidence_pack(
    plan_year: Year,
    request: Request,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> EvidencePackOut:
    """The person's own pack, from their rating's release date (plan R3-2D
    slice 2): the evidence as their own rules let them read it, no flags and
    no questions; 404 before release."""
    found = evidence.own_pack(policy, actor, plan_year, request.url.path)
    return pack_out(policy, found)


# ---- skew in a calibration room's group -------------------------------------------------------

SkewBy = Literal["manager", "unit", "grade", "service"]
SKEW_WORDS = {
    "manager": "By manager",
    "unit": "By unit",
    "grade": "By grade",
    "service": "By length of service",
}


class CalibrationSkewOut(BaseModel):
    """A part of the group off the agreed curve (A-251): counts only, worked
    out by the rules, never by a model."""

    by: SkewBy
    by_words: str
    label: str
    people: int  # with a rating
    shares: list[CalibrationShare]  # the ratings off the curve


class CalibrationSkew(BaseModel):
    plan_year: int
    group: str
    department: str | None
    flags_on: bool  # False: the Calibration Agent is off for the caller's entity
    off_message: str | None
    rules_version: int | None  # the year's calibration_flags; None: none set
    curve_set: bool  # the rating scale has an agreed curve
    skew: list[CalibrationSkewOut]


def _skew_label(by: str, key: str) -> str:
    if by == "manager":
        return f"Reporting to {person_name(key).display_name}"
    if by == "unit":
        return unit_name(key) or key
    if by == "grade":
        return f"Grade {key}"
    return key  # a length-of-service band, already in words


def skew_out(found: evidence.Skew) -> CalibrationSkewOut:
    return CalibrationSkewOut(
        by=found.by,  # type: ignore[arg-type]
        by_words=SKEW_WORDS[found.by],
        label=found.label,
        people=found.people,
        shares=[
            CalibrationShare(
                code=sh.code,  # type: ignore[arg-type]
                count=sh.count,
                percent=_one(sh.percent),
                target=sh.target,
                difference=_one(sh.difference),
                flag=sh.flag,  # type: ignore[arg-type]
                flag_words=SHARE_FLAG_WORDS.get(sh.flag) if sh.flag else None,
            )
            for sh in found.shares
        ],
    )


@router.get("/{plan_year}/calibration/skew", operation_id="getCalibrationSkew")
def get_calibration_skew(
    plan_year: Year,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
    group: Annotated[GroupKey | None, Query()] = None,
    department: Annotated[GroupKey | None, Query()] = None,
) -> CalibrationSkew:
    """The parts of a calibration room's group (by manager, unit, grade and
    length of service) that sit off the agreed curve; 404 for a group the
    caller does not calibrate. Counts only."""
    session = policy.session
    cycle.plan_year_row(session, plan_year)
    chosen, department = calibration.chosen_group(
        calibration.groups(policy, actor, plan_year), group, department
    )
    key = ALL if chosen.unit_ref is None else chosen.unit_ref
    found_curve = calibration.curve(session, plan_year)
    curve_set = found_curve is not None and found_curve.targets is not None
    if not evidence.enabled(policy, actor):
        return CalibrationSkew(
            plan_year=plan_year,
            group=key,
            department=department,
            flags_on=False,
            off_message=evidence.off_message(),
            rules_version=None,
            curve_set=curve_set,
            skew=[],
        )
    rules_found, version = evidence.flag_rules(session, plan_year)
    found: list[evidence.Skew] = []
    if rules_found is not None and found_curve is not None:
        states = calibration.group_states(policy, plan_year, chosen.unit_ref, department)
        found = evidence.skew(session, plan_year, states, found_curve, rules_found, _skew_label)
    return CalibrationSkew(
        plan_year=plan_year,
        group=key,
        department=department,
        flags_on=True,
        off_message=None,
        rules_version=version,
        curve_set=curve_set,
        skew=[skew_out(s) for s in found],
    )
