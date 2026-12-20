"""The engine harness (plan R3-1A; F57, F72; A-157, A-160, A-162, A-163):
canonical hashes, money and rounding, the rule schemas, the golden tests
TST-01 to TST-04 through the harness, replay, the pay gate and the nightly
check.

People from the made-up organisation: P032 and P033 Rewards; P002 the CPO."""

from decimal import Decimal

import pytest
from sqlalchemy import select

from app.platform.models import AuditEntry, Notification
from app.platform.problems import ProblemError
from app.platform.stand_in import plan_year_rules
from app.ratings.models import RatingYearStep
from app.reward import canonical, engine, gate, money, plan_years, replay, rules
from app.reward.models import Calculation, CalculationReplayRun, PlanYear
from app.scorecards.models import Scorecard

YEAR = 2025


# ---- canonical form and hashes -----------------------------------------------------------


def test_the_same_values_always_hash_the_same():
    a = {"b": Decimal("80.000000"), "a": [Decimal("1E+2"), None, True, "x"]}
    b = {"a": [Decimal("100"), None, True, "x"], "b": Decimal("80")}
    assert canonical.dumps(a) == canonical.dumps(b) == '{"a":["100",null,true,"x"],"b":"80"}'
    assert canonical.digest(a) == canonical.digest(b)
    assert canonical.digest(a) != canonical.digest({**b, "b": Decimal("80.1")})


def test_floats_never_enter_a_calculation():
    with pytest.raises(TypeError):
        canonical.dumps({"x": 0.1})


# ---- money (A-157) -----------------------------------------------------------------------


def test_money_is_minor_units_rounded_half_up_only_at_the_end():
    # Section 9: PKR 2,249,932,930 at target, at 103%: PKR 2,317,430,918.
    pool = money.from_major(Decimal("2249932930"), "PKR")
    assert pool.minor == 224_993_293_000
    funded = money.to_money(pool.major * Decimal("1.03"), "PKR", places=0)
    assert funded == money.Money(231_743_091_800, "PKR")
    assert money.to_money(Decimal("10.5"), "PKR", 0).major == 11  # half up
    assert money.to_money(Decimal("10.49"), "PKR", 0).major == 10
    assert money.to_money(Decimal("1.005"), "USD", 2) == money.Money(101, "USD")
    assert money.round_to(Decimal("12.25"), 1) == Decimal("12.3")  # increment % to one place


def test_pkr_and_usd_stay_apart():
    with pytest.raises(ValueError):
        money.Money(1, "PKR") + money.Money(1, "USD")
    with pytest.raises(ValueError):
        money.from_major(Decimal("0.001"), "USD")
    with pytest.raises(TypeError):
        money.Money(1.5, "PKR")  # type: ignore[arg-type]


def test_a_bonus_is_worked_out_at_full_precision():
    # CLAUDE.md, "Checks": L5 corporate EE, 4.8 x (50% x 103% + 50% x 150%).
    tiers = rules.StiTiers.model_validate({"rows": [{"tier_code": "L5", "target_percent": "40"}]})
    salaries = rules.target_salaries(tiers.rows[0])
    assert salaries == Decimal("4.8")
    blended = salaries * (Decimal("0.5") * Decimal("1.03") + Decimal("0.5") * Decimal("1.5"))
    assert blended == Decimal("6.072")
    assert money.round_to(blended, 1) == Decimal("6.1")  # shown to one place, not before


# ---- the rule schemas --------------------------------------------------------------------


def test_the_brds_2025_rules_fit_their_schemas():
    for kind, content in plan_year_rules.RULES_2025.items():
        rules.parse(kind, content)


@pytest.mark.parametrize(
    ("kind", "content", "field"),
    [
        (
            "sti_mix",
            {
                "rows": [
                    {
                        "tier_code": "L5",
                        "unit_kind": "business_unit",
                        "components": [
                            {"component": "SBU", "weight_percent": "50"},
                            {"component": "INDIVIDUAL", "weight_percent": "49"},
                        ],
                    }
                ]
            },
            "content.rows.0",
        ),
        ("rating_scale", {"rows": [{"code": "EE", "order": 1, "asr_eligible": True}]}, "content"),
        (
            "payout_curve",
            {"below_threshold": "0", "at_threshold": "100", "at_target": "60", "at_stretch": "150"},
            "content",
        ),
        ("rounding", {"mode": "banker"}, "content.mode"),
        ("budgets", {"rows": [{"entity_ref": "X", "type": "ASR", "currency": "PKR"}]}, ""),
        ("sti_tiers", {"rows": [], "extra": 1}, "content.extra"),
    ],
)
def test_rules_that_do_not_fit_are_refused_where_they_are_wrong(kind, content, field):
    with pytest.raises(ProblemError) as caught:
        rules.parse(kind, content)
    assert caught.value.status == 422
    assert caught.value.code == "rule_invalid"
    assert any(e.field.startswith(field) for e in caught.value.errors)


