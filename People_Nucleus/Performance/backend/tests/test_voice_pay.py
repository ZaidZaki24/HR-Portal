"""Alex and pay (plan R3-1B; owner's rule A-188, 28 Oct 2026): it reads
anything the speaker may see on screen, pay records, totals, holds, release
dates, R3-1C's benchmark figures and commission names, check-in summaries and
transcripts included, through the screens' own functions; every look at
someone else's pay is logged as on screen. Every change to pay stays on screen.
No email, phone number or address ever reaches the model (test_voice_privacy)."""

import json
from datetime import timedelta

import test_voice
from sqlalchemy import select
from test_checkins_data import WORDS, make_check_in
from test_pay import open_window, plan_year
from test_pay_data import REWARDS_A
from test_voice import ALI, YEAR, turn
from test_voice_pay_data import loaded

from app.checkins import transcripts
from app.checkins.models import CheckInSummary
from app.pay import holds, release
from app.pay.models import PayReleaseDate
from app.platform.models import AuditEntry
from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
CPO, CEO, HRBP_JC, COMPLIANCE, PC = "P002", "P001", "P030", "P050", "P060"
FATIMA, ZAIN = "P011", "P024"


def run(policy, actor_for, speaker: str, name: str, **args):
    return actions.run(name, actions.Context(policy, actor_for(speaker), YEAR), args)


def said(outcome) -> str:
    return json.dumps(outcome.data, default=str)


# ---- pay records ---------------------------------------------------------------------------


def test_the_cpo_hears_one_persons_pay(api, voice_settings, fresh_limits):
    answer = turn(api, CPO, "What is Ali Raza's salary?")
    assert answer["actions"] == ["pay_records"]
    assert "PKR 240,000" in answer["reply"]
    assert answer["ui"] == {"kind": "open", "target": f"/pay?person={ALI}", "words": None}


def test_a_look_through_alex_is_logged_like_one_on_screen(api, session, voice_settings):
    turn(api, HRBP_JC, "What is Ali Raza's salary?")
    entry = session.scalar(
        select(AuditEntry)
        .where(
            AuditEntry.subject_type == "pay_record",
            AuditEntry.subject_id == ALI,
            AuditEntry.actor_person_ref == HRBP_JC,
        )
        .order_by(AuditEntry.id.desc())
        .limit(1)
    )
    assert entry.reason == "HRBP of the person's unit"
    assert entry.detail["page"] == "voice:pay_records"


def test_she_reads_only_what_the_speakers_screen_shows(policy, actor_for, session):
    # An HRBP: their unit only.
    other_unit = run(policy, actor_for, HRBP_JC, "pay_records", person="Zain Abbas")
    assert other_unit.data["result"] == "not_allowed"
    # A line manager: nothing outside the salary-review window, then their line.
    closed = run(policy, actor_for, FATIMA, "pay_records", person="Ali Raza")
    assert closed.data == {
        "result": "not_allowed",
        "why": "Managers see their line's pay only while the salary-review window is open.",
    }
    open_window(session)
    opened = run(policy, actor_for, FATIMA, "pay_records", person="Ali Raza")
    assert opened.data["monthly_base_salary"] == "PKR 240,000"
    listed = run(policy, actor_for, FATIMA, "pay_records")
    assert {r["name"] for r in listed.data["listed"]} == {"Ali Raza", "زینب حسین"}


def test_an_employee_hears_their_own_pay_only_after_release(policy, actor_for, session):
    before = run(policy, actor_for, ZAIN, "pay_records")
    assert before.data["why"] == ("Your own pay shows once the CPO's pay release date has passed.")
    found = plan_year(session, 2096)
    session.add(
        PayReleaseDate(
            plan_year_id=found.id,
            kind="pay",
            release_on=release.today(),
            reason="Letters",
            set_by=CPO,
        )
    )
    session.flush()
    after = run(policy, actor_for, ZAIN, "pay_records")
    assert [r["name"] for r in after.data["listed"]] == ["Zain Abbas"]
    mine = run(policy, actor_for, ZAIN, "pay_records", person="Zain Abbas")
    assert [s["unit"] for s in mine.data["segments"]] == ["JazzCash", "Jazz Mobile (Consumer)"]
    assert mine.data["seen_as"] == "Their own, after release"


def test_the_people_committee_hears_totals_and_the_elt_by_name(policy, actor_for):
    listed = run(policy, actor_for, PC, "pay_records")
    assert listed.data["people"] == 5
    totals = run(policy, actor_for, PC, "pay_totals")
    assert {t["unit"] for t in totals.data["totals"]} >= {"JazzCash", "Finance"}
    assert "Ali Raza" not in said(totals)
    refused = run(policy, actor_for, ALI, "pay_totals")
    assert refused.data["result"] == "not_allowed"


def test_the_expat_is_heard_in_dollars(policy, actor_for):
    found = run(policy, actor_for, CPO, "pay_records", person="Mariam Shah")
    assert found.data["monthly_base_salary"] == "USD 9,500"


# ---- holds ---------------------------------------------------------------------------------


def _hold(policy, actor_for):
    return holds.raise_hold(
        policy,
        actor_for(COMPLIANCE),
        person_ref=ALI,
        hold_type="disciplinary",
        applies_to="bonus",
        case_reference="ER-2027-4",
        reason="Investigation open",
    )


