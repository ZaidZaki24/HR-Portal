"""The Increment Agent, slice 2 (plan R3-4C; plain BRD sections 10 and 11;
Developer BRD AGT-04 *; owner's answers A-307 to A-311): the briefing of a pay
review sheet in plain words, the flags named for the people the reader may
read, who sees it, the off switch, the call log and cite-or-stay-silent.

Set up as test_pay_review.py does: the made-up 2026 with 17 people on 12
managers' sheets and option A approved. Fatima (P011's report P012, P013) is
on Usman's sheet (P011) and holds Ali (P012) and Zainab (P013) on hers. Their
compa-ratios: the L2 operations officers P012, P013 at 80 and P022 at 85
(P022 is on P021's sheet); the L3 specialists P016, P033, P041 at about 104,
100 and 100. In the L3-L4 band, P011 (EE) is recommended 10.7% and P021 (ME,
on P020's sheet) 7.1%, both at compa-ratio 120.
"""

from decimal import Decimal

import pytest
import test_pay as tp
import test_pay_review as tpr
import test_salary_review as sr
from sqlalchemy import select
from test_increment_agent import change_flags

from app.agents import gateway, increment_task, stand_in_increment
from app.agents.increment_task import (
    BRIEFING,
    BarFacts,
    BriefingRequest,
    read_briefing,
)
from app.agents.models import AgentCall
from app.platform import runtime_settings
from app.reward import plan_years
from app.salary_review import desk as desks
from app.salary_review.models import SalaryReviewRecommendation

YEAR = sr.YEAR
DESK = tpr.DESK
CPO, CEO, REWARDS, PC, ALI = tpr.CPO, tpr.CEO, tpr.REWARDS, tpr.PC, tpr.ALI
FATIMA, USMAN, ZAINAB, JC_CXO, HRBP_JC = tpr.FATIMA, tpr.USMAN, tpr.ZAINAB, tpr.JC_CXO, tpr.HRBP_JC
HRBP_CON, COMPLIANCE = tpr.HRBP_CON, tpr.COMPLIANCE
P020, P021, P011 = "P020", "P021", "P011"
as_ = tpr.as_


@pytest.fixture
def api(client, dev_sign_in):
    return client


def briefing(api, manager: str, by: str | None = None) -> dict:
    sid = tpr.sheet_id(api, manager)
    answer = api.get(f"{DESK}/sheets/{sid}/briefing", headers=as_(by or manager))
    assert answer.status_code == 200, answer.text
    return answer.json()


def flags_of(found: dict, kind: str) -> dict[str, dict]:
    return {f["person"]["person_ref"]: f for f in found["flags"] if f["kind"] == kind}


def texts(found: dict, kind: str) -> list[str]:
    return [s["text"] for s in found["sentences"] if s["kind"] == kind]


def ready_with_flags(api, session, **values) -> None:
    """As tpr.ready, but Rewards changes the year's increment flags first (the
    rules change only while the year is in draft), then the year is approved."""
    sr.year_set_up(session, approve=False)
    change_flags(session, **values)
    plan_years.get(session, YEAR).status = "approved"
    session.commit()
    found = sr.built(api)
    assert sr.approve(api, sr.option(found, "A")["id"]).status_code == 201
    tp.open_window(session)


def odd_pair(api) -> None:
    """P011 (EE, Usman's sheet) set to 8.7%, P021 (ME, P020's sheet) to 9.1%,
    both in the L3-L4 band at compa-ratio 120: the higher rating gets less."""
    assert tpr.adjust(api, P011, "8.7", by=USMAN).status_code == 200
    assert tpr.adjust(api, P021, "9.1", by=P020).status_code == 200


# ---- the task: cite or stay silent, never advise (A-262, A-310) ------------------------------


def request(**over) -> BriefingRequest:
    values = {
        "plan_year": 2026,
        "desk_no": 1,
        "where": "With the manager",
        "people": 2,
        "not_covered": 0,
        "bars": (BarFacts("PKR", 2, "PKR 1,000,000", "PKR 1,010,000", "101.0", True),),
        "lowest": "13.6",
        "highest": "15.6",
        "lifted": 0,
        "changed": 1,
        "promoted": 0,
        "far_apart": 0,
        "under_the_line": 0,
        "odd_awards": 0,
        "flags_set": True,
        "gap_points": "20",
        "line": "80",
        "low_ratings": ("EE", "ME"),
    }
    return BriefingRequest(**{**values, **over})


