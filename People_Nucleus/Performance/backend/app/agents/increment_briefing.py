"""The Increment Agent, slice 2: the briefing of a pay review sheet (plan
R3-4C; plain BRD sections 10 and 11; Developer BRD AGT-04 *; owner's answers
A-307 to A-311).

- For one sheet of the newest pay review desk (R3-4B), in plain words: how
  many people, what the recommendations and the finals cost, the spread of
  the finals, who was lifted to a minimum or changed by the manager, and how
  many people are flagged. Every figure is copied from the sheet's own
  calculations and the desk's checks; the words are the local-only task
  `increment.briefing` (written rules; nothing leaves the backend). It
  describes and never says what to set: the manager decides (A-262).
- The named flags are not model output. They are worked out here by rules and
  attached to the people after the words are written (A-308, A-309):
  1. far from peers: the same budget, job code, grade (after any promotion) and
     rating with compa-ratios more than `cr_gap_points` apart (A-263);
  2. rated one of `low_cr_ratings` with a compa-ratio under `low_cr_line`;
  3. odd awards: R3-4B's own ordering check on the finals, on either side of a
     pair ("gets less than ...", "gets more than ...").
  The first two use slice 1's pure functions, so the counts there and the
  names here cannot disagree. Nothing here is worked out again from pay: the
  rating, grade and compa-ratio are the desk's recommendations' own.
- Who may read it (A-307): whoever sees the sheet. It covers and names only
  people whose pay the reader may read today (the pay record's own rule, each
  look logged as on the sheet); anyone else on the sheet is left out and
  counted. Another person in an odd-award pair is named only to a reader who
  may read their pay; to anyone else they are "someone", with no figure ever.
- Never an input: a protected characteristic. Nothing in app/salary_review
  imports this module (tests/test_data_boundaries.py).
"""

import uuid
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agents import runtime
from app.agents.increment_agent import (
    FlagPerson,
    enabled,
    far_apart_groups,
    flag_rules,
    money_text,
    plain,
    shown,
    under_the_line,
)
from app.agents.increment_task import BRIEFING, BarFacts, BriefingRequest
from app.pay import records
from app.platform.access import Actor, Decision
from app.platform.access_policy import COMMIT_READS, AccessMapPolicy
from app.platform.people_source import get_people_directory
from app.platform.problems import ProblemError
from app.reward import rules
from app.reward.models import Calculation
from app.salary_review import desk as desks
from app.salary_review.models import SalaryReviewDesk

PAGE = "pay_review_briefing"
MOST_OTHERS = 5  # the others of an odd award that are named

ODD_WORDS = {
    ("rating", "less"): "gets less than someone with a lower rating in the same compa-ratio band",
    ("rating", "more"): "gets more than someone with a higher rating in the same compa-ratio band",
    ("compa_ratio", "less"): "gets less than someone with the same rating and a higher compa-ratio",
    ("compa_ratio", "more"): "gets more than someone with the same rating and a lower compa-ratio",
}


@dataclass(frozen=True)
class PersonFlag:
    """One flag on a person of the sheet, as the reader may see it."""

    person_ref: str
    kind: str  # far_apart | under_the_line | gets_less | gets_more
    words: str
    cr: str | None = None  # their own compa-ratio, to one decimal (the first two kinds)
    others: tuple[str, ...] = ()  # the other side of an odd award, only those the reader may read
    others_total: int = 0  # how many others in all (never their figures)


@dataclass(frozen=True)
class BriefSentence:
    kind: str  # facts | flags
    text: str
    source: str


@dataclass
class Briefing:
    plan_year: int
    sheet_id: uuid.UUID
    enabled: bool
    final: bool  # the desk is signed off: nothing changes now
    sentences: list[BriefSentence] = field(default_factory=list)
    note: str | None = None  # why there are no sentences
    flags: list[PersonFlag] = field(default_factory=list)
    not_covered: int = 0  # people on the sheet whose pay the reader may not read
    flag_rules: rules.IncrementFlags | None = None
    flag_version: int | None = None


# ---- the flags -------------------------------------------------------------------------------


