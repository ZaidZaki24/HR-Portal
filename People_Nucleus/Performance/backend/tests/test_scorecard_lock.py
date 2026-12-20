"""The year-end lock, restatements and the underpin through the API (plan
R2-3B; plain BRD sections 4 and 7; A-128 to A-136): the Group CFO locks once
every line has an approved closed number for the year and its levels; the
lock freezes results and lines; Finance restates with a reason and the Group
CFO approves; every lock and approved restatement is a score version; nobody
records the underpin until I-19 is answered.

People from the made-up organisation: P001 Group CEO (enters JazzWorld);
P004 JazzCash CXO; P003 Group CFO, P040 and P041 Finance; P002 CPO; P032 and
P033 Rewards; P012 a JazzCash employee."""

import uuid
from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.platform.access_policy import AccessMapPolicy
from app.platform.models import AuditEntry, Notification, WorkflowTransition
from app.scorecards import results
from app.scorecards.models import ScorecardActual, ScorecardScoreVersion

CEO, CPO, CFO, JC_CXO, FIN_A, FIN_B = "P001", "P002", "P003", "P004", "P040", "P041"
REWARDS = {"P032", "P033"}
ALI = "P012"
YEAR = 2027
BASE = "/api/v1/scorecards"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


def new_card(api, person=CEO, type_="JW", unit=None, levels=True):
    """A published scorecard: Revenue 60% and Customers 40%, target value 100,
    levels 90 / 100 / 115 unless `levels` is False for Customers."""
    card = api.post(
        BASE,
        json={"plan_year": YEAR, "type": type_, "owner_unit_ref": unit, "name": f"{type_} {YEAR}"},
        headers=as_(person),
    ).json()
    for name, weight, with_levels in (("Revenue", "60", True), ("Customers", "40", levels)):
        fields = {"kpi_name": name, "weight_percent": weight}
        if with_levels:
            fields |= {
                "target_value": "100",
                "threshold_percent": "90",
                "target_percent": "100",
                "stretch_percent": "115",
            }
        api.post(f"{BASE}/{card['id']}/lines", json=fields, headers=as_(person))
    return api.post(f"{BASE}/{card['id']}/publish", headers=as_(person)).json()


def year_number(api, card, line_index, value, tier="closed", approve=True):
    """A full-year number entered by P040 and, if asked, approved by P041."""
    line = card["lines"][line_index]["id"]
    body = {
        "period_start": f"{YEAR}-01-01",
        "period_end": f"{YEAR}-12-31",
        "basis": "ytd",
        "value": value,
        "tier": tier,
    }
    entered = api.post(f"{BASE}/{card['id']}/lines/{line}/results", json=body, headers=as_(FIN_A))
    assert entered.status_code == 201, entered.json()
    if approve:
        done = api.post(f"{BASE}/results/{entered.json()['id']}/approve", headers=as_(FIN_B))
        assert done.status_code == 200, done.json()
    return entered.json()


def ready_card(api, **kwargs):
    """A scorecard ready to lock: Revenue 103 (credit 110), Customers 95 (credit 80)."""
    card = new_card(api, **kwargs)
    year_number(api, card, 0, "103")
    year_number(api, card, 1, "95")
    return card


def lock(api, card, person=CFO):
    return api.post(f"{BASE}/{card['id']}/lock", headers=as_(person))


def view(api, card, person=ALI):
    return api.get(f"{BASE}/{card['id']}/results", headers=as_(person)).json()


def restate(api, card, line_index=0, value="101", reason="Audit adjustment", person=FIN_A):
    line = card["lines"][line_index]["id"]
    return api.post(
        f"{BASE}/{card['id']}/lines/{line}/restatements",
        json={"value": value, "reason": reason},
        headers=as_(person),
    )


def told(session, kind):
    return sorted(
        session.scalars(
            select(Notification.recipient_person_ref).where(Notification.kind == kind)
        ).all()
    )


# ---- locking (A-128, A-129, A-136) --------------------------------------------------------


