"""Reference files for pay (plan R3-1C; A-165 to A-173): the market benchmark
and the sales-commission population, each loaded from a checked Excel file by
Rewards and approved by a second Rewards person before it is in force."""

import io
import uuid
from datetime import date, timedelta
from urllib.parse import quote

import pytest
from openpyxl import load_workbook
from sqlalchemy import select

from app.paydata import service, templates
from app.paydata.models import BenchmarkRate, CommissionMember, PayDataUpload
from app.platform import xlsx
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.models import AuditEntry, Notification
from app.platform.stand_in import plan_year_rules
from app.platform.stand_in.people import load_org
from app.reward import plan_years

BASE = "/api/v1/pay-data"
REWARDS_A, REWARDS_B = "P032", "P033"  # Head of Rewards, Rewards Analyst
CEO, CPO, CFO, FINANCE, HRBP, ALI = "P001", "P002", "P003", "P040", "P030", "P024"
NAMES = {p.ref: p.display_name for p in load_org().people}
YEAR = 2031
RULE_YEAR = 2093  # a plan year with rules, for the age limit (A-333)


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str, key: str | None = None) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": key or str(uuid.uuid4())}


def workbook(sheet_name: str, columns, rows) -> bytes:
    book, sheet = xlsx.new_sheet(sheet_name, columns, [10] * len(columns))
    for row in rows:
        sheet.append(list(row))
    return xlsx.save(book)


def benchmark_file(rows=None, stamp: str = "") -> bytes:
    rows = rows or [
        [
            "ENG-1",
            f"Engineer {stamp}",
            "L3",
            "PKR",
            2_400_000,
            3_000_000,
            3_600_000,
            None,
            None,
            None,
        ],
        [
            "ENG-1",
            "Engineer",
            "L4",
            "PKR",
            3_600_000,
            4_500_000,
            5_400_000,
            3_500_000,
            4_400_000,
            5_300_000.5,
        ],
    ]
    return workbook(templates.BENCHMARK_SHEET, templates.BENCHMARK_COLUMNS, rows)


def commission_file(people=("P022", "P023"), stamp: str = "") -> bytes:
    rows = [[ref, NAMES[ref], f"Retail sales plan {stamp}".strip()] for ref in people]
    return workbook(templates.COMMISSION_SHEET, templates.COMMISSION_COLUMNS, rows)


def upload_benchmark(
    api, person, data, *, survey="Mercer TRS 2026", day="2026-05-01", name="Benchmark.xlsx"
):
    return api.post(
        f"{BASE}/benchmarks/upload",
        content=data,
        headers={
            **as_(person),
            "Content-Type": xlsx.MEDIA_TYPE,
            "X-File-Name": quote(name),
            "X-Survey-Name": quote(survey),
            "X-Survey-Date": quote(day),
        },
    )


def upload_commission(api, person, data, *, year=YEAR, quarter=1, name="Commission.xlsx"):
    return api.post(
        f"{BASE}/commission/upload",
        params={"plan_year": year, "quarter": quarter},
        content=data,
        headers={**as_(person), "Content-Type": xlsx.MEDIA_TYPE, "X-File-Name": quote(name)},
    )


def approve(api, person, upload_id):
    return api.post(f"{BASE}/uploads/{upload_id}/approve", headers=as_(person))


def reject(api, person, upload_id, reason="Wrong survey"):
    return api.post(
        f"{BASE}/uploads/{upload_id}/reject", json={"reason": reason}, headers=as_(person)
    )


# ---- the benchmark ----------------------------------------------------------------------