def test_compa_ratio_bands_must_join_up():
    design = dict(plan_year_rules.RULES_2025["matrix_design"])
    design["cr_bands"] = [{"code": "a", "to_cr": "70"}, {"code": "b", "from_cr": "80"}]
    with pytest.raises(ProblemError):
        rules.parse("matrix_design", design)


def test_what_the_brd_does_not_give_stays_missing():
    # X-18: the compa-ratio reference; I-7: the salary-review budget.
    matrix = rules.missing("matrix_design", plan_year_rules.RULES_2025["matrix_design"])
    assert [e.code for e in matrix] == ["cr_reference_missing"]
    budgets = rules.missing("budgets", plan_year_rules.RULES_2025["budgets"])
    assert [e.code for e in budgets] == ["asr_budget_missing"]
    assert rules.cross_missing(plan_year_rules.RULES_2025) == []


# ---- the golden tests through the harness (TST-01 to TST-04 *) ---------------------------


def one_line(actual: str) -> dict:
    return {
        "lines": [
            {
                "line_id": "L",
                "value": actual,
                "target_value": "100",
                "threshold": "90",
                "target": "100",
                "stretch": "115",
                "better": "higher",
                "weight": "1",
            }
        ],
        "underpin_penalty": None,
    }


@pytest.mark.parametrize(
    ("actual", "credit"),
    [("85", "0"), ("95", "80"), ("108", "126.67"), ("120", "150")],
    ids=["TST-01", "TST-02", "TST-03", "TST-04"],
)
def test_golden_slider_cases(session, actual, credit):
    record = engine.run(
        session,
        "scorecard_score",
        one_line(actual),
        rule_versions={"payout_curve": 1},
        plan_year=None,
        mode="check",
    )
    score = Decimal(record.output["score"])
    assert score.quantize(Decimal("0.01")) == Decimal(credit)
    assert record.input_hash == canonical.digest(record.inputs)
    assert engine.replay(session, record).matched is True


def test_tst_03_is_kept_at_full_precision(session):
    record = engine.run(
        session,
        "scorecard_score",
        one_line("108"),
        rule_versions={"payout_curve": 1},
        plan_year=None,
        mode="check",
    )
    assert record.output["score"].startswith("126.666666")


def test_the_underpin_comes_after_the_score(session):
    # Section 7: 103% with a 20% penalty becomes 82.4%.
    inputs = one_line("102") | {"underpin_penalty": "0.2"}
    inputs["lines"][0] |= {"stretch": "110"}
    record = engine.run(
        session,
        "scorecard_score",
        inputs,
        rule_versions={"payout_curve": 1},
        plan_year=None,
        mode="check",
    )
    assert Decimal(record.output["score"]) == Decimal(110)
    assert Decimal(record.output["final_score"]) == Decimal("88")


# ---- replay ------------------------------------------------------------------------------


def test_a_changed_calculator_is_caught_on_replay(session, monkeypatch):
    record = engine.run(
        session,
        "scorecard_score",
        one_line("95"),
        rule_versions={"payout_curve": 1},
        plan_year=None,
        mode="check",
    )
    real = engine.CALCULATORS[("scorecard_score", 1)]

    def drifted(inputs, loaded):
        steps, output = real.compute(inputs, loaded)
        return steps, {**output, "score": "81"}

    monkeypatch.setitem(
        engine.CALCULATORS,
        ("scorecard_score", 1),
        engine.Calculator("scorecard_score", 1, drifted, pay=False),
    )
    result = engine.replay(session, record)
    assert result.matched is False and result.actual != result.expected


def test_a_record_whose_rule_version_is_gone_is_skipped_not_matched(session):
    stored = engine.run(
        session,
        "scorecard_score",
        one_line("95"),
        rule_versions={"payout_curve": 1},
        plan_year=None,
        mode="check",
    )
    # An unsaved copy naming a curve version that is not there.
    copy = Calculation(
        **{c: getattr(stored, c) for c in ("kind", "calculator_version", "plan_year", "mode")},
        rule_versions={"payout_curve": 999},
        inputs=stored.inputs,
        input_hash=stored.input_hash,
        steps=stored.steps,
        output=stored.output,
        output_hash=stored.output_hash,
    )
    assert engine.replay(session, copy).why == "rule_version_missing"


def test_a_calculator_version_is_never_replaced():
    with pytest.raises(ValueError):
        engine.register(engine.CALCULATORS[("scorecard_score", 1)])


def test_calculation_records_are_never_updated(session):
    record = engine.run(
        session,
        "scorecard_score",
        one_line("95"),
        rule_versions={"payout_curve": 1},
        plan_year=None,
        mode="check",
    )
    from sqlalchemy import text
    from sqlalchemy.exc import DBAPIError

    with pytest.raises(DBAPIError), session.begin_nested():
        session.execute(
            text("UPDATE calculation SET output_hash = 'x' WHERE id = :id"), {"id": record.id}
        )


# ---- the nightly check (A-162) -----------------------------------------------------------


