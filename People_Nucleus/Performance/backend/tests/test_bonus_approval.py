"""The People Committee's approval of the bonus, restatements and letters
(plan R3-3C; plain BRD section 9; Developer BRD 6.9, STI-10, STI-11 and
TST-19 *; owner's answers A-247 to A-249).

On the made-up organisation: a People Committee member (P060) approves or
rejects the newest final run; afterwards a change is a restatement, which
recalculates everyone with each person's difference and keeps the original;
the CPO decides about each overpaid amount; letters show on the CPO's pay
release date, a hold or an open dispute keeps one back, and each is
acknowledged once.
"""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from test_bonus import (
    ALI,
    BASE,
    COMPLIANCE,
    CPO,
    HRBP_JC,
    PC,
    REWARDS,
    REWARDS_B,
    SAAD,
    YEAR,
    as_,
    rows,
    run,
    snapshot,
    year_set_up,
)
from test_bonus import api as api  # noqa: F401  (the fixture)

from app.bonus import letters
from app.bonus.models import StiLetterAcknowledgement, StiResult, StiRun
from app.pay import release
from app.platform.models import AuditEntry, Notification
from app.ratings.models import Rating, RatingVersion
from app.reward import plan_years
from app.scorecards.models import Scorecard, ScorecardScoreVersion

KAMRAN = "P006"  # a corporate function, L4: half the bonus on the JazzWorld score


def decide(api, run_no: int, decision: str = "approved", by: str = PC, reason="Minute 4.2"):
    return api.post(
        f"{BASE}/{YEAR}/runs/{run_no}/decision",
        json={"decision": decision, "reason": reason},
        headers=as_(by),
    )


def approval(api, by: str = REWARDS) -> dict:
    answer = api.get(f"{BASE}/{YEAR}/approval", headers=as_(by))
    assert answer.status_code == 200, answer.text
    return answer.json()


def release_pay(api) -> None:
    answer = api.post(
        f"/api/v1/pay/release-dates/{YEAR}",
        json={"kind": "pay", "release_on": release.today().isoformat(), "reason": "Letters out"},
        headers=as_(CPO),
    )
    assert answer.status_code in (200, 201), answer.text


def restate_jazzworld(session, score: str) -> None:
    """The Group CFO approved Finance's restatement: a new score version."""
    card = session.scalar(
        select(Scorecard).where(Scorecard.plan_year == YEAR, Scorecard.type == "JW")
    )
    session.add(
        ScorecardScoreVersion(
            scorecard_id=card.id,
            version_no=2,
            kind="restatement",
            score=Decimal(score),
            curve_version=plan_years.curve_version_for(session, YEAR),
            underpin_penalty=None,
            final_score=Decimal(score),
            lines=[],
            created_by="P003",
        )
    )
    session.commit()


def approved_and_restated(api, session) -> dict[str, dict]:
    year_set_up(session)
    snapshot(api)
    run(api)
    assert decide(api, 1).status_code == 201
    restate_jazzworld(session, "101")
    done = run(api, "restatement")
    assert done["run_no"] == 2 and done["restates_run_no"] == 1
    return rows(api, run=2)


def notices(session, kind: str) -> list[Notification]:
    return list(session.scalars(select(Notification).where(Notification.kind == kind)))


# ---- the People Committee (A-247) ---------------------------------------------------------