def test_the_group_cfo_locks_a_ready_scorecard(api, session):
    card = ready_card(api)
    finance_view = view(api, card, CFO)
    assert "lock" in finance_view["allowed_actions"] and finance_view["lock_blockers"] is None

    locked = lock(api, card)
    assert locked.status_code == 200, locked.json()
    body = locked.json()
    assert body["lock"]["locked_by"]["person_ref"] == CFO and body["lock"]["version_no"] == 1
    # 60% × 110 + 40% × 80; no underpin, so the final score is the score.
    assert body["score"]["score_percent"] == "98" and body["score"]["final_percent"] == "98"
    revenue = body["lines"][0]
    assert revenue["year_result"]["tier"] == "locked"
    assert revenue["year_result"]["value"] == "103"
    assert revenue["year_result"]["based_on_id"] is not None
    assert "lock" not in body["allowed_actions"]

    # The lock is a workflow move and audited; version 1 keeps every line.
    moves = session.scalars(
        select(WorkflowTransition.to_state).where(
            WorkflowTransition.subject_type == "scorecard_lock",
            WorkflowTransition.subject_id == uuid.UUID(card["id"]),
        )
    ).all()
    assert moves == ["locked"]
    (version,) = session.scalars(select(ScorecardScoreVersion)).all()
    assert (version.version_no, version.kind, version.score, version.final_score) == (
        1,
        "lock",
        Decimal(98),
        Decimal(98),
    )
    assert [line["value"] for line in version.lines] == ["103.000000", "95.000000"]
    actions = session.scalars(
        select(AuditEntry.subject_type).where(AuditEntry.subject_type == "scorecard_score_version")
    ).all()
    assert actions == ["scorecard_score_version"]

    # Everyone who may see it sees it locked; the list says so too.
    assert view(api, card)["lock"]["locked_at"]
    listed = api.get(BASE, params={"plan_year": YEAR}, headers=as_(ALI)).json()["scorecards"]
    assert listed[0]["locked_by"]["person_ref"] == CFO


@pytest.mark.parametrize("person", [CEO, FIN_A, FIN_B, CPO, ALI])
def test_only_the_group_cfo_locks(api, person):
    card = ready_card(api)
    refused = lock(api, card, person)
    assert refused.status_code == 403 and refused.json()["code"] == "forbidden"
    assert "lock" not in view(api, card, person)["allowed_actions"]


def test_a_units_scorecard_is_locked_by_the_group_cfo_not_its_cxo(api, session):
    card = ready_card(api, person=JC_CXO, type_="SBU", unit="SBU-JAZZCASH")
    assert lock(api, card, JC_CXO).status_code == 403
    assert lock(api, card).status_code == 200
    # A-135: Finance, whoever enters it (the unit's CXO), Rewards and the CPO.
    assert told(session, "scorecard_locked") == sorted({FIN_A, FIN_B, JC_CXO, CPO} | REWARDS)


def test_the_jazzworld_lock_tells_the_ceo(api, session):
    lock(api, ready_card(api))
    assert told(session, "scorecard_locked") == sorted({FIN_A, FIN_B, CEO, CPO} | REWARDS)


def test_the_lock_needs_a_closed_year_number_on_every_line(api):
    card = new_card(api)
    year_number(api, card, 0, "103")
    # Customers has only a provisional full-year number: not enough (A-129).
    year_number(api, card, 1, "95", tier="provisional")
    blockers = view(api, card, CFO)["lock_blockers"]
    assert blockers == {"lines_without_closed_year": 1, "lines_without_levels": 0, "waiting": 0}
    refused = lock(api, card)
    assert refused.status_code == 422 and refused.json()["code"] == "lock_not_ready"
    assert [(e["field"], e["code"]) for e in refused.json()["errors"]] == [
        ("lines[1]", "no_closed_year_result")
    ]


def test_the_lock_waits_for_every_check(api):
    card = ready_card(api)
    year_number(api, card, 0, "104", approve=False)
    refused = lock(api, card)
    assert refused.status_code == 422
    assert [e["code"] for e in refused.json()["errors"]] == ["waiting_results"]
    assert view(api, card, CFO)["lock_blockers"]["waiting"] == 1


def test_the_lock_needs_every_lines_levels(api):
    """A-136: no score without levels, so no lock."""
    card = new_card(api, levels=False)
    year_number(api, card, 0, "103")
    year_number(api, card, 1, "95")
    refused = lock(api, card)
    assert refused.status_code == 422
    assert [(e["field"], e["code"]) for e in refused.json()["errors"]] == [
        ("lines[1]", "levels_missing")
    ]


def test_a_scorecard_is_locked_once(api):
    card = ready_card(api)
    assert lock(api, card).status_code == 200
    again = lock(api, card)
    assert again.status_code == 409 and again.json()["code"] == "already_locked"


# ---- what the lock freezes (A-130) --------------------------------------------------------


def test_the_lock_freezes_results(api, session):
    card = ready_card(api)
    lock(api, card)
    finance_view = view(api, card, FIN_A)
    assert "enter" not in finance_view["allowed_actions"]
    assert "upload" not in finance_view["allowed_actions"]
    line = card["lines"][0]["id"]
    body = {
        "period_start": f"{YEAR}-01-01",
        "period_end": f"{YEAR}-12-31",
        "basis": "ytd",
        "value": "1",
        "tier": "closed",
    }
    typed = api.post(f"{BASE}/{card['id']}/lines/{line}/results", json=body, headers=as_(FIN_A))
    assert typed.status_code == 409 and typed.json()["code"] == "scorecard_locked"
    template = api.get(f"{BASE}/{card['id']}/results/template", headers=as_(FIN_A))
    assert template.status_code == 409
    # The feeds skip a locked scorecard.
    assert results.load_feed(AccessMapPolicy(session), YEAR, date(YEAR, 12, 1)) == 0


