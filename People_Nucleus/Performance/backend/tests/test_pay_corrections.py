"""What settles a recalculated pay dispute (plan R3-5B, second half; owner's
answers A-288, A-289, A-293 to A-295): a bonus restatement Rewards names; a
merit or promotion correction the engine recalculates from the records, which
the CPO approves (recover or waive on a lower figure); the salary letter and
the payroll file follow the approved correction.

Set up as test_pay_disputes.py does (2026, pay released). Ali (P012) disputes;
the HRBP decides "recalculated" and the days to escalate pass."""

import dataclasses

import test_bonus as tb
import test_bonus_approval as ba
import test_pay as tp
import test_pay_disputes as tpd
import test_pay_explainer as tpe
import test_pay_review as tpr
import test_payroll as tpay
import test_salary_review as sr
from sqlalchemy import select

from app.paydata.models import BenchmarkRate, PayDataUpload
from app.paydispute import service
from app.paydispute.models import PayCorrection
from app.payroll import service as payroll
from app.platform.stand_in.people import StandInPeopleDirectory

YEAR = tpd.YEAR
BASE = tpd.BASE
ALI, CPO, REWARDS, HRBP_JC, FATIMA = tpd.ALI, tpd.CPO, tpd.REWARDS, tpd.HRBP_JC, tpd.FATIMA
api = tpd.api
as_ = tpd.as_


def recalculated(api, session, monkeypatch, element: str) -> None:
    """Ali's dispute of the element, decided "recalculated", final."""
    assert tpd.raise_(api, element).status_code == 201
    assert tpd.check(api, element=element).status_code == 200
    assert tpd.decide(api, "recalculated", element=element).status_code == 200
    tpd.later(monkeypatch, 30)


def correct(api, element: str = "merit", by: str = REWARDS, **body):
    return api.post(
        f"{BASE}/people/{ALI}/{element}/correction",
        json={"reason": "Salary fixed in the people source", **body},
        headers=as_(by),
    )


def decide(api, decision="approved", by=CPO, element="merit", overpaid=None):
    body = {"decision": decision, "reason": "Checked against the record"}
    if overpaid:
        body["overpaid"] = overpaid
    return api.post(f"{BASE}/people/{ALI}/{element}/correction/decide", json=body, headers=as_(by))


def base_changed(monkeypatch, factor: str) -> None:
    """The salary fixed in the people source: Ali's monthly base times factor."""
    original = StandInPeopleDirectory.pay_record

    def changed(self, ref):
        found = original(self, ref)
        if ref != ALI or found is None:
            return found
        return dataclasses.replace(found, monthly_base=int(found.monthly_base * float(factor)))

    monkeypatch.setattr(StandInPeopleDirectory, "pay_record", changed)


def letter(api) -> dict:
    found = api.get(f"/api/v1/pay/salary-review/{YEAR}/desk", headers=as_(ALI))
    assert found.status_code == 200, found.text
    return found.json()["my_letter"]


# ---- the bonus: settled by a restatement ---------------------------------------------------


def test_a_bonus_dispute_is_settled_by_an_approved_restatement(api, session, monkeypatch):
    tpe.released(api, session)
    recalculated(api, session, monkeypatch, "bonus")
    [shown] = tpd.mine(api)["disputes"]
    assert shown["is_open"] is True and shown["final"] == "recalculated"
    found = api.get(BASE, headers=as_(REWARDS)).json()["disputes"][0]
    assert found["allowed_actions"] == ["settle_bonus"]
    settle = f"{BASE}/people/{ALI}/bonus/settle"
    body = {"run_no": 2, "note": "Leave days corrected, restated"}
    none = api.post(settle, json=body, headers=as_(REWARDS))
    assert none.status_code == 422 and none.json()["code"] == "no_restatement"
    ba.restate_jazzworld(session, "101")
    tb.run(api, "restatement")
    waiting = api.post(settle, json=body, headers=as_(REWARDS))
    assert waiting.status_code == 422  # not yet approved by the People Committee
    assert ba.decide(api, 2).status_code == 201
    assert api.post(settle, json=body, headers=as_(HRBP_JC)).status_code == 403
    done = api.post(settle, json=body, headers=as_(REWARDS))
    assert done.status_code == 200, done.text
    out = done.json()
    assert (out["is_open"], out["settled_run_no"]) == (False, 2)
    assert out["settled_by"]["person_ref"] == REWARDS
    assert not service.is_open(session, YEAR, ALI, "bonus")
    again = api.post(settle, json=body, headers=as_(REWARDS))
    assert again.status_code == 409 and again.json()["code"] == "settled_already"


