"""ENABLE history (I-12; owner's answers A-218 to A-221 of 2 Nov 2026):
loading ENABLE's reports, who reads them, and the Goal Agent's last year.

Every report here is made up, in the shape of ENABLE's own (the real ones
hold real people and stay on the demo machine). Employee numbers 90xx stand
for made-up people; 5555 is someone not in the access map.
"""

import importlib.util
from datetime import datetime
from decimal import Decimal
from pathlib import Path

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from app.agents import goal_agent
from app.history import importer, reading
from app.history.models import (
    EnableGoal,
    EnableGoalLink,
    EnableImport,
    EnablePersonYear,
    EnableRating,
    EnableReview,
    EnableReviewCompetency,
    EnableReviewGoal,
)
from app.platform.models import AuditEntry
from app.platform.stand_in import enable_try
from app.platform.working_days import PAKISTAN

ZAIN, IMRAN, NADIA, HINA, HRBP, FATIMA, REWARDS, CPO = (
    "P024",  # the person
    "P020",  # their manager
    "P021",  # a peer
    "P005",  # unit CXO and skip-level
    "P031",  # the Consumer HRBP
    "P011",  # someone in another unit
    "P032",  # Rewards
    "P002",  # the CPO
)
BASE = "/api/v1/history"


# Made-up reports in ENABLE's shape (app/platform/stand_in/enable_try.py).
YEAR = enable_try.YEAR
GONE = enable_try.GONE
GARBLED = enable_try.GARBLED
ref_for = enable_try.ref_for
write_reports = enable_try.write_reports
READS = "SELECT count(*) FROM audit_entry WHERE subject_type = 'enable_history' AND action = 'read'"


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person}


@pytest.fixture
def api(client, dev_sign_in):
    return client


@pytest.fixture
def loaded(session, tmp_path):
    done = importer.load_year(session, write_reports(tmp_path), YEAR, ref_for, CPO)
    session.commit()
    return done


# ---- cleaning ---------------------------------------------------------------------


def test_text_is_cleaned_as_enable_wrote_it():
    tally = importer.Tally()
    assert importer.repair("Iâ€™ve done it â€“ twice") == "I’ve done it – twice"
    assert importer.repair("café crème") == "café crème"  # right already: left alone
    assert importer.clean("one<br />two", tally) == "one\ntwo"
    assert importer.clean("#NAME?", tally) is None
    assert importer.clean(" - ", tally) is None and importer.clean("NULL", tally) is None
    assert tally.counts["excel_errors"] == 1
    assert importer.when("May 21 2024  9:13PM", tally) == datetime(
        2024, 5, 21, 21, 13, tzinfo=PAKISTAN
    )
    assert importer.when(datetime(2024, 12, 9, 14, 20), tally).tzinfo == PAKISTAN
    assert importer.weight("20.00", tally) == Decimal("20.00")
    assert importer.score(9, tally) is None and tally.counts["unread_scores"] == 1
    assert importer.employee(9024.0) == "9024" and importer.employee("NULL") is None


def test_the_demo_refs_are_the_org_scripts():
    # The importer and scripts/org/people_org_from_excel.py must give one person one ref.
    script = Path(__file__).resolve().parents[1] / "scripts" / "org" / "people_org_from_excel.py"
    spec = importlib.util.spec_from_file_location("people_org_from_excel", script)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert importer.demo_ref("9024") == module.ref_for("9024")


# ---- loading ----------------------------------------------------------------------


def test_a_year_loads_only_people_in_the_access_map(session, loaded):
    assert loaded.counts["people"] == 2  # Zain and Imran; 5555 is left out
    assert loaded.counts["ratings"] == 1 and loaded.counts["blank_drafts"] == 1
    assert loaded.counts["rows_of_people_not_kept"] >= 2
    refs = set(session.scalars(select(EnablePersonYear.person_ref)))
    assert refs == {ZAIN, IMRAN}
    zain = session.get(EnablePersonYear, (YEAR, ZAIN))
    assert (zain.grade, zain.designation, zain.manager_ref) == ("L3", "Senior Analyst", IMRAN)


