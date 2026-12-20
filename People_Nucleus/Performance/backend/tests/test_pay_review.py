"""The pay review desk through the API (plan R3-4B; plain BRD sections 10
and 12; Developer BRD 6.8, ASR-05 to ASR-09, UX-06 and UX-10 *; owner's
answers A-254 to A-259): the approved matrix applied person by person, the
manager's change within the limit, the sheet up the chain, Rewards' check,
the sign-offs, promotions, the salary letter and the fairness test on the
increases.

Set up as test_salary_review.py does (17 people in the matrix) with option A
approved. On the made-up organisation the 17 sit on 12 managers' sheets:
Fatima (P011) holds Ali (P012) and Zainab (P013); her skip-level is Usman
(P010) and her unit's CXO is P004. The ELT have no grade band, so no ELT
member is in the review and the Group CEO's sign-off is not asked. The
arithmetic is in test_asr_increment.py."""

from decimal import Decimal

import pytest
import test_bonus as tb
import test_pay as tp
import test_salary_review as sr
from sqlalchemy import func, select

from app.fairness.models import FairnessReport
from app.pay import release
from app.paydata.models import BenchmarkRate, PayDataUpload
from app.platform.models import AuditEntry, Notification
from app.reward.models import Calculation
from app.salary_review.models import SalaryReviewAdjustment

YEAR = sr.YEAR
BASE = f"/api/v1/pay/salary-review/{YEAR}"
DESK = f"{BASE}/desk"
CEO, CPO, REWARDS, REWARDS_B, PC = tb.CEO, tb.CPO, tb.REWARDS, tb.REWARDS_B, tb.PC
JC_CXO, USMAN, FATIMA, ALI, ZAINAB = tb.JC_CXO, tb.USMAN, tb.FATIMA, tb.ALI, tb.ZAINAB
HRBP_JC, HRBP_CON, COMPLIANCE = tb.HRBP_JC, tb.HRBP_CON, tb.COMPLIANCE
MANAGERS = [
    "P001",
    "P002",
    "P003",
    "P004",
    "P005",
    "P010",
    "P011",
    "P015",
    "P020",
    "P021",
    "P032",
    "P040",
]


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return tb.as_(person)


def ready(api, session, *, window=True, option="A") -> None:
    """The year built and option A approved for the one budget, the window open."""
    sr.year_set_up(session)
    found = sr.built(api)
    assert sr.approve(api, sr.option(found, option)["id"]).status_code == 201
    if window:
        tp.open_window(session)


def opened(api, by=REWARDS) -> dict:
    answer = api.post(DESK, headers=as_(by))
    assert answer.status_code == 201, answer.text
    return answer.json()


def overview(api, by: str) -> dict:
    answer = api.get(DESK, headers=as_(by))
    assert answer.status_code == 200, answer.text
    return answer.json()


def sheet_id(api, manager: str) -> str:
    found = [s for s in overview(api, manager)["my_sheets"]]
    assert len(found) == 1, found
    return found[0]["id"]


def sheet(api, manager: str, by: str | None = None) -> dict:
    answer = api.get(f"{DESK}/sheets/{sheet_id(api, manager)}", headers=as_(by or manager))
    assert answer.status_code == 200, answer.text
    return answer.json()


def row(found: dict, ref: str) -> dict:
    return next(r for r in found["rows"] if r["person"]["person_ref"] == ref)


def adjust(api, ref: str, percent, by=FATIMA, reason="Took on the payments launch"):
    return api.put(
        f"{DESK}/people/{ref}/increase",
        json={"percent": str(percent), "reason": reason},
        headers=as_(by),
    )


def move(api, manager: str, what: str, by: str, reason: str | None = None):
    body = {} if reason is None else {"reason": reason}
    path = f"{DESK}/sheets/{sheet_id(api, manager)}/{what}"
    if what == "submit":
        return api.post(path, headers=as_(by))
    return api.post(path, json=body, headers=as_(by))


def all_to_rewards(api) -> None:
    """Every sheet submitted and approved up its chain."""
    for manager in MANAGERS:
        assert move(api, manager, "submit", manager).status_code == 200, manager
        for _ in range(3):
            found = sheet(api, manager, by=REWARDS)
            if found["next"] == "rewards":
                break
            approver = found["waiting_for"][0]["person_ref"]
            answer = move(api, manager, "approve", approver)
            assert answer.status_code == 200, (manager, approver, answer.text)
        assert sheet(api, manager, by=REWARDS)["next"] == "rewards", manager