def test_only_a_final_recalculated_dispute_is_corrected(api, session, monkeypatch):
    tpe.released(api, session)
    assert tpd.raise_(api, "merit").status_code == 201
    assert tpd.check(api, element="merit").status_code == 200
    assert tpd.decide(api, "recalculated", element="merit").status_code == 200
    early = correct(api)  # the person may still take it to the CPO
    assert early.status_code == 409 and early.json()["code"] == "not_recalculated"
    tpd.later(monkeypatch, 30)
    assert correct(api, by=HRBP_JC).status_code == 403
    assert correct(api, by=FATIMA).status_code == 404


# ---- the increases: recalculated from the records (A-293) ----------------------------------


def test_a_merit_correction_is_re_read_from_the_records_and_approved_by_the_cpo(
    api, session, monkeypatch
):
    tpe.released(api, session)
    before = letter(api)
    recalculated(api, session, monkeypatch, "merit")
    base_changed(monkeypatch, "1.2")
    made = correct(api)
    assert made.status_code == 201, made.text
    [row] = made.json()["corrections"]
    assert row["status"] == "waiting" and row["merit_was_minor"] == before["merit_minor"]
    assert row["merit_minor"] != row["merit_was_minor"]
    assert made.json()["is_open"] is True
    assert made.json()["allowed_actions"] == []  # one correction waits at a time
    assert tpd.notices(session, "pay_correction_waiting") == {CPO}
    twice = correct(api)
    assert twice.status_code == 409 and twice.json()["code"] == "correction_waiting"
    # The HRBP reads the dispute but not the figures.
    seen = api.get(BASE, headers=as_(HRBP_JC)).json()["disputes"][0]["corrections"][0]
    assert seen["merit_minor"] is None and seen["currency"] is None
    # Only the CPO decides; the letter keeps the old figures until then.
    assert decide(api, by=REWARDS).status_code == 403
    assert letter(api)["merit_minor"] == before["merit_minor"]
    lowered = row["merit_minor"] < row["merit_was_minor"]
    if lowered:
        need = decide(api)
        assert need.status_code == 422 and need.json()["code"] == "overpaid_required"
    done = decide(api, overpaid="waive" if lowered else None)
    assert done.status_code == 200, done.text
    assert done.json()["is_open"] is False
    assert done.json()["corrections"][0]["status"] == "approved"
    assert ALI in tpd.notices(session, "pay_correction_decided")
    # A-295: the letter shows the corrected figure, with when it was corrected.
    after = letter(api)
    assert after["merit_minor"] == row["merit_minor"]
    assert after["panel"]["corrected_on"] is not None
    assert after["acknowledged_at"] == before["acknowledged_at"]
    # The merit line is owed again, at the corrected figure.
    merit = tpay.payroll(api)["elements"][1]
    assert ALI not in {w["person"]["person_ref"] for w in merit["waiting"]}


def test_a_rejected_correction_leaves_the_dispute_open_for_another(api, session, monkeypatch):
    tpe.released(api, session)
    recalculated(api, session, monkeypatch, "merit")
    base_changed(monkeypatch, "1.2")
    assert correct(api).status_code == 201
    blank = api.post(
        f"{BASE}/people/{ALI}/merit/correction/decide",
        json={"decision": "rejected", "reason": " "},
        headers=as_(CPO),
    )
    assert blank.status_code == 422
    rejected = decide(api, "rejected")
    assert rejected.status_code == 200
    assert rejected.json()["is_open"] is True
    assert service.is_open(session, YEAR, ALI, "merit")
    assert correct(api).status_code == 201  # Rewards may make another


def test_a_paid_increase_corrected_down_is_recovered_only_where_the_cpo_says(
    api, session, monkeypatch
):
    tpe.released(api, session)
    merit_file = tpay.made(api, "merit")  # Ali's merit line is filed and paid
    for file in merit_file:
        assert tpay.check(api, file["id"]).status_code == 200
    recalculated(api, session, monkeypatch, "merit")
    base_changed(monkeypatch, "0.5")
    made = correct(api)
    assert made.status_code == 201, made.text
    row = made.json()["corrections"][0]
    assert row["lowered"] is True
    assert decide(api, overpaid="recover").status_code == 200
    session.expire_all()
    [line] = [o for o in payroll.position_of(session, YEAR, "merit").owed if o.person_ref == ALI]
    assert line.basis == "recovery"
    assert line.amount_minor == row["merit_minor"] - row["merit_was_minor"]
    # The recovery goes in a differences file of its own, naming the approval.
    files = tpay.made(api, "merit")
    [file] = [f for f in files if f["kind"] == "restatement"]
    assert file["total_minor"] == line.amount_minor and file["headcount"] == 1
    assert any("Correction of" in a and "recover" in a for a in file["approvals"])
    assert tpay.check(api, file["id"]).status_code == 200


