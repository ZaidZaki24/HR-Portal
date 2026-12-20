"""The merit matrix through the API (plan R3-4A; plain BRD sections 10 and
12; Developer BRD merit_matrix, 6.8, ASR-03 and ASR-04 *; owner's answers
A-241 to A-245): what-if and final builds, the pay gate, the CPO's approval
of one option, and who sees what.

Set up as test_bonus.py does, on the made-up organisation's 2026, with a
made-up benchmark that spreads people across the compa-ratio bands and a
made-up salary-review budget. Of the 25 people with a pay record, 17 are in
the matrix: the five ELT have no grade band, P014 leaves in August, P015 is
paid in USD (no reference, no budget), P023 is rated U. The arithmetic itself
is in test_merit_matrix.py."""

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal

import pytest
import test_bonus as tb
from sqlalchemy import select

from app.pay import release
from app.paydata.models import BenchmarkRate, PayDataUpload
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.models import AuditEntry, Notification
from app.reward import engine, plan_years
from app.reward.models import Calculation
from app.salary_review.models import SalaryReviewBuild, SalaryReviewMatrix

YEAR = tb.YEAR
BASE = f"/api/v1/pay/salary-review/{YEAR}"
CPO, CEO, REWARDS, PC, ALI = tb.CPO, tb.CEO, tb.REWARDS, tb.PC, tb.ALI
FINANCE = tb.ASAD
RATINGS = {"P011": "EE", "P020": "EE", "P032": "EE", "P024": "NI", "P023": "U"}
IN_MATRIX = [
    "P006",
    "P010",
    "P011",
    "P012",
    "P013",
    "P016",
    "P020",
    "P021",
    "P022",
    "P024",
    "P030",
    "P031",
    "P032",
    "P033",
    "P040",
    "P041",
    "P050",
]
# Annual market medians, paisa (made up): L1 96, L2 80 to 85, L3 100 to 104,
# L4 and L5 120. No row for the ELT.
MEDIANS = {
    ("OPS-ASSOCIATE", "L1"): 200_000_000,
    ("OPS-OFFICER", "L2"): 360_000_000,
    ("SPECIALIST", "L3"): 456_000_000,
    ("MANAGER", "L4"): 620_000_000,
    ("SENIOR-MANAGER", "L5"): 1_150_000_000,
}
# Made up to fit the made-up organisation, whose L5s cost as much as its L1s and L2s.
SPLIT = [
    {"grade_band": "L1_L2", "share_percent": "10"},
    {"grade_band": "L3_L4", "share_percent": "50"},
    {"grade_band": "L5", "share_percent": "40"},
]
BUDGET = 1_000_000_000


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return tb.as_(person)


def add_benchmark(session, survey_date, version=1) -> None:
    upload = PayDataUpload(
        kind="benchmark",
        file_name="Made-up benchmark.xlsx",
        sha256=uuid.uuid4().hex * 2,
        row_count=len(MEDIANS),
        version_no=version,
        survey_name="Made-up survey",
        survey_date=survey_date,
        maker_person_ref=REWARDS,
        check_state="approved",
        checker_person_ref=tb.REWARDS_B,
        checked_at=datetime.now(UTC),
    )
    session.add(upload)
    session.flush()
    for (job, grade), median in MEDIANS.items():
        session.add(
            BenchmarkRate(
                upload_id=upload.id,
                job_code=job,
                job_title=job.title(),
                job_grade=grade,
                currency="PKR",
                p25=median * 9 // 10,
                p50=median,
                p75=median * 11 // 10,
            )
        )
    session.flush()