def check_every_unit(api) -> None:
    for unit in overview(api, REWARDS)["units"]:
        answer = api.post(
            f"{DESK}/check", json={"unit_ref": unit["unit_ref"]}, headers=as_(REWARDS)
        )
        assert answer.status_code == 200, answer.text


def sign_off(api, by=CPO, scope="year"):
    return api.post(f"{DESK}/sign-off", json={"scope": scope}, headers=as_(by))


def notices(session, kind: str) -> list[Notification]:
    return list(session.scalars(select(Notification).where(Notification.kind == kind)))


# ---- opening the desk (ASR-05 *) ------------------------------------------------------------


def test_rewards_opens_the_desk_once_the_cpo_approved_the_options(api, session):
    sr.year_set_up(session)
    sr.built(api)
    early = api.post(DESK, headers=as_(REWARDS))
    assert early.status_code == 409 and early.json()["code"] == "options_not_approved"
    assert api.post(DESK, headers=as_(CPO)).status_code == 403
    assert api.post(DESK, headers=as_(ALI)).status_code == 404
    shown = overview(api, REWARDS)
    assert shown["can_open"] is False and shown["open_problems"]
    assert sr.approve(api, sr.option(sr.built(api), "A")["id"]).status_code == 201
    body = opened(api)
    assert body["desk"]["desk_no"] == 1 and body["desk"]["people"] == 17
    assert body["desk"]["sheets"] == len(MANAGERS) and body["desk"]["left_out"] == []
    assert body["desk"]["adjustment_points"] == "2.0"
    assert body["needs_elt"] is False and body["signed_off"] is False
    # Each recommendation is an engine calculation.
    assert (
        session.scalar(
            select(func.count()).select_from(Calculation).where(Calculation.kind == "asr_increment")
        )
        == 17
    )
    told = {n.recipient_person_ref for n in notices(session, "salary_sheet_waiting")}
    assert told == set(MANAGERS)


def test_the_desk_follows_the_approved_option(api, session):
    ready(api, session)
    opened(api)
    found = sheet(api, FATIMA)
    assert found["hidden"] == 0 and [r["person"]["person_ref"] for r in found["rows"]] == [
        ALI,
        ZAINAB,
    ]
    for r in found["rows"]:
        # The recommendation is the cell or the minimum, whichever is higher.
        floor = Decimal(r["floor_percent"] or 0)
        assert Decimal(r["recommended_percent"]) == max(Decimal(r["cell_percent"]), floor)
        assert Decimal(r["low_percent"]) == max(
            Decimal(r["recommended_percent"]) - 2, floor, Decimal(0)
        )
        assert Decimal(r["high_percent"]) == Decimal(r["recommended_percent"]) + 2
        assert r["final_percent"] == r["recommended_percent"] and r["changed"] is False
    # The look at each person's pay is logged with the rule.
    assert session.scalar(
        select(AuditEntry).where(
            AuditEntry.action == "read",
            AuditEntry.subject_id == ALI,
            AuditEntry.actor_person_ref == FATIMA,
        )
    )


# ---- the manager's change (A-254) ------------------------------------------------------------


def test_the_manager_sets_an_increase_within_the_limit_with_a_reason(api, session):
    ready(api, session)
    opened(api)
    ali = row(sheet(api, FATIMA), ALI)
    high = Decimal(ali["high_percent"])
    answer = adjust(api, ALI, high)
    assert answer.status_code == 200, answer.text
    changed = row(answer.json(), ALI)
    assert changed["final_percent"] == str(high) and changed["changed"] is True
    assert changed["reason"] == "Took on the payments launch"
    assert changed["calculation_id"] != ali["calculation_id"]
    made = session.scalar(select(SalaryReviewAdjustment))
    replayable = session.get(Calculation, made.calculation_id)
    assert replayable.inputs["manager_percent"] == str(high)
    entry = session.scalar(
        select(AuditEntry).where(
            AuditEntry.subject_type == "asr_recommendation", AuditEntry.action == "change"
        )
    )
    assert entry.reason == "Took on the payments launch"
    assert entry.detail["to_percent"] == str(high)
    # Over the recommendations' cost: the bar says so, the sheet can still go.
    bar = answer.json()["bars"][0]
    assert bar["over"] is True and bar["spend_minor"] > bar["budget_minor"]
    assert answer.json()["can_submit"] is True


def test_outside_the_limit_or_without_a_reason_is_refused(api, session):
    ready(api, session)
    opened(api)
    ali = row(sheet(api, FATIMA), ALI)
    over = adjust(api, ALI, Decimal(ali["high_percent"]) + Decimal("0.1"))
    assert over.status_code == 422 and over.json()["code"] == "outside_limit"
    assert ali["high_percent"] in over.json()["errors"][0]["message"]
    under = adjust(api, ALI, Decimal(ali["low_percent"]) - Decimal("0.1"))
    assert under.status_code == 422
    assert adjust(api, ALI, ali["recommended_percent"], reason="").status_code == 422
    assert adjust(api, ALI, "1.25").status_code == 422  # one decimal