def test_a_clean_replay_is_recorded_without_a_notice(session):
    engine.run(
        session,
        "scorecard_score",
        one_line("95"),
        rule_versions={"payout_curve": 1},
        plan_year=None,
        mode="check",
    )
    before = session.scalar(select(Notification.id).order_by(Notification.id.desc()).limit(1))
    run = replay.run(session, trigger="manual", by="P032")
    assert run.sampled >= 1 and run.matched == run.sampled - len(run.skipped)
    assert run.differed == []
    after = session.scalar(select(Notification.id).order_by(Notification.id.desc()).limit(1))
    assert before == after


def test_a_difference_tells_rewards_and_the_cpo(session, monkeypatch):
    engine.run(
        session,
        "scorecard_score",
        one_line("95"),
        rule_versions={"payout_curve": 1},
        plan_year=None,
        mode="check",
    )
    monkeypatch.setattr(
        replay,
        "sample",
        lambda s, size: list(
            s.scalars(select(Calculation).order_by(Calculation.created_at.desc()).limit(1))
        ),
    )
    real = engine.CALCULATORS[("scorecard_score", 1)]
    monkeypatch.setitem(
        engine.CALCULATORS,
        ("scorecard_score", 1),
        engine.Calculator(
            "scorecard_score", 1, lambda i, r: (real.compute(i, r)[0], {"score": "0"}), pay=False
        ),
    )
    run = replay.run(session)
    assert len(run.differed) == 1
    told = set(
        session.scalars(
            select(Notification.recipient_person_ref).where(
                Notification.kind == "calculation_replay_differs",
                Notification.subject_id == str(run.id),
            )
        )
    )
    assert told == {"P032", "P033", "P002"}
    assert session.scalar(
        select(AuditEntry).where(
            AuditEntry.subject_type == "calculation_replay_run",
            AuditEntry.subject_id == str(run.id),
        )
    )
    assert session.get(CalculationReplayRun, run.id) is not None


def test_the_sample_size_is_the_setting(session, monkeypatch):
    from app.platform import runtime_settings

    for _ in range(3):
        engine.run(
            session,
            "scorecard_score",
            one_line("95"),
            rule_versions={"payout_curve": 1},
            plan_year=None,
            mode="check",
        )
    real_get = runtime_settings.get
    monkeypatch.setattr(
        runtime_settings,
        "get",
        lambda s, key, scope=None: (
            2 if key == "calc_replay_sample_size" else real_get(s, key, scope)
        ),
    )
    assert replay.run(session).sampled == 2


# ---- the pay gate (F57, A-160) -----------------------------------------------------------


def test_the_gate_is_closed_without_a_plan_year(session):
    found = gate.check(session, 2096)
    assert not found.ready
    assert [c.reason for c in found.closed] == [
        "plan_year_missing",
        "jazzworld_scorecard_missing",
        "ratings_not_locked",
    ]


def test_the_gate_opens_once_the_cpo_locks_the_ratings(session):
    plan_year_rules.load(session, YEAR)
    py = session.scalar(select(PlanYear).where(PlanYear.year == YEAR))
    py.status = "approved"  # only for this check; the API way is in test_plan_years.py
    session.add(
        Scorecard(
            plan_year=YEAR,
            type="JW",
            name="JazzWorld 2025",
            status="published",
            created_by="P001",
            locked_at=py.created_at,
            locked_by="P003",
        )
    )
    session.flush()
    found = gate.check(session, YEAR)
    assert [c.passed for c in found.checks] == [True, True, False]
    assert found.closed[0].reason == "ratings_not_locked"
    # The CPO's lock (plan R3-2A, A-189); the ratings tests take the API way.
    session.add(RatingYearStep(plan_year=YEAR, step="locked", people=0, marked_by="P002"))
    session.flush()
    found = gate.check(session, YEAR)
    assert found.ready and found.checks[2].reason == "ratings_locked"


def test_a_pay_calculation_does_not_run_through_a_closed_gate(session, monkeypatch):
    monkeypatch.setitem(
        engine.CALCULATORS,
        ("test_pay", 1),
        engine.Calculator("test_pay", 1, lambda i, r: ([], {"paid": "1"}), pay=True),
    )
    with pytest.raises(ProblemError) as caught:
        engine.run(session, "test_pay", {}, rule_versions={}, plan_year=2096)
    assert caught.value.status == 409 and caught.value.code == "pay_gate_closed"
    # A what-if run is never released, so it does not need the gate (A-160).
    trial = engine.run(session, "test_pay", {}, rule_versions={}, plan_year=2096, mode="what_if")
    assert trial.mode == "what_if"


def test_rules_are_replayed_by_their_version(session):
    plan_year_rules.load(session, YEAR)
    tiers = plan_years.rules_in_force(session, YEAR)["sti_tiers"]
    loaded = engine.load_rules(session, YEAR, {"sti_tiers": tiers.version_no, "payout_curve": 1})
    assert isinstance(loaded["sti_tiers"], rules.StiTiers)
    assert loaded["payout_curve"].at_stretch == Decimal(150)