def test_rewards_loads_a_benchmark_version_that_waits_for_a_second_rewards_person(api, session):
    response = upload_benchmark(api, REWARDS_A, benchmark_file())
    assert response.status_code == 201, response.text
    loaded = response.json()
    assert loaded["kind"] == "benchmark"
    assert loaded["check_state"] == "waiting"
    assert loaded["in_force"] is False
    assert loaded["row_count"] == 2
    assert loaded["survey_name"] == "Mercer TRS 2026"
    assert loaded["survey_date"] == "2026-05-01"
    assert loaded["maker"]["person_ref"] == REWARDS_A
    # The maker never checks their own file; the other Rewards person may.
    assert loaded["allowed_actions"] == []
    seen_by_b = api.get(f"{BASE}/benchmarks", headers=as_(REWARDS_B)).json()
    assert seen_by_b["versions"][0]["allowed_actions"] == ["approve", "reject"]

    # Amounts are stored as minor units of annual base salary.
    rates = session.scalars(
        select(BenchmarkRate).where(BenchmarkRate.upload_id == uuid.UUID(loaded["id"]))
    ).all()
    assert sorted((r.job_grade, r.p50, r.range_max) for r in rates) == [
        ("L3", 300_000_000, None),
        ("L4", 450_000_000, 530_000_050),
    ]
    # The other Rewards person is told; the maker is not.
    told = session.scalars(
        select(Notification.recipient_person_ref).where(
            Notification.kind == "pay_data_waiting",
            Notification.subject_id == loaded["id"],
        )
    ).all()
    assert told == [REWARDS_B]


def test_the_maker_never_checks_their_own_file(api):
    loaded = upload_benchmark(api, REWARDS_A, benchmark_file()).json()
    response = approve(api, REWARDS_A, loaded["id"])
    assert response.status_code == 403
    assert response.json()["code"] == "own_upload"


@pytest.mark.parametrize("person", [CEO, CPO, FINANCE, ALI])
def test_only_rewards_loads_and_checks(api, person):
    assert upload_benchmark(api, person, benchmark_file()).status_code == 403
    loaded = upload_benchmark(api, REWARDS_A, benchmark_file()).json()
    assert approve(api, person, loaded["id"]).status_code in (403, 404)


def test_an_approved_version_is_in_force_until_a_newer_one_is(api, session):
    first = upload_benchmark(api, REWARDS_A, benchmark_file(stamp="one")).json()
    assert approve(api, REWARDS_B, first["id"]).json()["in_force"] is True
    second = upload_benchmark(api, REWARDS_B, benchmark_file(stamp="two")).json()
    assert second["version_no"] == first["version_no"] + 1
    # Waiting, it changes nothing.
    assert service.benchmark_in_force(session).id == uuid.UUID(first["id"])
    assert approve(api, REWARDS_A, second["id"]).json()["in_force"] is True
    listed = api.get(f"{BASE}/benchmarks", headers=as_(CPO)).json()
    by_id = {v["id"]: v for v in listed["versions"]}
    assert by_id[first["id"]]["in_force"] is False
    assert by_id[second["id"]]["in_force"] is True
    assert listed["max_age_months"] == 18
    assert listed["can_load"] is False  # the CPO reads, Rewards loads


def test_a_rejected_file_never_counts_and_its_maker_is_told(api, session):
    loaded = upload_benchmark(api, REWARDS_A, benchmark_file()).json()
    blank = reject(api, REWARDS_B, loaded["id"], reason="  ")
    assert blank.status_code == 422
    done = reject(api, REWARDS_B, loaded["id"], reason="Old survey")
    assert done.status_code == 200
    assert done.json()["check_state"] == "rejected"
    assert done.json()["check_reason"] == "Old survey"
    assert service.benchmark_in_force(session) is None or service.benchmark_in_force(
        session
    ).id != uuid.UUID(loaded["id"])
    notice = session.scalar(
        select(Notification).where(
            Notification.kind == "pay_data_rejected", Notification.subject_id == loaded["id"]
        )
    )
    assert notice.recipient_person_ref == REWARDS_A
    assert "Old survey" in notice.body
    # Checked once only.
    assert approve(api, REWARDS_B, loaded["id"]).json()["code"] == "already_checked"


def test_every_load_and_check_is_audited(api, session):
    data = benchmark_file()
    loaded = upload_benchmark(api, REWARDS_A, data).json()
    approve(api, REWARDS_B, loaded["id"])
    entries = session.scalars(
        select(AuditEntry)
        .where(AuditEntry.subject_type == "pay_data_upload", AuditEntry.subject_id == loaded["id"])
        .order_by(AuditEntry.id)
    ).all()
    assert [(e.action, e.actor_person_ref) for e in entries] == [
        ("create", REWARDS_A),
        ("approve", REWARDS_B),
    ]
    assert entries[0].detail["sha256"] == xlsx.sha256(data)


