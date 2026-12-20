"""Pay access, exports, holds and release dates (plan R3-1B; plain BRD
sections 4, 9 and 12; owner's answers A-174 to A-188), through the API and
the services. Who may see what is `test_access_matrix.py`'s; this file checks
what each screen returns, what is logged, and the rules of each change."""

import io
import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from openpyxl import load_workbook
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from app.pay import exports, holds, release
from app.pay.models import PayHold
from app.platform import runtime_settings
from app.platform.models import AuditEntry, Notification
from app.platform.stand_in.people import (
    ORG_FILE,
    StandInPeopleDirectory,
    load_org,
    load_pay_records,
)
from app.reward.models import PlanYear

BASE = "/api/v1/pay"
CEO, CPO, CFO, REWARDS_A, REWARDS_B = "P001", "P002", "P003", "P032", "P033"
HRBP_JC, HRBP_CON, COMPLIANCE, PC = "P030", "P031", "P050", "P060"
ALI, FATIMA, USMAN, JC_CXO, FINANCE = "P012", "P011", "P010", "P004", "P041"
YEAR = 2095
NAMES = {p.ref: p.display_name for p in load_org().people}


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str, key: str | None = None) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": key or str(uuid.uuid4())}


def reads_of(session, viewer: str) -> list[AuditEntry]:
    return list(
        session.scalars(
            select(AuditEntry)
            .where(
                AuditEntry.subject_type == "pay_record",
                AuditEntry.action == "read",
                AuditEntry.actor_person_ref == viewer,
            )
            .order_by(AuditEntry.id)
        )
    )


def open_window(session, open_now: bool = True) -> None:
    today = release.today()
    start = today - timedelta(days=2) if open_now else today + timedelta(days=2)
    runtime_settings.change(
        session,
        key="salary_review_window",
        value={"opens": start.isoformat(), "closes": (start + timedelta(days=9)).isoformat()},
        scope_ref=None,
        reason="Salary review",
        changed_by=CPO,
    )
    session.commit()


def plan_year(session, year: int = YEAR) -> PlanYear:
    found = session.scalar(select(PlanYear).where(PlanYear.year == year))
    if found is None:
        found = PlanYear(year=year, created_by=REWARDS_A)
        session.add(found)
        session.commit()
    return found


# ---- the people source --------------------------------------------------------------------


def test_every_made_up_person_on_the_payroll_has_a_pay_record():
    people = {p.ref for p in load_org().people}
    records = load_pay_records()
    assert set(records) == people - {PC}  # the People Committee member is not on the payroll
    for record in records.values():
        assert record.monthly_base > 0 and record.segments
        assert record.currency in ("PKR", "USD")
    assert [r.person_ref for r in records.values() if r.currency == "USD"] == ["P015"]


def test_pay_records_never_carry_contact_details():
    # A-188: no email, phone or address anywhere near pay.
    import json

    raw = json.loads(ORG_FILE.with_name("pay_records.json").read_text(encoding="utf-8"))
    keys = {k for r in raw["records"] for k in r} | {
        k for r in raw["records"] for s in r["segments"] for k in s
    }
    assert not {k for k in keys if any(w in k for w in ("email", "phone", "mobile", "address"))}


def test_the_demo_organisation_has_no_made_up_salaries(monkeypatch, tmp_path):
    # A-175: invented salaries are never shown beside real names.
    from app.config import get_settings

    demo = tmp_path / "org.json"
    demo.write_text(ORG_FILE.read_text(encoding="utf-8"), encoding="utf-8")
    monkeypatch.setattr(get_settings(), "stand_in_org_file", str(demo))
    directory = StandInPeopleDirectory()
    assert directory.pay_record(ALI) is None
    monkeypatch.setattr(get_settings(), "stand_in_org_file", None)
    assert StandInPeopleDirectory().pay_record(ALI) is not None


