"""Development commands:

python -m app.platform.stand_in load
    Seeds the made-up role mapping and fills the access map from the
    made-up organisation, in the database PERF_DATABASE_URL points at.

python -m app.platform.stand_in clear-test-years
    Removes scorecards, team KPIs and KPIs for plan years 2030 and later,
    which the browser tests use, so every run starts clean. Years people
    actually work in (2027) are never touched. The audit log and workflow
    history are append-only and keep their entries.

python -m app.platform.stand_in run-reminders [YYYY-MM-DD]
    Runs the daily reminders job once (plan 3B), as if it were 08:00
    Pakistan time on the given day (today if none), and prints what it sent.
    For trying nudges without waiting five working days. The worker runs the
    real job every day.

python -m app.platform.stand_in expire-transcripts
    Runs the daily transcript expiry once (plan R2-2B): deletes check-in
    transcripts older than the transcript_keep_days setting and prints how
    many. The worker runs it every day at 04:30 Pakistan time.

python -m app.platform.stand_in check-audit
    Runs the daily audit-chain check once (plan 3C) and prints the result.
    The worker runs it every day at 04:00 Pakistan time.

python -m app.platform.stand_in record-forecasts
    Runs the daily forecast snapshot once (plan R2-3C): keeps each published
    scorecard's forecast for each newly closed month, for the Forecast
    Agent's track record, and tells Finance when the JazzWorld ELT note can
    be drafted. Prints how many it kept. The worker runs it every day at
    05:00 Pakistan time.

python -m app.platform.stand_in load-results PLAN_YEAR [YYYY-MM]
    Loads made-up scorecard results (plan R2-3A) for the plan year's
    published scorecards, up to the given month (December if none): the data
    warehouse's provisional year-to-date numbers, which count at once, and
    Finance's closed monthly ones (and the full year in December), which wait
    for a Finance person's check. Numbers already loaded are skipped, so it
    can be run again. Only ever run by hand, never as a job (A-71).

python -m app.platform.stand_in load-pay-data [PLAN_YEAR]
    Loads made-up reference files for pay (plan R3-1C) through the same
    checks as an upload: a benchmark version and a commission list for the
    current quarter, each loaded by one Rewards person and approved by
    another, and the VEON Group scorecard for the plan year (the year goal
    setting is for if none), loaded by Finance with year results that wait
    for a second Finance person. Run again, it adds a new benchmark version
    and commission list; an existing VEON scorecard is left as it is.
python -m app.platform.stand_in load-plan-year PLAN_YEAR
    Starts the plan year in draft with the BRD's confirmed 2025 rules
    (plan R3-1A; A-159), as Rewards' made-up head (P032). The compa-ratio
    reference and the salary-review budget stay empty: the BRD gives none.

python -m app.platform.stand_in try-pay PLAN_YEAR
    Sets up pay access and holds for trying plan R3-1B on the made-up
    organisation: the plan year (if missing), the salary-review window open
    from yesterday for 30 days, today's ratings and pay release dates for the
    year (as the CPO, P002), and an open hold on Saad Ahmed's (P016) bonus
    (as Compliance, P050). Run again, it moves the window and dates to today.

python -m app.platform.stand_in try-bonus PLAN_YEAR
    Sets up a made-up year whose pay gate is open, for trying plan R3-3A:
    the 2025 rules with the two missing answers made up, the three approvals
    and the CPO's approval (through the services), every scorecard the bonus
    reads locked with the BRD's 2025 scores and a locked rating for everyone
    with a manager (written straight in). Refused for a year that already
    has scorecards or ratings; run again, it changes nothing.

python -m app.platform.stand_in try-salary-review PLAN_YEAR
    Sets up a made-up year with a final merit matrix build, for trying plans
    R3-4A and R3-4C: the year as try-bonus sets it up, a market benchmark if
    none is in force (as load-pay-data), and a final build with the default
    options A, B and C as Rewards' made-up head (P032). Run again, it adds a
    newer final build. Open Pay > Salary review as P032 or the CPO (P002).

python -m app.platform.stand_in load-enable-history FOLDER [PLAN_YEAR ...]
    Loads ENABLE's reports in FOLDER into the ENABLE history (I-12; A-218 to
    A-221) for the plan years given (2024, 2025 and 2026 if none), as the
    CPO. Only people in the access map are kept, by the P&O demo's refs
    (employee numbers never kept). Run again, a year's load replaces the one
    before. Prints counts only: the reports hold real people, so it runs on a
    developer's machine only, never in the test environment.

python -m app.platform.stand_in try-enable-history
    Loads made-up ENABLE reports for 2025 on the made-up organisation
    (app/platform/stand_in/enable_try.py): Zain Abbas's (P024) goals, a team
    goal from Imran Chaudhry (P020), his H1 and H2 reviews and his final
    rating, through the same importer as the real reports. Run again, it
    replaces the year's earlier load.

python -m app.platform.stand_in replay-calculations
    Runs the nightly replay of a sample of calculations once (plan R3-1A;
    A-162) and prints the result. The worker runs it every day at 03:00
    Pakistan time.
"""

