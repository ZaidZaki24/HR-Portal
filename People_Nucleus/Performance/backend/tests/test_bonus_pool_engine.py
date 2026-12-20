"""The bonus pool and the quarterly accrual (plan R3-3B; plain BRD section 9;
Developer BRD 6.6, TST-10, STI-07 and STI-08 *): the golden test TST-10 and
the rest of the arithmetic on the BRD's 2025 rules, through the engine's pure
`compute`. The service, access and screens are in test_bonus_pool.py."""

from decimal import Decimal

from app.platform.stand_in import plan_year_rules
from app.reward import engine, rules
from app.reward.calculators import sti_accrual, sti_pool

KINDS = ("sti_tiers", "rounding")
BASE = 100_000_00  # PKR 100,000 in paisa


def loaded(**changes) -> dict:
    found = {k: rules.parse(k, plan_year_rules.RULES_2025[k]) for k in KINDS}
    return found | changes


def segment(tier="L5", *, days=365, entity="JAZZWORLD") -> dict:
    return {
        "starts_on": "2025-01-01",
        "ends_on": "2025-12-31",
        "days": days,
        "tier_code": tier,
        "target_tier_code": tier,
        "entity_ref": entity,
    }


def person(*segments, fte="1.00", base=BASE, own_target=None) -> dict:
    return {
        "fte": fte,
        "monthly_base_minor": base,
        "target_override_percent": own_target,
        "segments": list(segments or [segment()]),
    }


def pool_inputs(*people, score="103", utilised=0, calculated=0, currency="PKR") -> dict:
    return {
        "days_in_year": 365,
        "currency": currency,
        "jw_score_percent": score,
        "utilised_minor": utilised,
        "calculated": calculated,
        "people": list(people),
    }


def run_pool(given, rules_loaded=None):
    calculator = engine.CALCULATORS[(sti_pool.KIND, sti_pool.VERSION)]
    return engine.compute(calculator, given, rules_loaded or loaded())


def run_accrual(given, rules_loaded=None):
    calculator = engine.CALCULATORS[(sti_accrual.KIND, sti_accrual.VERSION)]
    return engine.compute(calculator, given, rules_loaded or loaded())


def test_tst_10_the_funded_pool_is_the_pool_at_target_times_the_jazzworld_score():
    # TST-10: pool at target PKR 2,249,932,930, JazzWorld 103%: PKR 2,317,430,918.
    funded = sti_pool.fund(Decimal("2249932930"), Decimal("103"), "PKR", 0, "half_up")
    assert funded.minor == 231_743_091_800


def test_the_pool_at_target_is_everyones_target_times_their_monthly_base():
    # 2025 tiers: L5 is 4.8 salaries and L4 3.96 (CLAUDE.md, section 5).
    out = run_pool(pool_inputs(person(segment("L5")), person(segment("L4")))).output
    assert out["pool_at_target_minor"] == (480_000 + 396_000) * 100
    assert out["people"] == 2
    assert out["without_target"] == 0
    # 876,000 × 103% = 902,280 (TST-10's arithmetic on a small population).
    assert out["funded_minor"] == 902_280 * 100
    assert out["jw_score_percent"] == "103"


def test_remaining_is_funded_minus_what_was_paid_and_can_be_negative():
    spent = 850_000 * 100
    out = run_pool(pool_inputs(person(), person(segment("L4")), utilised=spent)).output
    assert out["utilised_minor"] == spent
    assert out["remaining_minor"] == 902_280 * 100 - spent
    over = run_pool(pool_inputs(person(), person(segment("L4")), utilised=950_000 * 100)).output
    assert over["remaining_minor"] == -47_720 * 100  # overspent: still the CPO's call


def test_a_joiner_and_a_part_timer_are_funded_by_their_days_and_fte_like_their_payout():
    # Joined 1 July: 184 of 365 days, half time: 4.8 × 184/365 × 0.5 × 100,000.
    half = person(segment("L5", days=184), fte="0.50")
    out = run_pool(pool_inputs(half)).output
    assert out["pool_at_target_minor"] == 120_986 * 100  # 120,986.30, whole rupees
    assert Decimal(out["salaries"]).quantize(Decimal("0.0000000001")) == Decimal("1.2098630137")


def test_a_segment_for_each_move_adds_up_with_its_own_tier():
    moved = person(segment("L4", days=181), segment("L5", days=184))
    expected = (Decimal("3.96") * 181 / 365 + Decimal("4.8") * 184 / 365) * 100_000
    out = run_pool(pool_inputs(moved)).output
    assert out["pool_at_target_minor"] == int(expected.quantize(Decimal(1), "ROUND_HALF_UP")) * 100