def test_a_demo_pay_file_gives_the_demo_organisation_pay(monkeypatch, tmp_path):
    # A-238: the owner's local demo may read made-up pay for its organisation.
    import json

    from app.config import get_settings

    demo = tmp_path / "org.json"
    demo.write_text(ORG_FILE.read_text(encoding="utf-8"), encoding="utf-8")
    raw = json.loads(ORG_FILE.with_name("pay_records.json").read_text(encoding="utf-8"))
    mine = next(r for r in raw["records"] if r["person_ref"] == ALI)
    pay = tmp_path / "pay.json"
    pay.write_text(
        json.dumps({"records": [{**mine, "monthly_base": 12_345_600}]}), encoding="utf-8"
    )
    monkeypatch.setattr(get_settings(), "stand_in_org_file", str(demo))
    monkeypatch.setattr(get_settings(), "stand_in_pay_file", str(pay))
    directory = StandInPeopleDirectory()
    assert directory.pay_record(ALI).monthly_base == 12_345_600
    assert directory.pay_record(FATIMA) is None  # only who the file names
    # A file that is not there changes nothing (A-175 holds).
    monkeypatch.setattr(get_settings(), "stand_in_pay_file", str(tmp_path / "missing.json"))
    assert StandInPeopleDirectory().pay_record(ALI) is None


# ---- the destination ----------------------------------------------------------------------


def test_the_overview_says_what_each_person_may_use(api):
    shown = {p: api.get(BASE, headers=as_(p)).json() for p in (ALI, FATIMA, COMPLIANCE, CPO, PC)}
    assert shown[ALI]["sees_people"] is False and shown[ALI]["sees_holds"] is False
    assert shown[FATIMA]["sees_people"] is False  # her line, but the window is closed
    assert (shown[COMPLIANCE]["sees_holds"], shown[COMPLIANCE]["can_raise_holds"]) == (True, True)
    assert shown[COMPLIANCE]["sees_people"] is False
    assert (shown[CPO]["sees_people"], shown[CPO]["can_export"], shown[CPO]["sees_holds"]) == (
        True,
        True,
        True,
    )
    assert shown[CPO]["can_raise_holds"] is False
    assert (shown[PC]["sees_people"], shown[PC]["sees_totals"]) == (True, True)


def test_a_line_manager_sees_their_lines_pay_only_while_the_window_is_open(api, session):
    assert api.get(f"{BASE}/people", headers=as_(FATIMA)).json()["people"] == []
    assert api.get(f"{BASE}/people/{ALI}", headers=as_(FATIMA)).status_code == 404
    open_window(session)
    rows = api.get(f"{BASE}/people", headers=as_(FATIMA)).json()["people"]
    assert {r["person"]["person_ref"] for r in rows} == {"P012", "P013"}
    ali = next(r for r in rows if r["person"]["person_ref"] == ALI)
    assert (ali["currency"], ali["monthly_base"], ali["grade"]) == ("PKR", 24_000_000, "L2")
    assert ali["seen_as"] == "In their line, during the salary-review window"


def test_every_look_at_someone_elses_pay_is_logged_with_why(api, session):
    before = len(reads_of(session, HRBP_JC))
    api.get(f"{BASE}/people", headers=as_(HRBP_JC))
    logged = reads_of(session, HRBP_JC)[before:]
    jazzcash = {"P004", "P010", "P011", "P012", "P013", "P014", "P015", "P016"}
    assert {e.subject_id for e in logged} == jazzcash
    assert {e.reason for e in logged} == {"HRBP of the person's unit"}
    assert {e.detail["rule"] for e in logged} == {"pay_hrbp_unit"}
    assert {e.detail["page"] for e in logged} == {f"{BASE}/people"}
    # One record open: one more entry, for that page.
    api.get(f"{BASE}/people/{ALI}", headers=as_(HRBP_JC))
    assert reads_of(session, HRBP_JC)[-1].detail["page"] == f"{BASE}/people/{ALI}"


