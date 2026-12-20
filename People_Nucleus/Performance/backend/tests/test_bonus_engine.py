"""The bonus calculator (plan R3-3A; plain BRD section 9; Developer BRD 6.5 and
12 *): the golden tests TST-05 to TST-09, TST-11 to TST-13 and TST-22 on the
BRD's 2025 rules, through the engine's pure `compute`, and the rules it reads.
TST-20 (a hold) and TST-21 (the underpin) run through the service, in
test_bonus.py; TST-10 (the pool) is plan R3-3B's, its sum already in
test_reward_engine.py."""

from decimal import Decimal

import pytest

from app.platform.problems import ProblemError
from app.platform.stand_in import plan_year_rules
from app.reward import engine, rules
from app.reward.calculators import sti_payout

KINDS = ("rating_scale", "sti_tiers", "sti_mix", "sti_eligibility", "rounding")
MONTHLY_BASE = 100_000_00  # PKR 100,000 in paisa


def loaded(**changes) -> dict:
    found = {k: rules.parse(k, plan_year_rules.RULES_2025[k]) for k in KINDS}
    return found | changes


def segment(tier, unit_kind, *, target_tier=None, days=365, **scores) -> dict:
    return {
        "starts_on": "2025-01-01",
        "ends_on": "2025-12-31",
        "days": days,
        "tier_code": tier,
        "target_tier_code": target_tier or tier,
        "entity_ref": "JAZZWORLD",
        "unit_kind": unit_kind,
        "scores": {k: str(v) for k, v in scores.items()},
    }


def inputs(rating, *segments, fte="1.00", own_target=None, base=MONTHLY_BASE) -> dict:
    return {
        "days_in_year": 365,
        "currency": "PKR",
        "monthly_base_minor": base,
        "fte": fte,
        "rating": rating,
        "target_override_percent": own_target,
        "segments": list(segments),
    }


def run(given, rules_loaded=None):
    calculator = engine.CALCULATORS[(sti_payout.KIND, sti_payout.VERSION)]
    return engine.compute(calculator, given, rules_loaded or loaded())


@pytest.mark.parametrize(
    ("given", "achievement", "salaries"),
    [
        # TST-05: Enabling L5, EE, JazzWorld 103%, 50:50, target 4.80.
        (inputs("EE", segment("L5", "corporate_function", JW=103)), "126.5", "6.072"),
        # TST-06: the same, ME.
        (inputs("ME", segment("L5", "corporate_function", JW=103)), "101.5", "4.872"),
        # TST-07: Consumer L4, EE, unit 91.7%, target 3.96.
        (inputs("EE", segment("L4", "business_unit", SBU="91.7")), "120.85", "4.785660"),
        # TST-08: JazzCash ELT at L5, EE, unit 91.3%, 75:25.
        (
            inputs("EE", segment("ENTITY_ELT", "business_unit", target_tier="L5", SBU="91.3")),
            "105.975",
            "5.0868",
        ),
        # TST-09: a President, unit 91.3%, JazzWorld 103%, 75:25: 94.2% (to 1 place).
        (
            inputs("ME", segment("PRES", "business_unit", SBU="91.3", JW=103)),
            "94.225",
            "9.0456",
        ),
    ],
    ids=["TST-05", "TST-06", "TST-07", "TST-08", "TST-09"],
)
def test_the_golden_mixes(given, achievement, salaries):
    outcome = run(given)
    assert Decimal(outcome.output["segments"][0]["achievement"]) == Decimal(achievement)
    assert Decimal(outcome.output["salaries"]) == Decimal(salaries)
    # Shown to two places as the Developer BRD's "6.07" (section 9 rounds to one).
    expected_rupees = (Decimal(salaries) * 100_000).quantize(Decimal(1), rounding="ROUND_HALF_UP")
    assert outcome.output["payout_minor"] == int(expected_rupees) * 100


def test_a_joiner_on_1_july_gets_184_days_of_365():
    # TST-11: Enabling L4, ME, 184 of 365 days: 2.03 salaries.
    outcome = run(inputs("ME", segment("L4", "corporate_function", days=184, JW=103)))
    salaries = Decimal(outcome.output["salaries"])
    assert salaries == Decimal("3.96") * Decimal("1.015") * 184 / 365
    assert round(salaries, 2) == Decimal("2.03")


