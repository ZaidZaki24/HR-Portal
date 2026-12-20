"""The Increment Agent, slice 1 (plan R3-4C; plain BRD sections 10 and 11;
Developer BRD AGT-04 *; owner's answers A-262 to A-268): the comparison of a
build's options in plain words, the pay-equity flags as counts, who reads
them, the off switch, the call log and cite-or-stay-silent.

Set up as test_salary_review.py does: the made-up organisation's 2026, 17
people in the JAZZWORLD PKR matrix. Their compa-ratios against its made-up
benchmark: the three L2 operations officers (P012, P013, P022, all ME) at
80, 80 and 85; the L3 specialists rated ME (P016, P033, P041) at 103.95, 100
and 100; everyone at L4 and L5 at 120; P024 (L3, NI) at 100.
"""

from dataclasses import replace
from decimal import Decimal

import pytest
import test_salary_review as sr
from sqlalchemy import select

from app.agents import gateway, increment_agent, stand_in_increment
from app.agents.increment_task import OPTIONS, OptionFacts, OptionsRequest, read_options
from app.agents.models import AgentCall
from app.platform import runtime_settings
from app.platform.access import Actor
from app.platform.access_policy import COMMIT_READS, AccessMapPolicy
from app.reward import plan_years, rules
from app.salary_review import builds

YEAR = sr.YEAR
BASE = sr.BASE
CPO, CEO, REWARDS, PC, ALI, FINANCE = sr.CPO, sr.CEO, sr.REWARDS, sr.PC, sr.ALI, sr.FINANCE
HRBP = "P030"
as_ = sr.as_


@pytest.fixture
def api(client, dev_sign_in):
    return client


def explanation(api, build_id, by=REWARDS):
    return api.get(f"{BASE}/builds/{build_id}/explanation", headers=as_(by))


def explained(api, build_id, by=REWARDS) -> dict:
    answer = explanation(api, build_id, by)
    assert answer.status_code == 200, answer.text
    return answer.json()


def change_flags(session, **values) -> None:
    """Rewards changes the year's increment flags (the year stays in draft)."""
    policy = AccessMapPolicy(session)
    py = plan_years.get(session, YEAR)
    row = plan_years.rules_in_force(session, YEAR)["increment_flags"]
    plan_years.change_rule(
        policy,
        Actor(REWARDS, policy.roles_of(REWARDS)),
        py,
        "increment_flags",
        {**row.content, **values},
        "Tighter for the tests",
        plan_years.etag(row),
    )
    session.commit()


# ---- the flags, worked out by rules (A-263, A-267) ------------------------------------------


def person(cr, *, job="OPS", grade="L2", rating="ME", band="L1_L2", budget=("JAZZWORLD", "PKR")):
    return increment_agent.FlagPerson(budget, band, job, grade, rating, Decimal(cr))


def counted(people, **values):
    found = increment_agent.count_flags(people, rules.IncrementFlags(**values))
    return {key: {b: vars(f) for b, f in bands.items()} for key, bands in found.items()}


def test_a_group_far_apart_counts_everyone_in_it():
    found = counted([person("80"), person("95"), person("101")])
    band = found[("JAZZWORLD", "PKR")]["L1_L2"]
    assert (band["cr_gap_groups"], band["cr_gap_people"]) == (1, 3)


def test_exactly_the_gap_is_not_far_apart_and_one_person_is_no_group():
    assert (
        counted([person("80"), person("100")])[("JAZZWORLD", "PKR")]["L1_L2"]["cr_gap_groups"] == 0
    )
    alone = counted([person("50")], low_cr_ratings=["EE"])
    assert alone[("JAZZWORLD", "PKR")]["L1_L2"]["cr_gap_groups"] == 0
    bigger = counted([person("80"), person("101")], min_group=3)
    assert bigger[("JAZZWORLD", "PKR")]["L1_L2"]["cr_gap_groups"] == 0


