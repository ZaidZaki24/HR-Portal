"""The fairness test (plan R3-2C; plain BRD sections 8, 11 and 13; Developer BRD
RAT-13 *; owner's answers A-252 and A-253): the four-fifths rule on the rate
of EE ratings by gender, age band, entity and location; groups too small to
test; who reads and who runs it; the run at the CPO's lock and the People
Committee's notice of a failure. Counts by group only, never a name. On the
made-up organisation and its made-up characteristics (A-252).

Plan R3-2D slice 3 (A-320): the NI + U rate against the lowest group's, the
cuts grade, length of service, division and manager, groups under
`fairness_min_group` with their size only, and the test shown live. The
tests below set the group size to 5 (the made-up organisation has 26
people), except where they test the default of 30."""

from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy import select
from test_ratings import (
    ALI,
    BASE,
    CEO,
    CPO,
    FATIMA,
    HRBP_JC,
    PC,
    REASON,
    REWARDS,
    USMAN,
    YEAR,
    as_,
    give,
    locked_year,
    mark_every_department,
    mark_every_unit,
    notices,
    rate_everyone,
    rated,
    ready,
    set_window,
)

from app.fairness import four_fifths, service
from app.fairness.models import FairnessReport
from app.platform import runtime_settings
from app.platform.models import AuditEntry
from app.platform.people_source import get_people_directory
from app.platform.stand_in import plan_year_rules
from app.platform.stand_in.people import StandInPeopleDirectory
from app.ratings import guardrails
from app.ratings import service as ratings

FAIRNESS = f"{BASE}/{YEAR}/fairness"
LIVE = f"{FAIRNESS}/live"
EIGHTY = Decimal(80)
LIMIT = Decimal(125)
UNIT_CXO_JC = "P004"  # Omar Farooq, unit CXO of SBU-JAZZCASH
RATING_CUTS = [
    "gender",
    "age_band",
    "entity",
    "location",
    "grade",
    "service",
    "division",
    "manager",
]


@pytest.fixture
def api(client, dev_sign_in):
    return client


def set_min_group(session, size: int) -> None:
    runtime_settings.change(
        session,
        key="fairness_min_group",
        value=size,
        scope_ref=None,
        reason="Small made-up organisation",
        changed_by=CPO,
    )
    session.commit()


@pytest.fixture
def year(session):
    plan_year_rules.load(session, YEAR)
    session.commit()
    set_window(session)
    set_min_group(session, 5)
    return YEAR


def by(report: dict, dimension: str) -> dict:
    return next(d for d in report["dimensions"] if d["dimension"] == dimension)


def group(found: dict, key: str) -> dict:
    return next(g for g in found["groups"] if g["key"] == key)


# ---- the four-fifths rule, pure ----------------------------------------------------------


def test_a_group_below_four_fifths_of_the_highest_rate_fails():
    found, highest = four_fifths.test(
        {"a": (10, 5), "b": (10, 4), "c": (10, 3), "d": (4, 0)}, min_group=5, threshold=EIGHTY
    )
    shown = {g.key: (g.rate, g.ratio, g.status) for g in found}
    assert highest == "a"
    assert shown["a"] == (Decimal(50), Decimal(100), "pass")
    assert shown["b"] == (Decimal(40), Decimal(80), "pass")  # exactly four-fifths passes
    assert shown["c"] == (Decimal(30), Decimal(60), "fail")
    assert shown["d"] == (Decimal(0), None, "too_few")  # never compared
    assert [g.key for g in found] == ["a", "b", "c", "d"]  # largest first


def test_nobody_rated_top_or_no_group_large_enough_passes():
    none_top, highest = four_fifths.test({"a": (6, 0), "b": (5, 0)}, min_group=5, threshold=EIGHTY)
    assert highest is not None and {g.status for g in none_top} == {"pass"}
    assert {g.ratio for g in none_top} == {None}
    small, highest = four_fifths.test({"a": (2, 1), "b": (3, 0)}, min_group=5, threshold=EIGHTY)
    assert highest is None and {g.status for g in small} == {"too_few"}
    assert four_fifths.shown(Decimal(200) / 3) == "66.7"


