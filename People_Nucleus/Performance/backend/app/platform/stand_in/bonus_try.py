"""A made-up year whose pay gate is open, for trying plan R3-3A locally
(`python -m app.platform.stand_in try-bonus PLAN_YEAR`). Development only,
on the made-up organisation: the salaries, scores and ratings are made up.

Through the same services as the screens:
- the plan year with the BRD's 2025 rules (as `load-plan-year`), if it is
  not there yet; the answers the BRD does not give filled with plainly
  made-up ones (the compa-ratio reference, X-18; the salary-review budget,
  I-7, as 10% of the made-up PKR pay of the people in the matrix's grade
  bands; the day the increases start, IN-05, 1 January after the plan
  year); the three approvals recorded by Rewards' made-up head (P032) and
  the year approved by the CPO (P002).
- the budget split by grade band as each band's share of that pay (A-261),
  not the BRD's 43 / 50 / 7: the made-up organisation's few junior people
  would otherwise get a share far above their pay and increases near 200%.
  Real years keep the BRD's split (A-159).

Written straight in, as the backend tests do, because reaching them on
screen takes a whole year of results and a calibration:
- every scorecard the bonus reads, published and locked by the Group CFO
  (P003) with the BRD's 2025 scores (JazzWorld 103%, JazzCash 91.3%,
  Consumer 91.7%, VEON Group 95%, each function 100%);
- a locked rating for everyone with a manager: mostly ME, a few EE, one NI
  and one U, and the CPO's lock.

Refused for a year that already has scorecards or ratings; run again on a
year it set up, it changes nothing. Then take the snapshot and run the bonus
as Rewards on the Pay > Bonus screen.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.pay import release
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.people_source import get_people_directory
from app.platform.stand_in import plan_year_rules
from app.ratings.models import Rating, RatingVersion, RatingYearStep
from app.reward import gate, plan_years
from app.reward.plan_years import ITEM_LABELS
from app.scorecards.models import Scorecard, ScorecardScoreVersion

REWARDS_HEAD, CPO, CEO, CFO = "P032", "P002", "P001", "P003"
WHY = "Made up for trying plan R3-3A on the made-up organisation (development only)."
SCORES = {
    ("JW", None): "103",
    ("VEON_HQ", None): "95",
    ("SBU", "SBU-JAZZCASH"): "91.3",
    ("SBU", "SBU-CONSUMER"): "91.7",
    ("FUNCTION", "FN-HR"): "100",
    ("FUNCTION", "FN-FINANCE"): "100",
    ("FUNCTION", "FN-CEO-OFFICE"): "100",
    ("FUNCTION", "FN-COMPLIANCE"): "100",
}
RATINGS = {"P011": "EE", "P020": "EE", "P032": "EE", "P024": "NI", "P023": "U"}


@dataclass(frozen=True)
class Tried:
    set_up: bool  # False: it was set up already
    scorecards: int
    ratings: int


def _band_pay(design: dict, currency: str) -> dict[str, Decimal]:
    """The made-up annual pay in a currency of each of the matrix's grade
    bands, by each person's grade today."""
    directory = get_people_directory()
    band_of = {grade: band["code"] for band in design["grade_bands"] for grade in band["grades"]}
    pay = {band["code"]: Decimal(0) for band in design["grade_bands"]}
    for person in directory.all():
        record = directory.pay_record(person.ref)
        band = band_of.get(person.grade)
        if record and band and record.currency == currency:
            pay[band] += Decimal(record.monthly_base * 12) * record.fte
    return pay


def _split_from_pay(pay: dict[str, Decimal]) -> list[dict] | None:
    """Each band's share of the made-up pay, to one decimal, the largest band
    taking the rounding so they add up to 100 (A-261). None when a band has
    no made-up pay: then the BRD's split stays."""
    total = sum(pay.values(), Decimal(0))
    if not total or not all(pay.values()):
        return None
    shares = {
        band: (amount * 100 / total).quantize(Decimal("0.1"), ROUND_HALF_UP)
        for band, amount in pay.items()
    }
    largest = max(pay, key=lambda band: pay[band])
    shares[largest] += Decimal(100) - sum(shares.values(), Decimal(0))
    return [{"grade_band": band, "share_percent": str(share)} for band, share in shares.items()]