@pytest.mark.parametrize("person", [USMAN, JC_CXO, REWARDS, CPO, ALI])
def test_only_the_manager_changes_a_number(api, session, person):
    ready(api, session)
    opened(api)
    assert (
        adjust(
            api, ZAINAB, row(sheet(api, FATIMA), ZAINAB)["recommended_percent"], by=person
        ).status_code
        == 404
    )


def test_nothing_moves_while_the_window_is_closed(api, session):
    ready(api, session, window=False)
    opened(api)
    tp.open_window(session, open_now=False)
    found = sheet(api, FATIMA, by=REWARDS)
    answer = adjust(api, ALI, found["rows"][0]["recommended_percent"])
    assert answer.status_code == 409 and answer.json()["code"] == "review_window_closed"
    submit = move(api, FATIMA, "submit", FATIMA)
    assert submit.status_code == 409 and submit.json()["code"] == "review_window_closed"
    # Outside the window the manager does not read the line's pay (A-178).
    mine = sheet(api, FATIMA)
    assert mine["rows"] == [] and mine["hidden"] == 2 and mine["can_edit"] is False


# ---- the chain (A-255) -----------------------------------------------------------------------


def test_the_sheet_goes_to_the_skip_level_then_the_unit_cxo_then_rewards(api, session):
    ready(api, session)
    opened(api)
    assert move(api, FATIMA, "submit", FATIMA).status_code == 200
    found = sheet(api, FATIMA, by=REWARDS)
    assert found["next"] == "skip_level"
    assert [p["person_ref"] for p in found["waiting_for"]] == [USMAN]
    assert {n.recipient_person_ref for n in notices(session, "salary_sheet_waiting")} >= {USMAN}
    late = adjust(api, ALI, row(found, ALI)["recommended_percent"])
    assert late.status_code == 409 and late.json()["code"] == "sheet_submitted"
    early = move(api, FATIMA, "approve", JC_CXO)
    assert early.status_code == 409 and early.json()["code"] == "not_waiting_for_you"
    assert move(api, FATIMA, "approve", USMAN).status_code == 200
    assert sheet(api, FATIMA, by=REWARDS)["next"] == "unit"
    assert move(api, FATIMA, "approve", JC_CXO, reason="Within budget").status_code == 200
    found = sheet(api, FATIMA, by=REWARDS)
    assert found["next"] == "rewards"
    assert [s["step"] for s in found["steps"]] == [
        "submitted",
        "skip_level_approved",
        "unit_approved",
    ]
    assert found["steps"][-1]["reason"] == "Within budget"


def test_a_skip_level_who_leads_the_unit_approves_once(api, session):
    ready(api, session)
    opened(api)
    # Usman's sheet: his manager is the unit's CXO.
    assert move(api, USMAN, "submit", USMAN).status_code == 200
    assert move(api, USMAN, "approve", JC_CXO).status_code == 200
    assert sheet(api, USMAN, by=REWARDS)["next"] == "rewards"


def test_a_sheet_sent_back_opens_again_for_its_manager(api, session):
    ready(api, session)
    opened(api)
    move(api, FATIMA, "submit", FATIMA)
    assert move(api, FATIMA, "send-back", USMAN).status_code == 422  # a reason is needed
    answer = move(api, FATIMA, "send-back", USMAN, reason="Zainab's case needs a word")
    assert answer.status_code == 200, answer.text
    mine = sheet(api, FATIMA)
    assert mine["next"] == "manager" and mine["can_edit"] is True
    assert mine["sent_back_reason"] == "Zainab's case needs a word"
    told = notices(session, "salary_sheet_sent_back")
    assert [n.recipient_person_ref for n in told] == [FATIMA]
    assert move(api, FATIMA, "submit", FATIMA).status_code == 200
    assert sheet(api, FATIMA, by=REWARDS)["next"] == "skip_level"


def test_who_sees_a_sheet(api, session):
    ready(api, session)
    opened(api)
    sid = sheet_id(api, FATIMA)
    for person in (FATIMA, USMAN, JC_CXO, HRBP_JC, REWARDS, CPO, CEO):
        assert api.get(f"{DESK}/sheets/{sid}", headers=as_(person)).status_code == 200, person
    for person in (ALI, HRBP_CON, COMPLIANCE, PC):
        assert api.get(f"{DESK}/sheets/{sid}", headers=as_(person)).status_code == 404, person
    assert overview(api, ALI)["my_sheets"] == [] and overview(api, ALI)["units"] == []
    waiting = overview(api, USMAN)
    assert waiting["waiting_for_me"] == []  # not submitted yet
    move(api, FATIMA, "submit", FATIMA)
    assert [s["manager"]["person_ref"] for s in overview(api, USMAN)["waiting_for_me"]] == [FATIMA]