def test_the_age_band_is_the_age_at_the_end_of_the_plan_year():
    assert service.age_band(None, 2026) is None
    assert service.age_band(date(2000, 1, 1), 2026) == ("under_30", "Under 30")
    assert service.age_band(date(1996, 12, 31), 2026) == ("30_39", "30 to 39")
    assert service.age_band(date(1977, 1, 1), 2026) == ("40_49", "40 to 49")
    assert service.age_band(date(1976, 12, 31), 2026) == ("50_plus", "50 and over")


# ---- who reads and who runs it (A-253) ---------------------------------------------------


def test_the_people_committee_cpo_group_ceo_and_rewards_read_rewards_and_the_cpo_run(api, year):
    for person, runs in ((CPO, True), (REWARDS, True), (CEO, False), (PC, False)):
        answer = api.get(FAIRNESS, headers=as_(person))
        assert answer.status_code == 200, person
        assert answer.json()["can_run"] is runs and answer.json()["reports"] == []
    for person in (FATIMA, HRBP_JC, ALI):
        assert api.get(FAIRNESS, headers=as_(person)).status_code == 404, person
        assert api.post(FAIRNESS, headers=as_(person)).status_code == 404, person
    assert api.post(FAIRNESS, headers=as_(PC)).status_code == 403
    overview = {p: api.get(BASE, params={"year": YEAR}, headers=as_(p)).json() for p in (PC, ALI)}
    assert overview[PC]["sees_fairness"] is True and overview[ALI]["sees_fairness"] is False


# ---- a run on the ratings as they stand --------------------------------------------------