def test_the_people_committee_approves_the_newest_final_run(api, session):
    year_set_up(session)
    snapshot(api)
    run(api)
    run(api)
    told = {n.recipient_person_ref for n in notices(session, "bonus_awaiting_approval")}
    assert told == {PC}
    found = approval(api)
    assert found["awaiting"]["run_no"] == 2 and found["in_force"] is None
    assert found["can_decide"] is False and approval(api, by=PC)["can_decide"] is True
    assert found["awaiting_totals"][0]["payout_minor"] > 0
    # Only the newest waits; only a People Committee member decides.
    assert decide(api, 1).json()["code"] == "replaced"
    assert decide(api, 2, by=CPO).status_code == 403
    assert decide(api, 2, by=HRBP_JC).status_code == 404
    assert api.get(f"{BASE}/{YEAR}/approval", headers=as_(HRBP_JC)).status_code == 404
    blank = decide(api, 2, reason="  ")
    assert blank.status_code == 422
    made = decide(api, 2)
    assert made.status_code == 201, made.text
    assert made.json()["decided_by"]["person_ref"] == PC
    found = approval(api, by=PC)
    assert found["in_force"]["run_no"] == 2 and found["awaiting"] is None
    assert found["in_force"]["state"] == "approved"
    assert found["letters"] is None and found["overpaid"] is None  # Rewards' and the CPO's
    assert approval(api)["letters"]["letters"] > 0
    runs = {r["run_no"]: r for r in api.get(f"{BASE}/{YEAR}", headers=as_(REWARDS)).json()["runs"]}
    assert runs[1]["state"] == "replaced" and runs[2]["state"] == "approved"
    told = {n.recipient_person_ref for n in notices(session, "bonus_decided")}
    assert told == {REWARDS, REWARDS_B, CPO}
    # Approved: a change now is a restatement, and the run is decided once.
    refused = api.post(f"{BASE}/{YEAR}/runs", json={"mode": "final"}, headers=as_(REWARDS))
    assert refused.status_code == 409 and refused.json()["code"] == "bonus_approved"
    assert decide(api, 2, "rejected").json()["code"] == "decided_already"
    entry = session.scalar(
        select(AuditEntry).where(
            AuditEntry.subject_type == "sti_run", AuditEntry.action == "approve"
        )
    )
    assert entry.detail["decision"] == "approved" and entry.reason == "Minute 4.2"


def test_a_rejected_run_is_never_approved_and_rewards_runs_again(api, session):
    year_set_up(session)
    snapshot(api)
    run(api)
    assert decide(api, 1, "rejected", reason="Recheck the leavers").status_code == 201
    assert approval(api)["awaiting"] is None
    assert decide(api, 1).json()["code"] == "decided_already"
    rejected = notices(session, "bonus_decided")
    assert rejected and rejected[0].body == "Recheck the leavers"
    run(api)
    assert decide(api, 2).status_code == 201
    what_if = run(api, "what_if")
    assert what_if["state"] is None
    assert decide(api, what_if["run_no"]).json()["code"] == "not_approvable"


def test_the_others_see_the_run_in_force_and_ones_own_only_once_approved(api, session):
    year_set_up(session)
    snapshot(api)
    run(api)
    release_pay(api)
    mine = api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(ALI)).json()
    assert mine["result"] is None  # not approved yet
    assert rows(api, by=HRBP_JC)[ALI]["status"] == "calculated"
    assert decide(api, 1).status_code == 201
    mine = api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(ALI)).json()
    assert mine["result"]["payout_minor"] > 0


# ---- restatement (A-249; 6.9 and TST-19 *) --------------------------------------------------


def test_tst_19_a_restatement_recalculates_with_each_difference_keeping_the_original(api, session):
    restated = approved_and_restated(api, session)
    first = rows(api, run=1)
    # JazzWorld 103% to 101%: a corporate function's L4 (50% on it) loses
    # 4.0 x 50% x 2% = 0.04 salaries; a JazzCash L2 (on JazzCash's own) nothing.
    kamran = restated[KAMRAN]
    assert kamran["previous_minor"] == first[KAMRAN]["payout_minor"]
    assert kamran["difference_minor"] == kamran["payout_minor"] - kamran["previous_minor"] < 0
    assert restated[ALI]["difference_minor"] == 0
    assert restated[ALI]["payout_minor"] == first[ALI]["payout_minor"]
    # The original is kept, untouched.
    assert first[KAMRAN]["difference_minor"] is None
    one = session.scalar(select(StiRun).where(StiRun.plan_year == YEAR, StiRun.run_no == 1))
    kept = session.scalar(
        select(StiResult).where(StiResult.run_id == one.id, StiResult.person_ref == KAMRAN)
    )
    assert kept.payout_minor == first[KAMRAN]["payout_minor"]
    # It waits for the People Committee; until then the final run is in force.
    found = approval(api)
    assert found["in_force"]["run_no"] == 1 and found["awaiting"]["run_no"] == 2
    totals = found["awaiting_totals"][0]
    assert totals["difference_minor"] < 0 and totals["down"] >= 1
    assert rows(api, by=HRBP_JC)[ALI]["difference_minor"] is None  # the run in force


