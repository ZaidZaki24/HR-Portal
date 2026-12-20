"""Plan years through the API (plan R3-1A; F53; R-03, A-155 to A-160, A-163):
Rewards starts a year and changes its rules, each change a new version with a
reason; Rewards records the three approvals; the CPO approves once nothing
is missing; an approved year is frozen until Rewards reopens it; the
scorecards of a year are scored with its slider; every locked score is a
calculation that replays.

People from the made-up organisation: P032 and P033 Rewards; P002 the CPO;
P001 the Group CEO; P060 the People Committee; P040 and P041 Finance; P003
the Group CFO; P012 a JazzCash employee."""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.platform.models import AuditEntry, Notification, WorkflowTransition
from app.platform.stand_in import plan_year_rules
from app.reward import engine
from app.reward.models import Calculation

REWARDS, REWARDS_2, CPO, CEO, PC, FIN, CFO, ALI = (
    "P032",
    "P033",
    "P002",
    "P001",
    "P060",
    "P040",
    "P003",
    "P012",
)
YEAR = 2097
BASE = "/api/v1/reward/plan-years"
APPROVALS = {
    "bonus_framework": "people_committee",
    "scorecards": "cfo",
    "salary_review_budget": "cpo",
}


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str, **extra: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4()), **extra}


def rule(detail: dict, kind: str) -> dict:
    return next(r for r in detail["rules"] if r["kind"] == kind)


def change(api, kind: str, content: dict, person=REWARDS, year=YEAR, reason="Rewards' change"):
    current = rule(api.get(f"{BASE}/{year}", headers=as_(REWARDS)).json(), kind)
    return api.post(
        f"{BASE}/{year}/rules/{kind}",
        json={"content": content, "reason": reason},
        headers=as_(person, **{"If-Match": current["etag"]}),
    )


@pytest.fixture
def draft(session, api):
    """YEAR in draft with the BRD's 2025 rules (A-159)."""
    plan_year_rules.load(session, YEAR)
    session.commit()  # the test's savepoint: a refused request rolls back to here
    return YEAR


def complete(api, year=YEAR):
    """Fill in what the BRD does not give, then record the three approvals."""
    design = dict(plan_year_rules.RULES_2025["matrix_design"], cr_reference="market_median")
    assert change(api, "matrix_design", design, year=year).status_code == 201
    budgets = plan_year_rules.RULES_2025["budgets"]["rows"] + [
        {"entity_ref": "JAZZWORLD", "type": "ASR", "currency": "PKR", "amount_minor": 100_000_000}
    ]
    assert change(api, "budgets", {"rows": budgets}, year=year).status_code == 201
    # Plan R3-4A (A-243): the day the increases start has no default (IN-05).
    starts = dict(plan_year_rules.RULES_2025["asr_eligibility"], effective_month=1, effective_day=1)
    assert change(api, "asr_eligibility", starts, year=year).status_code == 201
    for item, body in APPROVALS.items():
        answer = api.post(
            f"{BASE}/{year}/approvals",
            json={
                "item": item,
                "body": body,
                "reference": f"{item} ref",
                "approved_on": "2026-01-15",
            },
            headers=as_(REWARDS),
        )
        assert answer.status_code == 201, answer.json()


# ---- starting a year ---------------------------------------------------------------------


def test_rewards_starts_a_plan_year_in_draft(session, api):
    answer = api.post(BASE, json={"plan_year": YEAR}, headers=as_(REWARDS))
    assert answer.status_code == 201
    body = answer.json()
    assert body["status"] == "draft" and body["approval_round"] == 1
    assert {r["kind"] for r in body["rules"]} == {
        "rating_scale",
        "sti_tiers",
        "sti_mix",
        "payout_curve",
        "matrix_design",
        "budgets",
        "rounding",
        "manifesto_criteria",
        "sti_eligibility",
        "asr_eligibility",
        "calibration_flags",
        "increment_flags",
    }
    assert all(r["version_no"] is None for r in body["rules"])
    # A-263: every kind is needed for the year's approval but the increment flags.
    needed = {r["kind"]: r["needed_for_approval"] for r in body["rules"]}
    assert [k for k, v in needed.items() if not v] == ["increment_flags"]
    assert all(r["missing"] for r in body["rules"] if r["needed_for_approval"])
    assert [r["missing"] for r in body["rules"] if r["kind"] == "increment_flags"] == [[]]
    assert body["gate"]["ready"] is False
    moves = session.scalars(
        select(WorkflowTransition.to_state).where(WorkflowTransition.subject_type == "plan_year")
    ).all()
    assert "draft" in moves
    again = api.post(BASE, json={"plan_year": YEAR}, headers=as_(REWARDS))
    assert again.status_code == 409 and again.json()["code"] == "plan_year_exists"


