"""Pay disputes through the API (plan R3-5B, second half; F70; plain BRD
section 13; owner's answers A-282, A-283, A-288 to A-291): a person disputes
one element of their released letters; Rewards checks the inputs; the HRBP
decides; the person may take it to the CPO, whose decision is final. While
it is open only that element's line waits for a supplementary file and the
year cannot close.

Set up as test_pay_explainer.py does: plan year 2026 on the made-up
organisation, the pay review signed off, the bonus run approved, the pay
released. P012 (Ali, JazzCash) disputes; P030 is the HRBP covering JazzCash,
P031 an HRBP who does not cover it."""

from datetime import timedelta

import pytest
import test_bonus as tb
import test_pay_explainer as tpe
import test_payroll as tpay
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from app.paydispute import service
from app.paydispute.models import PayDispute
from app.platform import runtime_settings
from app.platform.models import AuditEntry, Notification, WorkflowTransition

YEAR = tb.YEAR
BASE = f"/api/v1/pay/disputes/{YEAR}"
CPO, REWARDS, REWARDS_B = tb.CPO, tb.REWARDS, tb.REWARDS_B
HRBP_JC, HRBP_CON, PC = tb.HRBP_JC, tb.HRBP_CON, tb.PC
ALI, FATIMA, ZAINAB = tb.ALI, tb.FATIMA, tb.ZAINAB


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return tb.as_(person)


def mine(api, by: str = ALI) -> dict:
    found = api.get(f"{BASE}/mine", headers=as_(by))
    assert found.status_code == 200, found.text
    return found.json()


def raise_(api, element: str = "bonus", by: str = ALI, reason: str = "My days are wrong"):
    return api.post(f"{BASE}/mine", json={"element": element, "reason": reason}, headers=as_(by))


def step(api, move: str, body: dict, by: str, element: str = "bonus", person: str = ALI):
    return api.post(f"{BASE}/people/{person}/{element}/{move}", json=body, headers=as_(by))


def check(api, by: str = REWARDS, element: str = "bonus"):
    return step(api, "check", {"note": "Days match the record"}, by, element)


def decide(api, outcome: str = "stands", by: str = HRBP_JC, element: str = "bonus"):
    return step(api, "decide", {"outcome": outcome, "reason": "Agreed with Ali"}, by, element)


def notices(session, kind: str) -> set[str]:
    rows = session.scalars(select(Notification).where(Notification.kind == kind))
    return {n.recipient_person_ref for n in rows}


def later(monkeypatch, days: int) -> None:
    moved = service.today() + timedelta(days=days)
    monkeypatch.setattr(service, "today", lambda: moved)


# ---- raising (the person) ------------------------------------------------------------------


def test_a_person_disputes_their_released_bonus_and_only_that_line_waits(api, session):
    tpe.released(api, session)
    before = mine(api)
    assert before["can_dispute"] == ["bonus", "merit"] and before["dispute_days"] == 10
    assert before["dispute_by"] is not None and before["disputes"] == []
    answer = raise_(api)
    assert answer.status_code == 201, answer.text
    body = answer.json()
    assert body["can_dispute"] == ["merit"]
    [found] = body["disputes"]
    assert (found["element"], found["status"], found["is_open"]) == ("bonus", "raised", True)
    assert found["final"] is None and found["allowed_actions"] == []
    assert notices(session, "pay_dispute_raised") == {REWARDS, REWARDS_B, HRBP_JC}
    # A-283: the bonus line waits; the merit line is still owed; the letter shows.
    elements = tpay.payroll(api)["elements"]
    bonus, merit = elements[0], elements[1]
    assert [(w["person"]["person_ref"], w["reasons"]) for w in bonus["waiting"]] == [
        (ALI, ["pay_dispute"])
    ]
    assert ALI not in {w["person"]["person_ref"] for w in merit["waiting"]}
    letters = tpe.the_letters(api)
    assert all(letter is not None for letter in letters)


def test_nothing_to_dispute_before_the_pay_release_date(api, session):
    tpe.signed_off_and_approved(api, session)
    assert mine(api)["can_dispute"] == [] and mine(api)["dispute_by"] is None
    late = raise_(api)
    assert late.status_code == 409 and late.json()["code"] == "no_letter"