def test_goals_join_the_two_goal_reports(session, loaded):
    goals = {
        g.title: g for g in session.scalars(select(EnableGoal).where(EnableGoal.person_ref == ZAIN))
    }
    assert set(goals) == {
        "Grow merchant base",
        "Personal Development",
        "Draft idea",
        "Only in submit",
    }
    grow = goals["Grow merchant base"]
    assert grow.sources == ["goals", "submit"]
    assert grow.description == "Reach 10k merchants\nI’ll report monthly"
    assert grow.weight == Decimal("40.00") and grow.status == "approved"
    assert grow.cascade is True and grow.milestones == "1. Plan\n2. Launch"
    assert grow.due_date.isoformat() == "2025-12-31"
    assert grow.created_on == datetime(2025, 5, 21, 21, 13, tzinfo=PAKISTAN)
    assert goals["Personal Development"].description is None  # Excel's #NAME?
    assert goals["Only in submit"].sources == ["submit"]
    assert goals["Draft idea"].status == "submitted"


def test_team_links_reviews_and_ratings(session, loaded):
    link = session.scalars(select(EnableGoalLink)).one()  # the one to 5555 is left out
    leader_goal = session.get(EnableGoal, link.goal_id)
    assert (leader_goal.person_ref, leader_goal.title) == (IMRAN, "Team target")
    assert (link.member_person_ref, link.member_weight, link.member_kpi) == (
        ZAIN,
        Decimal("30.00"),
        "Close 50 deals",
    )
    reviews = {r.half: r for r in session.scalars(select(EnableReview))}
    assert set(reviews) == {"H1", "H2"}
    h2 = reviews["H2"]
    assert (h2.status, h2.manager_ref, h2.manager_values_level) == ("closed", IMRAN, "embodies")
    lines = {g.title: g for g in session.scalars(select(EnableReviewGoal))}
    assert lines["Grow  merchant base"].goal_id is not None  # same title, spacing aside
    assert lines["Grow  merchant base"].manager_level == "over"
    assert lines["A renamed goal"].goal_id is None
    assert lines["A renamed goal"].manager_level == "somewhat"
    scores = {c.competency: c for c in session.scalars(select(EnableReviewCompetency))}
    assert (scores["Earn Trust"].employee_score, scores["Earn Trust"].manager_score) == (7, 6)
    assert scores["Adapt for Impact"].employee_score is None  # 9 is off ENABLE's 0-8 scale
    rating = session.get(EnableRating, (YEAR, ZAIN))
    assert (rating.code, rating.label) == ("EE", "Exceeds Expectation")


def test_a_reload_replaces_the_year(session, tmp_path, loaded):
    again = importer.load_year(session, tmp_path, YEAR, ref_for, CPO)
    assert again.replaced is True and again.counts == loaded.counts
    assert len(session.scalars(select(EnableImport)).all()) == 1
    assert len(session.scalars(select(EnableGoal).where(EnableGoal.person_ref == ZAIN)).all()) == 4
    entries = session.scalars(
        select(AuditEntry)
        .where(AuditEntry.subject_type == "enable_history", AuditEntry.action == "create")
        .order_by(AuditEntry.id)
    ).all()
    assert [e.detail["replaced"] for e in entries[-2:]] == [False, True]
    assert all("@" not in str(e.detail) for e in entries)  # counts and file hashes only


def test_history_is_never_changed_in_place(session, loaded):
    with pytest.raises(DBAPIError):
        session.execute(text("UPDATE enable_goal SET title = 'changed'"))


def test_every_table_read_by_person_is_indexed_by_person(session):
    # A-225: the history is read one person at a time; keys that start with
    # the year cannot answer that, so each such table has its own index.
    found = dict(
        session.execute(
            text(
                "SELECT tablename, indexdef FROM pg_indexes "
                "WHERE indexname LIKE 'ix_enable_%_person'"
            )
        ).all()
    )
    for table in ("enable_person_year", "enable_goal", "enable_review", "enable_rating"):
        assert found[table].endswith("(person_ref, plan_year)"), table


def test_the_load_command_is_refused_outside_development(monkeypatch, capsys, tmp_path):
    from app.config import get_settings
    from app.platform.stand_in.__main__ import main

    monkeypatch.setattr(type(get_settings()), "deployed", property(lambda _: True))
    assert main(["load-enable-history", str(tmp_path)]) == 3
    assert main(["try-enable-history"]) == 3
    assert "local development only" in capsys.readouterr().out


