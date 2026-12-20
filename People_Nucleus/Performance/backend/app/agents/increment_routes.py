"""The Increment Agent through the API (docs/api_contract.md, "Salary review";
plan R3-4C; owner's answers A-262 to A-268 and A-307 to A-311).

Slice 1, one read: a build's options compared in plain words for each
salary-review budget, beside the year's pay-equity flags as counts per grade
band. For the matrix's readers only (A-264); anyone else 404.

Slice 2, one read: the briefing of a pay review sheet in plain words, with the
flags named for the people the reader may read (A-307 to A-310); for whoever
sees the sheet, anyone else 404.

Nothing is written, so there is no Idempotency-Key.
"""

import uuid
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Path
from pydantic import BaseModel

from app.agents import increment_agent as agent
from app.agents import increment_briefing as briefing_agent
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.auth import current_actor, get_policy
from app.platform.people_source import get_people_directory
from app.platform.units import PersonName, person_name

router = APIRouter(prefix="/pay/salary-review", tags=["salary review"])

Year = Annotated[int, Path(ge=2020, le=2100)]


class IncrementSentenceOut(BaseModel):
    option: Literal["A", "B", "C"]
    kind: Literal["facts", "difference", "approved"]
    text: str
    source: str  # what it was copied from, in words


class IncrementBandFlagsOut(BaseModel):
    grade_band: str
    cr_gap_groups: int  # job, grade, currency and rating groups far apart
    cr_gap_people: int  # everyone in those groups
    low_cr_people: int  # rated one of the rule's ratings, under its line


class IncrementBudgetOut(BaseModel):
    entity_ref: str
    entity_name: str
    currency: Literal["PKR", "USD"]
    sentences: list[IncrementSentenceOut]
    note: str | None  # the agent could not write its comparison just now
    flags: list[IncrementBandFlagsOut]


class IncrementFlagRulesOut(BaseModel):
    version_no: int
    cr_gap_points: Decimal
    min_group: int
    low_cr_line: Decimal
    low_cr_ratings: list[str]


class IncrementExplanationOut(BaseModel):
    plan_year: int
    build_id: uuid.UUID
    build_no: int
    mode: Literal["final", "what_if"]
    enabled: bool  # False: the Increment Agent is off for the caller's entity
    off_message: str | None
    budgets: list[IncrementBudgetOut]
    flag_rules: IncrementFlagRulesOut | None  # None: no increment flags set
    flags_basis: Literal["locked", "as_it_stands"] | None  # as_it_stands: not final
    flags_note: str | None  # why there are no flags


def explanation_out(found: agent.Explanation) -> IncrementExplanationOut:
    flags = found.flags
    rules_out = None
    if flags is not None and flags.rules is not None and flags.version is not None:
        rules_out = IncrementFlagRulesOut(
            version_no=flags.version,
            cr_gap_points=flags.rules.cr_gap_points,
            min_group=flags.rules.min_group,
            low_cr_line=flags.rules.low_cr_line,
            low_cr_ratings=list(flags.rules.low_cr_ratings),
        )
    directory = get_people_directory()
    return IncrementExplanationOut(
        plan_year=found.plan_year,
        build_id=found.build.id,
        build_no=found.build.build_no,
        mode=found.build.mode,  # type: ignore[arg-type]
        enabled=found.enabled,
        off_message=None if found.enabled else agent.off_message(),
        budgets=[
            IncrementBudgetOut(
                entity_ref=b.entity_ref,
                entity_name=directory.entity_name(b.entity_ref) or b.entity_ref,
                currency=b.currency,  # type: ignore[arg-type]
                sentences=[
                    IncrementSentenceOut(
                        option=s.option,  # type: ignore[arg-type]
                        kind=s.kind,  # type: ignore[arg-type]
                        text=s.text,
                        source=s.source,
                    )
                    for s in b.sentences
                ],
                note=b.note,
                flags=[
                    IncrementBandFlagsOut(
                        grade_band=f.grade_band,
                        cr_gap_groups=f.cr_gap_groups,
                        cr_gap_people=f.cr_gap_people,
                        low_cr_people=f.low_cr_people,
                    )
                    for f in b.flags
                ],
            )
            for b in found.budgets
        ],
        flag_rules=rules_out,
        flags_basis=flags.basis if flags else None,  # type: ignore[arg-type]
        flags_note=flags.note if flags else None,
    )


