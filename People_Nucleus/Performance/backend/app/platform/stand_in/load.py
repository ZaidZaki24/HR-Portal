"""Loads the made-up organisation into a database: role mapping, then an
access-map refresh. Development and tests only."""

from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from app.platform.access_refresh import refresh_access_map
from app.platform.models import RoleMapping
from app.platform.stand_in.people import StandInPeopleDirectory, load_org


def seed_role_mapping(session: Session) -> int:
    """Replace the role mapping with the made-up one (stand-in for X-21)."""
    rows = [
        {"position_ref": r.position_ref, "role": r.role, "covers_unit_ref": r.covers_unit_ref}
        for r in load_org().role_mapping
    ]
    session.execute(delete(RoleMapping))
    session.execute(insert(RoleMapping), rows)
    return len(rows)


def load_stand_in(session: Session) -> tuple[int, int]:
    """Seed the role mapping and refresh the access map. Caller commits."""
    mapped = seed_role_mapping(session)
    people = refresh_access_map(session, StandInPeopleDirectory(), source="stand_in")
    return mapped, people


def clear_plan_years(session: Session, from_year: int) -> dict[str, int]:
    """Development only: remove goals data for plan years from `from_year` on
    (the browser tests' years). Never used by the running system.

    Feedback is append-only (A-31), so a KPI that feedback or a request for
    feedback points to cannot be removed: it stays, with the versions, team
    KPI, scorecard line and scorecard it hangs on. The browser tests reuse it."""
    from app.agents.models import ForecastNote, ScorecardForecast
    from app.bonus.models import StiRun
    from app.checkins.models import CheckInSummaryKpi, FeedbackItem, FeedbackRequest
    from app.goals.models import Kpi, KpiVersion, TeamKpi
    from app.packs.models import CommitteePack
    from app.paydata.models import PayDataUpload
    from app.payroll.models import PayrollFile
    from app.ratings.models import Rating
    from app.reward.models import Calculation, PlanApproval, PlanRuleVersion, PlanYear
    from app.salary_review.models import SalaryReviewBuild
    from app.scorecards.models import (
        Scorecard,
        ScorecardActual,
        ScorecardLine,
        ScorecardResultUpload,
        ScorecardScoreVersion,
        ScorecardUnderpin,
    )

    test_kpis = select(Kpi.id).where(Kpi.plan_year >= from_year)
    kept_kpis = set(
        session.scalars(select(FeedbackItem.kpi_id).where(FeedbackItem.kpi_id.in_(test_kpis)))
    )
    kept_kpis |= set(
        session.scalars(select(FeedbackRequest.kpi_id).where(FeedbackRequest.kpi_id.in_(test_kpis)))
    )
    kept_kpis |= set(
        session.scalars(
            select(CheckInSummaryKpi.kpi_id).where(CheckInSummaryKpi.kpi_id.in_(test_kpis))
        )
    )
    # A kept KPI keeps the manager's goal it links to (A-105), and so on up.
    kept_versions: list[tuple] = []
    frontier = set(kept_kpis)
    while frontier:
        rows = list(
            session.execute(
                select(
                    KpiVersion.parent_line_id,
                    KpiVersion.parent_team_kpi_id,
                    KpiVersion.parent_kpi_id,
                ).where(KpiVersion.kpi_id.in_(frontier))
            )
        )
        kept_versions += rows
        frontier = {parent for _, _, parent in rows if parent} - kept_kpis
        kept_kpis |= frontier
    kept_team_kpis = {team for _, team, _ in kept_versions if team}
    kept_lines = {line for line, _, _ in kept_versions if line} | set(
        session.scalars(select(TeamKpi.parent_line_id).where(TeamKpi.id.in_(kept_team_kpis)))
    )
    # ...and a kept line keeps the JazzWorld line it supports (A-105).
    kept_lines |= {
        line
        for line in session.scalars(
            select(ScorecardLine.supports_line_id).where(ScorecardLine.id.in_(kept_lines))
        )
        if line
    }
    kept_cards = set(
        session.scalars(select(ScorecardLine.scorecard_id).where(ScorecardLine.id.in_(kept_lines)))
    )

    kpis = select(Kpi.id).where(Kpi.plan_year >= from_year, Kpi.id.not_in(kept_kpis))
    cards = select(Scorecard.id).where(
        Scorecard.plan_year >= from_year, Scorecard.id.not_in(kept_cards)
    )
    counts = {
        "kpi_versions": session.execute(
            delete(KpiVersion).where(KpiVersion.kpi_id.in_(kpis))
        ).rowcount,
        "kpis": session.execute(
            delete(Kpi).where(Kpi.plan_year >= from_year, Kpi.id.not_in(kept_kpis))
        ).rowcount,
        "team_kpis": session.execute(
            delete(TeamKpi).where(TeamKpi.plan_year >= from_year, TeamKpi.id.not_in(kept_team_kpis))
        ).rowcount,
        # Results (plan R2-3A) go with their lines; kept lines keep theirs.
        "results": session.execute(
            delete(ScorecardActual).where(
                ScorecardActual.line_id.in_(
                    select(ScorecardLine.id).where(ScorecardLine.scorecard_id.in_(cards))
                )
            )
        ).rowcount,
        # Score versions and underpins (plan R2-3B) are never updated, but the
        # test years' rows go with their scorecards.
        "score_versions": session.execute(
            delete(ScorecardScoreVersion).where(ScorecardScoreVersion.scorecard_id.in_(cards))
        ).rowcount,
        # The Forecast Agent's snapshots and notes (plan R2-3C), likewise.
        "forecasts": session.execute(
            delete(ScorecardForecast).where(ScorecardForecast.scorecard_id.in_(cards))
        ).rowcount,
        "forecast_notes": session.execute(
            delete(ForecastNote).where(ForecastNote.scorecard_id.in_(cards))
        ).rowcount,
        "underpins": session.execute(
            delete(ScorecardUnderpin).where(ScorecardUnderpin.scorecard_id.in_(cards))
        ).rowcount,
        "uploads": session.execute(
            delete(ScorecardResultUpload).where(ScorecardResultUpload.scorecard_id.in_(cards))
        ).rowcount,
        "lines": session.execute(
            delete(ScorecardLine).where(ScorecardLine.scorecard_id.in_(cards))
        ).rowcount,
        "scorecards": session.execute(delete(Scorecard).where(Scorecard.id.in_(cards))).rowcount,
        # Commission lists (plan R3-1C) of the test years; their people go with
        # them. Benchmarks belong to no plan year and are kept.
        "commission_lists": session.execute(
            delete(PayDataUpload).where(
                PayDataUpload.kind == "commission_population",
                PayDataUpload.plan_year >= from_year,
            )
        ).rowcount,
        # Ratings (plan R3-2A) name the calculations of their "what" score, so
        # they go first; their versions, acknowledgements and disputes follow
        # them, and the rest of the ratings tables follow the plan year.
        "ratings": session.execute(delete(Rating).where(Rating.plan_year >= from_year)).rowcount,
        # The bonus's runs (plan R3-3A) name their calculations, so they go
        # first, with their results; snapshots and changes follow the plan year.
        "bonus_runs": session.execute(delete(StiRun).where(StiRun.plan_year >= from_year)).rowcount,
        # The merit matrix's builds (plan R3-4A) name their options'
        # calculations, so they go first, with their options and approvals,
        # and the pay review desks opened on them (plan R3-4B) with every
        # recommendation, change and step. Promotions follow the plan year.
        "salary_review_builds": session.execute(
            delete(SalaryReviewBuild).where(SalaryReviewBuild.plan_year >= from_year)
        ).rowcount,
        # Payroll files (plan R3-5A) name the calculations their lines were
        # copied from, so they go before them, with their lines, checks,
        # returns, breaks and explanations.
        "payroll_files": session.execute(
            delete(PayrollFile).where(PayrollFile.plan_year >= from_year)
        ).rowcount,
        # Committee packs (plan R3-5C) go with their plan year; counted here.
        "committee_packs": session.execute(
            delete(CommitteePack).where(CommitteePack.plan_year >= from_year)
        ).rowcount,
        # Plan years, their rules and approvals, and calculations (plan
        # R3-1A): never updated, but the test years' rows go.
        "calculations": session.execute(
            delete(Calculation).where(Calculation.plan_year >= from_year)
        ).rowcount,
        "plan_approvals": session.execute(
            delete(PlanApproval).where(PlanApproval.plan_year >= from_year)
        ).rowcount,
        "plan_rule_versions": session.execute(
            delete(PlanRuleVersion).where(PlanRuleVersion.plan_year >= from_year)
        ).rowcount,
        "plan_years": session.execute(delete(PlanYear).where(PlanYear.year >= from_year)).rowcount,
        "kept_kpis_with_feedback": len(kept_kpis),
    }
    return counts
