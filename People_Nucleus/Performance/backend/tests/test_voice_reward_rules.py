"""Alex and the plan-year reward rules (plan R3-1A; A-161): it reads the
plan year's status, approvals, what is still missing, the rules in force and
the calculation checks, for whoever may see them on the Reward rules screen,
through the screen's own functions; every change stays on screen.

People from the made-up organisation: P032 Rewards; P002 the CPO; P060 the
People Committee; P040 Finance; P012 Ali, a JazzCash employee."""

from typing import Any

import test_voice

from app.agents import stand_in_voice
from app.platform.stand_in import plan_year_rules
from app.reward import engine, replay
from app.voice import actions

REWARDS, CPO, PC, FIN, ALI = "P032", "P002", "P060", "P040", "P012"
YEAR = test_voice.YEAR

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn


def run(policy, actor_for, person: str, name: str, args: dict[str, Any] | None = None):
    return actions.run(name, actions.Context(policy, actor_for(person), YEAR), args or {})


def draft(session):
    plan_year_rules.load(session, YEAR)
    session.commit()  # the test's savepoint


def test_she_reads_the_plan_years_status_and_what_is_missing(session, policy, actor_for):
    draft(session)
    found = run(policy, actor_for, CPO, "plan_year_status")
    data = found.data
    assert data["plan_year"] == YEAR and data["status"] == "draft"
    assert len(data["rules_set"]) == 12 and data["rules_not_set"] == []
    assert [a["state"] for a in data["approvals"]] == ["not recorded yet"] * 3
    needed = data["still_needed_before_approval"]
    assert any("compa-ratio" in n for n in needed) and any("salary-review" in n for n in needed)
    assert data["pay_gate"]["open"] is False
    assert data["pay_gate"]["checks"][2]["why"] == "The CPO has not locked the ratings."
    assert found.ui == actions.Ui("open", f"/reward-rules/{YEAR}")


def test_she_reads_the_rules_as_set(session, policy, actor_for):
    draft(session)
    tiers = run(policy, actor_for, PC, "reward_rules", {"kind": "sti_tiers"}).data
    (rule,) = tiers["rules"]
    assert rule["rule"] == "Bonus targets by tier" and rule["version"] == 1
    assert rule["set"][3] == {
        "tier": "L5",
        "entity": "every entity",
        "target": "40% of annual base salary",
        "target_salaries": "4.8",
    }
    mix = run(policy, actor_for, REWARDS, "reward_rules", {"kind": "sti_mix"}).data
    cfo = next(r for r in mix["rules"][0]["set"] if r["tier"] == "CFO")
    assert (
        cfo["mix"] == "JazzWorld scorecard 52.5%, individual rating 17.5%, VEON Group scorecard 30%"
    )
    curve = run(policy, actor_for, CPO, "reward_rules", {"kind": "payout_curve"}).data
    assert curve["rules"][0]["set"]["at_threshold"] == "60%"
    budgets = run(policy, actor_for, CPO, "reward_rules", {"kind": "budgets"}).data
    assert budgets["rules"][0]["set"][0]["amount"] == "PKR 2,249,932,930"


def test_finance_hears_the_budgets_only_and_others_nothing(session, policy, actor_for):
    draft(session)
    finance = run(policy, actor_for, FIN, "reward_rules").data
    assert [r["rule"] for r in finance["rules"]] == ["Budgets"]
    assert run(policy, actor_for, FIN, "reward_rules", {"kind": "sti_tiers"}).data == {
        "result": "not_yours_to_see"
    }
    status = run(policy, actor_for, FIN, "plan_year_status").data
    assert "approvals" not in status and "still_needed_before_approval" not in status
    for name in ("plan_year_status", "reward_rules", "calculation_checks"):
        assert run(policy, actor_for, ALI, name).data == {"result": "not_yours_to_see"}, name
    assert run(policy, actor_for, PC, "calculation_checks").data == {"result": "not_yours_to_see"}


def test_a_year_not_set_up(policy, actor_for):
    data = run(policy, actor_for, CPO, "plan_year_status").data
    assert data == {"plan_year": YEAR, "result": "not_set_up"}


def test_she_reads_the_calculation_checks(session, policy, actor_for):
    engine.run(
        session,
        "scorecard_score",
        {"lines": [], "underpin_penalty": None},
        rule_versions={"payout_curve": 1},
        plan_year=None,
        mode="check",
    )
    replay.run(session, trigger="manual", by=REWARDS)
    checks = run(policy, actor_for, CPO, "calculation_checks")
    latest = checks.data["checks"][0]
    assert latest["by"] == "Sadia Javed" and latest["differed"] == 0
    assert latest["replayed"] == latest["matched"] + latest["could_not_replay"]
    assert checks.ui == actions.Ui("open", "/reward-rules/checks")


def test_the_cpo_hears_a_year_waiting_for_approval(session, api, policy, actor_for):
    from test_plan_years import complete

    draft(session)
    complete(api, YEAR)
    waiting = run(policy, actor_for, CPO, "whats_waiting")
    assert waiting.data["plan_years_waiting_for_your_approval"] == [YEAR]
    assert (
        "plan_years_waiting_for_your_approval"
        not in run(policy, actor_for, REWARDS, "whats_waiting").data
    )


def test_every_change_stays_on_screen(policy, actor_for):
    found = run(policy, actor_for, REWARDS, "not_by_voice", {"topic": "reward_rules"})
    assert "on screen" in found.data["why"]
    assert found.ui == actions.Ui("open", "/reward-rules")
    assert not {"change_rule", "approve_plan_year", "reopen_plan_year", "record_approval"} & set(
        actions.ACTIONS
    )


def test_the_stand_ins_words(api):
    choose = stand_in_voice.choose
    assert choose("What are the bonus targets?") == ("reward_rules", {"kind": "sti_tiers"})
    assert choose("Show me the rating scale") == ("reward_rules", {"kind": "rating_scale"})
    assert choose("Is the plan year ready for approval?") == ("plan_year_status", {})
    assert choose("Approve the plan year") == ("not_by_voice", {"topic": "reward_rules"})
    assert choose("Change the bonus mix") == ("not_by_voice", {"topic": "reward_rules"})
    assert choose("Any calculation checks?") == ("calculation_checks", {})
    assert choose("Explain the pay gate") == ("explain_rule", {"topic": "pay_gate"})
    assert choose("What's my bonus?") == ("bonus", {"person": "me"})  # read as on screen (A-212)


def test_spoken_answers_pass_the_grounding_check(session, api):
    draft(session)
    status = turn(api, CPO, "Is the plan year ready for approval?")
    assert status["reply"].startswith(f"Plan year {YEAR} is draft. 0 of 3 approvals are recorded.")
    assert status["ui"]["target"] == f"/reward-rules/{YEAR}"
    tiers = turn(api, PC, "What are the bonus targets?")
    assert tiers["reply"] == (
        f"Plan year {YEAR}, draft. Bonus targets by tier, first row: CXO or President, "
        "every entity, 80% of annual base salary, 9.6."
    )
    gate = turn(api, REWARDS, "Explain the pay gate")
    assert gate["reply"].startswith("Nothing about pay is calculated until")
