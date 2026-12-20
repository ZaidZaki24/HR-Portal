"""The payroll file and its reconciliation through the API (plan R3-5A; plain
BRD section 9; Developer BRD 6.10, 6.9 and TST-20 *; owner's answers A-270
to A-281): files made from the approved bonus run and the signed-off pay
review, a second Rewards person's check, the download, people who wait for a
supplementary file, a restatement's top-ups and recoveries, the payroll
return with its breaks, and the CPO closing the year.

Set up as test_pay_review.py does: plan year 2026 on the made-up
organisation, the BRD's 2025 rules, the scorecards and ratings locked; the
People Committee (P060) approves the bonus run; the pay review is signed
off by the CPO."""

import io
import uuid
from datetime import date
from decimal import Decimal
from urllib.parse import quote

import pytest
import test_bonus as tb
import test_bonus_approval as ba
import test_pay_review as tpr
from openpyxl import load_workbook
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from app.payroll import service
from app.payroll.models import PayrollFile, PayrollLine
from app.platform import xlsx
from app.platform.models import AuditEntry, Notification
from app.reward import gate, plan_years
from app.reward.models import Calculation

YEAR = tb.YEAR
BASE = f"/api/v1/pay/payroll/{YEAR}"
CEO, CPO, REWARDS, REWARDS_B, PC = tb.CEO, tb.CPO, tb.REWARDS, tb.REWARDS_B, tb.PC
HRBP_JC, COMPLIANCE, FINANCE = tb.HRBP_JC, tb.COMPLIANCE, tb.ASAD
ALI, SAAD, HAMZA = tb.ALI, tb.SAAD, tb.HAMZA
KAMRAN = ba.KAMRAN


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return tb.as_(person)


def payroll(api, by: str = REWARDS) -> dict:
    answer = api.get(BASE, headers=as_(by))
    assert answer.status_code == 200, answer.text
    return answer.json()


def make(api, element: str = "bonus", by: str = REWARDS):
    return api.post(f"{BASE}/files", json={"element": element}, headers=as_(by))


def made(api, element: str = "bonus") -> list[dict]:
    answer = make(api, element)
    assert answer.status_code == 201, answer.text
    return answer.json()["files"]


def check(api, file_id: str, decision: str = "approved", by: str = REWARDS_B, reason=None):
    body = {"decision": decision} | ({} if reason is None else {"reason": reason})
    return api.post(f"{BASE}/files/{file_id}/check", json=body, headers=as_(by))


def file_detail(api, file_id: str, by: str = REWARDS) -> dict:
    answer = api.get(f"{BASE}/files/{file_id}", headers=as_(by))
    assert answer.status_code == 200, answer.text
    return answer.json()


def bonus_approved(api, session, *, leaver: bool = False) -> None:
    """The bonus run 1 approved by the People Committee."""
    tb.year_set_up(session)
    if leaver:
        marked = api.post(
            f"{tb.BASE}/{YEAR}/people/{HAMZA}/leaver",
            json={"kind": "good_leaver", "reason": "Agreed exit"},
            headers=as_(HRBP_JC),
        )
        assert marked.status_code == 201, marked.text
    tb.snapshot(api)
    tb.run(api)
    assert ba.decide(api, 1).status_code == 201


def bonus_paid(api) -> dict[str, dict]:
    """Each calculated person's bonus in the run in force, by person."""
    return {
        ref: r
        for ref, r in tb.rows(api).items()
        if r["status"] == "calculated" and r["payout_minor"]
    }


