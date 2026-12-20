"""Disputes of a released rating (plan R3-2A; plain BRD sections 4 and 8;
Developer BRD 5.3 *; owner's answers A-197, and A-321 and A-322 of plan R3-2D
slice 3, the Calibration Authority Matrix's S8 and 10c).

- The person disputes within `rating_dispute_working_days` working days of
  the ratings release date (10, P-07), saying which evidence they think was
  missed; one dispute per rating.
- The CPO appoints a panel: an HRBP and a senior leader (A-322: the HRBP
  covers no unit of the person and acknowledged no change and raised no
  concern on the rating; the leader is of grade ELT or heads a department,
  is not above the person and gave no version of the rating). The panel's
  HRBP records the outcome after hearing the person and the manager, the
  rating upheld or amended, with a reason, naming the senior leader; it is
  final. For a head of department or above the Group CEO decides alone.
- The manager gives a statement (the matrix's S8); they see only the case's
  state and their own statement.
- While a case is open (raised, with a panel, or an A-197 escalation still
  waiting) the rating cannot change except by the case, and `is_open` keeps
  the person's pay from release (R3-3 and R3-4 ask it; O4 parked). An
  amended rating is a new version; the original is kept.
- Cases from before A-321 keep their columns: one the HRBP decided is over
  (no escalation now); one escalated to the CPO waits for a panel like a
  raised one.

Moves go through RATING_DISPUTE_MACHINE (who, when, why, audited).
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime, time

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform import audit, notifications, runtime_settings, workflow
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import (
    ELT_GRADE,
    KIND_RATING_DISPUTE,
    KIND_RATING_DISPUTE_OUTCOME,
    KIND_RATING_DISPUTE_PANEL,
    KIND_RATING_DISPUTE_STATEMENT,
    KIND_RATING_DISPUTE_SUMMARY,
    AccessMapPolicy,
)
from app.platform.problems import FieldError, ProblemError
from app.platform.workflow import RATING_DISPUTE_MACHINE
from app.platform.working_days import PAKISTAN, add_working_days_now
from app.ratings import cycle
from app.ratings.models import (
    DISPUTE_OPEN,
    RATING_CODES,
    Rating,
    RatingConcern,
    RatingDispute,
    RatingScrutiny,
    RatingVersion,
)

OUTCOME_WORDS = {"stands": "the rating is upheld", "changed": "the rating is amended"}
STATUS_WORDS = {
    "raised": "Waiting for a panel",
    "panel": "With the panel",
    "decided": "Decided by the HRBP",
    "escalated": "Waiting for a panel",
    "closed": "Closed",
}
STATEMENT_MAX = 4000


def resource(
    kind: str, person_ref: str, year: int | None = None, author: str | None = None
) -> Resource:
    return Resource(
        DataClass.RATINGS,
        subject_person_ref=person_ref,
        unit_ref=None,
        kind=kind,
        author_person_ref=author,
        plan_year=year,
    )


def may(
    policy: AccessMapPolicy,
    actor: Actor,
    action: Action,
    kind: str,
    person_ref: str,
    year: int | None = None,
    author: str | None = None,
) -> bool:
    return policy.check(actor, action, resource(kind, person_ref, year, author)).allowed


def read_rule(policy: AccessMapPolicy, actor: Actor, person_ref: str, year: int) -> str | None:
    """The rule the actor reads this person's dispute file by; None when they may not."""
    found = policy.check(actor, Action.READ, resource(KIND_RATING_DISPUTE, person_ref, year))
    return found.reason if found.allowed else None


def _days(session: Session) -> int:
    return int(runtime_settings.get(session, "rating_dispute_working_days"))


def deadline_after(session: Session, day: date, days: int | None = None) -> date:
    """The last day of the working days counted from the day after `day`."""
    start = datetime.combine(day, time(12), PAKISTAN)
    count = _days(session) if days is None else days
    return add_working_days_now(session, start, count).astimezone(PAKISTAN).date()


def dispute_by(session: Session, year: int) -> date | None:
    """The last day a released rating of the year may be disputed."""
    from app.pay import release

    found = release.dates(session, year).ratings
    return None if found is None else deadline_after(session, found.release_on)


