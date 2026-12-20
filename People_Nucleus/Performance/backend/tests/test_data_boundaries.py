"""The two data stores keep to their jobs (docs/database.md, "Two data stores").

- Oracle HCM (stand-in until X-04 is answered) is read-only and the only
  source of the organisation: who reports to whom, position, grade, unit.
  We never recreate it; the access map is the one copy, for access checks.
- Our PostgreSQL holds everything the system creates, including every
  performance link: which KPI rolls up to which scorecard line or team KPI,
  and who agreed it.
- The running system uses the limited app login; moving to the dedicated
  server is a change of connection settings only.

These tests fail if new code crosses those lines.
"""

import inspect
import re
from pathlib import Path

import pytest
from sqlalchemy import text
from sqlalchemy.exc import ProgrammingError
from sqlalchemy.orm import Session

from app.models import Base
from app.platform.people import PeopleDirectory

APP_DIR = Path(__file__).resolve().parent.parent / "app"

# The copy of the organisation, refreshed daily from the people source.
ACCESS_MAP_TABLES = {"access_map", "role_mapping"}
ORG_COLUMNS = {"manager_ref", "position_ref", "grade", "reports_to", "line_manager_ref"}
PEOPLE_SOURCE_TABLES = {"person", "people", "employee", "employees", "position", "org_unit"}
# ENABLE's record of past years (A-218 to A-221): the grade and manager a
# person had then, which the people source does not keep (X-05). History to
# read, never a copy of today's organisation and never read for access (A-222).
PAST_YEAR_TABLES = {"enable_person_year", "enable_review"}


def foreign_targets(table_name: str) -> set[str]:
    table = Base.metadata.tables[table_name]
    return {fk.column.table.name for fk in table.foreign_keys}


def test_organisation_is_copied_only_into_the_access_map() -> None:
    for name, table in Base.metadata.tables.items():
        if name in ACCESS_MAP_TABLES | PAST_YEAR_TABLES:
            continue
        found = ORG_COLUMNS & set(table.columns.keys())
        assert not found, f"{name} stores organisation data {found}; read it from the access map"


def test_people_source_is_not_recreated() -> None:
    assert not PEOPLE_SOURCE_TABLES & set(Base.metadata.tables), (
        "People records stay in Oracle HCM; store a person_ref instead"
    )


def test_performance_links_live_in_our_database() -> None:
    # A KPI version's parent is a scorecard line or a team KPI; a team KPI's
    # parent is a scorecard line. Both are foreign keys inside our database.
    assert {"scorecard_line", "team_kpi"} <= foreign_targets("kpi_version")
    assert "scorecard_line" in foreign_targets("team_kpi")
    # Who agreed a KPI is recorded here, as a reference to the person.
    assert "agreed_by" in Base.metadata.tables["kpi_version"].columns


def test_people_source_interface_is_read_only() -> None:
    methods = {
        name
        for name, _ in inspect.getmembers(PeopleDirectory, inspect.isfunction)
        if not name.startswith("_")
    }
    assert methods == {
        "all",
        "get",
        "direct_reports",
        "line",
        "unit_members",
        "search",
        "unit_name",
        "entity_name",
        "unit_kind",
        "pay_record",  # plan R3-1B (A-175): read only, like the rest
        "hire_date",  # plan R3-2C (A-251): the length-of-service flag
        "characteristics",  # plan R3-2C (A-252): read by the fairness test only
    }


def test_app_login_cannot_change_the_schema(session: Session) -> None:
    role = session.execute(
        text(
            "SELECT rolsuper, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = current_user"
        )
    ).one()
    assert tuple(role) == (False, False, False)
    with pytest.raises(ProgrammingError, match="permission denied"):
        session.execute(text("CREATE TABLE boundary_probe (x int)"))


