"""The Calibration Authority Matrix, slice 2 (plan R3-2D; owner's answers A-312
to A-318): evidence before opinion, the HRBP's acknowledgement of a change that
needs it (8c), the HRBP's concern carried to the next stage (8d), the
Calibration Agent's flags kept as records and closed by a named person, the
gates on every stage, the CPO's reports and the person's own pack after
release. On the made-up organisation."""

import pytest
from sqlalchemy import select
from test_calibration_agent import feedback, switch_off
from test_ratings import (
    ALI,
    BASE,
    CEO,
    CPO,
    FATIMA,
    HRBP_CON,
    HRBP_JC,
    JC_CXO,
    OMER,
    USMAN,
    YEAR,
    ZAIN,
    as_,
    close_flags,
    give,
    guardrails_waiting,
    mark_every_department,
    mark_every_unit,
    notices,
    rate_everyone,
    ready,
    released_year,
    set_window,
)

from app.platform.models import AuditEntry
from app.platform.stand_in import plan_year_rules
from app.ratings.models import RatingFlag
from app.reward.models import PlanYear

DEPARTMENT = f"{BASE}/{YEAR}/department/calibrate"
LOWER = "Missed the north launch, which the proposal does not weigh against the KPIs."


@pytest.fixture
def api(client, dev_sign_in):
    return client


@pytest.fixture
def year(session):
    plan_year_rules.load(session, YEAR)
    session.commit()
    set_window(session)
    return YEAR


def detail(api, by: str, person: str) -> dict:
    answer = api.get(f"{BASE}/{YEAR}/people/{person}", headers=as_(by))
    assert answer.status_code == 200, answer.json()
    return answer.json()


def pack(api, by: str, person: str = ALI) -> dict:
    answer = api.get(f"{BASE}/{YEAR}/people/{person}/evidence", headers=as_(by))
    assert answer.status_code == 200, answer.json()
    return answer.json()


def audit_of(session, subject_type: str) -> list[AuditEntry]:
    return list(session.scalars(select(AuditEntry).where(AuditEntry.subject_type == subject_type)))


# ---- evidence before opinion (P1) ---------------------------------------------------------


def test_a_proposal_waits_until_the_proposer_opens_the_evidence_pack(api, session, year):
    body = {"code": "ME", "reason": LOWER, "reason_code": "EVID-KPI"}
    early = api.post(f"{BASE}/{YEAR}/people/{ALI}/versions", json=body, headers=as_(FATIMA))
    assert early.status_code == 409 and early.json()["code"] == "evidence_not_opened"
    assert detail(api, FATIMA, ALI)["evidence_opened"] is False
    assert "open_evidence" in detail(api, FATIMA, ALI)["allowed_actions"]
    # Only someone with a step in the rating opens it; never the person.
    opened = f"{BASE}/{YEAR}/people/{ALI}/evidence/opened"
    assert api.post(opened, headers=as_(ZAIN)).status_code == 404
    assert api.post(opened, headers=as_(ALI)).status_code == 404
    assert api.post(opened, headers=as_(FATIMA)).status_code == 201
    assert api.post(opened, headers=as_(FATIMA)).status_code == 201  # again: nothing new
    assert len(audit_of(session, "rating_pack_opened")) == 1
    assert detail(api, FATIMA, ALI)["evidence_opened"] is True
    given = api.post(f"{BASE}/{YEAR}/people/{ALI}/versions", json=body, headers=as_(FATIMA))
    assert given.status_code == 201, given.json()


# ---- the HRBP's acknowledgement (8c) ------------------------------------------------------