def returned(lines: list[tuple[str, int]], currency: str = "PKR") -> bytes:
    book = load_workbook(io.BytesIO(service.return_template()))
    sheet = book[service.RETURN_SHEET]
    for number, (ref, minor) in enumerate(lines, start=2):
        sheet.cell(number, 1, ref)
        sheet.cell(number, 2, float(Decimal(minor) / 100))
        sheet.cell(number, 3, currency)
        sheet.cell(number, 4, date(YEAR + 1, 3, 31))
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def upload(api, file_id: str, data: bytes, by: str = REWARDS, name: str = "Return.xlsx"):
    return api.post(
        f"{BASE}/files/{file_id}/returns",
        content=data,
        headers={**as_(by), "Content-Type": xlsx.MEDIA_TYPE, "X-File-Name": quote(name)},
    )


def exact_return(api, file: dict) -> dict:
    lines = file_detail(api, file["id"])["lines"]
    answer = upload(
        api,
        file["id"],
        returned([(x["person"]["person_ref"], x["amount_minor"]) for x in lines], file["currency"]),
    )
    assert answer.status_code == 201, answer.text
    return answer.json()


def notices(session, kind: str) -> list[Notification]:
    return list(session.scalars(select(Notification).where(Notification.kind == kind)))


# ---- the bonus file (A-270, A-271, A-279) ----------------------------------------------------


def test_rewards_makes_the_bonus_file_once_the_people_committee_approved(api, session):
    tb.year_set_up(session)
    tb.snapshot(api)
    tb.run(api)
    early = make(api)
    assert early.status_code == 409 and early.json()["code"] == "bonus_not_approved"
    assert ba.decide(api, 1).status_code == 201
    paid = bonus_paid(api)
    files = made(api)
    assert {f["kind"] for f in files} == {"main"} and {f["file_no"] for f in files} == {1}
    for file in files:
        mine = {ref: r for ref, r in paid.items() if r["currency"] == file["currency"]}
        assert file["headcount"] == len(mine)
        assert file["total_minor"] == sum(r["payout_minor"] for r in mine.values())
        assert file["state"] == "waiting" and file["made_by"]["person_ref"] == REWARDS
        lines = file_detail(api, file["id"])["lines"]
        assert {x["person"]["person_ref"]: x["amount_minor"] for x in lines} == {
            ref: r["payout_minor"] for ref, r in mine.items()
        }
        assert {x["basis"] for x in lines} == {"payment"}
        assert all(x["old_base_minor"] is None for x in lines)  # the increases only
    # The approval it rests on, for the control sheet.
    assert "approved by the People Committee" in files[0]["approvals"][0]
    told = notices(session, "payroll_file_waiting")
    assert told and {n.recipient_person_ref for n in told} == {REWARDS_B}  # not the maker
    again = make(api)
    assert again.status_code == 409 and again.json()["code"] == "file_waiting"


@pytest.mark.parametrize(("person", "status"), [(CPO, 403), (FINANCE, 403), (HRBP_JC, 404)])
def test_only_rewards_makes_a_file(api, session, person, status):
    bonus_approved(api, session)
    assert make(api, by=person).status_code == status


def test_a_second_rewards_person_checks_the_file(api, session):
    bonus_approved(api, session)
    file, *others = made(api)  # one per currency (A-270)
    for other in others:
        assert check(api, other["id"]).status_code == 200
    own = check(api, file["id"], by=REWARDS)
    assert own.status_code == 403  # A-278: never the maker
    assert check(api, file["id"], by=CPO).status_code == 403
    assert check(api, file["id"], by=HRBP_JC).status_code == 404
    bare = check(api, file["id"], "rejected")
    assert bare.status_code == 422 and bare.json()["code"] == "reason_required"
    rejected = check(api, file["id"], "rejected", reason="Totals do not match KPMG's cut")
    assert rejected.status_code == 200, rejected.text
    assert rejected.json()["state"] == "rejected"
    assert check(api, file["id"]).status_code == 409  # checked already
    told = notices(session, "payroll_file_checked")
    assert {n.recipient_person_ref for n in told} == {REWARDS}  # the maker
    # A rejected file counts for nothing: the next one is the first again.
    [second] = made(api)
    assert (second["currency"], second["file_no"], second["kind"]) == (
        file["currency"],
        2,
        "main",
    )
    assert second["headcount"] == file["headcount"]
    approved = check(api, second["id"])
    assert approved.status_code == 200 and approved.json()["state"] == "approved"
    assert approved.json()["checked_by"]["person_ref"] == REWARDS_B
    nothing = make(api)
    assert nothing.status_code == 409 and nothing.json()["code"] == "nothing_owed"