def year_set_up(
    session, *, lock=True, approve=True, budget=BUDGET, effective=True, benchmark=True
) -> None:
    tb.year_set_up(session, codes=RATINGS, lock=lock, approve=False)
    policy = AccessMapPolicy(session)
    rewards = Actor(REWARDS, policy.roles_of(REWARDS))
    py = plan_years.get(session, YEAR)
    in_force = plan_years.rules_in_force(session, YEAR)
    rows = [*in_force["budgets"].content["rows"]]
    rows.append(
        {"entity_ref": "JAZZWORLD", "type": "ASR", "currency": "PKR", "amount_minor": budget}
    )
    changes = {
        "matrix_design": dict(
            in_force["matrix_design"].content, cr_reference="market_median", band_budget_split=SPLIT
        ),
        "budgets": {"rows": rows},
    }
    if effective:
        changes["asr_eligibility"] = dict(
            in_force["asr_eligibility"].content, effective_month=1, effective_day=1
        )
    for kind, content in changes.items():
        plan_years.change_rule(
            policy,
            rewards,
            py,
            kind,
            content,
            "Made up for the tests",
            plan_years.etag(in_force[kind]),
        )
    if approve:
        py.status = "approved"  # the API way is in test_plan_years.py
    if benchmark:
        add_benchmark(session, release.today() - timedelta(days=30))
    session.commit()


def build(api, by=REWARDS, **body):
    return api.post(f"{BASE}/builds", json={"mode": "final", **body}, headers=as_(by))


def built(api, **body) -> dict:
    answer = build(api, **body)
    assert answer.status_code == 201, answer.text
    return answer.json()


def approve(api, matrix_id, by=CPO, reason=None):
    body = {} if reason is None else {"reason": reason}
    return api.post(f"{BASE}/matrices/{matrix_id}/approve", json=body, headers=as_(by))


def option(found: dict, letter: str) -> dict:
    return next(m for m in found["matrices"] if m["option"] == letter)


# ---- building -------------------------------------------------------------------------------


def test_rewards_builds_what_if_options_before_the_gate_opens(api, session):
    year_set_up(session, lock=False, approve=False)
    found = built(api, mode="what_if")
    assert found["mode"] == "what_if" and found["build_no"] == 1
    assert (found["people"], found["in_matrix"]) == (25, 17)
    left_out = {r["reason"]: r["people"] for r in found["left_out"]}
    assert left_out == {
        "no_budget": 1,
        "no_grade_band": 5,
        "no_rating": 1,
        "no_reference": 6,
        "not_active_on_effective_date": 1,
        "rating_not_in_review": 1,
    }
    assert [m["option"] for m in found["matrices"]] == ["A", "B", "C"]
    for matrix in found["matrices"]:
        assert matrix["currency"] == "PKR" and matrix["entity_ref"] == "JAZZWORLD"
        assert matrix["people"] == 17 and matrix["problems"] == []
        assert matrix["within_tolerance"] and matrix["rating_order"] and matrix["cr_order"]
        assert abs(matrix["spend_minor"] - BUDGET) * 1000 <= BUDGET
        assert len(matrix["cells"]) == 3 * 3 * 5  # grade bands x EE, ME, NI x CR bands
        assert sum(c["people"] for c in matrix["cells"]) == 17
        assert not matrix["can_approve"]  # never a what-if build
        # For showing: the engine's percentage to one decimal, half up.
        for cell in matrix["cells"]:
            if cell["percent"] is not None:
                shown = Decimal(cell["percent"]).quantize(Decimal("0.1"), ROUND_HALF_UP)
                assert cell["percent_shown"] == str(shown)
        assert all(len(v.split(".")[1]) == 1 for v in matrix["spread"].values())
    # Never a name: the cells count people.
    text = str(found["matrices"])
    assert not any(ref in text for ref in IN_MATRIX)


