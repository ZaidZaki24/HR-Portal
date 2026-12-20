"""The Increment Agent, slice 1 (plan R3-4C; plain BRD sections 10 and 11;
Developer BRD AGT-04 *; owner's answers A-262 to A-268).

- The comparison of a build's options: for each salary-review budget, the
  facts of every option copied from its `merit_matrix` calculation (spend
  against budget, the spread, the people lifted to a minimum, the smallest
  gap between ratings, the weights Rewards gave, the problems), put into
  plain words by the local-only task `increment.options` (A-268). It never
  says which option to choose; the CPO decides (A-244).
- The pay-equity flags, worked out by the year's `increment_flags` rules and
  never by a model (A-263, A-267): live, on everyone a build would place in
  the review today (R3-4A's `population`, the benchmark in force, the year's
  rules), on the locked ratings once the CPO locks them and before that on
  the ratings as they stand, marked not final (A-266). Counted per budget and
  grade band: never a name, a salary or a compa-ratio of anyone (A-244).
- Readers are the matrix's (A-264): Rewards, the CPO, the Group CEO and the
  People Committee (`builds.may_read`); anyone else 404. Switched off for
  the viewer's entity, it shows nothing (R-07). Every call is logged
  (`agent_call`); the text is not kept or counted.
- Never an input: any protected characteristic (AGT-13 *; the four-fifths
  test on outcomes is a separate test's, A-253). Nothing in
  app/reward or app/salary_review imports this module, and nothing here
  changes a number (tests/test_data_boundaries.py).
- Slice 2 (A-262) adds the briefing for each manager, named flags for a
  manager's own people and the odd-award flags, from R3-4B's records.
"""

import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from sqlalchemy.orm import Session

from app.agents import runtime
from app.agents.increment_task import OPTIONS, OptionFacts, OptionsRequest
from app.paydata import service as paydata
from app.platform.access import Actor
from app.platform.access_policy import COMMIT_READS, AccessMapPolicy
from app.platform.people_source import get_people_directory
from app.platform.problems import ProblemError
from app.ratings import cycle
from app.reward import plan_years, rules
from app.salary_review import builds, population
from app.salary_review.models import SalaryReviewBuild, SalaryReviewMatrix

AGENT = "increment"
ONE_PLACE = Decimal("0.1")
PROBLEM_WORDS = {
    "band_empty": "a grade band with budget has nobody in it",
    "minimums_exceed_budget": "the minimum increases alone cost more than the band's budget",
    "band_cannot_spend": "the band cannot spend its budget: every cell is 'no increase'",
}


def enabled(policy: AccessMapPolicy, actor: Actor) -> bool:
    return runtime.enabled(policy.session, AGENT, runtime.entity_of(policy, actor))


def off_message() -> str:
    from app.agents import registry

    return registry.spec(AGENT).off_message


def may_read(policy: AccessMapPolicy, actor: Actor) -> bool:
    """The matrix's readers (A-264): Finance, who sees the approved totals
    only, does not see the agent."""
    return builds.may_read(policy, actor)


def flag_rules(session: Session, year: int) -> tuple[rules.IncrementFlags | None, int | None]:
    row = plan_years.rules_in_force(session, year).get("increment_flags")
    if row is None:
        return None, None
    return rules.IncrementFlags.model_validate(row.content), row.version_no


def money_text(minor: int, currency: str) -> str:
    """ "PKR 3,000,000" for 300000000 minor units, as the screen writes it
    (web/src/lib/format.ts formatMoney): digits only, never rounded."""
    sign = "-" if minor < 0 else ""
    whole, cents = divmod(abs(minor), 100)
    return f"{currency} {sign}{whole:,}" + (f".{cents:02d}" if cents else "")


def shown(value: Any) -> str:
    """A percentage or points to one decimal, half up, as the Salary review
    tab shows them (salary_review.routes.shown)."""
    return str(Decimal(str(value)).quantize(ONE_PLACE, rounding=ROUND_HALF_UP))


def plain(value: Any) -> str:
    """A weight as Rewards gave it: 1.5, 1, 0.4."""
    found = Decimal(str(value)).normalize()
    return format(found, "f")


# ---- the facts of each option ----------------------------------------------------------------