def test_the_stand_in_writes_the_same_sentences_from_the_same_facts():
    first = stand_in_increment.briefing(request())
    assert first == stand_in_increment.briefing(request())
    said = [s["text"] for s in first["sentences"]]
    assert said[0] == "This sheet has 2 people."
    assert (
        "In PKR the recommendations cost PKR 1,000,000 and the finals PKR 1,010,000, "
        "101.0% of the recommendations." in said
    )
    assert "The PKR finals are over what the recommendations cost." in said
    assert "Final increases run from 13.6% to 15.6%." in said
    assert "The manager has changed 1 of the recommendations." in said
    assert said[-1] == "Nobody on this sheet is flagged."


def test_everything_the_stand_in_says_passes_the_check():
    reading = read_briefing(
        request(far_apart=1, under_the_line=2, odd_awards=1, not_covered=1, lifted=1, promoted=1),
        stand_in_increment.briefing(
            request(
                far_apart=1, under_the_line=2, odd_awards=1, not_covered=1, lifted=1, promoted=1
            )
        ),
    )
    assert reading.withheld is None and reading.dropped == {}
    assert {s["kind"] for s in reading.result} == {"facts", "flags"}


def test_a_number_that_is_not_in_the_request_withholds_the_whole_briefing():
    answer = {"sentences": [{"kind": "facts", "text": "This sheet has 7 people."}]}
    reading = read_briefing(request(), answer)
    assert reading.result == [] and "not in the sheet" in reading.withheld


def test_a_sentence_that_tells_the_reader_what_to_do_is_dropped():
    answer = {
        "sentences": [
            {"kind": "flags", "text": "You should lower the increase for 2 people."},
            {"kind": "flags", "text": "Consider the 2 people who changed."},
            {"kind": "facts", "text": "The manager has changed 1 of the recommendations."},
            {"kind": "verdict", "text": "This sheet is fine."},
        ]
    }
    reading = read_briefing(request(), answer)
    assert [s["text"] for s in reading.result] == [
        "The manager has changed 1 of the recommendations."
    ]
    assert len(reading.dropped) == 3


def test_the_request_carries_no_name_compa_ratio_or_protected_characteristic():
    fields = set(BriefingRequest.__dataclass_fields__) | set(BarFacts.__dataclass_fields__)
    assert not fields & gateway.PROTECTED
    assert not {"person_ref", "name", "cr", "monthly_base", "people_flagged"} & fields
    assert BRIEFING.local_only  # nothing reaches an external model
    assert increment_task.BRIEFING.output_kind == "sheet_briefing"


# ---- the odd-award check, narrowed to a sheet's people (A-309) -------------------------------


def test_narrowing_the_ordering_check_to_some_people_finds_only_their_pairs():
    from test_asr_increment import CRS, RATINGS, row

    rows = [
        row("A", "EE", "90_110", "5"),  # less than B, a lower rating in the same band
        row("B", "ME", "90_110", "6"),
        row("C", "ME", "70_90", "4"),  # less than B, a lower compa-ratio, the same rating
        row("D", "NI", "70_90", "1"),
    ]
    every = desks.ordering_flags(rows, RATINGS, CRS)
    pairs = lambda found: [(f.lower.rec.person_ref, f.higher.rec.person_ref, f.why) for f in found]  # noqa: E731
    assert pairs(desks.ordering_flags(rows, RATINGS, CRS, involving={"A"})) == [
        ("A", "B", "rating")
    ]
    assert pairs(desks.ordering_flags(rows, RATINGS, CRS, involving={"B"})) == pairs(every)
    assert pairs(desks.ordering_flags(rows, RATINGS, CRS, involving={"D"})) == []
    both = desks.ordering_flags(rows, RATINGS, CRS, involving={"A", "B", "C", "D"})
    assert pairs(both) == pairs(every)  # a pair with both sides in comes up once