def outcome_by(session: Session, dispute: RatingDispute) -> date:
    """The outcome's time-box (S8, A-319): working days from the filing."""
    days = int(runtime_settings.get(session, "rating_stage_s8_working_days"))
    return deadline_after(session, dispute.raised_at.astimezone(PAKISTAN).date(), days)


def of_rating(session: Session, rating_id) -> RatingDispute | None:  # noqa: ANN001 (a UUID)
    return session.scalar(select(RatingDispute).where(RatingDispute.rating_id == rating_id))


def is_open(session: Session, year: int, person_ref: str) -> bool:
    """Whether a dispute keeps the person's rating, and the pay that depends
    on it, frozen (A-197, A-321): raised, with a panel, or escalated."""
    state = cycle.state_of(session, year, person_ref)
    found = of_rating(session, state.rating.id) if state.rating else None
    return found is not None and found.status in DISPUTE_OPEN


def decided_by_group_ceo(policy: AccessMapPolicy, dispute: RatingDispute, person_ref: str) -> bool:
    """For a head of department or above the Group CEO decides alone (A-321),
    unless a panel was appointed before they became one."""
    return dispute.panel_hrbp_person_ref is None and policy.senior(person_ref)


def _tell(
    session: Session,
    people: list[str],
    *,
    kind: str,
    title: str,
    body: str,
    year: int,
    person_ref: str,
    dispute: RatingDispute,
) -> None:
    for ref in dict.fromkeys(p for p in people if p):
        link = (
            f"/ratings?year={year}"
            if ref == person_ref
            else f"/ratings?tab=disputes&year={year}&person={person_ref}"
        )
        notifications.notify(
            session,
            recipient=ref,
            kind=kind,  # type: ignore[arg-type]
            title=title,
            body=body,
            link_path=link,
            subject_type="rating_dispute",
            subject_id=str(dispute.id),
        )


def _invalid(field: str, code: str, message: str) -> ProblemError:
    return ProblemError(
        422,
        code,
        "Some answers need changing.",
        [FieldError(field=field, code=code, message=message)],
    )


def _name(ref: str | None) -> str:
    from app.platform.people_source import get_people_directory

    person = get_people_directory().get(ref) if ref else None
    return person.display_name if person else (ref or "")


def _case(
    policy: AccessMapPolicy, actor: Actor, year: int, person_ref: str
) -> tuple[cycle.PersonState, RatingDispute]:
    """The person's case, or 404 for anyone who may not read it."""
    if read_rule(policy, actor, person_ref, year) is None:
        raise ProblemError(404, "not_found")
    state = cycle.state_of(policy.session, year, person_ref)
    dispute = of_rating(policy.session, state.rating.id) if state.rating else None
    if dispute is None:
        raise ProblemError(404, "not_found")
    return state, dispute


# ---- raising (the person) -----------------------------------------------------------------


def raise_dispute(
    policy: AccessMapPolicy, actor: Actor, *, year: int, reason: str
) -> RatingDispute:
    session = policy.session
    me = actor.person_ref
    if not may(policy, actor, Action.CREATE, KIND_RATING_DISPUTE, me, year):
        raise ProblemError(404, "not_found")
    state = cycle.state_of(session, year, me)
    if state.rating is None or not cycle.released(session, year):
        raise ProblemError(409, "not_released", "Your rating is not released yet.")
    if of_rating(session, state.rating.id) is not None:
        raise ProblemError(409, "disputed_already", "You have disputed this rating already.")
    deadline = dispute_by(session, year)
    if deadline is None or cycle.today() > deadline:
        raise ProblemError(
            409,
            "dispute_too_late",
            f"A rating may be disputed within {_days(session)} working days of its release.",
        )
    reason = (reason or "").strip()
    if not reason:
        raise _invalid("reason", "reason_required", "Required.")
    dispute = RatingDispute(rating_id=state.rating.id, status="raised", reason=reason)
    session.add(dispute)
    session.flush()
    workflow.apply(
        session,
        policy,
        RATING_DISPUTE_MACHINE,
        subject_id=dispute.id,
        state=None,
        name="raise",
        actor=actor,
        resource=resource(KIND_RATING_DISPUTE, me, year),
        reason=reason,
    )
    senior = policy.senior(me)
    deciders = policy.people_with_role(Role.GROUP_CEO if senior else Role.CPO)
    _tell(
        session,
        deciders,
        kind="rating_dispute_raised",
        title=f"{_name(me)} disputes their {year} rating",
        body=(
            "As a head of department or above, the Group CEO decides it."
            if senior
            else "Appoint a panel: an HRBP and a senior leader not involved in the rating."
        )
        + " The rating and the pay that depends on it stay frozen until the outcome.",
        year=year,
        person_ref=me,
        dispute=dispute,
    )
    manager = policy.manager_of(me)
    if manager:
        _tell(
            session,
            [manager],
            kind="rating_dispute_statement",
            title=f"{_name(me)} disputes their {year} rating: your statement",
            body="Give the panel your statement on the rating. You see only the case's state "
            "and your statement.",
            year=year,
            person_ref=me,
            dispute=dispute,
        )
    return dispute


