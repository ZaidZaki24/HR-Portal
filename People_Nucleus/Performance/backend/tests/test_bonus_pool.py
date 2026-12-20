"""The bonus pool through the API (plan R3-3B; owner's answers A-228 to A-231;
plain BRD sections 5, 9 and 12; Developer BRD 6.6, STI-07 and STI-08 *): the
pool a run draws from, the CPO's decision on what remains, the projection and
the quarterly accrual for Finance, the live cost of ratings, and who sees what.

Set up as test_bonus.py does: the made-up organisation's 2026, P032 Rewards,
P002 the CPO, P003 the Group CFO, P040 a Finance controller, P060 on the People
Committee, P015 the one person paid in USD. The arithmetic itself is in
test_bonus_pool_engine.py."""

from decimal import ROUND_HALF_UP, Decimal

import pytest
import test_bonus as tb
from sqlalchemy import select

from app.agents.models import ScorecardForecast
from app.bonus.models import StiRun, StiSnapshot, StiSnapshotPerson
from app.platform.models import AuditEntry
from app.platform.people_source import get_people_directory
from app.platform.stand_in import plan_year_rules
from app.reward import engine, plan_years, rules
from app.reward.models import Calculation
from app.scorecards.models import Scorecard

YEAR = tb.YEAR
BASE = f"{tb.BASE}/{YEAR}/pool"
CPO, CEO, CFO, REWARDS, PC = tb.CPO, tb.CEO, tb.CFO, tb.REWARDS, tb.PC
FINANCE, FINANCE_B = tb.ASAD, "P041"  # a controller and an FP&A analyst
USD_PERSON = "P015"
HRBP_CON, HRBP_JC, JC_CXO = tb.HRBP_CON, tb.HRBP_JC, tb.JC_CXO
ALI = tb.ALI  # JazzCash, L2


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return tb.as_(person)


def get(api, path="", by=REWARDS, **query):
    return api.get(f"{BASE}{path}", params=query, headers=as_(by))


def post(api, path, body, by):
    return api.post(f"{BASE}{path}", json=body, headers=as_(by))


def final_pool(api, session):
    """A year set up, rated and locked, a snapshot and a final run."""
    tb.year_set_up(session)
    tb.snapshot(api)
    tb.run(api)
    answer = get(api)
    assert answer.status_code == 200, answer.text
    return {p["currency"]: p for p in answer.json()["pools"]}