def test_only_an_approved_file_is_downloaded_by_rewards_each_download_logged(api, session):
    bonus_approved(api, session)
    file = made(api)[0]
    path = f"{BASE}/files/{file['id']}/download"
    early = api.get(path, headers=as_(REWARDS))
    assert early.status_code == 409 and early.json()["code"] == "not_approved"
    assert check(api, file["id"]).status_code == 200
    assert api.get(path, headers=as_(CPO)).status_code == 403
    assert api.get(path, headers=as_(FINANCE)).status_code == 403
    assert api.get(path, headers=as_(HRBP_JC)).status_code == 404
    answer = api.get(path, headers=as_(REWARDS))
    assert answer.status_code == 200
    assert answer.headers["content-type"].startswith(xlsx.MEDIA_TYPE)
    book = load_workbook(io.BytesIO(answer.content))
    assert book.sheetnames == ["Control", "Lines"]
    control = {row[0]: row[1] for row in book["Control"].iter_rows(min_row=2, values_only=True)}
    assert control["Plan year"] == YEAR and control["Element"] == "Bonus"
    assert control["Headcount"] == file["headcount"]
    assert Decimal(str(control["Total"])) == Decimal(file["total_minor"]) / 100
    assert control["SHA-256 of the lines"] == file["lines_sha256"]
    assert control["Checked by"].startswith("Waqas")  # P033, made up
    lines = list(book["Lines"].iter_rows(values_only=True))
    assert lines[0][:4] == ("Employee reference", "Name", "Amount", "Effective date")
    assert len(lines) - 1 == file["headcount"]
    logged = session.scalars(
        select(AuditEntry).where(
            AuditEntry.subject_type == "payroll_file", AuditEntry.action == "export"
        )
    ).all()
    assert [e.actor_person_ref for e in logged] == [REWARDS]
    assert len(logged[0].detail["people"]) == file["headcount"]


def test_who_reads_what(api, session):
    bonus_approved(api, session)
    file = made(api)[0]
    for person in (CPO, CEO):
        found = payroll(api, by=person)
        assert found["sees_lines"] is True and found["files"][0]["id"] == file["id"]
        assert found["files"][0]["can_check"] is False
        assert file_detail(api, file["id"], by=person)["lines"]
    finance = payroll(api, by=FINANCE)  # A-276: the control totals only
    assert finance["sees_lines"] is False and finance["elements"] == []
    assert finance["files"][0]["total_minor"] == file["total_minor"]
    assert api.get(f"{BASE}/files/{file['id']}", headers=as_(FINANCE)).status_code == 403
    for person in (HRBP_JC, ALI, PC):
        assert api.get(BASE, headers=as_(person)).status_code == 404
    # The Payroll tab under Pay follows the same rule; the year chips list every plan year.
    for person, sees in ((REWARDS, True), (CPO, True), (CEO, True), (FINANCE, True), (ALI, False)):
        overview = api.get("/api/v1/pay", headers=as_(person)).json()
        assert overview["sees_payroll"] is sees, person
    assert YEAR in finance["years"]
    # Every look at someone else's pay in the file is logged.
    looks = session.scalars(
        select(AuditEntry).where(
            AuditEntry.actor_person_ref == CPO,
            AuditEntry.action == "read",
            AuditEntry.subject_type == "pay_record",
        )
    ).all()
    others = {x["person"]["person_ref"] for x in file_detail(api, file["id"])["lines"]} - {
        CPO
    }  # one's own is not logged
    assert {e.subject_id for e in looks} == others