# ---- through the API: the briefing in plain words --------------------------------------------


def test_the_manager_reads_their_sheet_in_plain_words(api, session):
    tpr.ready(api, session)
    tpr.opened(api)
    found = briefing(api, FATIMA)
    assert found["enabled"] is True and found["final"] is False and found["note"] is None
    assert found["not_covered"] == 0 and found["flags"] == []
    facts = texts(found, "facts")
    assert facts[0] == "This sheet has 2 people."
    # The cost is the sheet's two recommendations, copied from their calculations.
    sheet = tpr.sheet(api, FATIMA)
    bar = sheet["bars"][0]
    assert (
        f"In PKR the recommendations cost PKR {bar['budget_minor'] // 100:,} and the finals "
        f"PKR {bar['spend_minor'] // 100:,}"
    ) in facts[1]
    assert "Final increases run from 13.6% to 13.6%." in facts
    assert "No recommendation has been changed." in facts
    assert "Where it stands: With the manager." in facts
    assert texts(found, "flags") == ["Nobody on this sheet is flagged."]
    assert all(s["source"] for s in found["sentences"])
    calls = session.scalars(select(AgentCall).where(AgentCall.task == "increment.briefing")).all()
    assert [(c.result, c.provider) for c in calls] == [("answered", "stand-in")]


def test_a_change_the_manager_makes_shows_in_the_next_briefing(api, session):
    tpr.ready(api, session)
    tpr.opened(api)
    assert tpr.adjust(api, tpr.ALI, "15.6").status_code == 200
    found = briefing(api, FATIMA)
    facts = texts(found, "facts")
    assert "Final increases run from 13.6% to 15.6%." in facts
    assert "The manager has changed 1 of the recommendations." in facts
    assert any("over what the recommendations cost" in t for t in facts)
    tpr.move(api, FATIMA, "submit", FATIMA)
    assert "Where it stands: Waiting for the skip-level." in texts(briefing(api, FATIMA), "facts")


# ---- the named flags (A-308) -----------------------------------------------------------------


def test_far_apart_and_under_the_line_name_the_sheets_own_people(api, session):
    ready_with_flags(api, session, cr_gap_points="4", low_cr_line="82")
    tpr.opened(api)
    found = briefing(api, FATIMA)
    far, under = flags_of(found, "far_apart"), flags_of(found, "under_the_line")
    # Ali and Zainab (both 80) and P022 (85) are one job, grade and rating, 5 points apart.
    assert set(far) == {tpr.ALI, tpr.ZAINAB} == set(under)
    ali = far[tpr.ALI]
    assert ali["cr"] == "80.0" and ali["others"] == [] and ali["others_total"] == 0
    assert ali["words"] == (
        "has a compa-ratio of 80.0; 3 people share their job, grade and rating, and their "
        "compa-ratios are more than 4 points apart"
    )
    assert under[tpr.ALI]["words"] == "is rated ME with a compa-ratio of 80.0, under 82"
    flags = texts(found, "flags")
    assert (
        "2 people are far from their peers: others with the same job, grade and rating are "
        "more than 4 points away in compa-ratio." in flags
    )
    assert "2 people are rated EE or ME with a compa-ratio under 82." in flags
    # The words never give another person's compa-ratio (P022's 85) or name.
    assert "85" not in str([f["words"] for f in found["flags"]])
    # P022 is on another manager's sheet: that sheet flags P022 alone.
    other = briefing(api, "P021")
    assert set(flags_of(other, "far_apart")) == {"P022"}
    assert "under_the_line" not in {f["kind"] for f in other["flags"]}


def test_with_the_proposed_values_nobody_is_flagged_for_compa_ratio(api, session):
    tpr.ready(api, session)
    tpr.opened(api)
    found = briefing(api, FATIMA)
    assert found["flags"] == [] and found["flag_rules"]["version_no"] == 1
    assert Decimal(found["flag_rules"]["cr_gap_points"]) == 20