def test_a_promotion_is_disputed_only_by_someone_promoted(api, session):
    tpe.released(api, session)
    answer = raise_(api, "promotion")
    assert answer.status_code == 409 and answer.json()["code"] == "no_letter"


def test_one_dispute_an_element_and_a_reason_each_time(api, session):
    tpe.released(api, session)
    blank = raise_(api, reason="  ")
    assert blank.status_code == 422
    assert raise_(api).status_code == 201
    again = raise_(api)
    assert again.status_code == 409 and again.json()["code"] == "disputed_already"
    assert raise_(api, "merit").status_code == 201


def test_a_pay_letter_is_disputed_within_the_working_days_set(api, session, monkeypatch):
    tpe.released(api, session)
    later(monkeypatch, 30)
    assert mine(api)["can_dispute"] == [] and mine(api)["dispute_by"] is None
    late = raise_(api)
    assert late.status_code == 409 and late.json()["code"] == "dispute_too_late"


def test_the_days_are_their_own_setting(session):
    assert runtime_settings.get(session, "pay_dispute_working_days") == 10
    assert runtime_settings.get(session, "rating_dispute_working_days") == 10


# ---- the steps (A-291) -----------------------------------------------------------------------


def test_rewards_checks_then_the_hrbp_decides_and_the_cpo_has_the_last_word(
    api, session, monkeypatch
):
    tpe.released(api, session)
    assert raise_(api).status_code == 201
    # The HRBP waits for Rewards' check.
    early = decide(api)
    assert early.status_code == 409 and early.json()["code"] == "not_checked"
    assert check(api, by=HRBP_JC).status_code == 403
    assert check(api, by=FATIMA).status_code == 404
    checked = check(api)
    assert checked.status_code == 200, checked.text
    assert checked.json()["status"] == "checked"
    assert checked.json()["checked_by"]["person_ref"] == REWARDS
    assert notices(session, "pay_dispute_checked") == {HRBP_JC}
    assert check(api).status_code == 409
    # Only the HRBP covering the person decides; the CPO only on escalation.
    assert decide(api, by=HRBP_CON).status_code == 404
    assert decide(api, by=REWARDS).status_code == 403
    decided = decide(api)
    assert decided.status_code == 200, decided.text
    assert (decided.json()["status"], decided.json()["outcome"]) == ("decided", "stands")
    assert decided.json()["is_open"] is True and decided.json()["final"] is None
    assert notices(session, "pay_dispute_decided") == {ALI}
    # The person takes it to the CPO.
    [shown] = mine(api)["disputes"]
    assert shown["allowed_actions"] == ["escalate"]
    blank = api.post(f"{BASE}/mine/bonus/escalate", json={"reason": " "}, headers=as_(ALI))
    assert blank.status_code == 422
    up = api.post(f"{BASE}/mine/bonus/escalate", json={"reason": "Not convinced"}, headers=as_(ALI))
    assert up.status_code == 200, up.text
    assert up.json()["disputes"][0]["status"] == "escalated"
    assert notices(session, "pay_dispute_escalated") == {CPO}
    body = {"outcome": "recalculated", "reason": "The leave days were counted twice"}
    assert step(api, "decide-escalation", body, HRBP_JC).status_code == 403
    final = step(api, "decide-escalation", body, CPO)
    assert final.status_code == 200, final.text
    out = final.json()
    assert (out["status"], out["final_outcome"], out["final"]) == (
        "closed",
        "recalculated",
        "recalculated",
    )
    # A-288: a recalculated figure stays open until its correction settles it,
    # and Rewards is told to correct it.
    assert out["is_open"] is True
    assert notices(session, "pay_dispute_closed") == {ALI, HRBP_JC, REWARDS, REWARDS_B}
    later(monkeypatch, 30)
    assert service.is_open(session, YEAR, ALI, "bonus")
    moves = session.scalars(
        select(WorkflowTransition.to_state)
        .where(WorkflowTransition.subject_type == "pay_dispute")
        .order_by(WorkflowTransition.id)
    )
    assert list(moves) == ["raised", "checked", "decided", "escalated", "closed"]
    audited = session.scalars(
        select(AuditEntry.reason).where(AuditEntry.subject_type == "pay_dispute")
    )
    assert "The leave days were counted twice" in list(audited)