# ---- the panel (the CPO appoints, A-321, A-322) ------------------------------------------------


@dataclass(frozen=True)
class Candidates:
    hrbps: list[str]
    leaders: list[str]


def _involved(session: Session, rating_id) -> tuple[set[str], set[str]]:  # noqa: ANN001
    """Who gave a version of the rating; who acknowledged a change on it or
    raised a concern on it."""
    versions = set(
        session.scalars(
            select(RatingVersion.changed_by).where(RatingVersion.rating_id == rating_id)
        )
    )
    acknowledged = set(
        session.scalars(
            select(RatingScrutiny.acknowledged_by).where(
                RatingScrutiny.rating_id == rating_id, RatingScrutiny.acknowledged_by.is_not(None)
            )
        )
    )
    concerned = set(
        session.scalars(select(RatingConcern.raised_by).where(RatingConcern.rating_id == rating_id))
    )
    return versions, acknowledged | concerned


def candidates(policy: AccessMapPolicy, state: cycle.PersonState) -> Candidates:
    """Who may sit on the person's panel (A-322), strictly as written."""
    from app.platform.models import AccessMapEntry

    person = state.person_ref
    entry = state.entry or policy.entry(person)
    unit = entry.unit_ref if entry else None
    versions, hrbp_involved = (
        _involved(policy.session, state.rating.id) if state.rating else (set(), set())
    )
    hrbps = [
        ref
        for ref in policy.people_with_role(Role.HRBP)
        if ref != person
        and unit not in policy.units_covered_as(ref, Role.HRBP)
        and ref not in hrbp_involved
    ]
    elt = set(
        policy.session.scalars(
            select(AccessMapEntry.person_ref).where(AccessMapEntry.grade == ELT_GRADE)
        )
    )
    leaders = [
        ref
        for ref in sorted(elt | policy.heads_of_department())
        if ref != person and person not in policy.line_of(ref) and ref not in versions
    ]
    return Candidates(hrbps=hrbps, leaders=leaders)


def appoint_panel(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    hrbp_ref: str,
    leader_ref: str,
) -> RatingDispute:
    session = policy.session
    state, dispute = _case(policy, actor, year, person_ref)
    if not may(policy, actor, Action.APPROVE, KIND_RATING_DISPUTE_PANEL, person_ref, year):
        if policy.senior(person_ref) and Role.CPO in actor.roles:
            raise ProblemError(
                409,
                "group_ceo_decides",
                "For a head of department or above the Group CEO decides; no panel sits.",
            )
        raise ProblemError(403, "forbidden", "The CPO appoints the panel.")
    if dispute.status not in ("raised", "escalated"):
        raise ProblemError(409, "invalid_transition", "This dispute has a panel already.")
    found = candidates(policy, state)
    if hrbp_ref not in found.hrbps:
        raise _invalid(
            "hrbp", "hrbp_not_eligible", "Choose an HRBP who is not involved in this rating."
        )
    if leader_ref not in found.leaders:
        raise _invalid(
            "leader",
            "leader_not_eligible",
            "Choose a senior leader outside the person's reporting line and the rating.",
        )
    dispute.status = workflow.apply(
        session,
        policy,
        RATING_DISPUTE_MACHINE,
        subject_id=dispute.id,
        state=dispute.status,
        name="appoint_panel",
        actor=actor,
        resource=resource(KIND_RATING_DISPUTE_PANEL, person_ref, year),
    )
    dispute.panel_hrbp_person_ref = hrbp_ref
    dispute.panel_leader_person_ref = leader_ref
    dispute.panel_appointed_by = actor.person_ref
    dispute.panel_appointed_at = datetime.now(UTC)
    session.flush()
    policy.forget_panels()
    for member, other in ((hrbp_ref, leader_ref), (leader_ref, hrbp_ref)):
        _tell(
            session,
            [member],
            kind="rating_dispute_panel",
            title=f"You sit on the panel for {_name(person_ref)}'s {year} dispute",
            body=f"With {_name(other)}. The panel reads the evidence pack and the change log "
            "and hears the person and the manager; the HRBP records the outcome.",
            year=year,
            person_ref=person_ref,
            dispute=dispute,
        )
    _tell(
        session,
        [person_ref],
        kind="rating_dispute_panel",
        title=f"A panel will hear your {year} dispute",
        body=f"{_name(hrbp_ref)} (HRBP) and {_name(leader_ref)}.",
        year=year,
        person_ref=person_ref,
        dispute=dispute,
    )
    return dispute