# ---- people who wait (A-272) ------------------------------------------------------------------


def test_a_held_person_waits_for_a_supplementary_file(api, session):
    bonus_approved(api, session)
    hold = api.post(
        "/api/v1/pay/holds",
        json={
            "person_ref": SAAD,
            "hold_type": "compliance",
            "applies_to": "bonus",
            "case_reference": f"PAYROLL-{uuid.uuid4().hex[:6]}",
            "reason": "Open case",
        },
        headers=as_(COMPLIANCE),
    )
    assert hold.status_code == 201, hold.text
    bonus = payroll(api)["elements"][0]
    assert [(w["person"]["person_ref"], w["reasons"]) for w in bonus["waiting"]] == [
        (SAAD, ["pay_hold"])
    ]
    lines = set()
    for first in made(api):
        lines |= {x["person"]["person_ref"] for x in file_detail(api, first["id"])["lines"]}
        assert check(api, first["id"]).status_code == 200
    assert SAAD not in lines and ALI in lines
    nothing = make(api)
    assert nothing.status_code == 409 and nothing.json()["code"] == "nothing_owed"
    lifted = api.post(
        f"/api/v1/pay/holds/{hold.json()['id']}/lift",
        json={"reason": "Case closed"},
        headers=as_(COMPLIANCE),
    )
    assert lifted.status_code == 200, lifted.text
    second = made(api)[0]
    assert (second["kind"], second["file_no"], second["headcount"]) == ("supplementary", 2, 1)
    only = file_detail(api, second["id"])["lines"]
    assert [x["person"]["person_ref"] for x in only] == [SAAD]
    assert only[0]["amount_minor"] == tb.rows(api)[SAAD]["payout_minor"]


def test_a_hold_on_the_increment_does_not_keep_the_bonus_back(api, session):
    bonus_approved(api, session)
    answer = api.post(
        "/api/v1/pay/holds",
        json={
            "person_ref": SAAD,
            "hold_type": "compliance",
            "applies_to": "increment",
            "case_reference": f"PAYROLL-{uuid.uuid4().hex[:6]}",
            "reason": "Open case",
        },
        headers=as_(COMPLIANCE),
    )
    assert answer.status_code == 201
    assert payroll(api)["elements"][0]["waiting"] == []


# ---- after a restatement (A-274) --------------------------------------------------------------


def _filed_and_restated(api, session, score: str) -> dict:
    bonus_approved(api, session)
    for file in made(api):
        assert check(api, file["id"]).status_code == 200
    ba.restate_jazzworld(session, score)
    tb.run(api, "restatement")
    assert ba.decide(api, 2).status_code == 201
    return tb.rows(api, run=2)


def test_a_restatement_that_raises_the_bonus_files_the_top_ups(api, session):
    restated = _filed_and_restated(api, session, "110")
    up = {ref: r["difference_minor"] for ref, r in restated.items() if r["difference_minor"]}
    assert up and all(v > 0 for v in up.values())
    files = made(api)
    assert {f["kind"] for f in files} == {"restatement"}
    lines = {
        x["person"]["person_ref"]: (x["basis"], x["amount_minor"])
        for f in files
        for x in file_detail(api, f["id"])["lines"]
    }
    assert lines == {ref: ("top_up", v) for ref, v in up.items()}
    assert "restatement 2 approved" in files[0]["approvals"][0]