def test_groups_are_one_job_grade_rating_and_budget():
    people = [
        person("70"),
        person("120", rating="EE"),  # another rating: another group
        person("120", job="OTHER"),  # another job
        person("120", budget=("JAZZCASH", "PKR")),  # another budget
    ]
    found = counted(people)
    assert found[("JAZZWORLD", "PKR")]["L1_L2"]["cr_gap_groups"] == 0
    assert found[("JAZZCASH", "PKR")]["L1_L2"]["cr_gap_groups"] == 0


def test_under_the_line_counts_only_the_rules_ratings_and_only_below_it():
    people = [person("79.99"), person("80"), person("60", rating="NI"), person("70", rating="EE")]
    band = counted(people)[("JAZZWORLD", "PKR")]["L1_L2"]
    assert band["low_cr_people"] == 2  # 79.99 ME and 70 EE; 80 is on the line; NI is not listed
    band = counted(people, low_cr_ratings=["EE"])[("JAZZWORLD", "PKR")]["L1_L2"]
    assert band["low_cr_people"] == 1


def test_the_rule_refuses_a_rating_twice_and_a_group_of_one():
    with pytest.raises(ValueError, match="once"):
        rules.IncrementFlags(low_cr_ratings=["EE", "EE"])
    with pytest.raises(ValueError):
        rules.IncrementFlags(min_group=1)


# ---- cite or stay silent, and never a choice (A-39, A-268) ----------------------------------


def facts(option="A", **changes) -> OptionFacts:
    base = OptionFacts(
        option=option,
        budget="PKR 10,000,000",
        spend="PKR 9,999,999.88",
        within_tolerance=True,
        off_by=None,
        people=17,
        lowest="3.6",
        highest="24.2",
        average="11.0",
        lifted=2,
        smallest_gap="1.8",
        top_rating_weight="1.5",
        bottom_rating_weight="0.4",
        low_cr_weight="1.4",
        high_cr_weight="0.6",
        problems=(),
    )
    return replace(base, **changes)


def request(*options, approved=None) -> OptionsRequest:
    return OptionsRequest(
        plan_year=YEAR,
        build_no=3,
        final=True,
        budget="JazzWorld, PKR",
        options=tuple(options) or (facts(),),
        approved_option=approved,
        approved_build=3 if approved else None,
    )


def test_the_stand_in_writes_only_numbers_it_was_given():
    asked = request(
        facts("A"),
        facts("B", smallest_gap="2.3", top_rating_weight="1.7", bottom_rating_weight="0.3"),
        facts("C", low_cr_weight="1.25", high_cr_weight="0.8", lifted=0),
        approved="B",
    )
    reading = read_options(asked, stand_in_increment.options(asked))
    assert reading.withheld is None and reading.dropped == {}
    texts = [s["text"] for s in reading.result]
    assert texts[0] == "Option A spends PKR 9,999,999.88 of its PKR 10,000,000 budget, within 0.1%."
    assert "Its increases run from 3.6% to 24.2%, 11.0% on average, for 17 people." in texts
    assert any(
        "further apart than option A: a smallest gap of 2.3 points against 1.8" in t for t in texts
    )
    assert any(
        t.startswith("Option C narrows the difference between the lowest and highest")
        for t in texts
    )
    assert any(
        t.startswith("It lifts fewer people to a minimum than option A: 0 against 2") for t in texts
    )
    assert reading.result[-1] == {
        "option": "B",
        "kind": "approved",
        "text": "The CPO approved option B of this build for JazzWorld, PKR.",
    }
    assert set(reading.sources) == {str(i) for i in range(len(reading.result))}


def test_a_number_from_nowhere_withholds_the_whole_comparison():
    answer = {"sentences": [{"option": "A", "kind": "facts", "text": "Option A spends 12% more."}]}

    class Made:
        name, model = "test", None

        def answer(self, task, req):
            return answer

    with pytest.raises(gateway.CitationError):
        gateway.ask(OPTIONS, request(), Made())