def test_every_option_is_a_calculation_that_replays(api, session):
    year_set_up(session, lock=False, approve=False)
    found = built(api, mode="what_if")
    matrix = session.get(SalaryReviewMatrix, uuid.UUID(option(found, "B")["id"]))
    record = session.get(Calculation, matrix.calculation_id)
    assert record.kind == "merit_matrix" and record.mode == "what_if"
    assert record.subject_type == "asr_matrix" and record.subject_id == str(matrix.id)
    assert set(record.rule_versions) == {
        "rating_scale",
        "matrix_design",
        "budgets",
        "asr_eligibility",
    }
    assert engine.replay(session, record).matched is True
    assert not any(ref in str(record.inputs) for ref in IN_MATRIX)


def test_a_final_build_waits_for_the_pay_gate(api, session):
    year_set_up(session, lock=False)
    answer = build(api)
    assert answer.status_code == 409 and answer.json()["code"] == "pay_gate_closed"


def test_a_final_build_uses_the_years_own_budget_and_split(api, session):
    year_set_up(session)
    answer = build(api, budget_percent="5", band_split=SPLIT)
    assert answer.status_code == 422
    assert {e["code"] for e in answer.json()["errors"]} == {"what_if_only"}


def test_a_what_if_budget_is_a_percentage_of_the_pay_in_the_matrix(api, session):
    year_set_up(session, lock=False, approve=False)
    found = built(api, mode="what_if", budget_percent="5")
    matrix = option(found, "A")
    cost = sum(c["cost_minor"] for c in matrix["cells"])
    assert matrix["budget_minor"] == (cost * 5 + 50) // 100
    assert found["budget_percent"] == "5"


def test_rewards_names_the_weights_and_no_increase_cells(api, session):
    year_set_up(session, lock=False, approve=False)
    weights = {"EE": "2", "ME": "1", "NI": "0.5"}
    crs = {"below_70": "1.3", "70_90": "1.2", "90_110": "1", "110_130": "0.9", "above_130": "0.7"}
    zero = [{"grade_band": "L5", "rating": "NI", "cr_band": "above_130"}]
    found = built(
        api,
        mode="what_if",
        options=[{"option": "A", "rating_weights": weights, "cr_weights": crs}],
        zero_cells=zero,
    )
    assert [m["option"] for m in found["matrices"]] == ["A"]
    shown = option(found, "A")
    assert shown["rating_weights"] == weights and shown["cr_weights"] == crs
    cell = next(
        c
        for c in shown["cells"]
        if (c["grade_band"], c["rating"], c["cr_band"]) == ("L5", "NI", "above_130")
    )
    assert cell["zero"] and cell["percent"] == "0"


def test_weights_out_of_order_are_refused_with_the_reason(api, session):
    year_set_up(session, lock=False, approve=False)
    crs = {"below_70": "1.3", "70_90": "1.2", "90_110": "1", "110_130": "0.9", "above_130": "0.7"}
    answer = build(
        api,
        mode="what_if",
        options=[
            {
                "option": "A",
                "rating_weights": {"EE": "0.9", "ME": "1", "NI": "0.4"},
                "cr_weights": crs,
            }
        ],
    )
    assert answer.status_code == 422
    assert answer.json()["errors"][0]["field"] == "options.0"
    assert answer.json()["errors"][0]["code"] == "rating_weights_out_of_order"


def test_no_build_without_the_day_the_increases_start(api, session):
    year_set_up(session, lock=False, approve=False, effective=False)
    answer = build(api, mode="what_if")
    assert answer.status_code == 409 and answer.json()["code"] == "salary_review_rules_missing"
    assert [e["code"] for e in answer.json()["errors"]] == ["effective_date_missing"]


def test_no_build_without_a_market_benchmark_in_force(api, session):
    year_set_up(session, lock=False, approve=False, benchmark=False)
    answer = build(api, mode="what_if")
    assert answer.status_code == 409 and answer.json()["code"] == "no_benchmark"


def test_no_build_on_a_benchmark_older_than_the_year_allows(api, session):
    year_set_up(session, lock=False, approve=False, benchmark=False)
    today = release.today()
    add_benchmark(session, today.replace(year=today.year - 2))
    session.commit()
    answer = build(api, mode="what_if")
    assert answer.status_code == 409 and answer.json()["code"] == "benchmark_too_old"