def test_a_restatement_needs_an_approved_run_and_keeps_what_it_was_worked_on(api, session):
    year_set_up(session)
    snapshot(api)
    run(api)
    refused = api.post(f"{BASE}/{YEAR}/runs", json={"mode": "restatement"}, headers=as_(REWARDS))
    assert refused.status_code == 409 and refused.json()["code"] == "nothing_to_restate"
    assert decide(api, 1).status_code == 201
    # A dispute raised ALI to EE after the lock (as disputes.decide does).
    rating = session.scalar(
        select(Rating).where(Rating.plan_year == YEAR, Rating.person_ref == ALI)
    )
    session.add(
        RatingVersion(
            rating_id=rating.id,
            version_no=2,
            code="EE",
            reason="Upheld on review",
            step="dispute",
            changed_by=HRBP_JC,
        )
    )
    session.commit()
    run(api, "restatement")
    restated = rows(api, run=2)
    assert restated[ALI]["difference_minor"] > 0
    first = session.scalar(select(StiRun).where(StiRun.plan_year == YEAR, StiRun.run_no == 1))
    second = session.scalar(select(StiRun).where(StiRun.plan_year == YEAR, StiRun.run_no == 2))
    assert second.snapshot_id == first.snapshot_id
    assert second.rule_versions == first.rule_versions
    assert approval(api, by=CPO)["can_restate"] is False  # Rewards restates
    assert approval(api)["can_restate"] is True


def test_the_cpo_decides_each_overpaid_amount_after_an_approved_restatement(api, session):
    restated = approved_and_restated(api, session)
    recover = {"decision": "recover", "reason": "Policy 7.3: paid in error"}
    path = f"{BASE}/{YEAR}/runs/2/people/{KAMRAN}/recovery"
    early = api.post(path, json=recover, headers=as_(CPO))
    assert early.status_code == 409 and early.json()["code"] == "not_approved"
    assert decide(api, 2).status_code == 201
    found = approval(api, by=CPO)
    assert found["in_force"]["run_no"] == 2
    listed = {o["person"]["person_ref"]: o for o in found["overpaid"]}
    assert KAMRAN in listed and ALI not in listed
    assert listed[KAMRAN]["overpaid_minor"] == -restated[KAMRAN]["difference_minor"]
    assert listed[KAMRAN]["recovery"] is None and listed[KAMRAN]["can_decide"] is True
    assert api.post(path, json=recover, headers=as_(REWARDS)).status_code == 403
    assert api.post(path, json=recover, headers=as_(HRBP_JC)).status_code == 404
    not_overpaid = f"{BASE}/{YEAR}/runs/2/people/{ALI}/recovery"
    assert api.post(not_overpaid, json=recover, headers=as_(CPO)).status_code == 404
    made = api.post(path, json=recover, headers=as_(CPO))
    assert made.status_code == 201, made.text
    waived = api.post(
        path, json={"decision": "waive", "reason": "Too small to recover"}, headers=as_(CPO)
    )
    assert waived.status_code == 201
    listed = {o["person"]["person_ref"]: o for o in approval(api)["overpaid"]}
    assert listed[KAMRAN]["recovery"]["decision"] == "waive"
    assert listed[KAMRAN]["can_decide"] is False  # Rewards reads, the CPO decides


# ---- letters (A-248; STI-10 *) ---------------------------------------------------------------