def option_facts(session: Session, matrix: SalaryReviewMatrix) -> OptionFacts:
    calculation = builds.calculation_of(session, matrix)
    out, given = calculation.output, calculation.inputs
    spread = out["spread"]
    ratings, crs = given["ratings"], given["cr_bands"]
    gap = out["checks"]["smallest_rating_gap"]
    problems = [
        f"{b['grade_band']}: {PROBLEM_WORDS.get(b['problem'], b['problem'])}"
        for b in out["bands"]
        if b["problem"]
    ]
    return OptionFacts(
        option=matrix.option,
        budget=money_text(matrix.budget_minor, matrix.currency),
        spend=money_text(matrix.spend_minor, matrix.currency),
        within_tolerance=matrix.within_tolerance,
        off_by=None
        if matrix.within_tolerance
        else money_text(abs(out["difference_minor"]), matrix.currency),
        people=matrix.people,
        lowest=shown(spread["min"]) if spread else None,
        highest=shown(spread["max"]) if spread else None,
        average=shown(spread["average"]) if spread else None,
        lifted=matrix.lifted_by_floor,
        smallest_gap=None if gap is None else shown(gap),
        top_rating_weight=plain(given["rating_weights"][ratings[0]]),
        bottom_rating_weight=plain(given["rating_weights"][ratings[-1]]),
        low_cr_weight=plain(given["cr_weights"][crs[0]]),
        high_cr_weight=plain(given["cr_weights"][crs[-1]]),
        problems=tuple(problems),
    )


# ---- the pay-equity flags (A-263, A-266, A-267) ----------------------------------------------


@dataclass(frozen=True)
class FlagPerson:
    """One person a build would place, as the flags read them: never a name."""

    budget: tuple[str, str]  # (entity, currency) of the budget their increase comes from
    grade_band: str
    job_code: str
    grade: str
    rating: str
    cr: Decimal
    ref: str = ""  # who, for a sheet's named flags (A-308); the counts never use it


@dataclass
class BandFlags:
    grade_band: str
    cr_gap_groups: int = 0  # job, grade, currency and rating groups far apart
    cr_gap_people: int = 0  # everyone in those groups
    low_cr_people: int = 0  # rated one of the rule's ratings, under its line


def far_apart_groups(
    people: list[FlagPerson], found: rules.IncrementFlags
) -> list[list[FlagPerson]]:
    """Pure: the groups of one budget, job code, grade and rating, of at least
    `min_group` people, whose compa-ratios are more than `cr_gap_points` apart
    (A-263, A-267)."""
    groups: dict[tuple[Any, ...], list[FlagPerson]] = defaultdict(list)
    for p in people:
        groups[(p.budget, p.job_code, p.grade, p.rating)].append(p)
    return [
        members
        for members in groups.values()
        if len(members) >= found.min_group
        and max(m.cr for m in members) - min(m.cr for m in members) > found.cr_gap_points
    ]


def under_the_line(person: FlagPerson, found: rules.IncrementFlags) -> bool:
    """Pure: rated one of the rule's ratings with a compa-ratio under its line."""
    return person.rating in found.low_cr_ratings and person.cr < found.low_cr_line


def count_flags(
    people: list[FlagPerson], found: rules.IncrementFlags
) -> dict[tuple[str, str], dict[str, BandFlags]]:
    """Pure: the flags per budget and grade band, counts only."""
    out: dict[tuple[str, str], dict[str, BandFlags]] = defaultdict(dict)

    def band(p: FlagPerson) -> BandFlags:
        return out[p.budget].setdefault(p.grade_band, BandFlags(p.grade_band))

    for p in people:
        band(p)
        if under_the_line(p, found):
            band(p).low_cr_people += 1
    for members in far_apart_groups(people, found):
        first = band(members[0])  # one job and grade: one grade band
        first.cr_gap_groups += 1
        first.cr_gap_people += len(members)
    return out


def _ratings(session: Session, year: int, locked: bool) -> dict[str, str | None]:
    """As a build reads them (R3-4A): the locked rating once the year is
    locked, else the rating as it stands; none for someone left out of the
    year's ratings (A-193)."""
    found: dict[str, str | None] = {}
    for ref, state in cycle.states(session, year).items():
        current = state.current
        is_locked = state.rating is not None and state.rating.status in ("locked", "acknowledged")
        usable = current is not None and not state.excluded and (is_locked or not locked)
        found[ref] = current.code if usable else None  # type: ignore[union-attr]
    return found


@dataclass
class EquityFlags:
    rules: rules.IncrementFlags | None
    version: int | None
    basis: str | None  # "locked" | "as_it_stands"
    note: str | None  # why there are none
    by_budget: dict[tuple[str, str], dict[str, BandFlags]] = field(default_factory=dict)