def test_a_persons_own_record_is_shown_after_release_and_never_logged(api, session):
    assert api.get(f"{BASE}/people/{ALI}", headers=as_(ALI)).status_code == 404
    found = plan_year(session)
    api.post(
        f"{BASE}/release-dates/{YEAR}",
        json={"kind": "pay", "release_on": release.today().isoformat(), "reason": "Letters out"},
        headers=as_(CPO),
    )
    shown = api.get(f"{BASE}/people/{ALI}", headers=as_(ALI))
    assert shown.status_code == 200, shown.text
    assert shown.json()["seen_as"] == "Their own, after release"
    assert reads_of(session, ALI) == []
    assert [
        r["person"]["person_ref"]
        for r in api.get(f"{BASE}/people", headers=as_(ALI)).json()["people"]
    ] == [ALI]
    assert found.year == YEAR


def test_a_record_shows_its_segments_and_unpaid_leave(api):
    record = api.get(f"{BASE}/people/P024", headers=as_(CPO)).json()
    assert [(s["unit_name"], s["grade"], s["ends_on"]) for s in record["segment_list"]] == [
        ("JazzCash", "L3", "2026-03-31"),
        ("Jazz Mobile (Consumer)", "L3", None),
    ]
    leave = api.get(f"{BASE}/people/P023", headers=as_(CPO)).json()["unpaid_leave"]
    assert leave == [{"starts_on": "2026-02-02", "ends_on": "2026-02-27"}]
    assert api.get(f"{BASE}/people/{PC}", headers=as_(CPO)).status_code == 404  # no record


def test_the_people_committee_sees_the_elt_by_name_and_totals_for_the_rest(api):
    rows = api.get(f"{BASE}/people", headers=as_(PC)).json()["people"]
    assert {r["person"]["person_ref"] for r in rows} == {"P001", "P002", "P003", "P004", "P005"}
    totals = api.get(f"{BASE}/totals", headers=as_(PC)).json()["totals"]
    jazzcash_pkr = next(
        t for t in totals if t["unit_name"] == "JazzCash" and t["currency"] == "PKR"
    )
    assert jazzcash_pkr["people"] == 7  # P015 is paid in USD
    assert "person" not in str(totals)
    assert any(t["currency"] == "USD" and t["people"] == 1 for t in totals)


def test_totals_for_a_unit_role_cover_their_units_only(api):
    totals = api.get(f"{BASE}/totals", headers=as_(HRBP_CON)).json()["totals"]
    assert {t["unit_name"] for t in totals} == {"Jazz Mobile (Consumer)"}
    assert api.get(f"{BASE}/totals", headers=as_(ALI)).json()["totals"] == []
    assert api.get(f"{BASE}/totals", headers=as_(FINANCE)).json()["totals"] == []


# ---- exports (R-06, A-181) ----------------------------------------------------------------


def test_an_export_needs_a_reason_and_names_who_and_when(api, session):
    refused = api.post(f"{BASE}/exports", json={"reason": " "}, headers=as_(REWARDS_A))
    assert refused.status_code == 422
    made = api.post(
        f"{BASE}/exports", json={"reason": '=HYPERLINK("x") for the audit'}, headers=as_(REWARDS_A)
    )
    assert made.status_code == 201, made.text
    export = made.json()
    entry = session.scalar(
        select(AuditEntry).where(
            AuditEntry.subject_type == "pay_export", AuditEntry.subject_id == export["id"]
        )
    )
    assert (entry.action, entry.actor_person_ref, entry.detail["rows"]) == (
        "export",
        REWARDS_A,
        export["rows"],
    )
    assert export["rows"] == 25
    got = api.get(f"{BASE}/exports/{export['id']}/file", headers=as_(REWARDS_A))
    assert got.status_code == 200 and got.headers["cache-control"] == "no-store"
    sheet = load_workbook(io.BytesIO(got.content)).active
    heading = sheet["A1"].value
    assert heading.startswith(f"Exported by {NAMES[REWARDS_A]} on ")
    assert heading.endswith('=HYPERLINK("x") for the audit')
    assert sheet["A1"].data_type == "s"
    assert [c.value for c in sheet[4]][:3] == ["Person", "Name", "Unit"]
    assert sheet.max_row == 4 + 25
    # Never for anyone else, even another exporter.
    assert api.get(f"{BASE}/exports/{export['id']}/file", headers=as_(CPO)).status_code == 404