@pytest.mark.parametrize("person", [CPO, CEO, PC, FIN, ALI])
def test_only_rewards_starts_a_plan_year(api, person):
    answer = api.post(BASE, json={"plan_year": YEAR}, headers=as_(person))
    assert answer.status_code == (404 if person == ALI else 403)


def test_a_year_can_start_from_another_years_rules_but_not_its_approvals(api, draft):
    complete(api)
    answer = api.post(BASE, json={"plan_year": YEAR + 1, "copy_from": YEAR}, headers=as_(REWARDS))
    assert answer.status_code == 201
    body = answer.json()
    assert all(r["version_no"] == 1 for r in body["rules"])
    assert rule(body, "matrix_design")["content"]["cr_reference"] == "market_median"
    assert rule(body, "sti_tiers")["reason"].startswith(f"Copied from plan year {YEAR}")
    assert {a["state"] for a in body["approvals"]} == {"missing"}


# ---- rules -------------------------------------------------------------------------------


def test_a_rule_change_is_a_new_version_with_a_reason(session, api, draft):
    tiers = {
        "rows": [
            {"tier_code": "L5", "target_percent": "45"},
            {"tier_code": "L4", "target_percent": "40"},
        ]
    }
    answer = change(api, "sti_tiers", tiers, reason="2023 targets, for comparison")
    assert answer.status_code == 201
    body = answer.json()
    assert body["version_no"] == 2 and body["reason"] == "2023 targets, for comparison"
    assert body["target_salaries"] == ["5.4", "4.8"]  # section 9: 45% is 5.4 salaries
    assert answer.headers["ETag"] == body["etag"]
    history = api.get(f"{BASE}/{YEAR}/rules/sti_tiers/versions", headers=as_(CPO)).json()
    assert [v["version_no"] for v in history] == [2, 1]
    assert session.scalar(
        select(AuditEntry).where(
            AuditEntry.subject_type == "plan_rule_version", AuditEntry.action == "change"
        )
    )


def test_a_stale_rule_change_is_refused(api, draft):
    detail = api.get(f"{BASE}/{YEAR}", headers=as_(REWARDS)).json()
    old = rule(detail, "rounding")["etag"]
    content = plan_year_rules.RULES_2025["rounding"]
    assert change(api, "rounding", content).status_code == 201
    stale = api.post(
        f"{BASE}/{YEAR}/rules/rounding",
        json={"content": content, "reason": "again"},
        headers=as_(REWARDS, **{"If-Match": old}),
    )
    assert stale.status_code == 412 and stale.json()["code"] == "stale_version"
    missing = api.post(
        f"{BASE}/{YEAR}/rules/rounding",
        json={"content": content, "reason": "again"},
        headers=as_(REWARDS),
    )
    assert missing.status_code == 428


def test_a_rule_that_does_not_fit_says_where(api, draft):
    mix = {
        "rows": [
            {
                "tier_code": "L5",
                "unit_kind": "any",
                "components": [
                    {"component": "JW", "weight_percent": "60"},
                    {"component": "INDIVIDUAL", "weight_percent": "30"},
                ],
            }
        ]
    }
    answer = change(api, "sti_mix", mix)
    assert answer.status_code == 422
    body = answer.json()
    assert body["code"] == "rule_invalid"
    assert body["errors"][0]["field"] == "content.rows.0"
    assert "100%" in body["errors"][0]["message"]


def test_a_new_slider_is_a_new_curve_version_and_scores_that_years_scorecards(session, api, draft):
    curve = {"below_threshold": "0", "at_threshold": "50", "at_target": "100", "at_stretch": "200"}
    answer = change(api, "payout_curve", curve)
    assert answer.status_code == 201
    version = answer.json()["content"]["curve_version"]
    assert version > 1
    # The same credits again find the same version.
    again = change(api, "payout_curve", curve | {"curve_version": 1})
    assert again.json()["content"]["curve_version"] == version
    from app.reward import plan_years

    assert plan_years.curve_version_for(session, YEAR) == version
    assert plan_years.curve_version_for(session, YEAR + 2) is None