def equity_flags(session: Session, year: int) -> EquityFlags:
    found, version = flag_rules(session, year)
    if found is None:
        return EquityFlags(None, None, None, "No increment flags are set for this plan year.")
    try:
        _, loaded = builds.year_rules(session, year)
    except ProblemError:
        return EquityFlags(found, version, None, "The year's salary-review rules are not all set.")
    upload = paydata.benchmark_in_force(session)
    if upload is None:
        return EquityFlags(found, version, None, "No market benchmark is in force.")
    locked = cycle.is_locked(session, year)
    ratings = _ratings(session, year, locked)
    references = {
        (r.job_code, r.job_grade): population.Reference(r.currency, r.p50, r.range_mid)
        for r in paydata.rates(session, upload)
    }
    budgets = builds.asr_budgets(loaded["budgets"])
    directory = get_people_directory()
    people: list[FlagPerson] = []
    for person in directory.all():
        record = directory.pay_record(person.ref)
        if record is None:
            continue
        placed = population.assess(
            year,
            person,
            record,
            ratings.get(person.ref),
            rule=loaded["asr_eligibility"],
            design=loaded["matrix_design"],
            scale=loaded["rating_scale"],
            references=references,
        )
        key = population.budget_key(placed, budgets)
        if not placed.in_matrix or key is None or placed.cr is None:
            continue
        people.append(
            FlagPerson(
                budget=key,
                grade_band=placed.grade_band,  # type: ignore[arg-type]
                job_code=record.job_code,  # type: ignore[arg-type]
                grade=placed.grade,
                rating=placed.rating,  # type: ignore[arg-type]
                cr=placed.cr,
            )
        )
    return EquityFlags(
        found,
        version,
        "locked" if locked else "as_it_stands",
        None,
        dict(count_flags(people, found)),
    )


# ---- the explanation of one build ------------------------------------------------------------


@dataclass(frozen=True)
class Sentence:
    option: str
    kind: str  # facts, difference, approved
    text: str
    source: str


@dataclass
class BudgetExplanation:
    entity_ref: str
    currency: str
    sentences: list[Sentence] = field(default_factory=list)
    note: str | None = None  # the agent could not write its comparison
    flags: list[BandFlags] = field(default_factory=list)


@dataclass
class Explanation:
    plan_year: int
    build: SalaryReviewBuild
    enabled: bool
    budgets: list[BudgetExplanation] = field(default_factory=list)
    flags: EquityFlags | None = None


def budget_name(entity_ref: str, currency: str) -> str:
    name = get_people_directory().entity_name(entity_ref) or entity_ref
    return f"{name}, {currency}"


def explain(policy: AccessMapPolicy, actor: Actor, year: int, build_id: uuid.UUID) -> Explanation:
    """The comparison of a build's options and the year's pay-equity flags,
    for the matrix's readers; 404 for anyone else."""
    session = policy.session
    the_build = builds.get_build(policy, actor, year, build_id)
    if not enabled(policy, actor):
        return Explanation(year, the_build, enabled=False)
    by_budget: dict[tuple[str, str], list[SalaryReviewMatrix]] = defaultdict(list)
    for matrix in builds.matrices_of(session, the_build):
        by_budget[(matrix.entity_ref, matrix.currency)].append(matrix)
    in_force = {
        (a.approval.entity_ref, a.approval.currency): a for a in builds.approved(session, year)
    }
    flags = equity_flags(session, year)
    found = Explanation(year, the_build, enabled=True, flags=flags)
    for key in sorted(by_budget):
        matrices = sorted(by_budget[key], key=lambda m: m.option)
        approved = in_force.get(key)
        request = OptionsRequest(
            plan_year=year,
            build_no=the_build.build_no,
            final=the_build.mode == "final",
            budget=budget_name(*key),
            options=tuple(option_facts(session, m) for m in matrices),
            approved_option=approved.matrix.option if approved else None,
            approved_build=approved.build.build_no if approved else None,
        )
        explained = BudgetExplanation(
            key[0],
            key[1],
            flags=sorted(flags.by_budget.get(key, {}).values(), key=lambda b: b.grade_band),
        )
        called = runtime.try_call(policy, actor, OPTIONS, request)
        if called is None:
            explained.note = "The Increment Agent could not compare these options just now."
        else:
            sources = called.answer.sources
            explained.sentences = [
                Sentence(s["option"], s["kind"], s["text"], sources.get(str(i), ""))
                for i, s in enumerate(called.answer.result)
            ]
        found.budgets.append(explained)
    # A-264: every call is logged. A read commits only what asks to be kept
    # (app.db.finish_request); the calls are written with the look.
    if found.budgets:
        session.info[COMMIT_READS] = True
    return found


def newest_build(session: Session, year: int) -> SalaryReviewBuild | None:
    found = builds.builds_of(session, year)
    return found[0] if found else None