def test_a_restatement_that_lowers_the_bonus_recovers_only_what_the_cpo_decided(api, session):
    _filed_and_restated(api, session, "101")
    overpaid = {
        o["person"]["person_ref"]: o["overpaid_minor"] for o in ba.approval(api, by=CPO)["overpaid"]
    }
    assert KAMRAN in overpaid and len(overpaid) >= 3
    # Never the CPO's own (they decide nobody's own bonus).
    waived, undecided = sorted(set(overpaid) - {KAMRAN, CPO})[:2]
    for ref, decision in ((KAMRAN, "recover"), (waived, "waive")):
        answer = api.post(
            f"{tb.BASE}/{YEAR}/runs/2/people/{ref}/recovery",
            json={"decision": decision, "reason": "Policy 7.3"},
            headers=as_(CPO),
        )
        assert answer.status_code == 201, answer.text
    bonus = payroll(api)["elements"][0]
    waiting = {w["person"]["person_ref"]: w for w in bonus["waiting"]}
    assert waiting[undecided]["reasons"] == ["recovery_undecided"]
    assert waiting[undecided]["amount_minor"] == -overpaid[undecided]
    assert waived not in waiting and KAMRAN not in waiting
    files = made(api)
    assert [f["kind"] for f in files] == ["restatement"]
    lines = file_detail(api, files[0]["id"])["lines"]
    assert [(x["person"]["person_ref"], x["basis"], x["amount_minor"]) for x in lines] == [
        (KAMRAN, "recovery", -overpaid[KAMRAN])
    ]
    assert files[0]["total_minor"] == -overpaid[KAMRAN]


# ---- the increases (A-270, A-279) ---------------------------------------------------------------


def test_the_increase_files_come_from_the_signed_off_pay_review(api, session):
    tpr.ready(api, session)
    tpr.opened(api)
    early = make(api, "merit")
    assert early.status_code == 409 and early.json()["code"] == "increases_not_signed_off"
    tpr.all_to_rewards(api)
    tpr.check_every_unit(api)
    assert tpr.sign_off(api).status_code == 201
    files = made(api, "merit")
    assert [(f["currency"], f["kind"]) for f in files] == [("PKR", "main")]
    lines = {x["person"]["person_ref"]: x for x in file_detail(api, files[0]["id"])["lines"]}
    ali = tpr.row(tpr.sheet(api, tpr.FATIMA, by=REWARDS), ALI)
    assert lines[ALI]["old_base_minor"] == ali["monthly_base_minor"]
    assert lines[ALI]["new_base_minor"] == ali["new_monthly_base_minor"]
    assert lines[ALI]["amount_minor"] == ali["new_monthly_base_minor"] - ali["monthly_base_minor"]
    assert lines[ALI]["effective_on"] == f"{YEAR + 1}-01-01"  # asr_eligibility's start day
    assert "Pay review signed off by the CPO" in files[0]["approvals"][0]
    # Nobody is promoted, so there is no promotion file.
    none = make(api, "promotion")
    assert none.status_code == 409 and none.json()["code"] == "nothing_owed"
    # Each line is the calculation's own number.
    line = session.scalar(select(PayrollLine).where(PayrollLine.person_ref == ALI))
    output = session.get(Calculation, line.calculation_id).output
    assert line.amount_minor == int(output["merit_minor"])


# ---- the payroll return (A-273, A-280) -----------------------------------------------------------