# ---- the manager's statement ------------------------------------------------------------------


def give_statement(
    policy: AccessMapPolicy, actor: Actor, *, year: int, person_ref: str, statement: str
) -> RatingDispute:
    session = policy.session
    _, dispute = _case(policy, actor, year, person_ref)
    if not may(policy, actor, Action.EDIT, KIND_RATING_DISPUTE_STATEMENT, person_ref, year):
        raise ProblemError(403, "forbidden", "The person's manager gives the statement.")
    if dispute.status not in DISPUTE_OPEN:
        raise ProblemError(409, "dispute_closed", "This dispute is closed.")
    if dispute.statement_by is not None:
        raise ProblemError(409, "statement_given", "The statement is given already.")
    statement = (statement or "").strip()
    if not statement:
        raise _invalid("statement", "statement_required", "Required.")
    if len(statement) > STATEMENT_MAX:
        raise _invalid("statement", "statement_too_long", f"At most {STATEMENT_MAX:,} characters.")
    dispute.statement = statement
    dispute.statement_by = actor.person_ref
    dispute.statement_at = datetime.now(UTC)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="rating_dispute",
        subject_id=str(dispute.id),
        detail={"person": person_ref, "move": "statement"},
    )
    return dispute


# ---- the outcome (the panel's HRBP, or the Group CEO) -------------------------------------------


def _new_version(
    session: Session,
    state: cycle.PersonState,
    *,
    code: str | None,
    reason: str,
    step: str,
    by: str,
) -> RatingVersion:
    current = state.current
    if code not in RATING_CODES:
        raise _invalid("code", "code_unknown", "Choose EE, ME, NI or U.")
    if current is not None and current.code == code:
        raise _invalid("code", "code_unchanged", f"The rating is {code} already.")
    version = RatingVersion(
        rating_id=state.rating.id,  # type: ignore[union-attr]
        version_no=(current.version_no + 1) if current else 1,
        code=code,
        reason=reason,
        step=step,
        # The score kept at the lock: the results it read do not change after it.
        what_calculation_id=state.rating.locked_what_calculation_id,  # type: ignore[union-attr]
        changed_by=by,
    )
    session.add(version)
    session.flush()
    audit.record(
        session,
        who=audit.person(by),
        action="change",
        subject_type="rating",
        subject_id=str(state.rating.id),  # type: ignore[union-attr]
        reason=reason,
        detail={
            "person": state.person_ref,
            "step": step,
            "code": code,
            "from": current.code if current else None,
            "version": version.version_no,
        },
    )
    return version