@pytest.mark.parametrize("person", [CPO, CEO, PC, FINANCE, ALI])
def test_only_rewards_builds(api, session, person):
    year_set_up(session, lock=False, approve=False)
    answer = build(api, by=person, mode="what_if")
    assert answer.status_code == (404 if person == ALI else 403)


# ---- approving ------------------------------------------------------------------------------


def test_the_cpo_approves_one_option_of_the_newest_final_build(api, session):
    year_set_up(session)
    found = built(api)
    assert all(m["can_approve"] is False for m in found["matrices"])  # Rewards built it
    told = session.scalar(
        select(Notification).where(
            Notification.kind == "salary_review_options_ready",
            Notification.recipient_person_ref == CPO,
        )
    )
    assert told and told.link_path == f"/pay?tab=salary-review&year={YEAR}"
    seen = api.get(f"{BASE}/builds/{found['id']}", headers=as_(CPO)).json()
    assert all(m["can_approve"] for m in seen["matrices"])
    answer = approve(api, option(found, "B")["id"], reason="Wider spread for EE")
    assert answer.status_code == 201, answer.text
    assert answer.json()["option"] == "B" and answer.json()["build_no"] == 1
    assert session.scalar(
        select(Notification).where(
            Notification.kind == "salary_review_matrix_approved",
            Notification.recipient_person_ref == REWARDS,
        )
    )
    entry = session.scalar(
        select(AuditEntry).where(
            AuditEntry.subject_type == "asr_matrix", AuditEntry.action == "approve"
        )
    )
    assert entry.reason == "Wider spread for EE" and entry.detail["option"] == "B"
    assert session.scalar(select(AuditEntry).where(AuditEntry.subject_type == "asr_build"))
    # A later approval of another option is the one in force.
    assert approve(api, option(found, "C")["id"]).status_code == 201
    year = api.get(BASE, headers=as_(REWARDS)).json()
    assert [(a["option"], a["entity_ref"], a["currency"]) for a in year["approved"]] == [
        ("C", "JAZZWORLD", "PKR")
    ]
    shown = api.get(f"{BASE}/builds/{found['id']}", headers=as_(REWARDS)).json()
    assert [m["option"] for m in shown["matrices"] if m["in_force"]] == ["C"]


@pytest.mark.parametrize("person", [REWARDS, CEO, PC, FINANCE, ALI])
def test_only_the_cpo_approves(api, session, person):
    year_set_up(session)
    found = built(api)
    answer = approve(api, option(found, "A")["id"], by=person)
    assert answer.status_code == (404 if person == ALI else 403)


def test_a_what_if_build_is_never_approved(api, session):
    year_set_up(session)
    found = built(api, mode="what_if")
    answer = approve(api, option(found, "A")["id"])
    assert answer.status_code == 409 and answer.json()["code"] == "what_if_not_approved"


def test_only_the_newest_final_build_is_approved(api, session):
    year_set_up(session)
    first = built(api)
    built(api)
    answer = approve(api, option(first, "A")["id"])
    assert answer.status_code == 409 and answer.json()["code"] == "build_superseded"


def test_a_build_is_out_of_date_once_the_year_is_reopened(api, session):
    year_set_up(session)
    found = built(api)
    policy = AccessMapPolicy(session)
    plan_years.reopen(
        policy, Actor(REWARDS, policy.roles_of(REWARDS)), plan_years.get(session, YEAR), "Change"
    )
    session.commit()
    answer = approve(api, option(found, "A")["id"])
    assert answer.status_code == 409 and answer.json()["code"] == "build_out_of_date"