def test_without_increment_flags_only_odd_awards_are_checked(api, session, monkeypatch):
    from app.agents import increment_briefing

    tpr.ready(api, session)
    tpr.opened(api)
    monkeypatch.setattr(increment_briefing, "flag_rules", lambda *_: (None, None))
    found = briefing(api, FATIMA)
    assert found["flag_rules"] is None and found["flags"] == []
    assert (
        "No increment flags are set for this plan year, so only odd awards are checked."
        in texts(found, "flags")
    )


# ---- odd awards (A-309) ----------------------------------------------------------------------


def test_a_higher_rating_given_less_is_flagged_on_both_sheets(api, session):
    tpr.ready(api, session)
    tpr.opened(api)
    odd_pair(api)
    usman = briefing(api, USMAN)
    [less] = flags_of(usman, "gets_less").values()
    assert less["person"]["person_ref"] == P011
    assert (
        less["words"] == "gets less than someone with a lower rating in the same compa-ratio band"
    )
    # Usman cannot read P021's pay: P021 is "someone", counted, never named, no figure.
    assert less["others"] == [] and less["others_total"] == 1
    p020 = briefing(api, P020)
    [more] = flags_of(p020, "gets_more").values()
    assert more["person"]["person_ref"] == P021
    assert (
        more["words"] == "gets more than someone with a higher rating in the same compa-ratio band"
    )
    assert more["others"] == [] and more["others_total"] == 1
    assert (
        "1 person is in an out-of-order pair: a higher rating, or a lower compa-ratio, was "
        "given less." in texts(usman, "flags")
    )
    # Neither briefing carries the other person's name or increase.
    assert P021 not in str(usman["flags"]) and P011 not in str(p020["flags"])
    assert "9.1" not in str(usman["flags"]) and "8.7" not in str(p020["flags"])


@pytest.mark.parametrize("reader", [REWARDS, CPO, CEO])
def test_those_who_read_the_whole_desk_see_both_sides_named(api, session, reader):
    tpr.ready(api, session)
    tpr.opened(api)
    odd_pair(api)
    [less] = flags_of(briefing(api, USMAN, by=reader), "gets_less").values()
    assert [o["person_ref"] for o in less["others"]] == [P021] and less["others_total"] == 1
    [more] = flags_of(briefing(api, P020, by=reader), "gets_more").values()
    assert [o["person_ref"] for o in more["others"]] == [P011]


def test_naming_the_other_side_is_a_logged_look_at_their_pay(api, session):
    from app.platform.models import AuditEntry

    tpr.ready(api, session)
    tpr.opened(api)
    odd_pair(api)
    briefing(api, USMAN, by=REWARDS)
    looked = session.scalars(
        select(AuditEntry).where(
            AuditEntry.action == "read",
            AuditEntry.subject_id == P021,
            AuditEntry.actor_person_ref == REWARDS,
        )
    ).all()
    assert any(e.detail["page"] == "pay_review_briefing" for e in looked)


def test_order_restored_the_flag_goes(api, session):
    tpr.ready(api, session)
    tpr.opened(api)
    odd_pair(api)
    assert flags_of(briefing(api, USMAN), "gets_less")
    assert tpr.adjust(api, P011, "10.7", by=USMAN).status_code == 200
    assert not flags_of(briefing(api, USMAN), "gets_less")


# ---- who reads it and whom it covers (A-307) -------------------------------------------------


def test_whoever_sees_a_sheet_reads_its_briefing_anyone_else_finds_nothing(api, session):
    tpr.ready(api, session)
    tpr.opened(api)
    sid = tpr.sheet_id(api, FATIMA)
    for person in (FATIMA, USMAN, JC_CXO, HRBP_JC, REWARDS, CPO, CEO):
        answer = api.get(f"{DESK}/sheets/{sid}/briefing", headers=as_(person))
        assert answer.status_code == 200, person
    for person in (ALI, HRBP_CON, COMPLIANCE, PC):
        answer = api.get(f"{DESK}/sheets/{sid}/briefing", headers=as_(person))
        assert answer.status_code == 404, person
    stranger = api.get(f"{DESK}/sheets/{sid}/briefing", headers=as_("P999"))
    assert stranger.status_code in (401, 404)