def test_the_return_is_matched_exactly_and_each_break_explained(api, session):
    bonus_approved(api, session)
    file = made(api)[0]
    lines = [
        (x["person"]["person_ref"], x["amount_minor"])
        for x in file_detail(api, file["id"])["lines"]
    ]
    early = upload(api, file["id"], returned(lines))
    assert early.status_code == 409 and early.json()["code"] == "not_approved"
    assert check(api, file["id"]).status_code == 200
    template = api.get(f"{BASE.rsplit('/', 1)[0]}/return-template", headers=as_(REWARDS))
    assert template.status_code == 200
    assert load_workbook(io.BytesIO(template.content)).sheetnames[0] == service.RETURN_SHEET
    # The file is refused whole: a wrong currency, a person twice, three decimals.
    wrong = upload(api, file["id"], returned(lines[:2], "USD"))
    assert wrong.status_code == 422 and wrong.json()["code"] == "currency_differs"
    twice = upload(api, file["id"], returned([lines[0], lines[0]]))
    assert twice.status_code == 422 and twice.json()["code"] == "duplicate"
    (missing, _), (short, amount), *rest = lines
    found = upload(api, file["id"], returned([(short, amount - 1), *rest, ("X-999", 500_00)]))
    assert found.status_code == 201, found.text
    body = found.json()["newest_return"]
    assert (body["return_no"], body["rows"], body["matched"]) == (1, len(lines), len(rest))
    breaks = {b["person"]["person_ref"]: b for b in body["breaks"]}
    assert {k: b["kind"] for k, b in breaks.items()} == {
        missing: "missing",
        short: "amount_differs",
        "X-999": "extra",
    }
    assert (breaks[short]["expected_minor"], breaks[short]["paid_minor"]) == (amount, amount - 1)
    assert breaks["X-999"]["person"]["display_name"] == "X-999"
    shown = payroll(api)["files"][0]
    assert (shown["breaks"], shown["unexplained"], shown["reconciled"]) == (3, 3, False)
    explain = f"{BASE}/breaks/{breaks[missing]['id']}/explain"
    assert api.post(explain, json={"reason": "Paid"}, headers=as_(CPO)).status_code == 403
    assert api.post(explain, json={"reason": " "}, headers=as_(REWARDS)).status_code == 422
    for b in breaks.values():
        answer = api.post(
            f"{BASE}/breaks/{b['id']}/explain",
            json={"reason": "KPMG paid it in the next cycle"},
            headers=as_(REWARDS),
        )
        assert answer.status_code == 200, answer.text
    again = api.post(explain, json={"reason": "Twice"}, headers=as_(REWARDS))
    assert again.status_code == 409 and again.json()["code"] == "explained_already"
    assert payroll(api)["files"][0]["reconciled"] is True
    # A corrected return replaces it; its breaks are explained afresh.
    corrected = upload(api, file["id"], returned(lines[1:]))
    assert corrected.status_code == 201
    assert corrected.json()["newest_return"]["return_no"] == 2
    assert payroll(api)["files"][0]["unexplained"] == 1
    old = api.post(explain, json={"reason": "Old"}, headers=as_(REWARDS))
    assert old.status_code == 409


# ---- closing the year (A-281) -----------------------------------------------------------


def test_the_cpo_closes_the_year_once_everyone_is_settled(api, session):
    tpr.ready(api, session)
    tpr.opened(api)
    tpr.all_to_rewards(api)
    tpr.check_every_unit(api)
    assert tpr.sign_off(api).status_code == 201
    marked = api.post(
        f"{tb.BASE}/{YEAR}/people/{HAMZA}/leaver",
        json={"kind": "good_leaver", "reason": "Agreed exit"},
        headers=as_(HRBP_JC),
    )
    assert marked.status_code == 201, marked.text
    tb.snapshot(api)
    tb.run(api)
    assert ba.decide(api, 1).status_code == 201
    shut = api.post(f"{BASE}/close", json={}, headers=as_(CPO))
    assert shut.status_code == 422 and shut.json()["code"] == "plan_year_not_settled"
    assert {e["code"] for e in shut.json()["errors"]} == {"people_owed"}
    files = made(api) + made(api, "merit")
    for file in files:
        assert check(api, file["id"]).status_code == 200
    blockers = {b["code"] for b in payroll(api, by=CPO)["blockers"]}
    assert blockers == {"no_return"}
    for file in files:
        exact_return(api, file)
    found = payroll(api, by=CPO)
    assert found["blockers"] == [] and found["can_close"] is True
    assert {n.recipient_person_ref for n in notices(session, "plan_year_ready_to_close")} == {CPO}
    assert api.post(f"{BASE}/close", json={}, headers=as_(REWARDS)).status_code == 403
    closed = api.post(f"{BASE}/close", json={"reason": "Reconciled with KPMG"}, headers=as_(CPO))
    assert closed.status_code == 200, closed.text
    assert closed.json()["status"] == "closed" and closed.json()["can_close"] is False
    assert closed.json()["closed_by"]["person_ref"] == CPO
    session.expire_all()
    assert plan_years.get(session, YEAR).status == "closed"
    assert {n.recipient_person_ref for n in notices(session, "plan_year_closed")} == {
        tb.REWARDS,
        tb.REWARDS_B,
    }
    # Nothing in a closed year changes: no file, no return, no second close.
    late = make(api, "promotion")
    assert late.status_code == 409 and late.json()["code"] == "plan_year_closed"
    assert upload(api, files[0]["id"], returned([])).status_code == 409
    assert api.post(f"{BASE}/close", json={}, headers=as_(CPO)).status_code == 409
    assert not gate.check(session, YEAR).ready
    # The files are still read and downloaded.
    assert (
        api.get(f"{BASE}/files/{files[0]['id']}/download", headers=as_(REWARDS)).status_code == 200
    )