def test_ni_is_flat_whatever_the_scores():
    # TST-12: NI, a flat 1.0 salaries regardless of the scorecard.
    low = run(inputs("NI", segment("L4", "business_unit", SBU="30")))
    high = run(inputs("NI", segment("L4", "business_unit", SBU="150")))
    assert Decimal(low.output["salaries"]) == Decimal(high.output["salaries"]) == 1
    assert low.output["payout_minor"] == MONTHLY_BASE
    assert low.steps[0]["basis"] == "ni_flat"


def test_u_gets_nothing():
    # TST-13: U, any scores: nothing.
    outcome = run(inputs("U", segment("PRES", "business_unit", SBU="150", JW="150")))
    assert Decimal(outcome.output["salaries"]) == 0 and outcome.output["payout_minor"] == 0


def test_the_cfo_mix_is_nested():
    # TST-22: 0.7 × (0.75 × 103 + 0.25 × 120) + 0.3 × 95 = 103.575%, here with
    # the individual part's 120 read from a rating scale that pays ME at 120.
    scale = plan_year_rules.RULES_2025["rating_scale"]
    paid_120 = {
        "rows": [
            r | {"sti_multiplier_percent": "120"} if r["code"] == "ME" else r for r in scale["rows"]
        ]
    }
    outcome = run(
        inputs("ME", segment("CFO", "corporate_function", JW=103, VEON_HQ=95)),
        loaded(rating_scale=rules.parse("rating_scale", paid_120)),
    )
    assert Decimal(outcome.output["segments"][0]["achievement"]) == Decimal("103.575")
    assert round(Decimal(outcome.output["segments"][0]["achievement"]), 2) == Decimal("103.58")


def test_segments_add_up_with_their_own_tier_fte_and_target():
    # A promotion on 1 July: L3 then L4, part time, both on the unit's score.
    first = segment("L1_3", "business_unit", days=181, SBU="100") | {"ends_on": "2025-06-30"}
    second = segment("L4", "business_unit", days=184, SBU="100") | {"starts_on": "2025-07-01"}
    outcome = run(inputs("ME", first, second, fte="0.50"))
    expected = (Decimal(3) * 181 / 365 + Decimal("3.96") * 184 / 365) * Decimal("0.50")
    assert Decimal(outcome.output["salaries"]) == expected
    assert [s["tier_code"] for s in outcome.output["segments"]] == ["L1_3", "L4"]


def test_a_persons_own_target_replaces_the_tiers():
    # A-201 (STI-02 *): Rewards set 45% of annual base, 5.4 salaries.
    outcome = run(inputs("ME", segment("L5", "corporate_function", JW=100), own_target="45"))
    assert Decimal(outcome.output["salaries"]) == Decimal("5.4")
    assert outcome.steps[0]["target_from"] == "person"


def test_usd_is_rounded_to_cents():
    outcome = run(inputs("EE", segment("L5", "corporate_function", JW=103)) | {"currency": "USD"})
    # 6.072 × USD 100,000.00 = USD 607,200.00.
    assert outcome.output["payout_minor"] == 60_720_000 and outcome.output["currency"] == "USD"


def test_what_stops_a_calculation_is_named_never_guessed():
    # A-209: a missing score, rating, mix or NI amount stops that person.
    rules_now = loaded()
    assert sti_payout.problems(inputs("EE", segment("L5", "corporate_function")), rules_now) == [
        "score_missing:JW"
    ]
    assert sti_payout.problems(
        inputs(None, segment("L5", "corporate_function", JW=103)), rules_now
    ) == ["no_rating"]
    # A President's mix has no individual part: no rating needed.
    assert (
        sti_payout.problems(
            inputs(None, segment("PRES", "business_unit", SBU=90, JW=100)), rules_now
        )
        == []
    )
    assert sti_payout.problems(
        inputs("ME", segment("ENTITY_ELT", "corporate_function", target_tier="L5")), rules_now
    ) == ["no_mix"]
    no_ni = loaded(sti_eligibility=rules.parse("sti_eligibility", {"ni_amounts": []}))
    assert sti_payout.problems(inputs("NI", segment("L4", "business_unit")), no_ni) == [
        "ni_amount_missing"
    ]
    with pytest.raises(ValueError):
        run(inputs("EE", segment("L5", "corporate_function")))