def test_letters_show_on_the_pay_release_date_and_are_acknowledged_once(api, session):
    year_set_up(session)
    snapshot(api)
    run(api)
    assert decide(api, 1).status_code == 201
    letter_path = f"{BASE}/{YEAR}/letter"
    assert api.get(letter_path, headers=as_(ALI)).status_code == 404  # no date yet
    assert notices(session, "bonus_letter_released") == []
    release_pay(api)
    told = {n.recipient_person_ref for n in notices(session, "bonus_letter_released")}
    assert ALI in told and PC not in told  # the board member has no bonus
    letter = api.get(letter_path, headers=as_(ALI))
    assert letter.status_code == 200, letter.text
    body = letter.json()
    assert body["kind"] == "letter" and body["run_no"] == 1
    assert body["payout_minor"] == rows(api)[ALI]["payout_minor"]
    assert body["result"]["steps"] and body["can_acknowledge"] is True
    assert body["previous_minor"] is None
    ack = f"{letter_path}/acknowledgement"
    made = api.post(ack, json={"response": "Thank you"}, headers=as_(ALI))
    assert made.status_code == 201, made.text
    again = api.post(ack, json={}, headers=as_(ALI))
    assert again.status_code == 409 and again.json()["code"] == "acknowledged_already"
    body = api.get(letter_path, headers=as_(ALI)).json()
    assert body["response"] == "Thank you" and body["can_acknowledge"] is False
    entry = session.scalar(
        select(AuditEntry).where(AuditEntry.subject_type == "sti_letter_acknowledgement")
    )
    assert "Thank you" not in str(entry.detail) and entry.detail["fingerprint"]
    assert approval(api)["letters"]["acknowledged"] == 1
    # No second notice for the same letter.
    before = len(notices(session, "bonus_letter_released"))
    release_pay(api)
    assert len(notices(session, "bonus_letter_released")) == before


def test_a_hold_keeps_the_letter_back_and_the_person_is_not_told(api, session):
    year_set_up(session)
    raised = api.post(
        "/api/v1/pay/holds",
        json={
            "person_ref": SAAD,
            "hold_type": "compliance",
            "applies_to": "bonus",
            "case_reference": f"LETTER-{uuid.uuid4().hex[:6]}",
            "reason": "Open case",
        },
        headers=as_(COMPLIANCE),
    )
    assert raised.status_code == 201, raised.text
    snapshot(api)
    run(api)
    assert decide(api, 1).status_code == 201
    release_pay(api)
    assert api.get(f"{BASE}/{YEAR}/letter", headers=as_(SAAD)).status_code == 404
    told = {n.recipient_person_ref for n in notices(session, "bonus_letter_released")}
    assert SAAD not in told and ALI in told
    mine = api.get(f"{BASE}/{YEAR}/people/{SAAD}", headers=as_(SAAD)).json()
    assert mine["result"] is None and mine["blocks"] == []
    counts = approval(api)["letters"]
    assert counts["kept_back"] == 1 and counts["shown"] == counts["letters"] - 1
    hold = raised.json()
    lifted = api.post(
        f"/api/v1/pay/holds/{hold['id']}/lift",
        json={"reason": "Case closed"},
        headers=as_(COMPLIANCE),
    )
    assert lifted.status_code in (200, 201), lifted.text
    assert letters.send(session) == 1
    assert api.get(f"{BASE}/{YEAR}/letter", headers=as_(SAAD)).status_code == 200


def test_a_restatement_letter_shows_the_difference_and_the_rest_keep_theirs(api, session):
    approved_and_restated(api, session)
    assert decide(api, 2).status_code == 201
    release_pay(api)
    kamran = api.get(f"{BASE}/{YEAR}/letter", headers=as_(KAMRAN)).json()
    assert kamran["kind"] == "restatement" and kamran["run_no"] == 2
    assert kamran["difference_minor"] == kamran["payout_minor"] - kamran["previous_minor"]
    ali = api.get(f"{BASE}/{YEAR}/letter", headers=as_(ALI)).json()
    assert ali["kind"] == "letter" and ali["run_no"] == 1
    # Acknowledging the restatement letter is its own acknowledgement.
    made = api.post(f"{BASE}/{YEAR}/letter/acknowledgement", json={}, headers=as_(KAMRAN))
    assert made.status_code == 201
    acks = session.scalars(select(StiLetterAcknowledgement)).all()
    assert [(a.person_ref, a.response) for a in acks] == [(KAMRAN, None)]


def test_the_new_rows_are_never_changed(api, session):
    year_set_up(session)
    snapshot(api)
    run(api)
    assert decide(api, 1).status_code == 201
    with pytest.raises(DBAPIError):
        session.execute(text("UPDATE sti_approval SET reason = 'changed'"))
    session.rollback()