def test_a_run_counts_by_group_and_is_marked_not_final(api, session, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    # Ali's HOD changes it at the department step (A-313).
    assert give(api, USMAN, ALI, "EE", reason_code="CONSIST").status_code == 201
    answer = api.post(FAIRNESS, headers=as_(REWARDS))
    assert answer.status_code == 201
    report = answer.json()
    people = len([s for s in rated(session).values() if s.current is not None])
    assert report["people"] == people and report["trigger"] == "manual"
    assert report["basis"] == "as_it_stands"
    assert report["basis_words"] == "On the ratings as they stand: not final"
    assert (report["top_code"], report["min_group"], report["threshold_percent"]) == (
        "EE",
        5,
        "80.00",
    )
    assert [d["dimension"] for d in report["dimensions"]] == RATING_CUTS
    assert report["bottom_limit_percent"] == "125.00"
    for dimension in report["dimensions"]:
        assert sum(g["people"] for g in dimension["groups"]) + dimension["not_recorded"] == people
        assert sum(g["top"] or 0 for g in dimension["groups"]) <= 1
        assert dimension["bottom_failed"] is not None
    # Counts only: no person's name or reference anywhere in the report.
    assert ALI not in answer.text and "Ali Raza" not in answer.text
    entity = by(report, "entity")
    assert group(entity, "JAZZCASH")["label"] == "JazzCash"
    entry = session.scalars(
        select(AuditEntry).where(AuditEntry.subject_type == "fairness_report")
    ).one()
    assert entry.action == "create" and entry.detail["basis"] == "as_it_stands"
    listed = api.get(FAIRNESS, headers=as_(PC)).json()["reports"]
    assert [r["id"] for r in listed] == [report["id"]]


def test_people_the_people_data_says_nothing_about_are_not_recorded(
    api, policy, actor_for, year, monkeypatch
):
    rate_everyone(policy, actor_for)
    original = StandInPeopleDirectory.characteristics

    def without_ali(self, ref):
        return None if ref == ALI else original(self, ref)

    monkeypatch.setattr(StandInPeopleDirectory, "characteristics", without_ali)
    report = api.post(FAIRNESS, headers=as_(CPO)).json()
    assert by(report, "gender")["not_recorded"] == 1
    assert by(report, "location")["not_recorded"] == 1
    assert by(report, "entity")["not_recorded"] == 0  # from the access map, not the traits


def test_a_report_is_never_changed(session, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    row = service.run(policy, actor_for(CPO), YEAR)
    session.commit()
    from sqlalchemy.exc import DBAPIError

    with pytest.raises(DBAPIError):
        session.execute(
            FairnessReport.__table__.update().where(FairnessReport.id == row.id).values(failed=True)
        )
        session.flush()
    session.rollback()


# ---- at the lock (A-253) -----------------------------------------------------------------


def test_the_lock_runs_it_on_the_locked_ratings(api, session, policy, actor_for, year):
    locked_year(api, session, policy, actor_for)  # everyone ME: nobody top, nothing fails
    report = api.get(FAIRNESS, headers=as_(PC)).json()
    assert report["locked"] is True
    (found,) = report["reports"]
    assert (found["trigger"], found["basis"], found["failed"]) == ("lock", "locked", False)
    assert notices(session, PC, "fairness_test_failed") == []


def test_a_failure_at_the_lock_is_told_to_the_people_committee(
    api, session, policy, actor_for, year
):
    directory = get_people_directory()
    for ref, state in sorted(rated(session).items()):
        trait = directory.characteristics(ref)
        code = "EE" if trait is not None and trait.gender == "male" else "ME"
        guardrails.open_pack(policy, actor_for(state.entry.manager_ref), YEAR, ref)
        ratings.give(
            policy,
            actor_for(state.entry.manager_ref),
            year=YEAR,
            person_ref=ref,
            code=code,
            reason=REASON,
            reason_code="EVID-KPI",
        )
    session.commit()
    mark_every_department(api)
    mark_every_unit(api, session)
    ready(api, CEO)
    assert api.post(f"{BASE}/{YEAR}/elt-calibrate", headers=as_(CEO)).status_code == 200
    assert api.post(f"{BASE}/{YEAR}/lock", headers=as_(CPO)).status_code == 200
    (found,) = api.get(FAIRNESS, headers=as_(CPO)).json()["reports"]
    gender = by(found, "gender")
    assert found["failed"] is True and gender["failed"] is True and gender["highest"] == "male"
    assert group(gender, "female")["status"] == "fail" and group(gender, "female")["ratio"] == "0.0"
    (notice,) = notices(session, PC, "fairness_test_failed")
    assert notice.link_path == f"/ratings?tab=fairness&year={YEAR}"
    assert "four-fifths" in notice.title
    # A run before the lock never tells anyone.
    assert notices(session, CPO, "fairness_test_failed") == []


# ---- the bottom ratings, the new cuts and small groups (A-320) ------------------------------


def test_a_group_above_125_percent_of_the_lowest_ni_and_u_rate_fails():
    found, lowest = four_fifths.bottom_test(
        {"a": (10, 2), "b": (10, 2), "c": (10, 3), "d": (4, 4)}, min_group=5, limit=LIMIT
    )
    shown = {g.key: (g.rate, g.ratio, g.status) for g in found}
    assert lowest == "a"
    assert shown["b"] == (Decimal(20), Decimal(100), "pass")
    assert shown["c"] == (Decimal(30), Decimal(150), "fail")
    assert shown["d"][2] == "too_few"  # never compared
    exactly, _ = four_fifths.bottom_test({"a": (8, 4), "b": (8, 5)}, min_group=5, limit=LIMIT)
    assert {g.key: g.status for g in exactly} == {"a": "pass", "b": "pass"}  # 125% passes


def test_where_the_lowest_group_has_no_ni_or_u_every_group_with_any_fails_as_written():
    found, lowest = four_fifths.bottom_test(
        {"a": (10, 0), "b": (10, 1), "c": (10, 0)}, min_group=5, limit=LIMIT
    )
    assert lowest == "a"
    assert {g.key: (g.ratio, g.status) for g in found} == {
        "a": (None, "pass"),
        "b": (None, "fail"),
        "c": (None, "pass"),
    }


def test_the_service_band_is_the_length_of_service_at_the_end_of_the_plan_year():
    edges = service.SERVICE_EDGES
    assert service.service_band(None, 2026, edges) is None
    assert service.service_band(date(2026, 6, 1), 2026, edges) == ("under_1", "Under 1 year")
    assert service.service_band(date(2024, 1, 1), 2026, edges) == ("1_3", "1 to 3 years")
    assert service.service_band(date(2010, 1, 1), 2026, edges) == ("10_plus", "10 years or more")


def test_the_bottom_test_fails_a_run_and_its_notice_says_so(api, session, policy, actor_for, year):
    directory = get_people_directory()
    for ref, state in sorted(rated(session).items()):
        trait = directory.characteristics(ref)
        code = "NI" if trait is not None and trait.gender == "male" else "ME"
        guardrails.open_pack(policy, actor_for(state.entry.manager_ref), YEAR, ref)
        ratings.give(
            policy,
            actor_for(state.entry.manager_ref),
            year=YEAR,
            person_ref=ref,
            code=code,
            reason=REASON,
            reason_code="EVID-KPI",
        )
    session.commit()
    report = api.post(FAIRNESS, headers=as_(CPO)).json()
    gender = by(report, "gender")
    # Nobody EE passes the top test; the women have no NI or U, so every group with any fails.
    assert gender["lowest_bottom"] == "female" and gender["bottom_failed"] is True
    male = group(gender, "male")
    assert (male["bottom_status"], male["bottom_ratio"]) == ("fail", None)
    assert male["bottom_rate"] == "100.0" and male["bottom_status_words"] == (
        "Above 125% of the lowest"
    )
    assert report["failed"] is True and gender["failed"] is True


def test_groups_under_the_setting_show_their_size_only(api, session, policy, actor_for, year):
    set_min_group(session, 30)  # the matrix's default: the made-up organisation is smaller
    rate_everyone(policy, actor_for)
    report = api.post(FAIRNESS, headers=as_(REWARDS)).json()
    assert report["min_group"] == 30 and report["failed"] is False
    for dimension in report["dimensions"]:
        for found in dimension["groups"]:
            assert found["status"] == "too_few" and found["bottom_status"] == "too_few"
            assert found["status_words"] == "Too small to conclude"
            assert (found["top"], found["rate"], found["bottom"], found["bottom_rate"]) == (
                None,
                None,
                None,
                None,
            )
            assert found["people"] > 0


def test_the_increments_keep_their_four_cuts_and_groups_of_five():
    found, failed = service.results_for(
        [service.Rated("P012", "JAZZCASH", True), service.Rated("P013", "JAZZCASH", False)],
        2026,
        kind="increments",
    )
    assert [d["dimension"] for d in found] == ["gender", "age_band", "entity", "location"]
    assert all("bottom_failed" not in d for d in found) and failed is False
    assert by({"dimensions": found}, "entity")["groups"][0]["top"] == 1  # counts kept (A-259)


# ---- shown live at S3 and S4 (A-320) ------------------------------------------------------


def test_the_live_test_follows_the_matrix_scopes_and_is_never_kept(
    api, session, policy, actor_for, year
):
    rate_everyone(policy, actor_for)
    everyone = api.get(LIVE, headers=as_(CPO))
    assert everyone.status_code == 200, everyone.json()
    body = everyone.json()
    assert body["scope"] == {"unit_ref": None, "unit_name": "Everyone"} and body["top_code"] == "EE"
    assert [d["dimension"] for d in body["dimensions"]] == RATING_CUTS
    assert {s["unit_ref"] for s in body["scopes"]} >= {None, "SBU-JAZZCASH", "SBU-CONSUMER"}
    assert api.get(LIVE, headers=as_(CEO)).status_code == 200
    # The unit CXO their division (no division cut inside one), the HRBP their units.
    for person in (UNIT_CXO_JC, HRBP_JC):
        mine = api.get(LIVE, headers=as_(person))
        assert mine.status_code == 200, person
        assert mine.json()["scope"]["unit_ref"] == "SBU-JAZZCASH"
        assert [s["unit_ref"] for s in mine.json()["scopes"]] == ["SBU-JAZZCASH"]
        assert "division" not in [d["dimension"] for d in mine.json()["dimensions"]]
        assert api.get(LIVE, params={"unit": "SBU-CONSUMER"}, headers=as_(person)).status_code == (
            404
        )
    for person in (ALI, FATIMA, PC, REWARDS):
        assert api.get(LIVE, headers=as_(person)).status_code == 404, person
    assert session.scalars(select(FairnessReport)).all() == []
    overview = api.get(BASE, params={"year": YEAR}, headers=as_(HRBP_JC)).json()
    assert overview["sees_fairness"] is True