def test_a_sentence_that_chooses_or_names_no_option_is_dropped():
    answer = {
        "sentences": [
            {"option": "A", "kind": "facts", "text": "We recommend option A."},
            {"option": "A", "kind": "facts", "text": "Option A is the best fit."},
            {"option": "D", "kind": "facts", "text": "Option D spends nothing."},
            {"option": "A", "kind": "verdict", "text": "Option A wins."},
            {"option": "A", "kind": "facts", "text": "Option A lifts 2 people to a minimum."},
        ]
    }
    reading = read_options(request(), answer)
    assert [s["text"] for s in reading.result] == ["Option A lifts 2 people to a minimum."]
    assert len(reading.dropped) == 4


def test_the_request_carries_no_name_salary_or_protected_characteristic():
    fields = {f for f in OptionsRequest.__dataclass_fields__} | set(
        OptionFacts.__dataclass_fields__
    )
    assert not fields & gateway.PROTECTED
    assert not {"person_ref", "name", "salary", "monthly_base", "cr"} & fields
    assert OPTIONS.local_only  # A-264: nothing reaches an external model


# ---- through the API -------------------------------------------------------------------------


def test_rewards_reads_the_comparison_copied_from_each_option(api, session):
    sr.year_set_up(session)
    found = sr.built(api)
    out = explained(api, found["id"])
    assert out["enabled"] is True and out["build_no"] == found["build_no"]
    assert out["mode"] == "final" and out["flags_basis"] == "locked"
    [budget] = out["budgets"]
    assert (budget["entity_ref"], budget["currency"], budget["note"]) == ("JAZZWORLD", "PKR", None)
    by_option = {}
    for s in budget["sentences"]:
        by_option.setdefault(s["option"], []).append(s)
        assert s["source"]
    for matrix in found["matrices"]:
        first = by_option[matrix["option"]][0]["text"]
        spend = increment_agent.money_text(matrix["spend_minor"], "PKR")
        assert first.startswith(f"Option {matrix['option']} spends {spend} of its ")
        spread = matrix["spread"]
        assert any(
            f"from {spread['min']}% to {spread['max']}%, {spread['average']}% on average, "
            f"for {matrix['people']} people" in s["text"]
            for s in by_option[matrix["option"]]
        )
    assert {s["kind"] for s in by_option["B"]} == {"facts", "difference"}
    assert not any(s["kind"] == "approved" for s in budget["sentences"])
    calls = session.scalars(select(AgentCall).where(AgentCall.agent == "increment")).all()
    assert [(c.task, c.result, c.provider) for c in calls] == [
        ("increment.options", "answered", "stand-in")
    ]


def test_a_look_keeps_its_call_log(session):
    # A read commits only what asks to be kept (app.db.finish_request): the
    # explanation asks, so every call it makes is logged (A-264).
    sr.year_set_up(session)
    policy = AccessMapPolicy(session)
    rewards = Actor(REWARDS, policy.roles_of(REWARDS))
    assert increment_agent.newest_build(session, YEAR) is None
    the_build = builds.build(policy, rewards, year=YEAR, settings=builds.Settings("final", [], []))
    session.info.pop(COMMIT_READS, None)
    increment_agent.explain(policy, rewards, YEAR, the_build.id)
    assert session.info.pop(COMMIT_READS) is True


def test_once_the_cpo_approves_the_comparison_says_so(api, session):
    sr.year_set_up(session)
    found = sr.built(api)
    assert sr.approve(api, sr.option(found, "C")["id"]).status_code == 201
    [budget] = explained(api, found["id"], by=CPO)["budgets"]
    assert budget["sentences"][-1] == {
        "option": "C",
        "kind": "approved",
        "text": "The CPO approved option C of this build for JazzWorld, PKR.",
        "source": f"The CPO's approval of option C, build {found['build_no']}",
    }