def test_the_lock_freezes_lines(api):
    card = ready_card(api)
    lock(api, card)
    detail = api.get(f"{BASE}/{card['id']}", headers=as_(CEO)).json()
    assert detail["allowed_actions"] == ["rename"]
    assert all(line["allowed_actions"] == [] for line in detail["lines"])
    line = card["lines"][0]["id"]
    edited = api.patch(
        f"{BASE}/{card['id']}/lines/{line}", json={"weight_percent": "50"}, headers=as_(CEO)
    )
    assert edited.status_code == 409 and edited.json()["code"] == "scorecard_locked"
    added = api.post(
        f"{BASE}/{card['id']}/lines",
        json={"kpi_name": "New", "weight_percent": "10"},
        headers=as_(CEO),
    )
    assert added.status_code == 409
    removed = api.delete(f"{BASE}/{card['id']}/lines/{line}", headers=as_(CEO))
    assert removed.status_code == 409
    # The name does not change the score.
    renamed = api.patch(f"{BASE}/{card['id']}", json={"name": "JazzWorld"}, headers=as_(CEO))
    assert renamed.status_code == 200


# ---- restatement (section 4; A-131) -------------------------------------------------------


def test_finance_restates_and_the_group_cfo_approves(api, session):
    card = ready_card(api)
    lock(api, card)
    assert view(api, card, FIN_A)["lines"][0]["allowed_actions"] == ["restate"]
    assert view(api, card, ALI)["lines"][0]["allowed_actions"] == []

    entered = restate(api, card)
    assert entered.status_code == 201, entered.json()
    row = entered.json()
    assert (row["tier"], row["check_state"], row["restatement_reason"]) == (
        "restated",
        "waiting",
        "Audit adjustment",
    )
    assert told(session, "restatement_waiting") == [CFO]
    # It does not count while it waits.
    assert view(api, card)["score"]["score_percent"] == "98"
    assert approve(api, row, FIN_B).status_code == 403

    approved = approve(api, row, CFO)
    assert approved.status_code == 200, approved.json()
    after = view(api, card)
    revenue = after["lines"][0]
    assert revenue["year_result"]["tier"] == "restated" and revenue["year_result"]["value"] == "101"
    # 60% × 103.33 (101 is a fifteenth of the way from target to stretch) + 40% × 80.
    assert after["score"]["score_percent"] == "94"
    assert after["lock"]["version_no"] == 2
    assert told(session, "scorecard_restated") == sorted({FIN_A, FIN_B, CEO, CPO} | REWARDS)

    versions = api.get(f"{BASE}/{card['id']}/score-versions", headers=as_(ALI)).json()
    assert [(v["version_no"], v["kind"]) for v in versions] == [(2, "restatement"), (1, "lock")]
    newest = versions[0]
    assert newest["reason"] == "Audit adjustment"
    assert (newest["final_percent"], newest["previous_final_percent"]) == ("94", "98")
    first_line = newest["lines"][0]
    assert (first_line["value"], first_line["previous_value"], first_line["changed"]) == (
        "101",
        "103",
        True,
    )
    assert newest["lines"][1]["changed"] is False
    assert versions[1]["previous_final_percent"] is None  # the original is kept


def approve(api, row, person):
    return api.post(f"{BASE}/results/{row['id']}/approve", headers=as_(person))


def test_the_group_cfos_own_restatement_is_approved_by_another_finance_person(api, session):
    card = ready_card(api)
    lock(api, card)
    row = restate(api, card, person=CFO).json()
    assert told(session, "restatement_waiting") == [FIN_A, FIN_B]
    refused = approve(api, row, CFO)
    assert refused.status_code == 403 and refused.json()["code"] == "own_entry"
    assert approve(api, row, FIN_A).status_code == 200


def test_a_rejected_restatement_tells_its_maker_and_never_counts(api, session):
    card = ready_card(api)
    lock(api, card)
    row = restate(api, card).json()
    rejected = api.post(
        f"{BASE}/results/{row['id']}/reject", json={"reason": "Not signed off"}, headers=as_(CFO)
    )
    assert rejected.status_code == 200, rejected.json()
    assert told(session, "restatement_rejected") == [FIN_A]
    assert told(session, "result_rejected") == []
    after = view(api, card)
    assert after["score"]["score_percent"] == "98" and after["lock"]["version_no"] == 1


def test_one_restatement_waits_per_line(api):
    card = ready_card(api)
    lock(api, card)
    restate(api, card)
    again = restate(api, card, value="99")
    assert again.status_code == 409 and again.json()["code"] == "restatement_waiting"
    assert restate(api, card, line_index=1).status_code == 201