# ---- Rewards' check and the sign-off ---------------------------------------------------------


def test_rewards_checks_each_unit_then_the_cpo_signs_off(api, session):
    ready(api, session)
    opened(api)
    jc = next(u for u in overview(api, REWARDS)["units"] if u["unit_ref"] == "SBU-JAZZCASH")
    early = api.post(f"{DESK}/check", json={"unit_ref": "SBU-JAZZCASH"}, headers=as_(REWARDS))
    assert early.status_code == 409 and early.json()["code"] == "unit_not_ready"
    assert jc["ready"] is False and jc["bars"] and isinstance(jc["flags"], list)
    all_to_rewards(api)
    not_rewards = api.post(f"{DESK}/check", json={"unit_ref": "SBU-JAZZCASH"}, headers=as_(CPO))
    assert not_rewards.status_code == 403
    assert sign_off(api).status_code == 409  # not every unit checked
    assert {n.recipient_person_ref for n in notices(session, "salary_review_ready")} >= {
        REWARDS,
        REWARDS_B,
    }
    check_every_unit(api)
    assert CPO in {n.recipient_person_ref for n in notices(session, "salary_review_ready")}
    shown = overview(api, CPO)
    assert shown["can_sign_off_year"] is True and shown["can_sign_off_elt"] is False
    assert shown["bands"] and shown["totals"]
    assert sign_off(api, by=CEO).status_code == 403  # the CPO signs off the year
    elt = sign_off(api, by=CEO, scope="elt")
    assert elt.status_code == 409 and elt.json()["code"] == "no_elt_in_review"
    done = sign_off(api)
    assert done.status_code == 201, done.text
    assert done.json()["signed_off"] is True
    twice = sign_off(api)
    assert twice.status_code == 409 and twice.json()["code"] == "signed_off_already"
    # Nothing moves from now on.
    late = adjust(api, ALI, "10")
    assert late.status_code == 409
    again = api.post(DESK, headers=as_(REWARDS))
    assert again.status_code == 409 and again.json()["code"] == "review_signed_off"
    assert [n.recipient_person_ref for n in notices(session, "salary_review_signed_off")]
    # The fairness test on the increases ran at the sign-off (A-259).
    report = session.scalar(select(FairnessReport).where(FairnessReport.kind == "increments"))
    assert report.trigger == "sign_off" and report.basis == "signed_off"
    assert report.top_code is None and report.median_percent is not None
    assert report.people == 17


def test_rewards_sends_a_checked_sheet_back_before_the_sign_off(api, session):
    ready(api, session)
    opened(api)
    all_to_rewards(api)
    answer = move(api, FATIMA, "send-back", REWARDS, reason="Over the band's share")
    assert answer.status_code == 200, answer.text
    assert sheet(api, FATIMA)["next"] == "manager"


# ---- promotions (A-257) ----------------------------------------------------------------------


def promote(api, ref=ALI, grade="L3", percent="10", by=REWARDS, reason="Promoted to officer"):
    return api.post(
        f"{BASE}/promotions",
        json={"person_ref": ref, "new_grade": grade, "increase_percent": percent, "reason": reason},
        headers=as_(by),
    )


def test_a_promotion_comes_first_and_merit_follows_on_the_new_grade(api, session):
    sr.year_set_up(session)
    # The benchmark's row for Ali's job at the new grade (none is never guessed, A-245).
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
    before = promote(api)
    assert before.status_code == 201, before.text
    found = sr.built(api)
    assert sr.approve(api, sr.option(found, "A")["id"]).status_code == 201
    tp.open_window(session)
    body = opened(api)
    assert [p["in_newest_build"] for p in body["promotions"]] == [True]
    ali = row(sheet(api, FATIMA), ALI)
    assert ali["grade"] == "L3" and ali["grade_band"] == "L3_L4"
    assert ali["promotion_percent"] == "10.0"
    assert ali["new_monthly_base_minor"] > ali["monthly_base_minor"] * Decimal("1.1")


@pytest.mark.parametrize(("person", "status"), [(CPO, 403), (CEO, 403), (FATIMA, 404), (ALI, 404)])
def test_only_rewards_records_a_promotion(api, session, person, status):
    sr.year_set_up(session)
    assert promote(api, by=person).status_code == status