def test_the_made_up_load_replaces_itself(session):
    first = enable_try.load(session)
    again = enable_try.load(session)
    assert not first.replaced and again.replaced
    assert again.counts == first.counts
    assert session.scalar(select(EnableRating.code).where(EnableRating.person_ref == ZAIN)) == "EE"


# ---- reading ----------------------------------------------------------------------


def test_the_person_reads_their_own_history_unlogged(api, session, loaded):
    before = session.scalar(text(READS))
    mine = api.get(f"{BASE}/me", headers=as_(ZAIN)).json()
    assert mine["sees_goals"] and mine["sees_reviews"]
    year = mine["years"][0]
    assert year["plan_year"] == YEAR and year["rating"] == {
        "code": "EE",
        "label": "Exceeds Expectation",
    }
    assert year["manager"]["person_ref"] == IMRAN and year["grade"] == "L3"
    assert [g["title"] for g in year["goals"]][:2] == ["Grow merchant base", "Personal Development"]
    assert year["links_received"][0]["leader"]["person_ref"] == IMRAN
    assert [r["half"] for r in year["reviews"]] == ["H1", "H2"]
    assert year["reviews"][1]["competencies"][0]["competency"] in ("Adapt for Impact", "Earn Trust")
    after = session.scalar(text(READS))
    assert after == before


@pytest.mark.parametrize("reader", [IMRAN, HINA, HRBP, CPO])
def test_their_line_unit_and_the_cpo_read_it_and_are_logged(api, session, loaded, reader):
    got = api.get(f"{BASE}/people/{ZAIN}", headers=as_(reader))
    assert got.status_code == 200
    body = got.json()
    assert (
        body["sees_goals"] and body["sees_reviews"] and body["years"][0]["rating"]["code"] == "EE"
    )
    logged = session.scalars(
        select(AuditEntry).where(
            AuditEntry.subject_type == "enable_history",
            AuditEntry.action == "read",
            AuditEntry.actor_person_ref == reader,
            AuditEntry.subject_id == ZAIN,
        )
    ).all()
    assert len(logged) == 1 and logged[0].reason


def test_rewards_reads_reviews_as_ratings(api, loaded):
    body = api.get(f"{BASE}/people/{ZAIN}", headers=as_(REWARDS)).json()
    assert body["sees_reviews"] and body["years"][0]["reviews"] is not None


@pytest.mark.parametrize("reader", [NADIA, FATIMA])
def test_others_get_nothing(api, loaded, reader):
    assert api.get(f"{BASE}/people/{ZAIN}", headers=as_(reader)).status_code == 404


def test_the_leader_sees_the_links_they_gave(api, loaded):
    body = api.get(f"{BASE}/me", headers=as_(IMRAN)).json()
    given = body["years"][0]["links_given"]
    assert [(link["member"]["person_ref"], link["member_kpi"]) for link in given] == [
        (ZAIN, "Close 50 deals")
    ]


def test_a_reader_without_the_ratings_class_sees_no_reviews(session, loaded):
    # A goals-only reader: the sections they may not see are None.
    years = reading.history_of(session, ZAIN, goals=True, reviews=False)
    assert years[0].goals and years[0].reviews is None and years[0].rating is None


# ---- the Goal Agent's last year (A-220) -------------------------------------------------


def test_the_goal_agent_reads_last_years_approved_enable_goals(session, loaded):
    history = goal_agent.history_for(session, ZAIN, YEAR + 1)
    assert history[0].startswith("Grow merchant base: Reach 10k merchants")
    assert (
        "Personal Development" in history
        and "Only in submit: Kept from the second report" in history
    )
    assert not any(h.startswith("Draft idea") for h in history)  # submitted, never approved


def test_no_enable_history_means_no_last_year(session):
    assert goal_agent.history_for(session, ZAIN, 2031) == ()


def test_a_year_without_its_reports_loads_nothing(session, tmp_path):
    done = importer.load_year(session, tmp_path, 2019, ref_for, CPO)
    assert done.counts["people"] == 0 and done.counts["reports_missing"] == len(importer.REPORTS)
    assert session.scalars(select(EnableImport.plan_year)).all() == [2019]