def _approve(session: Session, year: int) -> None:
    policy = AccessMapPolicy(session)

    def actor(ref: str) -> Actor:
        return Actor(ref, policy.roles_of(ref))

    if plan_years.find(session, year) is None:
        plan_year_rules.load(session, year)
    py = plan_years.get(session, year)
    if py.status == "approved":
        return
    in_force = plan_years.rules_in_force(session, year)
    design = dict(in_force["matrix_design"].content, cr_reference="market_median")
    pay = _band_pay(design, "PKR")
    split = _split_from_pay(pay)
    if split is not None:
        design["band_budget_split"] = split
    budgets = in_force["budgets"].content
    rows = list(budgets["rows"])
    if not any(r["type"] == "ASR" for r in rows):
        rows.append(
            {
                "entity_ref": "JAZZWORLD",
                "type": "ASR",
                "currency": "PKR",
                "amount_minor": int(sum(pay.values(), Decimal(0)) / 10),
            }
        )
    asr = dict(in_force["asr_eligibility"].content, effective_month=1, effective_day=1)
    for kind, content in (
        ("matrix_design", design),
        ("budgets", {"rows": rows}),
        ("asr_eligibility", asr),
    ):
        if content != in_force[kind].content:
            plan_years.change_rule(
                policy,
                actor(REWARDS_HEAD),
                py,
                kind,
                content,
                WHY,
                plan_years.etag(plan_years.rules_in_force(session, year)[kind]),
            )
    for state in plan_years.approval_states(session, py):
        if state.record is None or state.out_of_date:
            plan_years.record_approval(
                policy,
                actor(REWARDS_HEAD),
                py,
                item=state.item,
                body="people_committee",
                reference=f"TRY-R3-3A {ITEM_LABELS[state.item]} (made up)",
                approved_on=release.today(),
            )
    plan_years.approve(policy, actor(CPO), py)


def load(session: Session, year: int) -> Tried:
    if gate.check(session, year).ready:
        return Tried(False, 0, 0)
    cards = session.scalars(select(Scorecard).where(Scorecard.plan_year == year)).first()
    rated = session.scalars(select(Rating).where(Rating.plan_year == year)).first()
    if cards is not None or rated is not None:
        raise ValueError(f"{year} has scorecards or ratings already: choose an unused year.")
    _approve(session, year)
    curve = plan_years.curve_version_for(session, year)
    now = datetime.now(UTC)
    for (kind, unit), score in SCORES.items():
        card = Scorecard(
            plan_year=year,
            type=kind,
            owner_unit_ref=unit,
            name=f"{unit or kind} {year} (made up)",
            status="published",
            created_by=CEO,
            published_by=CEO,
            published_at=now,
            locked_at=now,
            locked_by=CFO,
        )
        session.add(card)
        session.flush()
        session.add(
            ScorecardScoreVersion(
                scorecard_id=card.id,
                version_no=1,
                kind="lock",
                score=Decimal(score),
                curve_version=curve,
                underpin_penalty=None,
                final_score=Decimal(score),
                lines=[],
                reason=WHY,
                created_by=CFO,
            )
        )
    ratings = 0
    for person in get_people_directory().all():
        if person.manager_ref is None:
            continue
        rating = Rating(plan_year=year, person_ref=person.ref, status="locked")
        session.add(rating)
        session.flush()
        session.add(
            RatingVersion(
                rating_id=rating.id,
                version_no=1,
                code=RATINGS.get(person.ref, "ME"),
                reason=WHY,
                step="proposal",
                changed_by=person.manager_ref,
            )
        )
        ratings += 1
    session.add(RatingYearStep(plan_year=year, step="locked", people=ratings, marked_by=CPO))
    session.flush()
    if not gate.check(session, year).ready:
        raise RuntimeError("The pay gate did not open: see `GET /reward/plan-years/{year}/gate`.")
    return Tried(True, len(SCORES), ratings)