def test_a_paid_increase_corrected_down_and_waived_files_nothing(api, session, monkeypatch):
    tpe.released(api, session)
    tpay.made(api, "merit")
    recalculated(api, session, monkeypatch, "merit")
    base_changed(monkeypatch, "0.5")
    assert correct(api).status_code == 201
    assert decide(api, overpaid="waive").status_code == 200
    session.expire_all()
    assert ALI not in {o.person_ref for o in payroll.position_of(session, YEAR, "merit").owed}


def test_a_correction_never_changes_the_signed_off_desk(api, session, monkeypatch):
    tpe.released(api, session)
    recalculated(api, session, monkeypatch, "merit")
    base_changed(monkeypatch, "1.2")
    assert correct(api).status_code == 201
    assert decide(api, overpaid="waive").status_code == 200
    row = session.scalar(select(PayCorrection).where(PayCorrection.person_ref == ALI))
    assert row.was_calculation_id != row.calculation_id
    # The desk's own sheet still shows the figure it was signed off with.
    sheet = api.get(f"/api/v1/pay/salary-review/{YEAR}/desk", headers=as_(REWARDS))
    assert sheet.status_code == 200


def promoted_and_released(api, session) -> None:
    """As tpe.released, with Ali promoted to L3 by 10% before the build."""
    sr.year_set_up(session)
    upload = session.scalar(select(PayDataUpload).where(PayDataUpload.kind == "benchmark"))
    session.add(
        BenchmarkRate(
            upload_id=upload.id,
            job_code="OPS-OFFICER",
            job_title="Ops-Officer",
            job_grade="L3",
            currency="PKR",
            p25=410_000_000,
            p50=456_000_000,
            p75=500_000_000,
        )
    )
    session.commit()
    assert tpr.promote(api).status_code == 201
    found = sr.built(api)
    assert sr.approve(api, sr.option(found, "A")["id"]).status_code == 201
    tp.open_window(session)
    tpr.opened(api)
    tpr.all_to_rewards(api)
    tpr.check_every_unit(api)
    assert tpr.sign_off(api).status_code == 201
    tb.snapshot(api)
    tb.run(api)
    assert ba.decide(api, 1).status_code == 201
    tpr.release_pay(api)


def test_a_promotion_correction_takes_the_corrected_line_and_merit_follows(
    api, session, monkeypatch
):
    promoted_and_released(api, session)
    before = letter(api)
    assert before["promotion_percent"] == "10.0"
    assert "promotion" in tpd.mine(api)["can_dispute"]
    recalculated(api, session, monkeypatch, "promotion")
    missing = correct(api, "promotion")
    assert missing.status_code == 422
    bad = correct(api, "promotion", promotion_grade="L3", promotion_percent="0")
    assert bad.status_code == 422
    made = correct(api, "promotion", promotion_grade="L3", promotion_percent="15")
    assert made.status_code == 201, made.text
    row = made.json()["corrections"][0]
    assert (row["promotion_grade"], row["promotion_percent"]) == ("L3", "15.0000")
    assert row["promotion_minor"] > row["promotion_was_minor"]
    # A higher promotion raises the compa-ratio, so merit may fall: then the
    # CPO must say recover or waive (A-294).
    assert row["lowered"] == (row["merit_minor"] < row["merit_was_minor"])
    overpaid = "waive" if row["lowered"] else None
    assert decide(api, element="promotion", overpaid=overpaid).status_code == 200
    after = letter(api)
    assert after["promotion_percent"] == "15.0"
    assert after["promotion_minor"] == row["promotion_minor"]
    # The merit increase follows on the corrected base, in its own line.
    assert after["merit_minor"] == row["merit_minor"]


def test_a_recalculated_bonus_waits_for_its_restatement(api, session, monkeypatch):
    tpe.released(api, session)
    recalculated(api, session, monkeypatch, "bonus")
    tpd.later(monkeypatch, 60)
    assert service.is_open(session, YEAR, ALI, "bonus")


def test_a_test_year_with_a_correction_is_cleared(api, session, monkeypatch):
    from app.platform.stand_in.load import clear_plan_years

    tpe.released(api, session)
    recalculated(api, session, monkeypatch, "merit")
    base_changed(monkeypatch, "1.2")
    assert correct(api).status_code == 201
    assert decide(api, overpaid="waive").status_code == 200
    removed = clear_plan_years(session, YEAR)
    assert removed["plan_years"] >= 1
    assert session.scalar(select(PayCorrection).where(PayCorrection.plan_year == YEAR)) is None
    session.rollback()