def test_the_briefing_covers_exactly_the_people_whose_pay_the_sheet_shows(api, session):
    tpr.ready(api, session)
    tpr.opened(api)
    sid = tpr.sheet_id(api, FATIMA)
    readers = (FATIMA, USMAN, JC_CXO, HRBP_JC, REWARDS, CPO, CEO)
    for window_open in (True, False):
        tp.open_window(session, open_now=window_open)
        for reader in readers:
            sheet = api.get(f"{DESK}/sheets/{sid}", headers=as_(reader)).json()
            found = api.get(f"{DESK}/sheets/{sid}/briefing", headers=as_(reader)).json()
            assert found["not_covered"] == sheet["hidden"], (reader, window_open)
            if sheet["hidden"] == 2:
                assert found["sentences"] == [] and found["flags"] == [], (reader, window_open)
                assert found["note"] == (
                    "You may not read the pay of anyone on this sheet, so there is no briefing."
                )
            else:
                assert found["sentences"], (reader, window_open)


def test_a_manager_after_the_window_closes_reads_no_pay_and_so_no_briefing(api, session):
    tpr.ready(api, session)
    tpr.opened(api)
    sid = tpr.sheet_id(api, FATIMA)
    tp.open_window(session, open_now=False)
    found = api.get(f"{DESK}/sheets/{sid}/briefing", headers=as_(FATIMA)).json()
    assert found["not_covered"] == 2 and found["sentences"] == []
    assert (
        session.scalars(select(AgentCall).where(AgentCall.task == "increment.briefing")).all() == []
    )
    # Rewards still reads everything, window or not.
    assert api.get(f"{DESK}/sheets/{sid}/briefing", headers=as_(REWARDS)).json()["sentences"]


def test_a_sheet_of_another_year_or_that_does_not_exist_is_not_found(api, session):
    tpr.ready(api, session)
    tpr.opened(api)
    sid = tpr.sheet_id(api, FATIMA)
    other = api.get(
        f"/api/v1/pay/salary-review/{YEAR + 1}/desk/sheets/{sid}/briefing", headers=as_(REWARDS)
    )
    assert other.status_code == 404
    missing = api.get(
        f"{DESK}/sheets/00000000-0000-0000-0000-000000000000/briefing", headers=as_(REWARDS)
    )
    assert missing.status_code == 404


def test_after_the_sign_off_it_says_nothing_changes_now(api, session):
    tpr.ready(api, session)
    tpr.opened(api)
    tpr.all_to_rewards(api)
    tpr.check_every_unit(api)
    assert tpr.sign_off(api).status_code == 201
    assert briefing(api, FATIMA)["final"] is True


# ---- the off switch and the log (A-264, R-07) ------------------------------------------------


def test_switched_off_for_the_entity_it_shows_nothing_and_the_sheet_still_works(api, session):
    tpr.ready(api, session)
    tpr.opened(api)
    runtime_settings.change(
        session,
        key="agent_enabled.increment",
        value=False,
        scope_ref="JAZZWORLD",
        reason="Paused for review",
        changed_by=CPO,
    )
    session.commit()
    found = briefing(api, FATIMA, by=REWARDS)
    assert found["enabled"] is False and found["sentences"] == [] and found["flags"] == []
    assert found["off_message"].startswith("The Increment Agent is switched off")
    assert tpr.sheet(api, FATIMA)["rows"]
    # Per entity (R-07): a reader in another entity still has it.
    assert briefing(api, FATIMA)["enabled"] is True


def test_the_data_the_briefing_reads_is_the_desks_own(api, session):
    # The sheet's figures are the desk's recommendations; nothing is stored for the briefing.
    tpr.ready(api, session)
    tpr.opened(api)
    before = session.scalar(select(SalaryReviewRecommendation).limit(1))
    briefing(api, FATIMA)
    session.expire_all()
    after = session.scalar(
        select(SalaryReviewRecommendation).where(SalaryReviewRecommendation.id == before.id)
    )
    assert (after.recommended_percent, after.low_percent, after.high_percent) == (
        before.recommended_percent,
        before.low_percent,
        before.high_percent,
    )
