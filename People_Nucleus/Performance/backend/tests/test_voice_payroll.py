"""Alex and the payroll file (plan R3-5A; owner's answers A-270 to A-281):
it reads each file's control totals, its check and its reconciliation; for
Rewards, the CPO and the Group CEO also what each element still owes, who
waits and why, and what keeps the year open, each look at someone's pay
logged as on screen. Finance hears the files' totals only. Making, checking,
downloading, the return, explaining a break and closing the year stay on
screen."""

import uuid
from typing import Any

import pytest
import test_payroll as tpay
import test_voice
from sqlalchemy import select

from app.platform.models import AuditEntry
from app.voice import actions

voice_settings = test_voice.voice_settings
fresh_limits = test_voice.fresh_limits
api = test_voice.api
turn = test_voice.turn
YEAR = tpay.YEAR
REWARDS, CPO, FINANCE, ALI, SAAD = tpay.REWARDS, tpay.CPO, tpay.FINANCE, tpay.ALI, tpay.SAAD


def run(policy, actor_for, speaker: str, **args: Any):
    return actions.run("payroll", actions.Context(policy, actor_for(speaker), YEAR), args)


@pytest.fixture
def filed(api, session, voice_settings) -> list[dict]:
    """2026's bonus approved and its files made on screen, Saad on hold."""
    tpay.bonus_approved(api, session)
    hold = api.post(
        "/api/v1/pay/holds",
        json={
            "person_ref": SAAD,
            "hold_type": "compliance",
            "applies_to": "bonus",
            "case_reference": f"VOICE-{uuid.uuid4().hex[:6]}",
            "reason": "Open case",
        },
        headers=tpay.as_(tpay.COMPLIANCE),
    )
    assert hold.status_code == 201, hold.text
    return tpay.made(api)


def test_rewards_hears_the_files_and_who_waits(api, policy, actor_for, filed):
    shown = tpay.payroll(api)
    found = run(policy, actor_for, REWARDS, plan_year=YEAR)
    assert [(f["file"], f["people"], f["state"]) for f in found.data["files"]] == [
        (f["file_no"], f["headcount"], "waiting for its check") for f in shown["files"]
    ]
    bonus = found.data["elements"][0]
    assert bonus["element"] == "Bonus"
    assert bonus["people_waiting"] == [{"name": "Saad Ahmed", "why": ["A pay hold"]}]
    assert found.data["what_keeps_the_year_open"]
    assert found.ui == actions.Ui("open", f"/pay?tab=payroll&year={YEAR}")
    # No person's line, and the look at Saad's pay is logged as on screen.
    assert "lines" not in str(found.data)
    assert policy.session.scalar(
        select(AuditEntry).where(
            AuditEntry.action == "read",
            AuditEntry.actor_person_ref == REWARDS,
            AuditEntry.subject_id == SAAD,
            AuditEntry.detail["page"].astext == "voice:payroll",
        )
    )


def test_finance_hears_the_control_totals_only(policy, actor_for, filed):
    found = run(policy, actor_for, FINANCE, plan_year=YEAR)
    assert found.data["files"] and "elements" not in found.data
    assert "what_keeps_the_year_open" not in found.data


def test_someone_else_is_told_it_is_not_theirs(policy, actor_for, filed):
    found = run(policy, actor_for, ALI, plan_year=YEAR)
    assert found.data["result"] == "not_allowed" and "files" not in found.data


def test_asked_aloud_the_written_rules_read_the_payroll(api, filed):
    answer = turn(api, CPO, "Where do the payroll files stand?")
    assert answer["actions"] == ["payroll"]
    assert "waiting for its check" in answer["reply"] and "Saad Ahmed" in answer["reply"]


def test_moves_on_the_payroll_stay_on_screen(api, filed):
    for words in (
        "Approve the bonus payroll file",
        "Upload the payroll return",
        "Close the plan year",
    ):
        assert turn(api, REWARDS, words)["actions"] == ["not_by_voice"], words