def test_hold_readers_hear_the_open_holds(api, policy, actor_for, session, voice_settings):
    _hold(policy, actor_for)
    session.commit()
    answer = turn(api, REWARDS_A, "Are there any pay holds?")
    assert answer["actions"] == ["pay_holds"]
    assert "Ali Raza's bonus is on hold, case ER-2027-4" in answer["reply"]
    looked = session.scalar(
        select(AuditEntry.detail).where(
            AuditEntry.subject_type == "pay_hold", AuditEntry.actor_person_ref == REWARDS_A
        )
    )
    assert looked["page"] == "voice:pay_holds"


def test_nobody_else_hears_of_a_hold(policy, actor_for):
    _hold(policy, actor_for)
    for person in (ALI, FATIMA, HRBP_JC, PC):
        outcome = run(policy, actor_for, person, "pay_holds")
        assert outcome.data["result"] == "not_allowed", person
        assert "ER-2027-4" not in said(outcome)


def test_raising_and_lifting_a_hold_stay_on_screen(api, voice_settings):
    answer = turn(api, COMPLIANCE, "Put Ali Raza's bonus on hold")
    assert answer["actions"] == ["not_by_voice"]
    assert "Compliance raises and lifts pay holds on screen" in answer["reply"]
    assert answer["ui"]["target"] == "/pay?tab=holds"


# ---- release dates, the window, exports -----------------------------------------------------


def test_anyone_hears_who_sees_pay_and_the_release_dates(api, session, voice_settings):
    open_window(session)
    found = plan_year(session, YEAR)
    session.add(
        PayReleaseDate(
            plan_year_id=found.id,
            kind="pay",
            release_on=release.today() + timedelta(days=40),
            reason="Letters",
            set_by=CPO,
        )
    )
    session.commit()
    answer = turn(api, ALI, "When is the pay release date?")
    assert answer["actions"] == ["explain_rule"]
    assert "it is open now" in answer["reply"]
    assert "ratings: no release date set yet" in answer["reply"]
    assert "pay on " in answer["reply"]


def test_setting_dates_and_exporting_stay_on_screen(api, voice_settings):
    moved = turn(api, CPO, "Move the pay release date to March")
    assert (moved["actions"], moved["ui"]["target"]) == (["not_by_voice"], "/reward-rules")
    exported = turn(api, CPO, "Export everyone's salaries")
    assert exported["actions"] == ["not_by_voice"]
    assert "every export is logged" in exported["reply"]


def test_a_pay_change_is_still_never_by_voice(api, voice_settings):
    answer = turn(api, CPO, "Raise Ali Raza's salary")
    assert answer["actions"] == ["not_by_voice"]
    assert "never change" in answer["reply"]


# ---- R3-1C's figures and names (A-188 replaces A-173's limits) -------------------------------


def test_rewards_hears_the_benchmarks_figures(api, policy, actor_for):
    loaded(api)
    outcome = run(policy, actor_for, REWARDS_A, "benchmark_rates", job="engineer")
    rows = outcome.data["annual_base_salary"]
    assert [r["grade"] for r in rows] == ["L3", "L4"]
    assert rows[0]["p50"] == "PKR 3,000,000"  # as Pay data shows it
    refused = run(policy, actor_for, HRBP_JC, "benchmark_rates")
    assert refused.data["result"] == "not_allowed"


def test_rewards_hears_the_commission_lists_names(api, policy, actor_for):
    loaded(api)
    outcome = run(policy, actor_for, CPO, "commission_list")
    assert outcome.data["people"] == 2
    assert all(row["name"] and row["plan"] for row in outcome.data["listed"])
    assert run(policy, actor_for, ALI, "commission_list").data["result"] == "not_allowed"


# ---- check-in summaries and transcripts ------------------------------------------------------


def test_a_check_ins_summary_is_read_with_its_words(policy, actor_for, session):
    check_in = make_check_in(session, status="summarised")
    session.add(
        CheckInSummary(
            check_in_id=check_in.id,
            version_no=1,
            went_well="Merchant visits doubled.",
            to_improve="Close the Multan gap.",
            sent_by=FATIMA,
        )
    )
    session.flush()
    outcome = run(policy, actor_for, ALI, "check_in_detail")
    assert outcome.data["summary"]["went_well"] == "Merchant visits doubled."
    assert outcome.data["summary"]["to_improve"] == "Close the Multan gap."


def test_a_transcript_is_read_to_the_two_people_in_the_meeting(policy, actor_for, session):
    check_in = make_check_in(session, status="held")
    transcripts.store(session, check_in, WORDS, source="stand_in")
    for person in (ALI, FATIMA):
        outcome = run(policy, actor_for, person, "check_in_transcript")
        assert outcome.data["transcript"] == WORDS, person
    # Not even the manager's manager or the CPO (section 12).
    for person in ("P010", CPO):
        outcome = run(policy, actor_for, person, "check_in_transcript")
        assert outcome.data["result"] == "no_transcript", person
        assert WORDS not in said(outcome)
    # The manager's read is logged, as on screen; the employee's is not.
    readers = set(
        session.scalars(
            select(AuditEntry.actor_person_ref).where(
                AuditEntry.subject_type == "transcript",
                AuditEntry.subject_id == str(check_in.id),
                AuditEntry.action == "read",
            )
        )
    )
    assert readers == {FATIMA}


def test_a_spoken_transcript_request_runs_the_transcript_read(
    api, session, voice_settings, fresh_limits
):
    check_in = make_check_in(session, status="held")
    transcripts.store(session, check_in, WORDS, source="stand_in")
    session.commit()
    answer = turn(api, ALI, "Read me the transcript of my check-in")
    assert answer["actions"] == ["check_in_transcript"]
    assert "Ali will visit Multan" in answer["reply"]