import sys
from datetime import UTC, date, datetime

from app.config import get_settings
from app.db import SessionLocal
from app.platform.stand_in.load import clear_plan_years, load_stand_in

TEST_YEARS_FROM = 2030


def main(argv: list[str]) -> int:
    # Loading the made-up organisation, wiping test years or sending
    # reminders "as if" another day would damage a real database: refused
    # wherever the deployment checks apply (fail closed; security review),
    # except the test environment, which holds made-up data only (A-213).
    local_only = (
        ["load"],
        ["clear-test-years"],
        ["run-reminders"],
        ["load-results"],
        ["load-pay-data"],
        ["load-plan-year"],
        ["try-pay"],
        ["try-bonus"],
        ["try-salary-review"],
        ["load-enable-history"],
        ["try-enable-history"],
    )
    settings = get_settings()
    if argv[:1] in local_only and settings.deployed and not settings.open_test_environment:
        print(f"refused: '{argv[0]}' is for local development only (and the test environment)")
        return 3
    # ENABLE's reports hold real people: never loaded where the deployment
    # checks apply, the test environment included (made-up data only, A-213).
    if argv[:1] == ["load-enable-history"] and settings.deployed:
        print("refused: 'load-enable-history' reads real people: local development only")
        return 3
    if argv == ["load"]:
        with SessionLocal.begin() as session:
            mapped, people = load_stand_in(session)
        print(f"role mapping: {mapped} rows; access map: {people} people")
        return 0
    if argv == ["clear-test-years"]:
        with SessionLocal.begin() as session:
            removed = clear_plan_years(session, TEST_YEARS_FROM)
        print(f"plan years {TEST_YEARS_FROM}+: removed {removed}")
        return 0
    if argv[:1] == ["run-reminders"] and len(argv) <= 2:
        from app.goals import reminders

        day = date.fromisoformat(argv[1]) if len(argv) == 2 else None
        # 03:00 UTC is 08:00 Pakistan time, when the job runs.
        now = datetime(day.year, day.month, day.day, 3, 0, tzinfo=UTC) if day else None
        with SessionLocal.begin() as session:
            sent = reminders.run(session, now)
        print(
            f"nudges: {sent.nudges}; escalations: {sent.escalations}; "
            f"progress reminders: {sent.progress_reminders}; "
            f"weights reminders: {sent.weight_reminders}; "
            f"acceptance notices: {sent.acceptance_notices}; "
            f"feedback reminders: {sent.feedback_reminders}; "
            f"self-reflection prompts: {sent.self_reflection_prompts}; "
            f"upward invites: {sent.upward_invites}; "
            f"summary reminders: {sent.summary_reminders}; "
            f"check-in nudges: {sent.check_in_nudges}"
        )
        return 0
    if argv == ["check-audit"]:
        from app.platform import audit_check

        with SessionLocal.begin() as session:
            result = audit_check.run(session)
        verdict = "whole" if result.ok else f"broken at entry {result.broken_entry_id}"
        print(f"audit chain: {result.entries_checked} entries checked; {verdict}")
        return 0 if result.ok else 1
    if argv == ["expire-transcripts"]:
        from app.checkins import check_in_reminders

        with SessionLocal.begin() as session:
            deleted = check_in_reminders.expire_transcripts(session)
        print(f"transcripts expired: {deleted}")
        return 0
    if argv == ["record-forecasts"]:
        from app.agents import forecast_agent
        from app.platform.access_policy import AccessMapPolicy

        with SessionLocal.begin() as session:
            kept = forecast_agent.record_forecasts(AccessMapPolicy(session))
        print(f"forecasts kept: {kept}")
        return 0
    if argv[:1] == ["load-results"] and len(argv) in (2, 3) and argv[1].isdigit():
        from app.platform.access_policy import AccessMapPolicy
        from app.scorecards import results

        year = int(argv[1])
        month = date.fromisoformat(f"{argv[2]}-01") if len(argv) == 3 else date(year, 12, 1)
        with SessionLocal.begin() as session:
            added = results.load_feed(AccessMapPolicy(session), year, month)
        print(f"results loaded for {year} through {month:%Y-%m}: {added}")
        return 0
    if argv[:1] == ["load-pay-data"] and len(argv) <= 2 and all(a.isdigit() for a in argv[1:]):
        from app.platform.stand_in import pay_data
        from app.platform.units import default_plan_year
        from app.platform.working_days import PAKISTAN

        with SessionLocal.begin() as session:
            year = int(argv[1]) if len(argv) == 2 else default_plan_year(session)
            done = pay_data.load(session, year, datetime.now(PAKISTAN).date())
        print(
            f"benchmark version {done.benchmark_version} in force; "
            f"commission list {done.commission_quarter}: {done.commission_people} people; "
            f"VEON Group {year}: {done.veon_lines} lines, "
            f"{done.veon_results_waiting} results waiting for a Finance check"
        )
        return 0
    if argv[:1] == ["load-plan-year"] and len(argv) == 2 and argv[1].isdigit():
        from app.platform.stand_in import plan_year_rules

        with SessionLocal.begin() as session:
            kinds = plan_year_rules.load(session, int(argv[1]))
        print(f"plan year {argv[1]}: started in draft with {kinds} kinds of rules")
        return 0
    if argv[:1] == ["try-pay"] and len(argv) == 2 and argv[1].isdigit():
        from app.platform.stand_in import pay_try

        with SessionLocal.begin() as session:
            tried = pay_try.load(session, int(argv[1]))
        print(
            f"salary-review window {tried.window}; ratings and pay of {argv[1]} released "
            f"{tried.released_on}; hold on P016's bonus: "
            f"{'raised' if tried.hold_raised else 'already open'}"
        )
        return 0
    if argv[:1] == ["try-bonus"] and len(argv) == 2 and argv[1].isdigit():
        from app.platform.stand_in import bonus_try

        with SessionLocal.begin() as session:
            tried = bonus_try.load(session, int(argv[1]))
        if not tried.set_up:
            print(f"plan year {argv[1]}: the pay gate is open already; nothing changed")
        else:
            print(
                f"plan year {argv[1]}: approved; {tried.scorecards} scorecards locked; "
                f"{tried.ratings} ratings locked; the pay gate is open"
            )
        return 0
    if argv[:1] == ["try-salary-review"] and len(argv) == 2 and argv[1].isdigit():
        from app.platform.stand_in import salary_review_try

        with SessionLocal.begin() as session:
            tried = salary_review_try.load(session, int(argv[1]))
        print(
            f"plan year {argv[1]}: pay gate {'opened' if tried.gate_set_up else 'open already'}; "
            f"benchmark {'loaded' if tried.benchmark_loaded else 'in force already'}; final "
            f"build {tried.build_no}: {tried.budgets} budgets, {tried.in_matrix} people in the "
            "matrix (open Pay > Salary review as P032 or P002)"
        )
        return 0
    if argv[:1] == ["try-packs"] and len(argv) == 2 and argv[1].isdigit():
        from app.platform.stand_in import packs_try

        with SessionLocal.begin() as session:
            tried = packs_try.load(session, int(argv[1]))
        print(
            f"plan year {argv[1]}: final build {tried.build_no}, an option approved for "
            f"{tried.options_approved} of {tried.budgets} budgets; bonus run "
            f"{tried.bonus_run_no} "
            f"{'run and approved' if tried.bonus_run_made else 'in force already'}"
            " (open Pay > Committee packs as P032 or P002)"
        )
        return 0
    if argv[:1] == ["load-enable-history"] and len(argv) >= 2:
        from pathlib import Path

        from app.history import importer
        from app.platform.access import Role
        from app.platform.access_policy import AccessMapPolicy

        folder = Path(argv[1])
        if not folder.is_dir() or not all(a.isdigit() for a in argv[2:]):
            print("usage: load-enable-history FOLDER [PLAN_YEAR ...]")
            return 2
        years = sorted({int(a) for a in argv[2:]}) or list(importer.DEFAULT_YEARS)
        with SessionLocal.begin() as session:
            cpo = AccessMapPolicy(session).people_with_role(Role.CPO)
            if not cpo:
                print("refused: no one holds the CPO role in the access map")
                return 3
            ref_for = importer.refs_in_access_map(session)
            for year in years:
                done = importer.load_year(session, folder, year, ref_for, cpo[0])
                shown = ", ".join(f"{k} {v}" for k, v in done.counts.items())
                print(f"{year}{' (replaced)' if done.replaced else ''}: {shown}")
        return 0
    if argv == ["try-enable-history"]:
        from app.platform.stand_in import enable_try

        with SessionLocal.begin() as session:
            done = enable_try.load(session)
        shown = ", ".join(f"{k} {v}" for k, v in done.counts.items())
        print(f"{done.plan_year}{' (replaced)' if done.replaced else ''}: {shown}")
        return 0
    if argv == ["replay-calculations"]:
        from app.reward import replay

        with SessionLocal.begin() as session:
            run = replay.run(session, trigger="manual")
        print(
            f"calculations replayed: {run.sampled}; matched: {run.matched}; "
            f"differed: {len(run.differed)}; skipped: {len(run.skipped)}"
        )
        return 1 if run.differed else 0
    print(
        "usage: python -m app.platform.stand_in "
        "load | clear-test-years | run-reminders [YYYY-MM-DD] | check-audit | "
        "expire-transcripts | record-forecasts | load-results PLAN_YEAR [YYYY-MM] | "
        "load-pay-data [PLAN_YEAR] | load-plan-year PLAN_YEAR | try-pay PLAN_YEAR | "
        "try-bonus PLAN_YEAR | try-salary-review PLAN_YEAR | try-packs PLAN_YEAR | "
        "load-enable-history FOLDER [PLAN_YEAR ...] | "
        "try-enable-history | replay-calculations"
    )
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