def test_the_same_file_twice_is_refused(api):
    data = benchmark_file(stamp="twice")
    assert upload_benchmark(api, REWARDS_A, data).status_code == 201
    again = upload_benchmark(api, REWARDS_B, data)
    assert again.status_code == 409
    assert again.json()["code"] == "already_loaded"


@pytest.mark.parametrize(
    ("survey", "day", "field", "code"),
    [
        ("", "2026-05-01", "survey_name", "missing"),
        ("Mercer", "1 May", "survey_date", "invalid_date"),
        ("Mercer", (date.today() + timedelta(days=2)).isoformat(), "survey_date", "future_date"),
    ],
)
def test_the_survey_is_named_and_dated(api, survey, day, field, code):
    response = upload_benchmark(api, REWARDS_A, benchmark_file(), survey=survey, day=day)
    assert response.status_code == 422
    assert [(e["field"], e["code"]) for e in response.json()["errors"]] == [(field, code)]


def test_a_version_older_than_18_months_is_labelled(api):
    old = upload_benchmark(api, REWARDS_A, benchmark_file(stamp="old"), day="2020-01-15").json()
    assert old["older_than_limit"] is True
    assert old["age_months"] > 18
    listed = api.get(f"{BASE}/benchmarks", headers=as_(REWARDS_A)).json()
    # No plan year sets matrix_design: section 15's 18 months.
    assert (listed["max_age_months"], listed["max_age_plan_year"]) == (18, None)


def test_the_limit_is_the_newest_years_rule(api, session):
    # A-333: the newest plan year whose matrix_design is set gives the limit.
    plan_year_rules.load(session, RULE_YEAR)
    policy = AccessMapPolicy(session)
    actor = Actor(plan_year_rules.REWARDS_HEAD, policy.roles_of(plan_year_rules.REWARDS_HEAD))
    current = plan_years.rules_in_force(session, RULE_YEAR)["matrix_design"]
    plan_years.change_rule(
        policy,
        actor,
        plan_years.get(session, RULE_YEAR),
        "matrix_design",
        {**current.content, "benchmark_max_age_months": 12},
        "A shorter limit, for the test.",
        plan_years.etag(current),
    )
    assert service.age_limit(session) == service.AgeLimit(12, RULE_YEAR)
    survey = (date.today() - timedelta(days=430)).isoformat()  # about 14 months
    loaded = upload_benchmark(api, REWARDS_A, benchmark_file(stamp="14m"), day=survey).json()
    assert loaded["older_than_limit"] is True and loaded["age_months"] < 18
    listed = api.get(f"{BASE}/benchmarks", headers=as_(REWARDS_A)).json()
    assert (listed["max_age_months"], listed["max_age_plan_year"]) == (12, RULE_YEAR)


def test_the_months_are_counted_as_section_15_says():
    survey = date(2025, 1, 15)
    assert service.age_in_months(survey, date(2026, 7, 15)) == 18
    assert service.too_old(survey, date(2026, 7, 15)) is False  # exactly 18 months
    assert service.too_old(survey, date(2026, 7, 16)) is True
    assert service.too_old(survey, date(2026, 7, 14)) is False
    assert service.too_old(date(2025, 1, 31), date(2026, 8, 1)) is True


def test_a_version_shows_its_rows(api):
    loaded = upload_benchmark(api, REWARDS_A, benchmark_file()).json()
    detail = api.get(f"{BASE}/benchmarks/{loaded['id']}", headers=as_(CEO)).json()
    assert [(r["job_code"], r["grade"], r["p25"]) for r in detail["rates"]] == [
        ("ENG-1", "L3", 240_000_000),
        ("ENG-1", "L4", 360_000_000),
    ]
    assert detail["rates"][1]["range_mid"] == 440_000_000