def test_connection_details_come_only_from_settings() -> None:
    # Moving to the dedicated server must not need a code change.
    pattern = re.compile(r"postgresql(\+psycopg)?://|localhost:5432")
    offenders = [
        str(path.relative_to(APP_DIR))
        for path in APP_DIR.rglob("*.py")
        if path.name != "config.py" and pattern.search(path.read_text(encoding="utf-8"))
    ]
    assert offenders == [], f"connection details outside app/config.py: {offenders}"


def test_microsoft_365_is_reached_only_through_its_interface() -> None:
    # Plan R2-1C: callers ask m365_source.get_m365(), which wraps the source in
    # the consent guard. Importing a source directly would skip the guard.
    offenders = [
        str(path.relative_to(APP_DIR))
        for path in APP_DIR.rglob("*.py")
        if path.name not in ("m365_source.py", "m365.py")
        and "stand_in.m365" in path.read_text(encoding="utf-8")
    ]
    assert offenders == [], f"Microsoft 365 stand-in imported directly: {offenders}"


def test_the_microsoft_365_interface_stores_nothing() -> None:
    # A-51: the interface and its stand-in pass plain values and keep nothing.
    # What is kept (the check-in, the encrypted transcript) is plan R2-1A's,
    # written by the check-in code, never from inside the interface.
    platform = APP_DIR / "platform"
    for path in (
        platform / "m365.py",
        platform / "m365_source.py",
        platform / "stand_in" / "m365.py",
    ):
        source = path.read_text(encoding="utf-8")
        for banned in ("sqlalchemy", "app.db", "app.models", "app.checkins", "Session"):
            assert banned not in source, f"{path.name} reaches for {banned}"
    assert not [name for name in Base.metadata.tables if "m365" in name or "calendar" in name]


def test_the_running_app_knows_every_table() -> None:
    # In a fresh interpreter (no test fixtures), importing the app must register
    # every model, or saving a KPI fails on its link to agent_suggestion.
    import subprocess
    import sys

    code = (
        "import app.main; from app.models_base import Base; "
        "from sqlalchemy.orm import configure_mappers; configure_mappers(); "
        "print(sorted(Base.metadata.tables))"
    )
    out = subprocess.run(  # noqa: S603 (fixed command, no outside input)
        [sys.executable, "-c", code],
        capture_output=True,
        text=True,
        check=True,
        cwd=APP_DIR.parent,
    ).stdout
    assert "agent_suggestion" in out and "scorecard_line" in out


def test_the_forecast_never_reaches_a_score_or_pay() -> None:
    # Plain BRD section 7: the Forecast Agent's projections "are never used in
    # any pay calculation". Scores, the lock and (from release 3) pay live in
    # app/scorecards; none of it may read the forecast or its snapshots.
    offenders = [
        str(path.relative_to(APP_DIR))
        for path in (APP_DIR / "scorecards").rglob("*.py")
        if re.search(
            r"forecast_(agent|method|task|routes)|ScorecardForecast|ForecastNote",
            path.read_text(encoding="utf-8"),
        )
    ]
    assert offenders == [], f"Score or pay code reads the forecast: {offenders}"


def test_no_ai_model_is_in_the_pay_path() -> None:
    # CLAUDE.md section 3: "No AI model in the pay path"; plain BRD section 13:
    # "The AI models draft and explain; they never compute a rupee". The
    # engine, its rules and the pay gate (app/reward, plan R3-1A), and the
    # ratings the gate waits for and the "what" score (app/ratings, plan
    # R3-2A), import nothing from the agents, the model gateway or the voice
    # assistant, and nothing in them reads the forecast.
    offenders = [
        str(path.relative_to(APP_DIR))
        for folder in ("reward", "ratings")
        for path in (APP_DIR / folder).rglob("*.py")
        if re.search(
            r"from app\.(agents|voice)|import app\.(agents|voice)|gateway|ScorecardForecast",
            path.read_text(encoding="utf-8"),
        )
    ]
    assert offenders == [], f"Pay code reaches an AI model or the forecast: {offenders}"