def test_a_promotion_is_checked(api, session):
    sr.year_set_up(session)
    assert promote(api, ref=REWARDS, grade="ELT").status_code == 403  # not one's own
    assert promote(api, grade="L2").status_code == 422  # the grade they hold
    assert promote(api, percent="0").status_code == 422


# ---- the salary letter (A-258) ---------------------------------------------------------------


def signed_off(api, session) -> None:
    ready(api, session)
    opened(api)
    all_to_rewards(api)
    check_every_unit(api)
    assert sign_off(api).status_code == 201


def release_pay(api) -> None:
    answer = api.post(
        f"/api/v1/pay/release-dates/{YEAR}",
        json={"kind": "pay", "release_on": release.today().isoformat(), "reason": "Letters out"},
        headers=as_(CPO),
    )
    assert answer.status_code in (200, 201), answer.text


def test_the_letter_shows_on_the_pay_release_date_and_is_acknowledged_once(api, session):
    signed_off(api, session)
    assert overview(api, ALI)["my_letter"] is None
    assert notices(session, "salary_letter_released") == []
    release_pay(api)
    assert ALI in {n.recipient_person_ref for n in notices(session, "salary_letter_released")}
    letter = overview(api, ALI)["my_letter"]
    assert letter["person"]["person_ref"] == ALI
    assert letter["new_monthly_base_minor"] > letter["monthly_base_minor"]
    assert letter["promotion_minor"] == 0 and letter["promotion_grade"] is None
    assert letter["merit_minor"] == letter["new_monthly_base_minor"] - letter["monthly_base_minor"]
    assert letter["effective_on"] == f"{YEAR + 1}-01-01"
    panel = letter["panel"]
    assert panel["final_percent"] == letter["merit_percent"] and panel["changed"] is False
    ack = f"{BASE}/letter/acknowledge"
    made = api.post(ack, json={"response": "Thank you"}, headers=as_(ALI))
    assert made.status_code == 201, made.text
    assert made.json()["response"] == "Thank you"
    again = api.post(ack, json={}, headers=as_(ALI))
    assert again.status_code == 409 and again.json()["code"] == "acknowledged_already"
    entry = session.scalar(
        select(AuditEntry).where(AuditEntry.subject_type == "asr_letter_acknowledgement")
    )
    assert "Thank you" not in str(entry.detail) and entry.detail["fingerprint"]
    assert overview(api, REWARDS)["letter_counts"]["acknowledged"] == 1
    assert api.get("/api/v1/pay", headers=as_(ALI)).json()["sees_pay_review"] is True


def test_a_hold_on_the_increment_keeps_the_letter_back_unsaid(api, session):
    signed_off(api, session)
    raised = api.post(
        "/api/v1/pay/holds",
        json={
            "person_ref": ZAINAB,
            "hold_type": "compliance",
            "applies_to": "increment",
            "case_reference": "ASR-LETTER-1",
            "reason": "Open case",
        },
        headers=as_(COMPLIANCE),
    )
    assert raised.status_code == 201, raised.text
    release_pay(api)
    told = {n.recipient_person_ref for n in notices(session, "salary_letter_released")}
    assert ZAINAB not in told and ALI in told
    assert overview(api, ZAINAB)["my_letter"] is None
    assert overview(api, REWARDS)["letter_counts"]["kept_back"] == 1


# ---- the fairness test on the increases (A-259) ----------------------------------------------


def test_rewards_runs_the_fairness_test_on_the_increases_once_the_desk_is_open(api, session):
    ready(api, session)
    path = f"/api/v1/ratings/{YEAR}/fairness?kind=increments"
    early = api.post(path, headers=as_(REWARDS))
    assert early.status_code == 409 and early.json()["code"] == "no_pay_review"
    opened(api)
    answer = api.post(path, headers=as_(REWARDS))
    assert answer.status_code == 201, answer.text
    body = answer.json()
    assert body["kind"] == "increments" and body["basis"] == "as_it_stands"
    assert body["trigger"] == "manual" and body["top_code"] is None
    assert body["median_percent"] is not None and body["people"] == 17
    shown = api.get(f"/api/v1/ratings/{YEAR}/fairness", headers=as_(PC)).json()
    assert shown["pay_review_open"] is True and shown["reports"][0]["kind"] == "increments"


def test_the_window_closing_does_not_stop_rewards_or_the_cpo(api, session):
    ready(api, session)
    opened(api)
    all_to_rewards(api)
    tp.open_window(session, open_now=False)
    check_every_unit(api)
    assert sign_off(api).status_code == 201