def test_an_option_that_cannot_spend_its_budget_is_not_approved(api, session):
    # The L2 minimums alone cost more than a tenth of 10,000,000 paisa.
    year_set_up(session, budget=10_000_000)
    found = built(api)
    matrix = option(found, "A")
    assert "minimums_exceed_budget" in matrix["problems"] and not matrix["within_tolerance"]
    answer = approve(api, matrix["id"])
    assert answer.status_code == 409 and answer.json()["code"] == "matrix_off_budget"


# ---- who sees what --------------------------------------------------------------------------


@pytest.mark.parametrize("person", [REWARDS, CPO, CEO, PC])
def test_rewards_the_cpo_the_ceo_and_the_committee_read_every_build(api, session, person):
    year_set_up(session)
    found = built(api)
    year = api.get(BASE, headers=as_(person)).json()
    assert year["full"] and [b["build_no"] for b in year["builds"]] == [1]
    assert year["rules_ready"] and [o["option"] for o in year["default_options"]] == list("ABC")
    assert {c["name"]: c["passed"] for c in year["gate"]} == {
        "plan_year": True,
        "scorecards": True,
        "ratings": True,
    }
    detail = api.get(f"{BASE}/builds/{found['id']}", headers=as_(person))
    assert detail.status_code == 200 and len(detail.json()["matrices"]) == 3


def test_finance_reads_the_approved_totals_only(api, session):
    year_set_up(session)
    found = built(api)
    approve(api, option(found, "A")["id"], reason="Closest to last year")
    year = api.get(BASE, headers=as_(FINANCE)).json()
    assert not year["full"] and year["builds"] == [] and year["default_options"] == []
    assert year["can_build"] is False and year["can_approve"] is False
    [shown] = year["approved"]
    assert shown["option"] == "A" and shown["budget_minor"] == BUDGET
    assert shown["reason"] is None
    assert api.get(f"{BASE}/builds/{found['id']}", headers=as_(FINANCE)).status_code == 404


def test_anyone_else_sees_nothing(api, session):
    year_set_up(session)
    found = built(api)
    assert api.get(BASE, headers=as_(ALI)).status_code == 404
    assert api.get(f"{BASE}/builds/{found['id']}", headers=as_(ALI)).status_code == 404
    assert api.get(f"{BASE}/builds/{found['id']}", headers=as_(tb.HRBP_JC)).status_code == 404


def test_try_bonus_splits_the_made_up_budget_like_the_made_up_pay(api, session):
    """A-261: the made-up trial year's split follows each band's share of the
    made-up pay, so the made-up increases stay near the budget's 10%."""
    from app.platform.stand_in import bonus_try

    bonus_try.load(session, 2093)
    add_benchmark(session, date.today() - timedelta(days=30))
    session.commit()
    design = plan_years.rules_in_force(session, 2093)["matrix_design"].content
    shares = [Decimal(s["share_percent"]) for s in design["band_budget_split"]]
    assert sum(shares) == 100 and shares != [Decimal(43), Decimal(50), Decimal(7)]
    answer = api.post(
        "/api/v1/pay/salary-review/2093/builds", json={"mode": "final"}, headers=as_(REWARDS)
    )
    assert answer.status_code == 201, answer.text
    for matrix in answer.json()["matrices"]:
        assert matrix["within_tolerance"], matrix["problems"]
        assert Decimal(matrix["spread"]["max"]) < 40, matrix["spread"]


def test_the_browser_tests_years_are_cleared_with_their_salary_review(api, session):
    from app.platform.stand_in import bonus_try
    from app.platform.stand_in.load import clear_plan_years

    bonus_try.load(session, 2093)
    add_benchmark(session, date.today() - timedelta(days=30))
    session.commit()
    answer = api.post(
        "/api/v1/pay/salary-review/2093/builds", json={"mode": "final"}, headers=as_(REWARDS)
    )
    assert answer.status_code == 201, answer.text
    removed = clear_plan_years(session, 2030)
    assert removed["salary_review_builds"] == 1 and removed["plan_years"] == 1
    assert session.scalars(select(SalaryReviewBuild)).all() == []