def test_only_rewards_the_cpo_and_the_ceo_export(api):
    for person, expected in ((CEO, 201), (CPO, 201), (HRBP_JC, 403), (PC, 403), (ALI, 403)):
        answer = api.post(f"{BASE}/exports", json={"reason": "Audit"}, headers=as_(person))
        assert answer.status_code == expected, person


def test_an_export_file_expires_after_ten_minutes(policy, actor_for, session):
    actor = actor_for(CPO)
    made = exports.record(policy, actor, "Board pack")
    session.flush()
    later = datetime.now(UTC) + exports.EXPORT_WINDOW + timedelta(seconds=5)
    with pytest.raises(Exception) as refused:
        exports.build(policy, actor, made.id, now=later)
    assert getattr(refused.value, "status", None) == 410


def test_a_repeated_export_request_makes_one_export(api, session):
    key = str(uuid.uuid4())
    first = api.post(f"{BASE}/exports", json={"reason": "Once"}, headers=as_(CPO, key)).json()
    again = api.post(f"{BASE}/exports", json={"reason": "Once"}, headers=as_(CPO, key)).json()
    assert first["id"] == again["id"]
    count = session.scalar(
        select(text("count(*)"))
        .select_from(AuditEntry)
        .where(AuditEntry.subject_type == "pay_export", AuditEntry.subject_id == first["id"])
    )
    assert count == 1


# ---- holds (F58; A-182 to A-184) ----------------------------------------------------------


def _raise(api, person: str = ALI, by: str = COMPLIANCE, **change):
    body = {
        "person_ref": person,
        "hold_type": "disciplinary",
        "applies_to": "both",
        "case_reference": "ER-2026-17",
        "reason": "Investigation open",
    } | change
    return api.post(f"{BASE}/holds", json=body, headers=as_(by))


def test_compliance_raises_a_hold_and_rewards_and_the_cpo_are_told(api, session):
    raised = _raise(api)
    assert raised.status_code == 201, raised.text
    hold = raised.json()
    assert (hold["status"], hold["allowed_actions"]) == ("raised", ["lift"])
    told = set(
        session.scalars(
            select(Notification.recipient_person_ref).where(
                Notification.subject_type == "pay_hold", Notification.subject_id == hold["id"]
            )
        )
    )
    # A-184: never the person, their managers or the HRBP.
    assert told == {REWARDS_A, REWARDS_B, CPO}


def test_a_hold_blocks_release_of_what_it_names(api, session):
    hold = _raise(api, applies_to="bonus").json()
    assert holds.is_held(session, ALI, "bonus") is True
    assert holds.is_held(session, ALI, "increment") is False
    assert holds.is_held(session, "P013", "bonus") is False
    lifted = api.post(
        f"{BASE}/holds/{hold['id']}/lift", json={"reason": "Case closed"}, headers=as_(COMPLIANCE)
    )
    assert lifted.status_code == 200, lifted.text
    assert (lifted.json()["status"], lifted.json()["lift_reason"]) == ("lifted", "Case closed")
    assert holds.is_held(session, ALI, "bonus") is False
    again = api.post(
        f"{BASE}/holds/{hold['id']}/lift", json={"reason": "Twice"}, headers=as_(COMPLIANCE)
    )
    assert again.status_code == 409


def test_only_compliance_raises_and_lifts(api):
    assert _raise(api, by=REWARDS_A).status_code == 403
    assert _raise(api, by=HRBP_JC).status_code == 403
    assert _raise(api, person=COMPLIANCE).status_code == 422  # never on oneself
    hold = _raise(api).json()
    refused = api.post(f"{BASE}/holds/{hold['id']}/lift", json={"reason": "No"}, headers=as_(CPO))
    assert refused.status_code == 403
    assert api.get(f"{BASE}/holds", headers=as_(ALI)).status_code == 403
    assert api.get(f"{BASE}/holds", headers=as_(FATIMA)).status_code == 403
    assert api.get(f"{BASE}/holds", headers=as_(HRBP_JC)).status_code == 403