def decide(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    outcome: str,
    code: str | None,
    reason: str,
) -> RatingDispute:
    """The outcome, final (A-321): the panel's HRBP records it, naming the
    senior leader; the Group CEO decides alone for a head of department or above."""
    session = policy.session
    state, dispute = _case(policy, actor, year, person_ref)
    by_ceo = decided_by_group_ceo(policy, dispute, person_ref)
    if not may(
        policy,
        actor,
        Action.APPROVE,
        KIND_RATING_DISPUTE_OUTCOME,
        person_ref,
        year,
        author=dispute.panel_hrbp_person_ref,
    ):
        raise ProblemError(
            403,
            "forbidden",
            "The Group CEO decides this dispute."
            if by_ceo
            else "The panel's HRBP records the outcome.",
        )
    if dispute.status not in DISPUTE_OPEN or (not by_ceo and dispute.status != "panel"):
        raise ProblemError(
            409,
            "invalid_transition",
            "This dispute is closed."
            if dispute.status not in DISPUTE_OPEN
            else "The CPO has not appointed a panel yet.",
        )
    if outcome not in OUTCOME_WORDS:
        raise _invalid("outcome", "outcome_unknown", "Choose whether the rating is upheld.")
    reason = (reason or "").strip()
    if not reason:
        raise _invalid("reason", "reason_required", "Required.")
    if outcome == "changed":
        _new_version(session, state, code=code, reason=reason, step="dispute", by=actor.person_ref)
    dispute.status = workflow.apply(
        session,
        policy,
        RATING_DISPUTE_MACHINE,
        subject_id=dispute.id,
        state=dispute.status,
        name="decide_senior" if by_ceo else "decide",
        actor=actor,
        resource=resource(
            KIND_RATING_DISPUTE_OUTCOME, person_ref, year, author=dispute.panel_hrbp_person_ref
        ),
        reason=reason,
    )
    dispute.final_by = actor.person_ref
    dispute.final_outcome = outcome
    dispute.final_reason = reason
    dispute.final_at = datetime.now(UTC)
    session.flush()
    who = (
        "the Group CEO"
        if by_ceo
        else f"the panel ({_name(dispute.panel_hrbp_person_ref)} and "
        f"{_name(dispute.panel_leader_person_ref)})"
    )
    _tell(
        session,
        [
            person_ref,
            policy.manager_of(person_ref) or "",
            dispute.panel_leader_person_ref or "",
            *policy.people_with_role(Role.CPO),
        ],
        kind="rating_dispute_closed",
        title=f"{year} dispute closed: {OUTCOME_WORDS[outcome]}",
        body=f"Decided by {who}. The outcome is final.",
        year=year,
        person_ref=person_ref,
        dispute=dispute,
    )
    return dispute


# ---- the lists --------------------------------------------------------------------------


def visible(
    policy: AccessMapPolicy, actor: Actor, year: int
) -> list[tuple[str, RatingDispute, str]]:
    """Disputes of the year the actor may read, other than their own, newest
    first, each with the rule it is read by."""
    rows = policy.session.execute(
        select(Rating.person_ref, RatingDispute)
        .join(Rating, Rating.id == RatingDispute.rating_id)
        .where(Rating.plan_year == year)
        .order_by(RatingDispute.raised_at.desc())
    )
    found = []
    for ref, dispute in rows:
        if ref == actor.person_ref:
            continue
        rule = read_rule(policy, actor, ref, year)
        if rule is not None:
            found.append((ref, dispute, rule))
    return found


@dataclass(frozen=True)
class Summary:
    """The year's disputes in total (the matrix 10c), never a name."""

    raised: int
    waiting_for_panel: int
    with_panel: int
    upheld: int
    amended: int
    by_group_ceo: int


def may_read_summary(policy: AccessMapPolicy, actor: Actor) -> bool:
    found = Resource(
        DataClass.RATINGS, subject_person_ref=None, unit_ref=None, kind=KIND_RATING_DISPUTE_SUMMARY
    )
    return policy.check(actor, Action.READ, found).allowed


def summary(session: Session, year: int) -> Summary:
    rows = session.scalars(
        select(RatingDispute)
        .join(Rating, Rating.id == RatingDispute.rating_id)
        .where(Rating.plan_year == year)
    ).all()
    waiting = sum(1 for d in rows if d.status in ("raised", "escalated"))
    results = [d.final_outcome or d.outcome for d in rows if d.status in ("decided", "closed")]
    return Summary(
        raised=len(rows),
        waiting_for_panel=waiting,
        with_panel=sum(1 for d in rows if d.status == "panel"),
        upheld=results.count("stands"),
        amended=results.count("changed"),
        by_group_ceo=sum(
            1
            for d in rows
            if d.status == "closed" and d.panel_hrbp_person_ref is None and d.escalated_at is None
        ),
    )