def desk_people(session: Session, rows: list[desks.Row]) -> list[FlagPerson]:
    """Everyone on the desk as the flags read them: the rating, budget and
    grade band the recommendation kept, the grade (after any promotion) and
    compa-ratio from its calculation, the job code from the pay record."""
    figures: dict[uuid.UUID, tuple[str, Decimal]] = {}
    ids = [r.rec.calculation_id for r in rows]
    if ids:
        found = session.execute(
            select(
                Calculation.id,
                Calculation.inputs["grade"].astext,
                Calculation.output["cr"].astext,
            ).where(Calculation.id.in_(ids))
        )
        for calculation_id, grade, cr in found:
            if grade is not None and cr is not None:
                figures[calculation_id] = (grade, Decimal(cr))
    directory = get_people_directory()
    people: list[FlagPerson] = []
    for row in rows:
        rec = row.rec
        record = directory.pay_record(rec.person_ref)
        figure = figures.get(rec.calculation_id)
        if record is None or record.job_code is None or figure is None:
            continue
        people.append(
            FlagPerson(
                budget=(rec.budget_entity_ref, rec.currency),
                grade_band=rec.grade_band,
                job_code=record.job_code,
                grade=figure[0],
                rating=rec.rating,
                cr=figure[1],
                ref=rec.person_ref,
            )
        )
    return people


def peer_flags(
    session: Session,
    all_rows: list[desks.Row],
    mine: set[str],
    found: rules.IncrementFlags,
) -> list[PersonFlag]:
    """Flags 1 and 2 (A-263, A-267) for the sheet's people, by slice 1's rules."""
    people = desk_people(session, all_rows)
    size = {p.ref: len(group) for group in far_apart_groups(people, found) for p in group}
    flags: list[PersonFlag] = []
    for p in sorted(people, key=lambda p: p.ref):
        if p.ref not in mine:
            continue
        if p.ref in size:
            flags.append(
                PersonFlag(
                    p.ref,
                    "far_apart",
                    f"has a compa-ratio of {shown(p.cr)}; {size[p.ref]} people share their job, "
                    f"grade and rating, and their compa-ratios are more than "
                    f"{plain(found.cr_gap_points)} points apart",
                    cr=shown(p.cr),
                )
            )
        if under_the_line(p, found):
            flags.append(
                PersonFlag(
                    p.ref,
                    "under_the_line",
                    f"is rated {p.rating} with a compa-ratio of {shown(p.cr)}, under "
                    f"{plain(found.low_cr_line)}",
                    cr=shown(p.cr),
                )
            )
    return flags


def odd_awards(
    policy: AccessMapPolicy,
    actor: Actor,
    desk: SalaryReviewDesk,
    all_rows: list[desks.Row],
    mine: set[str],
    decide: Callable[[str], Decision],
    page: str = PAGE,
) -> list[PersonFlag]:
    """Flag 3 (A-309): R3-4B's ordering check on the finals, the pairs that
    have one of the sheet's people in. The other side is named only when the
    reader may read their pay."""
    ratings, crs = desks.orders(policy.session, desk)
    tally: dict[tuple[str, str, str], list[str]] = defaultdict(list)
    for pair in desks.ordering_flags(all_rows, ratings, crs, involving=mine):
        less, more = pair.lower.rec.person_ref, pair.higher.rec.person_ref
        if less in mine:
            tally[(less, "less", pair.why)].append(more)
        if more in mine:
            tally[(more, "more", pair.why)].append(less)
    flags: list[PersonFlag] = []
    for (ref, side, why), others in sorted(tally.items()):
        named = [o for o in sorted(others) if decide(o).allowed][:MOST_OTHERS]
        for other in named:
            records.log_read(policy, actor, other, decide(other), page)
        flags.append(
            PersonFlag(
                ref,
                f"gets_{side}",
                ODD_WORDS[(why, side)],
                others=tuple(named),
                others_total=len(others),
            )
        )
    return flags


# ---- the briefing ----------------------------------------------------------------------------