def test_a_figure_that_stands_ends_the_dispute_once_the_days_to_escalate_pass(
    api, session, monkeypatch
):
    tpe.released(api, session)
    assert raise_(api).status_code == 201
    assert check(api).status_code == 200
    assert decide(api).status_code == 200
    assert service.is_open(session, YEAR, ALI, "bonus")
    later(monkeypatch, 30)
    assert not service.is_open(session, YEAR, ALI, "bonus")
    [shown] = mine(api)["disputes"]
    assert (shown["final"], shown["is_open"], shown["allowed_actions"]) == ("stands", False, [])
    too_late = api.post(f"{BASE}/mine/bonus/escalate", json={"reason": "Late"}, headers=as_(ALI))
    assert too_late.status_code == 409 and too_late.json()["code"] == "escalation_too_late"
    # The bonus line no longer waits.
    bonus = tpay.payroll(api)["elements"][0]
    assert ALI not in {w["person"]["person_ref"] for w in bonus["waiting"]}


def test_a_recalculated_decision_keeps_the_dispute_open_after_the_days_pass(
    api, session, monkeypatch
):
    tpe.released(api, session)
    assert raise_(api, "merit").status_code == 201
    assert check(api, element="merit").status_code == 200
    assert decide(api, "recalculated", element="merit").status_code == 200
    assert notices(session, "pay_dispute_decided") == {ALI, REWARDS, REWARDS_B}
    later(monkeypatch, 30)
    assert service.is_open(session, YEAR, ALI, "merit")
    assert not service.is_open(session, YEAR, ALI, "bonus")


# ---- who sees a dispute --------------------------------------------------------------------


@pytest.mark.parametrize("by", [REWARDS, HRBP_JC, CPO])
def test_rewards_the_hrbp_and_the_cpo_list_it(api, session, by):
    tpe.released(api, session)
    assert raise_(api).status_code == 201
    found = api.get(BASE, headers=as_(by))
    assert found.status_code == 200
    assert [d["person"]["person_ref"] for d in found.json()["disputes"]] == [ALI]


@pytest.mark.parametrize("by", [FATIMA, ZAINAB, HRBP_CON, PC])
def test_nobody_else_sees_it(api, session, by):
    tpe.released(api, session)
    assert raise_(api).status_code == 201
    assert api.get(BASE, headers=as_(by)).json()["disputes"] == []
    assert check(api, by=by).status_code == 404


def test_a_dispute_is_always_about_the_callers_own_letters(api, session):
    tpe.released(api, session)
    # There is no field naming anyone: Fatima (Ali's manager) disputes her own.
    assert raise_(api, by=FATIMA).status_code == 201
    assert [d["person"]["person_ref"] for d in mine(api, by=FATIMA)["disputes"]] == [FATIMA]
    assert mine(api)["disputes"] == []
    assert api.get(BASE, headers=as_(ALI)).json()["disputes"] == []


# ---- the payroll file and the close (A-283) ----------------------------------------------


def test_an_open_dispute_keeps_the_year_open_even_when_the_line_was_filed(api, session):
    tpe.released(api, session)
    tpay.made(api)  # Ali's bonus line is filed before he disputes it
    assert raise_(api).status_code == 201
    bonus = tpay.payroll(api)["elements"][0]
    assert ALI not in {w["person"]["person_ref"] for w in bonus["waiting"]}
    codes = {b["code"] for b in tpay.payroll(api, by=CPO)["blockers"]}
    assert "pay_disputes_open" in codes


def test_a_dispute_row_keeps_its_steps_together(api, session):
    tpe.released(api, session)
    assert raise_(api).status_code == 201
    row = session.scalar(select(PayDispute).where(PayDispute.person_ref == ALI))
    with pytest.raises(IntegrityError):
        session.execute(
            text("UPDATE pay_dispute SET status = 'decided' WHERE id = :id"), {"id": row.id}
        )
        session.flush()
    session.rollback()


def test_nobody_checks_or_decides_a_dispute_of_their_own_pay(api, session):
    tpe.released(api, session)
    assert "bonus" in mine(api, by=REWARDS)["can_dispute"]
    assert raise_(api, by=REWARDS).status_code == 201
    own = step(api, "check", {"note": "Fine"}, REWARDS, person=REWARDS)
    assert own.status_code == 403
    other = step(api, "check", {"note": "Fine"}, REWARDS_B, person=REWARDS)
    assert other.status_code == 200, other.text
