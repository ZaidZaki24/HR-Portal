"""The daily access-map refresh (Proposal A, T-01): access follows the people
source after each refresh, and a failed refresh leaves the old map whole."""

import dataclasses

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from app.platform.access import Role
from app.platform.access_refresh import refresh_access_map
from app.platform.models import AccessMapEntry, AccessMapRefresh
from app.platform.stand_in.people import StandInPeopleDirectory, load_org

PEOPLE = load_org().people


def map_size(session) -> int:
    return session.scalar(select(func.count()).select_from(AccessMapEntry))


def test_loaded_map_holds_everyone_in_the_source(session):
    assert map_size(session) == len(PEOPLE)
    last = session.scalars(select(AccessMapRefresh).order_by(AccessMapRefresh.id.desc())).first()
    assert last.people_count == len(PEOPLE)
    assert last.finished_at is not None


def test_a_leaver_loses_access_at_the_next_refresh(session, policy):
    remaining = [p for p in PEOPLE if p.ref != "P013"]
    refresh_access_map(session, StandInPeopleDirectory(remaining), source="test")
    assert map_size(session) == len(PEOPLE) - 1
    assert policy.roles_of("P013") == frozenset()


def test_a_move_changes_the_line_at_the_next_refresh(session, policy):
    # P014 moves from P010 to P011: P011 now has P014 in their line.
    moved = [dataclasses.replace(p, manager_ref="P011") if p.ref == "P014" else p for p in PEOPLE]
    refresh_access_map(session, StandInPeopleDirectory(moved), source="test")
    assert "P014" in policy._line("P011")


def test_a_new_manager_gains_the_role_at_the_next_refresh(session, policy):
    assert Role.LINE_MANAGER not in policy.roles_of("P012")
    changed = [dataclasses.replace(p, manager_ref="P012") if p.ref == "P013" else p for p in PEOPLE]
    refresh_access_map(session, StandInPeopleDirectory(changed), source="test")
    assert Role.LINE_MANAGER in policy.roles_of("P012")


def test_a_failed_refresh_leaves_the_old_map_whole(session):
    duplicated = [*PEOPLE, PEOPLE[0]]  # the same person twice: the insert fails
    with pytest.raises(IntegrityError), session.begin_nested():
        refresh_access_map(session, StandInPeopleDirectory(duplicated), source="test")
    assert map_size(session) == len(PEOPLE)


def test_clearing_test_years_leaves_real_years_alone(session):
    from app.platform.stand_in.load import clear_plan_years
    from app.scorecards.models import Scorecard

    for year in (2027, 2031):
        session.add(Scorecard(plan_year=year, type="JW", name=f"JW {year}", created_by="P001"))
    session.flush()
    removed = clear_plan_years(session, 2030)
    assert removed["scorecards"] == 1
    assert [c.plan_year for c in session.query(Scorecard).all()] == [2027]


def test_clearing_test_years_takes_their_results_too(session):
    """Plan R2-3A: a test year's results and uploads go with its scorecard."""
    from datetime import date
    from decimal import Decimal

    from app.platform.stand_in.load import clear_plan_years
    from app.scorecards.models import (
        Scorecard,
        ScorecardActual,
        ScorecardLine,
        ScorecardResultUpload,
    )

    card = Scorecard(plan_year=2031, type="JW", name="JW 2031", created_by="P001")
    session.add(card)
    session.flush()
    line = ScorecardLine(
        scorecard_id=card.id, position=1, kpi_name="Revenue", weight=Decimal(1), created_by="P001"
    )
    upload = ScorecardResultUpload(
        scorecard_id=card.id,
        file_name="r.xlsx",
        sha256="0" * 64,
        row_count=1,
        maker_person_ref="P040",
    )
    session.add_all([line, upload])
    session.flush()
    session.add(
        ScorecardActual(
            line_id=line.id,
            period_start=date(2031, 1, 1),
            period_end=date(2031, 1, 31),
            basis="period",
            value=Decimal(1),
            tier="closed",
            source="manual_template",
            maker_person_ref="P040",
            check_state="waiting",
            upload_id=upload.id,
        )
    )
    session.flush()
    removed = clear_plan_years(session, 2030)
    assert (removed["results"], removed["uploads"], removed["scorecards"]) == (1, 1, 1)