def test_enable_history_never_reaches_pay() -> None:
    # A-220, A-221: ENABLE's goals, reviews and final ratings are history for
    # people to read, never inputs. The engine and its rules, the pay gate,
    # the bonus, pay access and the ratings the gate waits for read none of it.
    offenders = [
        str(path.relative_to(APP_DIR))
        for folder in ("reward", "ratings", "bonus", "pay")
        for path in (APP_DIR / folder).rglob("*.py")
        if re.search(
            r"app\.history|Enable[A-Z]\w+|enable_(goal|review|rating)",
            path.read_text(encoding="utf-8"),
        )
    ]
    assert offenders == [], f"Pay code reads the ENABLE history: {offenders}"


def test_only_the_accrual_reads_the_forecast_and_the_payout_never_reaches_it() -> None:
    # Plan R3-3B (A-229, A-230): the projected pool and the quarterly accrual
    # use the Forecast Agent's score for the books and for planning, so exactly
    # one module of the bonus reads the forecast. The run, the payouts, the
    # pool a run keeps and the bonus's reading never read it, or import that
    # module (plain BRD section 7: "never used in any pay calculation").
    forecast = r"forecast_(agent|method|task|routes)|ScorecardForecast|ForecastNote"
    offenders = [
        str(path.relative_to(APP_DIR))
        for path in (APP_DIR / "bonus").rglob("*.py")
        if path.name != "accrual.py" and re.search(forecast, path.read_text(encoding="utf-8"))
    ]
    assert offenders == [], f"The bonus reads the forecast outside the accrual: {offenders}"
    pay_path = ("payout.py", "pool_run.py", "pool.py", "eligibility.py", "reading.py", "changes.py")
    importers = [
        name
        for name in pay_path
        if re.search(
            r"app\.bonus\.accrual|from app\.bonus import [^\n]*\baccrual\b",
            (APP_DIR / "bonus" / name).read_text(encoding="utf-8"),
        )
    ]
    assert importers == [], f"The pay path imports the accrual: {importers}"


def test_past_years_are_never_read_for_access() -> None:
    # PAST_YEAR_TABLES keep a grade and manager from ENABLE; access is
    # worked out from the access map only (CLAUDE.md section 3).
    offenders = [
        str(path.relative_to(APP_DIR))
        for path in (APP_DIR / "platform").rglob("access*.py")
        if re.search(
            r"app\.history|Enable[A-Z]\w+|enable_person_year\b|enable_review\b",
            path.read_text(encoding="utf-8"),
        )
    ]
    assert offenders == [], f"Access reads the ENABLE history: {offenders}"


def test_protected_characteristics_are_read_only_by_the_fairness_test() -> None:
    # CLAUDE.md section 3: protected characteristics "are never agent inputs;
    # used only afterwards in the bias test" (plain BRD section 11; AGT-13 *;
    # A-252, A-253). Gender, birth date and location come only through
    # PeopleDirectory.characteristics, which only app/fairness calls; no agent
    # (Alex and the Calibration Agent included) imports the fairness test,
    # and the fairness test imports no agent.
    readers = [
        str(path.relative_to(APP_DIR))
        for path in APP_DIR.rglob("*.py")
        if path.relative_to(APP_DIR).parts[0] != "fairness"
        and re.search(r"\.characteristics\(", path.read_text(encoding="utf-8"))
    ]
    assert readers == [], f"Protected characteristics read outside the fairness test: {readers}"
    agents = [
        str(path.relative_to(APP_DIR))
        for folder in ("agents", "voice")
        for path in (APP_DIR / folder).rglob("*.py")
        if re.search(r"app\.fairness|\.characteristics\b", path.read_text(encoding="utf-8"))
    ]
    assert agents == [], f"An agent reaches the fairness test: {agents}"
    fairness = [
        str(path.relative_to(APP_DIR))
        for path in (APP_DIR / "fairness").rglob("*.py")
        if re.search(r"app\.(agents|voice)|gateway", path.read_text(encoding="utf-8"))
    ]
    assert fairness == [], f"The fairness test reaches an agent: {fairness}"