def test_a_hold_needs_its_case_and_reason(api):
    answer = _raise(api, case_reference=" ")
    assert answer.status_code == 422
    answer = _raise(api, applies_to="salary")
    assert answer.status_code == 422


def test_every_look_at_a_hold_is_audited(api, session):
    hold = _raise(api).json()
    for reader in (REWARDS_A, CEO):
        listed = api.get(f"{BASE}/holds", headers=as_(reader)).json()["holds"]
        assert hold["id"] in [h["id"] for h in listed]
        assert listed[0]["allowed_actions"] == []
    looks = set(
        session.scalars(
            select(AuditEntry.actor_person_ref).where(
                AuditEntry.subject_type == "pay_hold",
                AuditEntry.subject_id == hold["id"],
                AuditEntry.action == "read",
            )
        )
    )
    assert {REWARDS_A, CEO} <= looks


def test_a_hold_is_never_deleted(api, session):
    hold = _raise(api).json()
    with pytest.raises(DBAPIError, match="append-only"):
        session.execute(text("DELETE FROM pay_hold WHERE id = :id"), {"id": hold["id"]})
        session.flush()
    session.rollback()


def test_compliance_finds_people_to_hold(api):
    found = api.get(f"{BASE}/holds/candidates", params={"q": "Ali"}, headers=as_(COMPLIANCE))
    assert {p["person_ref"] for p in found.json()} >= {ALI}
    assert api.get(f"{BASE}/holds/candidates", params={"q": "Ali"}, headers=as_(CPO)).json() == []


# ---- release dates (A-179) ----------------------------------------------------------------


def test_the_cpo_sets_release_dates_and_everyone_reads_them(api, session):
    plan_year(session)
    assert api.get(f"{BASE}/release-dates/{YEAR}", headers=as_(ALI)).json()["pay"] is None
    body = {"kind": "ratings", "release_on": "2095-03-01", "reason": "Calibration done"}
    assert (
        api.post(f"{BASE}/release-dates/{YEAR}", json=body, headers=as_(REWARDS_A)).status_code
        == 403
    )
    set_once = api.post(f"{BASE}/release-dates/{YEAR}", json=body, headers=as_(CPO))
    assert set_once.status_code == 200, set_once.text
    moved = api.post(
        f"{BASE}/release-dates/{YEAR}",
        json=body | {"release_on": "2095-03-15", "reason": "Moved a fortnight"},
        headers=as_(CPO),
    ).json()
    assert moved["ratings"]["release_on"] == "2095-03-15"
    assert [h["release_on"] for h in moved["history"]] == ["2095-03-15", "2095-03-01"]
    shown = api.get(f"{BASE}/release-dates/{YEAR}", headers=as_(ALI)).json()
    assert (shown["ratings"]["reason"], shown["can_set"], shown["ratings_released"]) == (
        "Moved a fortnight",
        False,
        False,
    )
    assert (
        api.post(
            f"{BASE}/release-dates/{YEAR}", json=body | {"reason": " "}, headers=as_(CPO)
        ).status_code
        == 422
    )
    assert api.get(f"{BASE}/release-dates/2099", headers=as_(ALI)).status_code == 404


def test_a_release_date_is_never_updated(session):
    found = plan_year(session)
    session.execute(
        text(
            "INSERT INTO pay_release_date (plan_year_id, kind, release_on, reason, set_by) "
            "VALUES (:id, 'pay', '2095-04-01', 'x', 'P002')"
        ),
        {"id": found.id},
    )
    with pytest.raises(DBAPIError, match="append-only"):
        session.execute(text("UPDATE pay_release_date SET release_on = '2095-05-01'"))
        session.flush()
    session.rollback()