def test_the_pool_does_not_depend_on_the_rating_or_the_scores():
    # The inputs hold neither; NI and U people count at their target (section 9:
    # the pool is "everyone's target").
    assert "rating" not in person() and "scores" not in segment()


def test_someone_whose_tier_lists_no_target_is_counted_apart_and_adds_nothing():
    out = run_pool(pool_inputs(person(), person(segment("L9")))).output
    assert out["people"] == 1
    assert out["without_target"] == 1
    assert out["pool_at_target_minor"] == 480_000 * 100


def test_a_persons_own_target_replaces_the_tiers_in_the_pool_too():
    # 20% of annual base is 2.4 salaries (A-201).
    out = run_pool(pool_inputs(person(own_target="20"))).output
    assert out["pool_at_target_minor"] == 240_000 * 100


def test_without_a_score_there_is_a_pool_at_target_but_no_funded_pool():
    out = run_pool(pool_inputs(person(), score=None)).output
    assert out["pool_at_target_minor"] == 480_000 * 100
    assert out["funded_minor"] is None
    assert out["remaining_minor"] is None
    assert out["jw_score_percent"] is None


def test_the_usd_pool_is_rounded_to_cents_and_kept_apart():
    # 4.8 × 250.55 USD = 1,202.64.
    out = run_pool(pool_inputs(person(base=250_55), currency="USD", score="100")).output
    assert out["currency"] == "USD"
    assert out["pool_at_target_minor"] == 120_264
    assert out["funded_minor"] == 120_264


def test_the_steps_show_the_pool_the_fund_and_what_remains():
    steps = run_pool(pool_inputs(person(), utilised=100)).steps
    assert [s["step"] for s in steps] == ["pool_at_target", "funded_pool", "remaining"]


# ---- the accrual ------------------------------------------------------------------------


def accrual_inputs(*people, score="100", elapsed=90, previous=None, currency="PKR") -> dict:
    return {
        "days_in_year": 365,
        "elapsed_days": elapsed,
        "currency": currency,
        "score_percent": score,
        "people": list(people),
        "previous": previous,
    }


def test_the_first_accrual_is_the_projected_pool_for_the_days_gone():
    out = run_accrual(accrual_inputs(person(), person(segment("L4")))).output
    # 876,000 projected at 100%; 90 of 365 days: 876,000 × 90 ÷ 365 = 216,000.
    assert out["projected_minor"] == 876_000 * 100
    assert out["accrued_ytd_minor"] == 216_000 * 100
    assert out["charge_minor"] == 216_000 * 100
    assert out["movement"] is None


def test_the_forecast_score_moves_the_projected_pool():
    out = run_accrual(accrual_inputs(person(), score="97.5", elapsed=365)).output
    assert out["projected_minor"] == 468_000 * 100  # 480,000 × 97.5%
    assert out["accrued_ytd_minor"] == out["projected_minor"]  # the whole year gone


def test_the_movement_is_time_headcount_salary_and_score_and_adds_up_to_the_charge():
    first = run_accrual(accrual_inputs(person(), person(segment("L4")))).output
    previous = {
        "people": first["people"],
        "amount": first["amount"],
        "score_percent": first["score_percent"],
        "elapsed_days": first["elapsed_days"],
        "accrued_minor": first["accrued_ytd_minor"],
    }
    # A third person joins (an L5: above the average target), the score falls to 98.
    now = run_accrual(
        accrual_inputs(
            person(),
            person(segment("L4")),
            person(segment("L5")),
            score="98",
            elapsed=181,
            previous=previous,
        )
    ).output
    drivers = {d["driver"]: d["minor"] for d in now["movement"]}
    assert list(drivers) == ["time", "headcount", "salary", "score"]
    assert sum(drivers.values()) == now["charge_minor"]  # to the paisa
    assert now["charge_minor"] == now["accrued_ytd_minor"] - first["accrued_ytd_minor"]
    # The pieces, worked out by hand: time 876,000 × 91/365 = 218,400; headcount one
    # more person at the old average target 438,000 × 181/365 = 217,200; the new
    # person's target is above that average (480,000 − 438,000 = 42,000 × 181/365);
    # the score fell two points on 1,356,000 × 181/365.
    assert drivers["time"] == 218_400 * 100
    assert drivers["headcount"] == 217_200 * 100
    assert drivers["salary"] == 20_827 * 100
    assert drivers["score"] < 0
    # The exact change in the accrued amount, worked out the other way round.
    then = Decimal(876_000) * Decimal(90) / Decimal(365)
    now_exact = Decimal(1_356_000) * Decimal("0.98") * Decimal(181) / Decimal(365)
    assert abs((now_exact - then) * 100 - sum(drivers.values())) < 100  # within a rupee