def test_the_calibration_agent_sits_beside_the_ratings() -> None:
    # Plan R3-2C: the evidence pack, its flags and the skew are the
    # Calibration Agent's (app/agents); the ratings never import them, so a
    # rating, the room and the lock work the same with the agent off (R-07).
    offenders = [
        str(path.relative_to(APP_DIR))
        for path in (APP_DIR / "ratings").rglob("*.py")
        if re.search(
            r"calibration_(evidence|task|routes\b)|stand_in_calibration",
            path.read_text(encoding="utf-8"),
        )
        and "app.agents" in path.read_text(encoding="utf-8")
    ]
    assert offenders == [], f"The ratings import the Calibration Agent: {offenders}"


def test_the_increment_agent_sits_beside_the_salary_review() -> None:
    # Plan R3-4C (A-262 to A-264; Developer BRD 6.8 *: "The Matrix Builder is a
    # deterministic optimiser inside the Reward engine, not an LLM. The
    # Increment Agent only prepares options and explains them"). The matrix,
    # its builds and approvals, the engine and the pay records never import
    # the agent, so the review works the same with it off (R-07), and no
    # number it says can reach pay.
    offenders = [
        str(path.relative_to(APP_DIR))
        for folder in ("salary_review", "reward", "pay", "bonus")
        for path in (APP_DIR / folder).rglob("*.py")
        if re.search(
            r"increment_(agent|task|routes|briefing)\b|stand_in_increment",
            path.read_text(encoding="utf-8"),
        )
    ]
    assert offenders == [], f"Pay code imports the Increment Agent: {offenders}"


def test_the_increment_agent_reads_no_protected_characteristic() -> None:
    # AGT-13 *, A-263: the pay-equity flags compare job, grade, rating and
    # compa-ratio only; gender, age and location stay with the fairness test.
    for name in (
        "increment_agent.py",
        "increment_task.py",
        "increment_briefing.py",
        "stand_in_increment.py",
    ):
        text = (APP_DIR / "agents" / name).read_text(encoding="utf-8")
        assert not re.search(
            r"app\.fairness|characteristics|\bgender\b|birth_date|date_of_birth|\blocation\b",
            text,
        ), name


def test_committee_packs_reach_no_model_and_alex_reads_only_their_status() -> None:
    # Plan R3-5C (A-301, A-305): a pack's figures are copied from each plan's
    # records and the total-compensation calculation, never from a model; the
    # packs import no agent, gateway or voice. Alex reads where the packs
    # stand through app.packs.status alone, which reads no figure section and
    # no fairness test (A-305: status only), like the access rules it uses.
    packs = [
        str(path.relative_to(APP_DIR))
        for path in (APP_DIR / "packs").rglob("*.py")
        if re.search(r"app\.(agents|voice)|gateway", path.read_text(encoding="utf-8"))
    ]
    assert packs == [], f"Committee packs reach a model: {packs}"
    voice = [
        str(path.relative_to(APP_DIR))
        for path in (APP_DIR / "voice").rglob("*.py")
        # Any reference to app.packs except its status module, in either spelling
        # ("from app.packs import status", "app.packs.status").
        if re.search(
            r"app\.packs(?!\.status\b| import status(?: as \w+)?[ \t]*$)",
            path.read_text(encoding="utf-8"),
            re.M,
        )
    ]
    assert voice == [], f"Alex reaches a pack's figures: {voice}"
    for name in ("status.py", "access.py"):
        text = (APP_DIR / "packs" / name).read_text(encoding="utf-8")
        assert not re.search(r"app\.fairness|app\.packs import [^\n]*\bsections\b", text), name
        assert not re.search(r"from app\.packs import (sections|service|workbook)", text), name