@router.get("/{plan_year}/builds/{build_id}/explanation", operation_id="getSalaryReviewExplanation")
def get_explanation(
    plan_year: Year,
    build_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> IncrementExplanationOut:
    """The Increment Agent's comparison of a build's options and the year's
    pay-equity flags (counts only), for Rewards, the CPO, the Group CEO and
    the People Committee; 404 for anyone else."""
    return explanation_out(agent.explain(policy, actor, plan_year, build_id))


# ---- slice 2: the briefing of a pay review sheet (A-307 to A-310) ---------------------------


class BriefingSentenceOut(BaseModel):
    kind: Literal["facts", "flags"]
    text: str
    source: str  # what it was copied from, in words


class BriefingFlagOut(BaseModel):
    person: PersonName
    kind: Literal["far_apart", "under_the_line", "gets_less", "gets_more"]
    words: str  # read after the person's name
    cr: Decimal | None  # their own compa-ratio, one decimal (the first two kinds)
    others: list[PersonName]  # the other side of an odd award, only those the caller may read
    others_total: int  # how many others in all; never their figures


class PayReviewBriefingOut(BaseModel):
    plan_year: int
    sheet_id: uuid.UUID
    enabled: bool  # False: the Increment Agent is off for the caller's entity
    off_message: str | None
    final: bool  # True: the desk is signed off and nothing changes now
    sentences: list[BriefingSentenceOut]
    note: str | None  # why there are no sentences
    flags: list[BriefingFlagOut]  # named only for people whose pay the caller may read
    not_covered: int  # people on the sheet whose pay the caller may not read, left out
    flag_rules: IncrementFlagRulesOut | None  # None: no increment flags set


def briefing_out(found: briefing_agent.Briefing) -> PayReviewBriefingOut:
    rules_found = found.flag_rules
    rules_out = None
    if rules_found is not None and found.flag_version is not None:
        rules_out = IncrementFlagRulesOut(
            version_no=found.flag_version,
            cr_gap_points=rules_found.cr_gap_points,
            min_group=rules_found.min_group,
            low_cr_line=rules_found.low_cr_line,
            low_cr_ratings=list(rules_found.low_cr_ratings),
        )
    return PayReviewBriefingOut(
        plan_year=found.plan_year,
        sheet_id=found.sheet_id,
        enabled=found.enabled,
        off_message=None if found.enabled else agent.off_message(),
        final=found.final,
        sentences=[
            BriefingSentenceOut(
                kind=s.kind,  # type: ignore[arg-type]
                text=s.text,
                source=s.source,
            )
            for s in found.sentences
        ],
        note=found.note,
        flags=[
            BriefingFlagOut(
                person=person_name(f.person_ref),
                kind=f.kind,  # type: ignore[arg-type]
                words=f.words,
                cr=None if f.cr is None else Decimal(f.cr),
                others=[person_name(o) for o in f.others],
                others_total=f.others_total,
            )
            for f in found.flags
        ],
        not_covered=found.not_covered,
        flag_rules=rules_out,
    )


@router.get("/{plan_year}/desk/sheets/{sheet_id}/briefing", operation_id="getPayReviewBriefing")
def get_briefing(
    plan_year: Year,
    sheet_id: uuid.UUID,
    actor: Annotated[Actor, Depends(current_actor)],
    policy: Annotated[AccessMapPolicy, Depends(get_policy)],
) -> PayReviewBriefingOut:
    """The Increment Agent's briefing of a pay review sheet: plain words from
    the sheet's own calculations, and the flags named for the people the
    caller may read (A-307 to A-310). For whoever sees the sheet; 404 for
    anyone else. It describes and never says what to set."""
    return briefing_out(briefing_agent.briefing(policy, actor, plan_year, sheet_id))