@pytest.mark.parametrize("person", [CFO, FINANCE, HRBP, ALI, "P004", "P060"])
def test_only_rewards_the_ceo_and_the_cpo_read_pay_data(api, person):
    loaded = upload_benchmark(api, REWARDS_A, benchmark_file()).json()
    assert api.get(f"{BASE}/benchmarks", headers=as_(person)).status_code == 403
    assert api.get(f"{BASE}/benchmarks/{loaded['id']}", headers=as_(person)).status_code == 403
    assert api.get(f"{BASE}/commission", headers=as_(person)).status_code == 403


def test_the_blank_benchmark_template(api):
    response = api.get(f"{BASE}/benchmarks/template", headers=as_(REWARDS_B))
    assert response.status_code == 200
    sheet = load_workbook(io.BytesIO(response.content))[templates.BENCHMARK_SHEET]
    assert next(sheet.iter_rows(values_only=True)) == templates.BENCHMARK_COLUMNS
    assert api.get(f"{BASE}/benchmarks/template", headers=as_(CPO)).status_code == 403


# ---- the commission population ----------------------------------------------------------


def test_a_quarters_list_is_in_force_once_approved_and_replaced_by_a_newer_one(api, session):
    first = upload_commission(api, REWARDS_A, commission_file(stamp="a")).json()
    assert first["plan_year"] == YEAR and first["quarter"] == 1
    assert first["check_state"] == "waiting"
    assert service.commission_in_force(session, YEAR, 1) is None
    approve(api, REWARDS_B, first["id"])
    assert service.commission_in_force(session, YEAR, 1).id == uuid.UUID(first["id"])

    second = upload_commission(api, REWARDS_A, commission_file(("P022",), stamp="b")).json()
    approve(api, REWARDS_B, second["id"])
    assert service.commission_in_force(session, YEAR, 1).id == uuid.UUID(second["id"])
    # The older list is kept.
    assert session.get(PayDataUpload, uuid.UUID(first["id"])) is not None
    assert (
        len(
            session.scalars(
                select(CommissionMember).where(CommissionMember.upload_id == uuid.UUID(first["id"]))
            ).all()
        )
        == 2
    )
    # Another quarter is its own.
    assert service.commission_in_force(session, YEAR, 2) is None

    listed = api.get(f"{BASE}/commission", params={"plan_year": YEAR}, headers=as_(CEO)).json()
    assert [(item["id"], item["in_force"]) for item in listed["lists"]] == [
        (second["id"], True),
        (first["id"], False),
    ]


def test_a_list_shows_names_units_and_plans(api):
    loaded = upload_commission(api, REWARDS_A, commission_file()).json()
    detail = api.get(f"{BASE}/commission/{loaded['id']}", headers=as_(CPO)).json()
    assert [(m["person"]["person_ref"], m["plan_name"]) for m in detail["members"]] == [
        ("P022", "Retail sales plan"),
        ("P023", "Retail sales plan"),
    ]
    assert detail["members"][0]["person"]["display_name"] == NAMES["P022"]
    assert detail["members"][0]["unit_name"]


def test_the_commission_template_names_its_quarter(api):
    response = api.get(
        f"{BASE}/commission/template",
        params={"plan_year": YEAR, "quarter": 3},
        headers=as_(REWARDS_A),
    )
    assert response.status_code == 200
    assert "Q3" in response.headers["content-disposition"]
    notes = load_workbook(io.BytesIO(response.content))["How to fill it"]
    assert f"Q3 {YEAR}" in notes["A1"].value


def test_a_quarter_outside_1_to_4_is_refused(api):
    assert upload_commission(api, REWARDS_A, commission_file(), quarter=5).status_code == 422


def test_the_made_up_files_load_through_the_same_checks(session):
    from app.platform.stand_in import pay_data

    done = pay_data.load(session, 2033, date(2031, 5, 20))
    assert done.commission_quarter == "Q2 2031"
    assert done.commission_people == 2
    assert (done.veon_lines, done.veon_results_waiting) == (3, 3)
    assert service.benchmark_in_force(session).version_no == done.benchmark_version
    assert service.commission_in_force(session, 2031, 2).row_count == 2
    # The VEON scorecard is left as it is on a second run.
    assert pay_data.load(session, 2033, date(2031, 5, 21)).veon_lines == 0