def test_only_locked_results_are_restated_and_only_by_finance(api):
    card = ready_card(api)
    early = restate(api, card)
    assert early.status_code == 409 and early.json()["code"] == "scorecard_not_locked"
    lock(api, card)
    for person in (CEO, CPO, ALI):
        refused = restate(api, card, person=person)
        assert refused.status_code in (403, 404), person


def test_a_restatement_needs_a_reason(api):
    card = ready_card(api)
    lock(api, card)
    assert restate(api, card, reason=" ").status_code == 422


# ---- the underpin (F38; A-132 to A-134) ---------------------------------------------------


def underpin(api, card, person=CPO, penalty="20"):
    return api.post(
        f"{BASE}/{card['id']}/underpin",
        json={
            "penalty_percent": penalty,
            "reason": "Internal audit finding",
            "approved_by": "Audit Committee",
            "approval_reference": "AC 2028/03",
        },
        headers=as_(person),
    )


@pytest.mark.parametrize("person", [CEO, CPO, CFO, FIN_A, "P060"])
def test_nobody_records_the_underpin_until_i19_is_answered(api, person):
    card = ready_card(api)
    refused = underpin(api, card, person)
    assert refused.status_code == 403 and refused.json()["code"] == "underpin_not_assigned"
    assert "record_underpin" not in view(api, card, person)["allowed_actions"]


@pytest.fixture
def cpo_records_underpin(monkeypatch):
    """Stands in for I-19's answer; the CPO is only an example role."""
    from app.platform.access import Role

    monkeypatch.setattr("app.platform.access_policy.UNDERPIN_RECORDED_BY", frozenset({Role.CPO}))


def test_the_underpin_and_the_final_score(api, session, cpo_records_underpin):
    card = ready_card(api)
    assert "record_underpin" in view(api, card, CPO)["allowed_actions"]
    recorded = underpin(api, card)
    assert recorded.status_code == 201, recorded.json()
    assert recorded.json()["penalty_percent"] == "20"
    seen = view(api, card)
    assert seen["underpin"]["approved_by"] == "Audit Committee"
    assert seen["underpin"]["approval_reference"] == "AC 2028/03"
    # 98% with a 20% penalty: 78.4% (section 7's rule; A-134).
    assert (seen["score"]["underpin_percent"], seen["score"]["final_percent"]) == ("20", "78.4")
    summary = api.get(f"{BASE}/summary", params={"plan_year": YEAR}, headers=as_(ALI)).json()
    assert summary["jazzworld"]["final_percent"] == "78.4"

    # A later one replaces it; the history keeps both.
    underpin(api, card, penalty="0")
    seen = view(api, card)
    assert seen["score"]["final_percent"] == "98"
    assert [u["penalty_percent"] for u in seen["underpin_history"]] == ["0", "20"]
    audited = session.scalars(
        select(AuditEntry.reason).where(AuditEntry.subject_type == "scorecard_underpin")
    ).all()
    assert audited == ["Internal audit finding", "Internal audit finding"]


def test_an_underpin_after_the_lock_is_a_new_version(api, cpo_records_underpin):
    card = ready_card(api)
    underpin(api, card)  # before the lock: carried into version 1
    lock(api, card)
    versions = api.get(f"{BASE}/{card['id']}/score-versions", headers=as_(ALI)).json()
    assert [(v["underpin_percent"], v["final_percent"]) for v in versions] == [("20", "78.4")]
    underpin(api, card, penalty="10")
    versions = api.get(f"{BASE}/{card['id']}/score-versions", headers=as_(ALI)).json()
    assert [(v["version_no"], v["kind"], v["final_percent"]) for v in versions] == [
        (2, "underpin", "88.2"),
        (1, "lock", "78.4"),
    ]


def test_the_underpin_is_on_jazzworld_only_and_up_to_100(api, cpo_records_underpin):
    unit_card = ready_card(api, person=JC_CXO, type_="SBU", unit="SBU-JAZZCASH")
    refused = underpin(api, unit_card)
    assert refused.status_code == 422 and refused.json()["code"] == "underpin_jazzworld_only"
    card = ready_card(api)
    over = underpin(api, card, penalty="101")
    assert over.status_code == 422 and over.json()["code"] == "underpin_out_of_range"
    assert underpin(api, card, penalty="100").status_code == 201


def test_locked_and_restated_rows_point_at_what_they_replace(api, session):
    card = ready_card(api)
    lock(api, card)
    approve(api, restate(api, card).json(), CFO)
    rows = {r.id: r for r in session.scalars(select(ScorecardActual)).all()}
    restated = next(r for r in rows.values() if r.tier == "restated")
    locked = rows[restated.based_on_id]
    assert locked.tier == "locked" and rows[locked.based_on_id].tier == "closed"
