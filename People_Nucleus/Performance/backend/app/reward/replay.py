"""The nightly replay of a sample of calculations (F72; NFR-09 *: "a nightly
job replays a sample and alerts on any difference"; A-162).

Each night at 03:00 Pakistan time the worker replays a random sample of the
stored calculations (`calc_replay_sample_size`, 50 to start) and records the
run. A difference tells Rewards and the CPO and writes an audit entry; a
clean run is recorded without a notice. A record that cannot be replayed (a
rule or calculator version gone) is listed as skipped, with why.
"""

from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.platform import audit, notifications, runtime_settings
from app.platform.access import Role
from app.platform.access_policy import AccessMapPolicy
from app.reward import engine
from app.reward.models import Calculation, CalculationReplayRun


def sample(session: Session, size: int) -> list[Calculation]:
    return list(session.scalars(select(Calculation).order_by(func.random()).limit(size)))


def run(
    session: Session, *, trigger: str = "nightly", by: str | None = None
) -> CalculationReplayRun:
    started = datetime.now(UTC)
    size = int(runtime_settings.get(session, "calc_replay_sample_size"))
    matched = 0
    differed: list[dict[str, str | None]] = []
    skipped: list[dict[str, str | None]] = []
    picked = sample(session, size)
    for record in picked:
        result = engine.replay(session, record)
        if result.matched:
            matched += 1
        elif result.matched is None:
            skipped.append({"calculation_id": result.calculation_id, "why": result.why})
        else:
            differed.append(
                {
                    "calculation_id": result.calculation_id,
                    "kind": record.kind,
                    "expected": result.expected,
                    "actual": result.actual,
                    "why": result.why,
                }
            )
    row = CalculationReplayRun(
        trigger=trigger,
        started_at=started,
        finished_at=datetime.now(UTC),
        sampled=len(picked),
        matched=matched,
        differed=differed,
        skipped=skipped,
        run_by=by,
    )
    session.add(row)
    session.flush()
    if differed:
        audit.record(
            session,
            who=audit.person(by) if by else audit.SYSTEM,
            action="create",
            subject_type="calculation_replay_run",
            subject_id=str(row.id),
            detail={"sampled": len(picked), "matched": matched, "differed": differed},
        )
        policy = AccessMapPolicy(session)
        recipients = policy.people_with_role(Role.REWARDS) + policy.people_with_role(Role.CPO)
        count = len(differed)
        for person in dict.fromkeys(recipients):
            notifications.notify(
                session,
                recipient=person,
                kind="calculation_replay_differs",
                title="A calculation did not replay the same",
                body=(
                    f"Last night's check found {count} calculation"
                    f"{'s' if count != 1 else ''} giving a different result on replay."
                ),
                link_path="/reward-rules/checks",
                subject_type="calculation_replay_run",
                subject_id=str(row.id),
            )
    return row


def runs(session: Session, limit: int = 30) -> list[CalculationReplayRun]:
    return list(
        session.scalars(
            select(CalculationReplayRun)
            .order_by(CalculationReplayRun.started_at.desc())
            .limit(limit)
        )
    )