def test_finance_reads_the_budgets_only(api, draft):
    finance = api.get(f"{BASE}/{YEAR}", headers=as_(FIN)).json()
    assert [r["kind"] for r in finance["rules"]] == ["budgets"]
    assert finance["approvals"] is None and finance["blockers"] is None
    assert finance["allowed_actions"] == []
    assert api.get(f"{BASE}/{YEAR}/rules/sti_tiers/versions", headers=as_(FIN)).status_code == 404
    for person in (CPO, CEO, PC):
        assert len(api.get(f"{BASE}/{YEAR}", headers=as_(person)).json()["rules"]) == 12
    assert api.get(f"{BASE}/{YEAR}", headers=as_(ALI)).status_code == 404
    assert api.get(BASE, headers=as_(ALI)).status_code == 404


def test_only_rewards_changes_a_rule(api, draft):
    for person in (CPO, CEO, PC, FIN):
        answer = change(api, "rounding", plan_year_rules.RULES_2025["rounding"], person=person)
        assert answer.status_code in (403, 404)


# ---- approvals and approving -------------------------------------------------------------


def test_the_cpo_cannot_approve_until_nothing_is_missing(api, draft):
    answer = api.post(f"{BASE}/{YEAR}/approve", headers=as_(CPO))
    assert answer.status_code == 422 and answer.json()["code"] == "plan_year_not_ready"
    codes = {e["code"] for e in answer.json()["errors"]}
    assert {
        "cr_reference_missing",
        "asr_budget_missing",
        "effective_date_missing",
        "approval_missing",
    } <= codes


def test_an_approval_goes_out_of_date_when_what_it_covers_changes(session, api, draft):
    complete(api)
    detail = api.get(f"{BASE}/{YEAR}", headers=as_(REWARDS)).json()
    assert {a["state"] for a in detail["approvals"]} == {"recorded"}
    assert detail["blockers"] == []
    # The CPO is told once the third approval is in.
    assert session.scalar(
        select(Notification).where(
            Notification.kind == "plan_year_awaiting_approval",
            Notification.recipient_person_ref == CPO,
        )
    )
    tiers = plan_year_rules.RULES_2025["sti_tiers"]
    assert change(api, "sti_tiers", tiers, reason="Same, again").status_code == 201
    detail = api.get(f"{BASE}/{YEAR}", headers=as_(REWARDS)).json()
    states = {a["item"]: (a["state"], a["out_of_date"]) for a in detail["approvals"]}
    assert states["bonus_framework"] == ("out_of_date", ["sti_tiers"])
    assert states["scorecards"][0] == states["salary_review_budget"][0] == "recorded"
    refused = api.post(f"{BASE}/{YEAR}/approve", headers=as_(CPO))
    assert refused.status_code == 422
    assert [e["code"] for e in refused.json()["errors"]] == ["approval_out_of_date"]


def test_a_year_is_approved_without_increment_flags(session, api, monkeypatch):
    # A-263: the Increment Agent's flags guide the review, not pay; without
    # them the agent shows none, and nothing else waits for them.
    rules_2025 = {k: v for k, v in plan_year_rules.RULES_2025.items() if k != "increment_flags"}
    monkeypatch.setattr(plan_year_rules, "RULES_2025", rules_2025)
    plan_year_rules.load(session, YEAR)
    session.commit()
    complete(api)
    detail = api.get(f"{BASE}/{YEAR}", headers=as_(REWARDS)).json()
    assert rule(detail, "increment_flags")["version_no"] is None
    assert detail["blockers"] == []
    assert api.post(f"{BASE}/{YEAR}/approve", headers=as_(CPO)).status_code == 200


@pytest.mark.parametrize("person", [REWARDS, CEO, PC, FIN])
def test_only_the_cpo_approves_a_year(api, draft, person):
    complete(api)
    assert api.post(f"{BASE}/{YEAR}/approve", headers=as_(person)).status_code == 403