def _bar_facts(rows: list[desks.Row]) -> tuple[BarFacts, ...]:
    found = []
    for bar in desks.bars(rows):
        used = (
            shown(Decimal(bar.spend_minor) * 100 / Decimal(bar.budget_minor))
            if bar.budget_minor > 0
            else None
        )
        found.append(
            BarFacts(
                currency=bar.currency,
                people=bar.people,
                recommended_cost=money_text(bar.budget_minor, bar.currency),
                final_cost=money_text(bar.spend_minor, bar.currency),
                used_percent=used,
                over=bar.over,
            )
        )
    return tuple(found)


def _lifted(session: Session, rows: list[desks.Row]) -> int:
    count = 0
    for row in rows:
        calculation = session.get(Calculation, row.calculation_id)
        if calculation is not None and calculation.output.get("lifted_by_floor"):
            count += 1
    return count


def briefing(
    policy: AccessMapPolicy, actor: Actor, year: int, sheet_id: uuid.UUID, page: str = PAGE
) -> Briefing:
    """The Increment Agent's briefing of a sheet and the named flags, for
    whoever sees the sheet (A-307); 404 for anyone else. `page` is what the
    audit entry for a look at someone's pay says it was for."""
    session = policy.session
    desk, state = desks._sheet(policy, year, sheet_id)
    if not desks.sees_sheet(policy, actor, state):
        raise ProblemError(404, "not_found")
    final = bool(desks.sign_offs(session, desk))
    if not enabled(policy, actor):
        return Briefing(year, state.sheet.id, enabled=False, final=final)
    all_rows = desks.rows_of(session, desk)
    on_sheet = [r for r in all_rows if r.rec.sheet_id == state.sheet.id]
    decisions: dict[str, Decision] = {}

    def decide(ref: str) -> Decision:
        if ref not in decisions:
            decisions[ref] = records.decision(policy, actor, ref, year)
        return decisions[ref]

    rows: list[desks.Row] = []
    for row in on_sheet:
        ref = row.rec.person_ref
        if decide(ref).allowed:
            rows.append(row)
            records.log_read(policy, actor, ref, decide(ref), page)
    found = Briefing(
        year,
        state.sheet.id,
        enabled=True,
        final=final,
        not_covered=len(on_sheet) - len(rows),
    )
    if not rows:
        found.note = "You may not read the pay of anyone on this sheet, so there is no briefing."
        return found
    mine = {r.rec.person_ref for r in rows}
    flag_found, version = flag_rules(session, year)
    found.flag_rules, found.flag_version = flag_found, version
    if flag_found is not None:
        found.flags += peer_flags(session, all_rows, mine, flag_found)
    found.flags += odd_awards(policy, actor, desk, all_rows, mine, decide, page)
    found.flags.sort(key=lambda f: (f.person_ref, f.kind))
    finals = [r.final_percent for r in rows]
    request = BriefingRequest(
        plan_year=year,
        desk_no=desk.desk_no,
        where=desks.NEXT_WORDS[state.next],
        people=len(rows),
        not_covered=found.not_covered,
        bars=_bar_facts(rows),
        lowest=shown(min(finals)),
        highest=shown(max(finals)),
        lifted=_lifted(session, rows),
        changed=sum(1 for r in rows if r.adjustment is not None),
        promoted=sum(1 for r in rows if r.rec.promoted),
        far_apart=len({f.person_ref for f in found.flags if f.kind == "far_apart"}),
        under_the_line=len({f.person_ref for f in found.flags if f.kind == "under_the_line"}),
        odd_awards=len({f.person_ref for f in found.flags if f.kind.startswith("gets_")}),
        flags_set=flag_found is not None,
        gap_points=None if flag_found is None else plain(flag_found.cr_gap_points),
        line=None if flag_found is None else plain(flag_found.low_cr_line),
        low_ratings=() if flag_found is None else tuple(flag_found.low_cr_ratings),
    )
    called = runtime.try_call(policy, actor, BRIEFING, request)
    if called is None:
        found.note = "The Increment Agent could not brief this sheet just now."
    else:
        sources = called.answer.sources
        found.sentences = [
            BriefSentence(s["kind"], s["text"], sources.get(str(i), ""))
            for i, s in enumerate(called.answer.result)
        ]
    # A-264: every call is logged. A read commits only what asks to be kept
    # (app.db.finish_request); the call is written with the look.
    session.info[COMMIT_READS] = True
    return found