def test_a_risky_change_waits_for_the_hrbps_acknowledgement(api, session, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    assert detail(api, HRBP_JC, ALI)["scrutiny"] == []  # a proposal of ME needs none
    changed = give(api, USMAN, ALI, "U", reason=LOWER, reason_code="EVID-NEW")
    assert changed.status_code == 201, changed.json()
    (row,) = changed.json()["scrutiny"]
    assert row["reasons"] == ["two_points", "to_or_from_u"] and row["acknowledged_at"] is None
    assert row["may_acknowledge"] is False  # the HOD reads it, the HRBP acknowledges it
    assert notices(session, HRBP_JC, "rating_scrutiny")
    assert (
        api.get(f"{BASE}?year={YEAR}", headers=as_(HRBP_JC)).json()["waiting"]["acknowledgements"]
        == 1
    )
    (waiting,) = guardrails_waiting(api, HRBP_JC)["acknowledgements"]
    assert waiting["id"] == row["id"] and waiting["person"]["person_ref"] == ALI
    assert guardrails_waiting(api, HRBP_CON)["acknowledgements"] == []
    # The department waits for it, after the manager's answer and the flags.
    api.post(f"{BASE}/{YEAR}/people/{ALI}/consultation", json={"agree": True}, headers=as_(FATIMA))
    close_flags(api, USMAN)
    held = api.post(DEPARTMENT, headers=as_(USMAN))
    assert held.status_code == 409 and held.json()["code"] == "acknowledgements_waiting"
    path = f"{BASE}/{YEAR}/scrutiny/{row['id']}/acknowledge"
    assert api.post(path, json={}, headers=as_(USMAN)).status_code == 403
    assert api.post(path, json={}, headers=as_(HRBP_CON)).status_code == 404
    done = api.post(path, json={"comment": "Seen with the HOD."}, headers=as_(HRBP_JC))
    assert done.status_code == 200, done.json()
    shown = done.json()["scrutiny"][0]
    assert shown["acknowledged_by"]["person_ref"] == HRBP_JC
    assert shown["comment"] == "Seen with the HOD."
    again = api.post(path, json={}, headers=as_(HRBP_JC))
    assert again.status_code == 409 and again.json()["code"] == "acknowledged_already"
    assert audit_of(session, "rating_scrutiny")[0].action == "approve"
    assert api.post(DEPARTMENT, headers=as_(USMAN)).status_code == 200


def test_dist_needs_an_acknowledgement_and_the_hrbp_never_changes_a_rating(
    api, session, policy, actor_for, year
):
    rate_everyone(policy, actor_for)
    mark_every_department(api)
    moved = give(api, JC_CXO, OMER, "NI", reason=LOWER, reason_code="DIST")
    assert moved.json()["scrutiny"][0]["reasons"] == ["dist"]
    hrbp = give(api, HRBP_JC, OMER, "EE", reason=LOWER, reason_code="CONSIST")
    assert hrbp.status_code == 403


# ---- the HRBP's concern (8d) --------------------------------------------------------------


def raise_concern(api, by: str, person: str, words: str = "The proposal ignores Q4."):
    return api.post(
        f"{BASE}/{YEAR}/people/{person}/concerns", json={"concern": words}, headers=as_(by)
    )


def test_a_concern_travels_to_the_next_stage_whose_owner_closes_it(
    api, session, policy, actor_for, year
):
    assert raise_concern(api, HRBP_JC, ALI).json()["code"] == "no_rating"
    assert give(api, FATIMA, ALI, "ME").status_code == 201
    assert raise_concern(api, FATIMA, ALI).status_code == 403
    raised = raise_concern(api, HRBP_JC, ALI)
    assert raised.status_code == 201, raised.json()
    (concern,) = raised.json()["concerns"]
    # Recorded while the department holds the rating, it waits at the division.
    assert (concern["raised_at_stage"], concern["for_stage"]) == ("department", "unit")
    assert notices(session, JC_CXO, "rating_concern")
    rate_everyone(policy, actor_for)
    mark_every_department(api)  # the department closes without it
    assert guardrails_waiting(api, JC_CXO)["concerns"][0]["id"] == concern["id"]
    ready(api, JC_CXO)
    unit = f"{BASE}/{YEAR}/units/SBU-JAZZCASH/calibrate"
    held = api.post(unit, headers=as_(JC_CXO))
    assert held.status_code == 409 and held.json()["code"] == "concerns_open"
    close = f"{BASE}/{YEAR}/concerns/{concern['id']}/close"
    assert api.post(close, json={"note": "Weighed."}, headers=as_(USMAN)).status_code == 403
    assert api.post(close, json={"note": "  "}, headers=as_(JC_CXO)).status_code == 422
    closed = api.post(close, json={"note": "Q4 weighed at the table."}, headers=as_(JC_CXO))
    assert closed.status_code == 200, closed.json()
    assert closed.json()["concerns"][0]["closed_by"]["person_ref"] == JC_CXO
    assert api.post(close, json={"note": "Again."}, headers=as_(JC_CXO)).status_code == 409
    assert api.post(unit, headers=as_(JC_CXO)).status_code == 200
    # Recorded at the leadership table, it waits for the lock: the Group CEO
    # signs off without it, the CPO closes it before locking.
    later = raise_concern(api, HRBP_JC, ALI, "The unit's curve reads ME too high.")
    newest = later.json()["concerns"][0]
    assert (newest["raised_at_stage"], newest["for_stage"]) == ("leadership", "lock")
    mark_every_unit(api, session)
    ready(api, CEO)
    assert api.post(f"{BASE}/{YEAR}/elt-calibrate", headers=as_(CEO)).status_code == 200
    locked = api.post(f"{BASE}/{YEAR}/lock", headers=as_(CPO))
    assert locked.status_code == 409 and locked.json()["code"] == "concerns_open"
    shut = api.post(
        f"{BASE}/{YEAR}/concerns/{newest['id']}/close",
        json={"note": "The table looked at the curve."},
        headers=as_(CPO),
    )
    assert shut.status_code == 200, shut.json()
    assert api.post(f"{BASE}/{YEAR}/lock", headers=as_(CPO)).status_code == 200


# ---- the flags as records -----------------------------------------------------------------


def test_a_flag_is_a_record_closed_by_whoever_holds_the_stage(api, session, year):
    assert give(api, FATIMA, ALI, "ME").status_code == 201
    found = pack(api, FATIMA)
    (record,) = found["flag_records"]
    assert (record["kind"], record["status"]) == ("thin_evidence", "open")
    assert found["may_close_flags"] is True
    assert pack(api, HRBP_JC)["may_close_flags"] is False  # the HRBP reads, never closes
    path = f"{BASE}/{YEAR}/flags/{record['id']}/close"
    body = {"outcome": "dismissed", "note": "Feedback is given in person on this team."}
    assert api.post(path, json=body, headers=as_(HRBP_JC)).status_code == 403
    assert api.post(path, json=body, headers=as_(ZAIN)).status_code == 404
    two_lines = {"outcome": "acted_on", "note": "Asked for feedback.\nTwo peers answered."}
    assert api.post(path, json=two_lines, headers=as_(FATIMA)).status_code == 422
    too_long = {"outcome": "acted_on", "note": "x" * 301}
    assert api.post(path, json=too_long, headers=as_(FATIMA)).status_code == 422
    closed = api.post(path, json=body, headers=as_(FATIMA))
    assert closed.status_code == 200, closed.json()
    assert api.post(path, json=body, headers=as_(FATIMA)).json()["code"] == "flag_closed"
    entry = audit_of(session, "rating_flag")[0]
    assert entry.action == "change" and entry.detail["outcome"] == "dismissed"
    kept = pack(api, FATIMA)["flag_records"][0]
    assert kept["status"] == "dismissed" and kept["closed_by"]["person_ref"] == FATIMA
    assert guardrails_waiting(api, FATIMA)["flags"] == []  # it stays closed


def test_a_closed_flag_opens_again_only_when_its_facts_change(api, session, year):
    assert give(api, FATIMA, ALI, "ME").status_code == 201
    (record,) = pack(api, FATIMA)["flag_records"]
    api.post(
        f"{BASE}/{YEAR}/flags/{record['id']}/close",
        json={"outcome": "acted_on", "note": "Asked two peers for feedback."},
        headers=as_(FATIMA),
    )
    feedback(session, "peer", ZAIN, "Helpful in the joint launch.")
    session.commit()
    (again,) = guardrails_waiting(api, FATIMA)["flags"]
    assert again["words"].startswith("1 confirmed feedback item")
    feedback(session, "peer", OMER, "Clear merchant plans.")
    feedback(session, "manager", FATIMA, "Ran the north region well.")
    session.commit()
    assert guardrails_waiting(api, FATIMA)["flags"] == []
    rows = session.scalars(select(RatingFlag).order_by(RatingFlag.raised_at)).all()
    assert [r.status for r in rows if r.rating_id == rows[0].rating_id] == ["acted_on", "cleared"]


def test_with_the_agent_off_no_flag_waits(api, session, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    assert guardrails_waiting(api, USMAN)["flags"]
    switch_off(session)  # JazzCash: Usman's whole department
    assert guardrails_waiting(api, USMAN)["flags"] == []
    api.post(f"{BASE}/{YEAR}/people/{ALI}/consultation", json={"agree": True}, headers=as_(FATIMA))
    assert api.post(DEPARTMENT, headers=as_(USMAN)).status_code == 200


def test_no_stage_closes_with_an_open_flag(api, session, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    held = api.post(DEPARTMENT, headers=as_(USMAN))
    assert held.status_code == 409 and held.json()["code"] == "flags_open"
    assert api.get(f"{BASE}?year={YEAR}", headers=as_(USMAN)).json()["waiting"][
        "flags_to_close"
    ] == len(guardrails_waiting(api, USMAN)["flags"])
    mark_every_department(api)
    mark_every_unit(api, session)
    signed = api.post(f"{BASE}/{YEAR}/elt-calibrate", headers=as_(CEO))
    assert signed.status_code == 409 and signed.json()["code"] == "flags_open"


# ---- the CPO's reports (the matrix's 7 and 9) ---------------------------------------------


def test_the_cpo_reads_who_dismisses_flags_and_dist_by_unit(api, session, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    report = f"{BASE}/{YEAR}/guardrails/report"
    for person in (CEO, USMAN, HRBP_JC, ZAIN):
        assert api.get(report, headers=as_(person)).status_code == 404, person
    mark_every_department(api)
    early = api.get(report, headers=as_(CPO)).json()
    usman = next(c for c in early["closers"] if c["person"]["person_ref"] == USMAN)
    assert usman["dismissed"] >= 1 and usman["dismissed_percent"] == "100.0"
    assert early["locked"] is False and early["dist_by_unit"] == []
    give(api, JC_CXO, OMER, "NI", reason=LOWER, reason_code="DIST")
    mark_every_unit(api, session)
    ready(api, CEO)
    assert api.post(f"{BASE}/{YEAR}/elt-calibrate", headers=as_(CEO)).status_code == 200
    assert api.post(f"{BASE}/{YEAR}/lock", headers=as_(CPO)).status_code == 200
    locked = api.get(report, headers=as_(CPO)).json()
    jazzcash = next(u for u in locked["dist_by_unit"] if u["unit_ref"] == "SBU-JAZZCASH")
    assert (jazzcash["dist"], jazzcash["changes"]) == (1, 1)


# ---- the person's own pack after release --------------------------------------------------


def test_the_person_reads_their_own_pack_from_the_release_date(
    api, session, policy, actor_for, year
):
    mine = f"{BASE}/{YEAR}/mine/evidence"
    rate_everyone(policy, actor_for)
    assert api.get(mine, headers=as_(ALI)).status_code == 404  # before release
    released_year(api, session, policy, actor_for)
    found = api.get(mine, headers=as_(ALI))
    assert found.status_code == 200, found.json()
    own = found.json()
    assert own["person"]["person_ref"] == ALI and own["rating"] == "ME"
    assert own["flags"] == [] and own["flag_records"] == [] and own["prompts"] == []
    assert own["may_close_flags"] is False


# ---- what waits, in a year with no plan year -------------------------------------------------


def test_the_overview_counts_nothing_waiting_in_a_year_with_no_plan_year(api, session):
    empty = YEAR + 1
    assert session.scalar(select(PlanYear).where(PlanYear.year == empty)) is None
    found = api.get(BASE, params={"year": empty}, headers=as_(FATIMA))
    assert found.status_code == 200, found.json()
    assert found.json()["waiting"] == {
        "consultations": 0,
        "adjustments_to_answer": 0,
        "adjustments_to_rule": 0,
        "sent_back": 0,
        "acknowledgements": 0,
        "concerns_to_close": 0,
        "flags_to_close": 0,
        "panels_to_appoint": 0,
        "statements_to_give": 0,
        "outcomes_to_record": 0,
    }