def test_the_review_window_is_open_only_between_its_dates(session):
    assert release.review_window_open(session) is False
    open_window(session, open_now=False)
    assert release.review_window_open(session) is False
    open_window(session)
    assert release.review_window_open(session) is True
    window = runtime_settings.get(session, "salary_review_window")
    assert release.review_window_open(session, window.closes) is True
    assert release.review_window_open(session, window.closes + timedelta(days=1)) is False


# ---- break-glass on pay (A-185) -----------------------------------------------------------


def test_break_glass_asks_for_what_it_opens_and_opens_only_that(api, session):
    asked = api.post(
        "/api/v1/break-glass",
        json={
            "subject_person_ref": ALI,
            "ends_on": date.today().isoformat(),
            "reason": "Case 2026-301",
            "opens": ["pay"],
        },
        headers=as_(HRBP_CON),
    )
    assert asked.status_code == 201, asked.text
    grant = asked.json()
    assert grant["opens"] == ["pay"]
    note = session.scalar(
        select(Notification.body).where(Notification.subject_id == grant["id"]).limit(1)
    )
    assert f"read {NAMES[ALI]}'s pay until" in note
    approved = api.post(
        f"/api/v1/break-glass/{grant['id']}/approve", json={}, headers=as_(CPO)
    ).json()
    assert approved["allowed_actions"] == ["end"]  # the CPO's view: never open_pay
    mine = api.get(f"/api/v1/break-glass/{grant['id']}", headers=as_(HRBP_CON)).json()
    assert "open_pay" in mine["allowed_actions"] and "open_goals" not in mine["allowed_actions"]
    record = api.get(f"{BASE}/people/{ALI}", headers=as_(HRBP_CON))
    assert record.status_code == 200
    assert ALI not in [
        r["person"]["person_ref"]
        for r in api.get(f"{BASE}/people", headers=as_(HRBP_CON)).json()["people"]
    ]
    looks = api.get(f"/api/v1/break-glass/{grant['id']}", headers=as_(CPO)).json()["reads"]
    assert [r["page"] for r in looks] == ["Their pay record"]


def test_break_glass_must_open_something(api):
    asked = api.post(
        "/api/v1/break-glass",
        json={
            "subject_person_ref": ALI,
            "ends_on": date.today().isoformat(),
            "reason": "Case",
            "opens": [],
        },
        headers=as_(HRBP_CON),
    )
    assert asked.status_code == 422


def test_hold_rows_are_kept_with_who_lifted_them(policy, actor_for, session):
    raised = holds.raise_hold(
        policy,
        actor_for(COMPLIANCE),
        person_ref="P016",
        hold_type="compliance",
        applies_to="increment",
        case_reference="C-1",
        reason="Open case",
    )
    holds.lift(policy, actor_for(COMPLIANCE), raised.id, reason="Closed")
    kept = session.get(PayHold, raised.id)
    assert (kept.status, kept.lifted_by, kept.lift_reason) == ("lifted", COMPLIANCE, "Closed")


# ---- trying it locally ----------------------------------------------------------------------


def test_try_pay_sets_up_the_window_dates_and_a_hold(session):
    from app.platform.stand_in import pay_try

    first = pay_try.load(session, 2097)
    assert first.hold_raised is True
    assert release.review_window_open(session) is True
    assert release.released(session, "pay", 2097) is True
    assert release.released(session, "ratings", 2097) is True
    assert holds.is_held(session, "P016", "bonus") is True
    again = pay_try.load(session, 2097)
    assert again.hold_raised is False  # the open hold is left as it is


def test_try_pay_is_refused_outside_development(monkeypatch, capsys):
    from app.config import get_settings
    from app.platform.stand_in.__main__ import main

    monkeypatch.setattr(type(get_settings()), "deployed", property(lambda _: True))
    assert main(["try-pay", "2097"]) == 3
    assert "local development only" in capsys.readouterr().out