def test_the_2023_rule_is_only_an_older_years_mix_and_targets():
    # Section 9, I-20: in 2023 Presidents were 75% JazzWorld + 25% unit and unit
    # staff on the JazzWorld scorecard, with L4 at 40%. Held as a year's rules.
    old = loaded(
        sti_mix=rules.parse(
            "sti_mix",
            {
                "rows": [
                    {
                        "tier_code": "PRES",
                        "unit_kind": "business_unit",
                        "components": [
                            {"component": "JW", "weight_percent": "75"},
                            {"component": "SBU", "weight_percent": "25"},
                        ],
                    },
                    {
                        "tier_code": "L4",
                        "unit_kind": "any",
                        "components": [
                            {"component": "JW", "weight_percent": "50"},
                            {"component": "INDIVIDUAL", "weight_percent": "50"},
                        ],
                    },
                ]
            },
        ),
        sti_tiers=rules.parse(
            "sti_tiers",
            {
                "rows": [
                    {"tier_code": "PRES", "target_percent": "80"},
                    {"tier_code": "L4", "target_percent": "40", "grades": ["L4"]},
                ]
            },
        ),
    )
    president = run(inputs("ME", segment("PRES", "business_unit", SBU="91.3", JW=103)), old)
    assert Decimal(president.output["segments"][0]["achievement"]) == Decimal("100.075")
    staff = run(inputs("ME", segment("L4", "business_unit", SBU="91.7", JW=103)), old)
    assert Decimal(staff.output["salaries"]) == Decimal("4.8") * Decimal("1.015")


# ---- the rule kind (A-203, A-205) -------------------------------------------------------


def test_who_is_in_the_bonus_is_a_checked_rule():
    rule = rules.parse("sti_eligibility", plan_year_rules.RULES_2025["sti_eligibility"])
    assert rule.cutoff(2026).isoformat() == "2026-09-30"
    assert rule.ni_salaries("L4") == Decimal("1.0") and rule.ni_salaries("ENTITY_ELT") is None
    for wrong in (
        {"joiner_cutoff_month": 2, "joiner_cutoff_day": 30},
        {"joiner_cutoff_month": 2, "joiner_cutoff_day": 29},
        {"ni_amounts": [{"tier_code": "L4", "salaries": "1"}] * 2},
        {"leaver_treatment": "maybe"},
    ):
        with pytest.raises(ProblemError) as raised:
            rules.parse("sti_eligibility", wrong)
        assert raised.value.code == "rule_invalid"
    assert [e.code for e in rules.missing("sti_eligibility", {})] == ["ni_amounts_missing"]


def test_every_tier_with_a_target_has_an_ni_amount_inside_the_scales_range():
    year = {k: plan_year_rules.RULES_2025[k] for k in ("rating_scale", "sti_tiers")}
    assert (
        rules.cross_missing(
            year | {"sti_eligibility": plan_year_rules.RULES_2025["sti_eligibility"]}
        )
        == []
    )
    few = {"ni_amounts": [{"tier_code": "L4", "salaries": "1.5"}]}
    codes = [e.code for e in rules.cross_missing(year | {"sti_eligibility": few})]
    assert codes.count("ni_amount_missing") == 5 and codes.count("ni_amount_outside_range") == 1


def test_tiers_and_mixes_are_found_for_the_entity_and_the_kind_of_unit():
    tiers = rules.parse(
        "sti_tiers",
        {
            "rows": [
                {"tier_code": "L4", "target_percent": "33", "grades": ["L4"]},
                {"entity_ref": "MMBL", "tier_code": "L4", "target_percent": "30", "grades": ["G7"]},
            ]
        },
    )
    assert tiers.row("L4", "MMBL").target_percent == 30
    assert tiers.row("L4", "JAZZCASH").target_percent == 33
    assert (
        tiers.tier_of_grade("G7", "MMBL") == "L4" and tiers.tier_of_grade("G7", "JAZZCASH") is None
    )
    assert tiers.tier_of_grade("Contractual", "JAZZCASH") is None
    mixes = loaded()["sti_mix"]
    assert {p.component for p in mixes.row("CFO", "corporate_function").components} == {
        "JW",
        "INDIVIDUAL",
        "VEON_HQ",
    }
    assert mixes.row("ENTITY_ELT", "corporate_function") is None