def test_a_person_waiting_keeps_the_year_open(api, session):
    bonus_approved(api, session)
    answer = api.post(
        "/api/v1/pay/holds",
        json={
            "person_ref": SAAD,
            "hold_type": "compliance",
            "applies_to": "bonus",
            "case_reference": f"PAYROLL-{uuid.uuid4().hex[:6]}",
            "reason": "Open case",
        },
        headers=as_(COMPLIANCE),
    )
    assert answer.status_code == 201
    codes = {b["code"] for b in payroll(api, by=CPO)["blockers"]}
    assert {"people_waiting", "not_calculated", "increases_not_signed_off"} <= codes


# ---- the record ---------------------------------------------------------------------------------


def test_the_new_rows_are_never_changed(api, session):
    bonus_approved(api, session)
    made(api)
    with pytest.raises(DBAPIError):
        session.execute(text("UPDATE payroll_line SET amount_minor = amount_minor + 1"))
    session.rollback()
    with pytest.raises(DBAPIError):
        session.execute(text("UPDATE payroll_file SET total_minor = 0"))
    session.rollback()


def test_the_hash_is_over_the_lines():
    first = service.Owed("P012", "PKR", 100, "payment", None, None, None, None)
    second = service.Owed("P013", "PKR", 200, "payment", None, None, None, None)
    assert service.lines_hash([first, second]) == service.lines_hash([second, first])
    changed = service.Owed("P013", "PKR", 201, "payment", None, None, None, None)
    assert service.lines_hash([first, changed]) != service.lines_hash([first, second])


def test_the_browser_tests_years_are_cleared_with_their_payroll_files(session):
    """`clear-test-years` removes a test year's files before the calculations
    their lines name (the browser tests' year 2030 holds both)."""
    from app.platform.stand_in import bonus_try
    from app.platform.stand_in.load import clear_plan_years

    bonus_try.load(session, 2093)
    calculation = Calculation(
        kind="sti_payout",
        calculator_version=1,
        plan_year=2093,
        mode="final",
        rule_versions={},
        inputs={},
        input_hash="0" * 64,
        steps=[],
        output={"payout_minor": 100},
        output_hash="0" * 64,
    )
    session.add(calculation)
    session.flush()
    file = PayrollFile(
        plan_year=2093,
        element="bonus",
        currency="PKR",
        file_no=1,
        kind="main",
        source={"run_no": 1},
        approvals=[],
        headcount=1,
        total_minor=100,
        lines_sha256="0" * 64,
        made_by=REWARDS,
    )
    session.add(file)
    session.flush()
    session.add(
        PayrollLine(
            file_id=file.id,
            person_ref=ALI,
            basis="payment",
            amount_minor=100,
            calculation_id=calculation.id,
        )
    )
    session.flush()
    removed = clear_plan_years(session, 2030)
    assert removed["payroll_files"] == 1 and removed["plan_years"] == 1
    assert session.scalars(select(PayrollLine).where(PayrollLine.file_id == file.id)).all() == []