def to_minor(amount: Decimal, currency: str) -> int:
    """Rupees rounded to whole rupees, dollars to cents (the 2025 rounding rule)."""
    if currency == "PKR":
        return int(amount.quantize(Decimal(1), rounding=ROUND_HALF_UP)) * 100
    return int((amount * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def target_amount(session, currency: str) -> Decimal:
    """Everyone eligible's target × monthly base, worked out here from the
    snapshot and the BRD's tiers, not by the engine's pool calculator."""
    tiers = rules.parse("sti_tiers", plan_year_rules.RULES_2025["sti_tiers"])
    directory = get_people_directory()
    snapshot = session.scalar(select(StiSnapshot).order_by(StiSnapshot.snapshot_no.desc()).limit(1))
    total = Decimal(0)
    for row in session.scalars(
        select(StiSnapshotPerson).where(
            StiSnapshotPerson.snapshot_id == snapshot.id, StiSnapshotPerson.status == "eligible"
        )
    ):
        record = directory.pay_record(row.person_ref)
        if record.currency != currency:
            continue
        for seg in row.segments:
            if not seg["tier_code"] or seg["days"] <= 0:
                continue
            tier = tiers.row(seg["target_tier_code"], seg["entity_ref"])
            salaries = rules.target_salaries(tier) * Decimal(seg["days"]) / 365 * row.fte
            total += salaries * Decimal(record.monthly_base) / 100
    return total


# ---- the pool a run draws from ----------------------------------------------------------


def test_a_final_run_keeps_its_pool_in_each_currency(api, session):
    pools = final_pool(api, session)
    assert sorted(pools) == ["PKR", "USD"]  # the one person paid in dollars is apart
    for currency, found in pools.items():
        at_target = to_minor(target_amount(session, currency), currency)
        assert found["pool_at_target_minor"] == at_target
        # The JazzWorld scorecard is locked at 103%: the funded pool is the target × 103%.
        assert found["jw_score_percent"] == "103"
        assert found["funded_minor"] == to_minor(
            target_amount(session, currency) * Decimal("1.03"), currency
        )
        assert found["remaining_minor"] == found["funded_minor"] - found["utilised_minor"]
    assert pools["USD"]["people"] == 1  # P015 alone
    assert pools["PKR"]["utilised_minor"] > 0 and pools["PKR"]["calculated"] > 0


def test_utilised_is_the_sum_of_the_runs_calculated_payouts(api, session):
    pools = final_pool(api, session)
    for currency, found in pools.items():
        paid = [r for r in tb.rows(api).values() if r["currency"] == currency and r["payout_minor"]]
        assert found["utilised_minor"] == sum(r["payout_minor"] for r in paid)
        assert found["calculated"] == len(paid)


def test_the_pool_is_an_engine_calculation_that_replays(api, session):
    pools = final_pool(api, session)
    for found in pools.values():
        record = session.get(Calculation, found["calculation_id"])
        assert record.kind == "sti_pool" and record.mode == "final"
        assert record.rule_versions.keys() == {"sti_tiers", "rounding"}
        assert engine.replay(session, record).matched is True
        assert record.output["pool_at_target_minor"] == found["pool_at_target_minor"]


def test_everyone_eligible_is_in_the_pool_even_when_their_payout_stops(api, session):
    # Unrated and unlocked: no payout can be worked out, but the pool at target is
    # everyone's target (section 9). With no score yet there is no funded pool.
    tb.year_set_up(session, lock=False, rated=False)
    tb.snapshot(api)
    tb.run(api, "what_if")
    pools = {p["currency"]: p for p in get(api).json()["pools"]}
    assert pools["PKR"]["calculated"] == 0 and pools["PKR"]["utilised_minor"] == 0
    assert pools["PKR"]["pool_at_target_minor"] == to_minor(target_amount(session, "PKR"), "PKR")
    assert pools["PKR"]["funded_minor"] is None and pools["PKR"]["remaining_minor"] is None


def test_a_persons_own_target_counts_in_the_pool_as_in_their_payout(api, session):
    tb.year_set_up(session)
    tb.snapshot(api)
    tb.run(api)
    before = {p["currency"]: p for p in get(api).json()["pools"]}
    set_ = api.post(
        f"{tb.BASE}/{YEAR}/people/{ALI}/target",
        json={"target_percent": "40", "reason": "Agreed in the offer letter"},
        headers=as_(REWARDS),
    )
    assert set_.status_code == 201, set_.text
    tb.run(api)
    after = {p["currency"]: p for p in get(api).json()["pools"]}
    # ALI is L1-3 (3.0 salaries): 40% of annual base is 4.8 salaries.
    base = Decimal(get_people_directory().pay_record(ALI).monthly_base) / 100
    rise = to_minor(Decimal("1.8") * base, "PKR")
    assert (
        abs((after["PKR"]["pool_at_target_minor"] - before["PKR"]["pool_at_target_minor"]) - rise)
        <= 100
    )


def test_a_what_if_run_keeps_a_pool_too_and_the_final_one_is_not_replaced(api, session):
    pools = final_pool(api, session)
    tb.run(api, "what_if")
    newest = get(api).json()
    assert newest["run"]["mode"] == "what_if"
    first = get(api, run=1).json()
    assert first["run"]["mode"] == "final"
    assert {p["currency"]: p["pool_at_target_minor"] for p in first["pools"]} == {
        c: p["pool_at_target_minor"] for c, p in pools.items()
    }


def test_a_year_without_a_run_has_no_pool(api, session):
    tb.year_set_up(session)
    answer = get(api)
    assert answer.status_code == 200
    assert answer.json()["run"] is None and answer.json()["pools"] == []


# ---- who sees the pool (section 12: "pool totals only") ----------------------------------


@pytest.mark.parametrize("who", [REWARDS, CPO, CEO, PC, FINANCE, tb.REWARDS_B])
def test_who_reads_the_pool(api, session, who):
    final_pool(api, session)
    assert get(api, by=who).status_code == 200


@pytest.mark.parametrize("who", [HRBP_JC, JC_CXO, tb.USMAN, ALI, tb.COMPLIANCE])
def test_everyone_else_is_told_nothing_of_it(api, session, who):
    final_pool(api, session)
    assert get(api, by=who).status_code == 404


def test_finance_and_the_people_committee_see_only_a_final_run(api, session):
    final_pool(api, session)
    tb.run(api, "what_if")
    for who in (FINANCE, PC):
        shown = get(api, by=who).json()
        assert shown["run"]["mode"] == "final"
        assert get(api, by=who, run=2).status_code == 404
    assert get(api, by=REWARDS).json()["run"]["mode"] == "what_if"


# ---- the CPO decides what remains (Developer BRD 6.6 *) -----------------------------------


def decide(api, by=CPO, **body):
    body = {
        "currency": "PKR",
        "decision": "Hold it for the 2027 mid-year awards",
        "reason": "Agreed with the People Committee",
    } | body
    return api.post(f"{BASE}/decisions", json=body, headers=as_(by))


def test_the_cpo_records_what_is_to_be_done_with_what_remains(api, session):
    pools = final_pool(api, session)
    remaining = pools["PKR"]["remaining_minor"]
    assert remaining != 0
    answer = decide(api)
    assert answer.status_code == 201, answer.text
    made = answer.json()
    assert made["remaining_minor"] == remaining and made["run_no"] == 1
    assert made["decided_by"]["person_ref"] == CPO
    shown = get(api).json()
    standing = {p["currency"]: p["decision"] for p in shown["pools"]}
    assert standing["PKR"]["decision"] == "Hold it for the 2027 mid-year awards"
    assert standing["USD"] is None  # nothing decided about the dollar pool
    entry = session.scalar(
        select(AuditEntry)
        .where(AuditEntry.subject_type == "sti_pool_decision")
        .order_by(AuditEntry.id.desc())
    )
    assert entry.reason == "Agreed with the People Committee"
    assert entry.detail["remaining_minor"] == remaining
    # It moves no money: the pool's figures are the run's, untouched.
    pkr = next(p for p in shown["pools"] if p["currency"] == "PKR")
    assert pkr["utilised_minor"] == pools["PKR"]["utilised_minor"]
    assert pkr["remaining_minor"] == remaining


def test_a_newer_decision_replaces_the_standing_one_and_the_old_stays_as_history(api, session):
    final_pool(api, session)
    decide(api, decision="Hold it")
    decide(api, decision="Return it to the budget", reason="The committee changed its mind")
    shown = get(api).json()
    pkr = next(p for p in shown["pools"] if p["currency"] == "PKR")
    assert pkr["decision"]["decision"] == "Return it to the budget"
    assert [d["decision"] for d in shown["decisions"]] == ["Return it to the budget", "Hold it"]


def test_only_the_cpo_decides_and_a_reason_is_needed(api, session):
    final_pool(api, session)
    assert decide(api, by=REWARDS).status_code == 403  # reads the pool, may not decide
    assert decide(api, by=CEO).status_code == 403
    assert decide(api, by=FINANCE).status_code == 403
    assert decide(api, by=HRBP_JC).status_code == 404
    assert decide(api, reason="   ").status_code == 422
    assert decide(api, decision="").status_code == 422
    assert get(api, by=REWARDS).json()["can_decide"] is False
    assert get(api, by=CPO).json()["can_decide"] is True


def test_nothing_is_decided_before_a_final_run_or_about_a_missing_pool(api, session):
    tb.year_set_up(session, lock=False, rated=False)
    tb.snapshot(api)
    tb.run(api, "what_if")
    answer = decide(api)
    assert answer.status_code == 409 and answer.json()["code"] == "no_final_run"


def test_a_currency_the_run_has_no_pool_in_is_refused(api, session):
    final_pool(api, session)
    answer = api.post(
        f"{BASE}/decisions",
        json={"currency": "EUR", "decision": "x", "reason": "y"},
        headers=as_(CPO),
    )
    assert answer.status_code == 422


# ---- the projection (C-03, C-04) ----------------------------------------------------------


def forecast(session, *, month=6, likely="97", low="94", high="100"):
    card = session.scalar(
        select(Scorecard).where(Scorecard.plan_year == YEAR, Scorecard.type == "JW")
    )
    session.add(
        ScorecardForecast(
            scorecard_id=card.id,
            plan_year=YEAR,
            as_of_month=month,
            method_version=1,
            curve_version=plan_years.curve_version_for(session, YEAR),
            score_likely=Decimal(likely),
            score_low=Decimal(low),
            score_high=Decimal(high),
            lines=[],
        )
    )
    session.commit()


def test_the_projection_funds_the_pool_at_the_forecast_and_its_range(api, session):
    tb.year_set_up(session, lock=False)
    tb.snapshot(api)
    forecast(session)
    answer = get(api, "/projection", by=CFO)
    assert answer.status_code == 200, answer.text
    shown = answer.json()
    assert shown["basis"] == "forecast" and shown["as_of_label"] == "June 2026"
    assert (shown["likely"], shown["low"], shown["high"]) == ("97", "94", "100")
    pkr = next(p for p in shown["pools"] if p["currency"] == "PKR")
    amount = target_amount(session, "PKR")
    assert pkr["pool_at_target_minor"] == to_minor(amount, "PKR")
    assert pkr["likely_minor"] == to_minor(amount * Decimal("0.97"), "PKR")
    assert pkr["low_minor"] == to_minor(amount * Decimal("0.94"), "PKR")
    assert pkr["high_minor"] == to_minor(amount, "PKR")


def test_a_locked_scorecard_projects_at_its_final_score_without_a_range(api, session):
    tb.year_set_up(session)  # locked at 103%
    tb.snapshot(api)
    forecast(session)  # an older forecast must not outrank the locked score
    shown = get(api, "/projection", by=CPO).json()
    assert shown["basis"] == "locked"
    assert (shown["likely"], shown["low"], shown["high"]) == ("103", "103", "103")


def test_without_a_forecast_or_a_snapshot_the_projection_says_why(api, session):
    tb.year_set_up(session, lock=False)
    first = get(api, "/projection", by=CFO).json()
    assert first["pools"] == [] and "snapshot" in first["message"]
    tb.snapshot(api)
    second = get(api, "/projection", by=CFO).json()
    assert second["basis"] is None and second["likely"] is None
    assert second["pools"][0]["likely_minor"] is None and "Forecast Agent" in second["message"]


@pytest.mark.parametrize("who", [CFO, FINANCE, CPO, CEO, JC_CXO])
def test_who_reads_the_projection(api, session, who):
    tb.year_set_up(session, lock=False)
    assert get(api, "/projection", by=who).status_code == 200


@pytest.mark.parametrize("who", [REWARDS, PC, HRBP_JC, tb.USMAN, ALI])
def test_rewards_and_the_rest_do_not_see_the_projection(api, session, who):
    tb.year_set_up(session, lock=False)
    assert get(api, "/projection", by=who).status_code == 404


# ---- the quarterly accrual (STI-08 *) ---------------------------------------------------


def accrue(api, by=FINANCE, **body):
    body = {"quarter": 1, "source": "forecast"} | body
    return api.post(f"{BASE}/accruals", json=body, headers=as_(by))


def test_finance_accrues_on_the_forecast_for_the_days_gone(api, session):
    tb.year_set_up(session, lock=False)
    tb.snapshot(api)
    forecast(session, month=3, likely="97")
    answer = accrue(api, quarter=1)
    assert answer.status_code == 201, answer.text
    made = answer.json()
    assert made["source"] == "forecast" and made["score_percent"] == "97"
    assert made["forecast_month_label"] == "March 2026" and made["elapsed_days"] == 90
    pkr = next(a for a in made["amounts"] if a["currency"] == "PKR")
    amount = target_amount(session, "PKR")
    assert pkr["projected_minor"] == to_minor(amount * Decimal("0.97"), "PKR")
    assert pkr["accrued_ytd_minor"] == to_minor(amount * Decimal("0.97") * 90 / 365, "PKR")
    assert pkr["charge_minor"] == pkr["accrued_ytd_minor"] and pkr["movement"] is None


def test_the_next_quarter_explains_its_movement_and_it_adds_up_to_the_charge(api, session):
    tb.year_set_up(session, lock=False)
    tb.snapshot(api)
    forecast(session, month=3, likely="100")
    first = accrue(api, quarter=1).json()
    second = accrue(
        api, quarter=2, source="estimate", estimate_percent="95.5", reason="Consumer is behind"
    )
    assert second.status_code == 201, second.text
    made = second.json()
    assert made["source"] == "estimate" and made["reason"] == "Consumer is behind"
    for amounts in made["amounts"]:
        before = next(a for a in first["amounts"] if a["currency"] == amounts["currency"])
        assert amounts["booked_before_minor"] == before["accrued_ytd_minor"]
        assert amounts["charge_minor"] == amounts["accrued_ytd_minor"] - before["accrued_ytd_minor"]
        drivers = {m["driver"]: m["minor"] for m in amounts["movement"]}
        assert list(drivers) == ["time", "headcount", "salary", "score"]
        assert sum(drivers.values()) == amounts["charge_minor"]
        assert drivers["headcount"] == 0 and drivers["salary"] == 0  # the same people
        assert drivers["score"] < 0  # 100% down to 95.5%
        assert drivers["time"] > 0
    record = session.get(Calculation, made["amounts"][0]["calculation_id"])
    assert record.kind == "sti_accrual" and engine.replay(session, record).matched is True


def test_redoing_a_quarter_is_a_new_version_and_the_newest_counts(api, session):
    tb.year_set_up(session, lock=False)
    tb.snapshot(api)
    accrue(api, source="estimate", estimate_percent="90", reason="First view")
    again = accrue(api, source="estimate", estimate_percent="92", reason="Second view").json()
    assert again["version_no"] == 2
    standing = get(api, "/accruals", by=CFO).json()["accruals"]
    assert [(a["quarter"], a["version_no"], a["score_percent"]) for a in standing] == [(1, 2, "92")]


def test_an_estimate_needs_its_score_and_a_reason_and_a_forecast_needs_a_forecast(api, session):
    tb.year_set_up(session, lock=False)
    tb.snapshot(api)
    assert accrue(api, source="estimate", reason="why").status_code == 422  # no score
    assert accrue(api, source="estimate", estimate_percent="90").status_code == 422  # no reason
    assert accrue(api, source="estimate", estimate_percent="151", reason="x").status_code == 422
    assert accrue(api, source="forecast").status_code == 409  # none yet: use an estimate
    assert accrue(api, quarter=5).status_code == 422


def test_there_is_nothing_to_accrue_before_the_eligibility_snapshot(api, session):
    tb.year_set_up(session, lock=False)
    assert accrue(api, source="estimate", estimate_percent="90", reason="x").status_code == 409


def test_only_finance_accrues_and_only_the_cfo_cpo_and_elt_read_it(api, session):
    tb.year_set_up(session, lock=False)
    tb.snapshot(api)
    ok = {"source": "estimate", "estimate_percent": "90", "reason": "x"}
    assert accrue(api, by=CFO, **ok).status_code == 201
    assert accrue(api, by=FINANCE_B, **ok).status_code == 201  # the FP&A analyst is Finance
    assert accrue(api, by=CPO, **ok).status_code == 403  # reads it, may not book it
    assert accrue(api, by=REWARDS, **ok).status_code == 404
    assert accrue(api, by=ALI, **ok).status_code == 404
    assert get(api, "/accruals", by=CPO).json()["can_accrue"] is False
    assert get(api, "/accruals", by=FINANCE).json()["can_accrue"] is True
    assert get(api, "/accruals", by=REWARDS).status_code == 404


def test_an_accrual_is_audited_with_its_reason(api, session):
    tb.year_set_up(session, lock=False)
    tb.snapshot(api)
    accrue(api, source="estimate", estimate_percent="90", reason="Cautious until June closes")
    entry = session.scalar(
        select(AuditEntry)
        .where(AuditEntry.subject_type == "sti_accrual")
        .order_by(AuditEntry.id.desc())
    )
    assert entry.reason == "Cautious until June closes"
    assert entry.detail["quarter"] == 1 and entry.detail["source"] == "estimate"


# ---- the live cost of ratings (for the calibration room) ------------------------------------


def cost(api, by=REWARDS, **body):
    return api.post(f"{BASE}/cost", json=body, headers=as_(by))


def test_the_cost_of_a_rating_change_is_the_payouts_difference(api, session):
    tb.year_set_up(session)  # everyone is ME
    tb.snapshot(api)
    answer = cost(api, ratings={ALI: "EE"})
    assert answer.status_code == 200, answer.text
    shown = answer.json()
    pkr = next(r for r in shown["rows"] if r["currency"] == "PKR")
    assert pkr["changed"] == 1 and pkr["difference_minor"] > 0
    assert pkr["with_changes_minor"] - pkr["as_it_stands_minor"] == pkr["difference_minor"]
    # ALI is L1-3 (3.0 salaries), 50:50 unit and individual: ME to EE adds
    # 3.0 × 50% × (150% − 100%) = 0.75 of a month's salary.
    expected = tb.rupees(Decimal("0.75"), ALI)
    assert abs(pkr["difference_minor"] - expected) <= 100
    # Nothing is kept: no run, no calculation.
    assert session.scalar(select(StiRun)) is None


def test_with_no_changes_the_cost_is_the_bonus_as_it_stands(api, session):
    pools = final_pool(api, session)
    shown = cost(api).json()
    for row in shown["rows"]:
        assert row["difference_minor"] == 0 and row["changed"] == 0
        assert row["as_it_stands_minor"] == pools[row["currency"]]["utilised_minor"]


def test_someone_not_in_the_bonus_is_counted_apart(api, session):
    tb.year_set_up(session)
    tb.snapshot(api)
    shown = cost(api, ratings={tb.CEO: "EE", "P999": "EE"}).json()  # the CEO has no tier
    assert shown["outside_the_bonus"] == 2
    assert all(r["changed"] == 0 for r in shown["rows"])


def test_a_units_cxo_and_hrbp_see_their_units_cost_and_no_other(api, session):
    tb.year_set_up(session)
    tb.snapshot(api)
    mine = cost(api, by=JC_CXO, unit_ref="SBU-JAZZCASH", ratings={ALI: "EE"})
    assert mine.status_code == 200, mine.text
    assert mine.json()["rows"][0]["changed"] == 1
    assert cost(api, by=HRBP_JC, unit_ref="SBU-JAZZCASH").status_code == 200
    assert cost(api, by=HRBP_CON, unit_ref="SBU-JAZZCASH").status_code == 404
    assert cost(api, by=JC_CXO).status_code == 404  # everyone's cost is not theirs
    # A unit's cost leaves out people of other units.
    other = cost(api, by=REWARDS, unit_ref="SBU-CONSUMER", ratings={ALI: "EE"}).json()
    assert other["outside_the_bonus"] == 1 and all(r["changed"] == 0 for r in other["rows"])
    assert cost(api, by=ALI).status_code == 404


def test_an_hod_sees_their_own_departments_cost_and_no_other(api, session):
    """A-315 and the matrix's section 6: the department total only."""
    tb.year_set_up(session)
    tb.snapshot(api)
    usman, mariam, saad = "P010", "P015", "P016"
    mine = cost(api, by=usman, department=usman, ratings={ALI: "EE", saad: "EE"})
    assert mine.status_code == 200, mine.text
    shown = mine.json()
    assert shown["outside_the_bonus"] == 1  # Saad is in Mariam's department
    assert sum(r["changed"] for r in shown["rows"]) == 1
    assert sum(r["people"] + r["unavailable"] for r in shown["rows"]) <= 4
    assert cost(api, by=usman, department=mariam).status_code == 404
    assert cost(api, by=usman, unit_ref="SBU-JAZZCASH").status_code == 404
    assert cost(api, by=usman).status_code == 404
    # The unit's CXO reads a department of their unit; another unit's HRBP does not.
    assert cost(api, by=JC_CXO, department=usman).status_code == 200
    assert cost(api, by=HRBP_CON, department=usman).status_code == 404


def test_an_unknown_rating_is_refused(api, session):
    tb.year_set_up(session)
    tb.snapshot(api)
    assert cost(api, ratings={ALI: "XX"}).status_code == 422


def test_the_cost_uses_the_ratings_as_they_stand_in_a_what_if(api, session):
    # A proposed rating that is not locked yet still counts (the calibration room):
    # ALI stands at EE, so asking for ME is a saving.
    tb.year_set_up(session, lock=True, rated=False)
    tb.rate(session, {ALI: "EE"}, locked=False)
    session.commit()
    tb.snapshot(api)
    shown = cost(api, ratings={ALI: "ME"}).json()
    pkr = next(r for r in shown["rows"] if r["currency"] == "PKR")
    assert pkr["unavailable"] == 0 and pkr["people"] > 0
    assert pkr["changed"] == 1 and pkr["difference_minor"] < 0
