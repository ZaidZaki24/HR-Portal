"""Alex and the reference files for pay (plan R3-1C; A-173): for Rewards,
the CPO and the Group CEO, `pay_data_status` says which benchmark version and
commission list are in force, how old the survey is and what waits for a
check, with no salary figure or name from the commission list. Since A-188
the figures and names are read by `benchmark_rates` and `commission_list`
(tests/test_voice_pay.py). Loading and checking stay on screen."""

import json
from datetime import date

import test_voice
from test_pay_data import (
    REWARDS_A,
    REWARDS_B,
    approve,
    benchmark_file,
    commission_file,
    upload_benchmark,
    upload_commission,
)
from test_voice import ALI, YEAR, turn

from app.paydata import service
from app.platform.working_days import PAKISTAN
from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
CPO = "P002"
SALARY_FIGURES = ("2400000", "3000000", "300000000", "240000000", "450000000")


def loaded(api):
    """A benchmark in force and this quarter's commission list in force."""
    from datetime import datetime

    today = datetime.now(PAKISTAN).date()
    bench = upload_benchmark(api, REWARDS_A, benchmark_file(stamp="voice"), day="2026-01-15")
    approve(api, REWARDS_B, bench.json()["id"])
    listed = upload_commission(
        api,
        REWARDS_A,
        commission_file(stamp="voice"),
        year=today.year,
        quarter=service.quarter_of(today),
    )
    approve(api, REWARDS_B, listed.json()["id"])
    upload_benchmark(api, REWARDS_B, benchmark_file(stamp="waiting"), day="2026-02-01")
    return bench.json()


def test_rewards_hears_what_is_in_force_and_what_waits(api, voice_settings, fresh_limits):
    version = loaded(api)["version_no"]
    answer = turn(api, REWARDS_A, "Is the benchmark up to date?")
    assert answer["actions"] == ["pay_data_status"]
    assert f"Benchmark version {version} is in force" in answer["reply"]
    assert "15 January 2026" in answer["reply"]
    assert "has 2 people" in answer["reply"]
    assert "1 benchmark file waits for a check" in answer["reply"]
    assert answer["ui"] == {"kind": "open", "target": "/pay-data", "words": None}
    assert not any(figure in answer["reply"] for figure in SALARY_FIGURES)


def test_the_data_alex_reads_holds_no_figures_or_names(api, policy, actor_for):
    loaded(api)
    outcome = actions.run("pay_data_status", actions.Context(policy, actor_for(CPO), YEAR), {})
    said = json.dumps(outcome.data, default=str)
    assert not any(figure in said for figure in SALARY_FIGURES)
    for ref in ("P022", "P023"):
        assert ref not in said
        assert display_names()[ref] not in said
    assert outcome.data["benchmark"]["age_limit_months"] == 18
    assert outcome.data["loading_and_checking"] == "On screen only."
    assert outcome.data["veon_group_scorecard"]["loaded"] is False


def test_an_employee_is_told_it_is_not_theirs(api, voice_settings, fresh_limits):
    loaded(api)
    answer = turn(api, ALI, "What's the state of pay data?")
    assert answer["actions"] == ["pay_data_status"]
    assert answer["reply"] == "Pay data is for Rewards, the CPO and the Group CEO."
    assert answer["ui"] is None


def test_loading_or_approving_a_file_is_on_screen_only(api, voice_settings, fresh_limits):
    answer = turn(api, REWARDS_B, "Approve the new benchmark")
    assert answer["actions"] == ["not_by_voice"]
    assert "on screen only" in answer["reply"]
    assert answer["ui"] == {"kind": "open", "target": "/pay-data", "words": None}


def test_the_survey_age_is_whole_months(policy, actor_for):
    assert service.age_in_months(date(2026, 1, 15), date(2026, 10, 14)) == 8
    assert service.age_in_months(date(2026, 1, 15), date(2026, 10, 15)) == 9


def display_names():
    from app.platform.stand_in.people import load_org

    return {p.ref: p.display_name for p in load_org().people}