def test_the_flags_count_groups_and_people_never_a_name(api, session):
    sr.year_set_up(session, approve=False)
    change_flags(session, cr_gap_points="3", low_cr_line="86")
    found = sr.built(api, mode="what_if")
    out = explained(api, found["id"])
    rules_out = out["flag_rules"]
    assert (rules_out["version_no"], rules_out["min_group"]) == (2, 2)
    assert Decimal(rules_out["cr_gap_points"]) == 3 and Decimal(rules_out["low_cr_line"]) == 86
    assert rules_out["low_cr_ratings"] == ["EE", "ME"]
    flags = {f["grade_band"]: f for f in out["budgets"][0]["flags"]}
    # L2 operations officers at 80, 80 and 85: 5 points apart, all under 86.
    assert flags["L1_L2"] == {
        "grade_band": "L1_L2",
        "cr_gap_groups": 1,
        "cr_gap_people": 3,
        "low_cr_people": 3,
    }
    # L3 specialists rated ME at 103.95, 100 and 100: 3.95 points apart.
    assert (flags["L3_L4"]["cr_gap_groups"], flags["L3_L4"]["cr_gap_people"]) == (1, 3)
    assert flags["L5"] == {
        "grade_band": "L5",
        "cr_gap_groups": 0,
        "cr_gap_people": 0,
        "low_cr_people": 0,
    }
    text = str(out)
    assert not any(ref in text for ref in sr.IN_MATRIX)


def test_with_the_proposed_values_nobody_is_flagged_and_before_the_lock_it_is_not_final(
    api, session
):
    sr.year_set_up(session, lock=False, approve=False)
    found = sr.built(api, mode="what_if")
    out = explained(api, found["id"])
    assert out["flags_basis"] == "as_it_stands" and out["flags_note"] is None
    assert out["flag_rules"]["version_no"] == 1
    for band in out["budgets"][0]["flags"]:
        assert (band["cr_gap_groups"], band["low_cr_people"]) == (0, 0)


def test_without_increment_flags_there_are_none_and_it_says_why(api, session, monkeypatch):
    sr.year_set_up(session)
    found = sr.built(api)
    monkeypatch.setattr(increment_agent, "flag_rules", lambda *_: (None, None))
    out = explained(api, found["id"])
    assert out["flag_rules"] is None and out["flags_basis"] is None
    assert out["flags_note"] == "No increment flags are set for this plan year."
    assert out["budgets"][0]["flags"] == [] and out["budgets"][0]["sentences"]


@pytest.mark.parametrize("reader", [CPO, CEO, PC])
def test_the_matrix_readers_see_it(api, session, reader):
    sr.year_set_up(session)
    found = sr.built(api)
    assert explanation(api, found["id"], by=reader).status_code == 200


@pytest.mark.parametrize("person", [FINANCE, HRBP, ALI])
def test_anyone_else_finds_nothing(api, session, person):
    # A-264: Finance reads the approved totals, never the agent; the HRBP and
    # a line manager see no matrix (A-244).
    sr.year_set_up(session)
    found = sr.built(api)
    answer = explanation(api, found["id"], by=person)
    assert answer.status_code == 404
    calls = session.scalars(select(AgentCall).where(AgentCall.agent == "increment")).all()
    assert calls == []


def test_a_build_of_another_year_is_not_found(api, session):
    sr.year_set_up(session)
    found = sr.built(api)
    answer = api.get(
        f"/api/v1/pay/salary-review/{YEAR + 1}/builds/{found['id']}/explanation",
        headers=as_(REWARDS),
    )
    assert answer.status_code == 404


def test_switched_off_for_the_entity_it_shows_nothing_and_the_matrix_still_works(api, session):
    sr.year_set_up(session)
    found = sr.built(api)
    runtime_settings.change(
        session,
        key="agent_enabled.increment",
        value=False,
        scope_ref="JAZZWORLD",
        reason="Paused for review",
        changed_by=CPO,
    )
    session.commit()
    out = explained(api, found["id"])
    assert out["enabled"] is False and out["budgets"] == [] and out["flag_rules"] is None
    assert out["off_message"].startswith("The Increment Agent is switched off")
    matrix = api.get(f"{BASE}/builds/{found['id']}", headers=as_(REWARDS))
    assert matrix.status_code == 200 and matrix.json()["matrices"]