def test_an_approved_year_is_frozen_until_rewards_reopens_it(session, api, draft):
    complete(api)
    answer = api.post(f"{BASE}/{YEAR}/approve", headers=as_(CPO))
    assert answer.status_code == 200, answer.json()
    body = answer.json()
    assert body["status"] == "approved" and body["approved_by"]["person_ref"] == CPO
    assert all(r["allowed_actions"] == [] for r in body["rules"])
    assert api.get(f"{BASE}/{YEAR}", headers=as_(REWARDS)).json()["allowed_actions"] == ["reopen"]
    frozen = change(api, "rounding", plan_year_rules.RULES_2025["rounding"])
    assert frozen.status_code == 409 and frozen.json()["code"] == "plan_year_approved"
    late = api.post(
        f"{BASE}/{YEAR}/approvals",
        json={"item": "scorecards", "body": "cfo", "reference": "x", "approved_on": "2026-02-01"},
        headers=as_(REWARDS),
    )
    assert late.status_code == 409
    assert session.scalar(
        select(Notification).where(
            Notification.kind == "plan_year_approved", Notification.recipient_person_ref == REWARDS
        )
    )

    no_reason = api.post(f"{BASE}/{YEAR}/reopen", json={"reason": " "}, headers=as_(REWARDS))
    assert no_reason.status_code == 422
    assert (
        api.post(f"{BASE}/{YEAR}/reopen", json={"reason": "x"}, headers=as_(CPO)).status_code == 403
    )
    reopened = api.post(
        f"{BASE}/{YEAR}/reopen", json={"reason": "The ASR budget moved."}, headers=as_(REWARDS_2)
    )
    assert reopened.status_code == 200
    body = reopened.json()
    assert body["status"] == "draft" and body["approval_round"] == 2
    assert {a["state"] for a in body["approvals"]} == {"missing"}  # needed again (A-156)
    assert session.scalar(
        select(Notification).where(
            Notification.kind == "plan_year_reopened", Notification.recipient_person_ref == CPO
        )
    )


def test_the_list_shows_each_year(api, draft):
    listed = api.get(BASE, headers=as_(PC)).json()
    row = next(i for i in listed["items"] if i["plan_year"] == YEAR)
    assert row["status"] == "draft" and row["approvals_done"] == 0 and row["approvals_needed"] == 3
    assert listed["allowed_actions"] == []
    assert api.get(BASE, headers=as_(REWARDS)).json()["allowed_actions"] == ["create"]
    gate = api.get(f"{BASE}/{YEAR}/gate", headers=as_(FIN)).json()
    assert [c["name"] for c in gate["checks"]] == ["plan_year", "scorecards", "ratings"]


# ---- the calculation checks --------------------------------------------------------------


def test_the_checks_are_for_rewards_and_the_cpo(session, api):
    record = engine.run(
        session,
        "scorecard_score",
        {"lines": [], "underpin_penalty": None},
        rule_versions={"payout_curve": 1},
        plan_year=None,
        mode="check",
    )
    for person in (REWARDS, CPO):
        assert api.get("/api/v1/reward/calculation-checks", headers=as_(person)).status_code == 200
        one = api.get(f"/api/v1/reward/calculations/{record.id}", headers=as_(person)).json()
        assert one["output_hash"] == record.output_hash
    for person in (CEO, PC, FIN, ALI):
        assert api.get("/api/v1/reward/calculation-checks", headers=as_(person)).status_code == 404
        assert (
            api.get(f"/api/v1/reward/calculations/{record.id}", headers=as_(person)).status_code
            == 404
        )


# ---- locked scores are calculations (A-163) ----------------------------------------------


def test_a_locked_score_is_a_calculation_that_replays(session, api):
    from test_scorecard_lock import lock, ready_card

    card = ready_card(api)
    locked = lock(api, card)
    assert locked.status_code == 200, locked.json()
    versions = api.get(f"/api/v1/scorecards/{card['id']}/score-versions", headers=as_(CFO)).json()
    record = session.scalar(
        select(Calculation)
        .where(Calculation.subject_type == "scorecard_score_version")
        .order_by(Calculation.created_at.desc())
        .limit(1)
    )
    assert record is not None and record.kind == "scorecard_score"
    assert Decimal(record.output["final_score"]).quantize(Decimal("0.01")) == Decimal(
        versions[0]["final_percent"]
    )
    assert record.rule_versions == {"payout_curve": 1}
    assert engine.replay(session, record).matched is True
