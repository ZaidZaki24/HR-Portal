"""The moves on ratings (plan R3-2A; plain BRD section 8; owner's answers
A-189 to A-199; the Calibration Authority Matrix, plan R3-2D, A-312 to
A-318): giving and changing a rating with a reason code and a comment, the
"how" by the person and the manager, a qualitative KPI's level, "not rated
this year", the HOD's department approval, the unit CXO's division approval,
the Group CEO's sign-off, the CPO's lock, sending a rating back, the
manager's answer when consulted, and the person's acknowledgement. The CPO's
proposed changes, disputes, hand-over notes and leave have their own modules.

- Every rating given is a new `rating_version` with its reason code, its
  comment (at least `rating_comment_min_chars`), its step and the "what"
  score worked out then (A-190, A-316); the first is never lost.
- Stage moves go through RATING_MACHINE (who, when, why, audited); a
  version is audited as a change of the rating.
- Access is the policy's (`access_policy`); the stage, the window and the
  lock are checked here, and a refused change says why in plain words.
"""

import hashlib
import uuid
from collections import Counter
from dataclasses import dataclass
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.goals.models import Kpi
from app.platform import audit, notifications, runtime_settings, workflow
from app.platform.access import Action, Actor, DataClass, Resource, Role
from app.platform.access_policy import (
    KIND_MANAGER_ASSESSMENT,
    KIND_RATING_ACKNOWLEDGEMENT,
    KIND_RATING_CONSULTATION,
    KIND_RATING_DEPARTMENT_MARK,
    KIND_RATING_EXCLUSION,
    KIND_RATING_KPI_LEVEL,
    KIND_RATING_PROPOSAL,
    KIND_RATING_SIGN_OFF,
    KIND_RATING_UNIT_MARK,
    KIND_RATING_YEAR,
    KIND_SELF_ASSESSMENT,
    AccessMapPolicy,
)
from app.platform.problems import FieldError, ProblemError
from app.platform.workflow import RATING_MACHINE
from app.ratings import cycle, guardrails, what
from app.ratings.models import (
    CHANGE_REASON_CODES,
    COMMENT_MAX,
    KPI_LEVELS,
    PROPOSAL_REASON_CODES,
    RATING_CODES,
    REASON_MAX,
    RESPONSE_MAX,
    Rating,
    RatingAcknowledgement,
    RatingAssessment,
    RatingConsultation,
    RatingDepartmentCalibration,
    RatingExclusion,
    RatingKpiLevel,
    RatingSendBack,
    RatingUnitCalibration,
    RatingVersion,
    RatingYearStep,
)

COMMENT_MIN_SETTING = "rating_comment_min_chars"


def resource(kind: str, person_ref: str | None, unit_ref: str | None = None) -> Resource:
    return Resource(DataClass.RATINGS, subject_person_ref=person_ref, unit_ref=unit_ref, kind=kind)


def allowed(
    policy: AccessMapPolicy, actor: Actor, action: Action, kind: str, person_ref: str | None
) -> bool:
    return policy.check(actor, action, resource(kind, person_ref)).allowed


def _refuse(policy: AccessMapPolicy, actor: Actor, person_ref: str, year: int, message: str):
    """403 for someone who may see the person's rating; 404 for anyone else."""
    if cycle.may_read(policy, actor, person_ref, year):
        return ProblemError(403, "forbidden", message)
    return ProblemError(404, "not_found")


def _invalid(field: str, code: str, message: str) -> ProblemError:
    return ProblemError(
        422,
        code,
        "Some answers need changing.",
        [FieldError(field=field, code=code, message=message)],
    )


def _reason(text: str | None, field: str = "reason") -> str:
    found = (text or "").strip()
    if not found:
        raise _invalid(field, "reason_required", "Required.")
    return found


def comment_min(session: Session) -> int:
    """The shortest comment a rating's proposal or change takes (A-316)."""
    return int(runtime_settings.get(session, COMMENT_MIN_SETTING))


def comment(session: Session, text: str | None, field: str = "reason") -> str:
    """A rating's comment: required, at least the setting's characters."""
    found = _reason(text, field)
    least = comment_min(session)
    if len(found) < least:
        raise _invalid(field, "comment_too_short", f"At least {least} characters.")
    if len(found) > REASON_MAX:
        raise _invalid(field, "too_long", f"At most {REASON_MAX} characters.")
    return found


def checked_reason_code(code: str | None, step: str) -> str:
    """The matrix's fixed codes (A-316): a proposal rests on the evidence or
    the role's scope; a change may also be CONSIST or DIST."""
    allowed_codes = PROPOSAL_REASON_CODES if step == "proposal" else CHANGE_REASON_CODES
    if code not in allowed_codes:
        raise _invalid(
            "reason_code", "reason_code_unknown", f"Choose one of {', '.join(allowed_codes)}."
        )
    return code


def fingerprint(text: str) -> str:
    """What the audit log keeps of words people wrote (as plan R2-2C)."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


# ---- giving and changing a rating (A-313, A-316) ----------------------------------------

STEP_RULE_KINDS = {step: kind for step, kind in cycle.STEP_KINDS.items()}


def give(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    code: str,
    reason: str,
    reason_code: str | None,
) -> RatingVersion:
    """Propose a rating, or change one, in the step this actor may act in,
    with a reason code and a comment (A-316). The CPO's change at the
    leadership table is a proposal of its own (`adjustments.propose`)."""
    from app.ratings import adjustments

    session = policy.session
    cycle.require_open_year(session, year)
    if code not in RATING_CODES:
        raise _invalid("code", "code_unknown", "Choose EE, ME, NI or U.")
    state = cycle.state_of(session, year, person_ref)
    if state.entry is None:
        raise ProblemError(404, "not_found")
    step = cycle.change_step(policy, actor, year, state)
    if step is None:
        if not cycle.has_any_step(policy, actor, person_ref):
            raise _refuse(policy, actor, person_ref, year, "This rating is not yours to change.")
        raise ProblemError(
            409, "rating_not_changeable", cycle.why_no_change(policy, actor, year, state)
        )
    if step == "adjust":
        raise ProblemError(
            409,
            "rating_propose_change",
            "At the leadership table the CPO proposes a change: the unit CXO agrees or the "
            "Group CEO rules.",
        )
    code_given = checked_reason_code(reason_code, step)
    reason = comment(session, reason)
    if step == "proposal":
        # Evidence before opinion (the matrix's P1, plan R3-2D slice 2).
        guardrails.require_pack_opened(session, year, person_ref, actor)
    current = state.current
    if current is not None and current.code == code:
        raise _invalid("code", "code_unchanged", f"The rating is {code} already.")
    rule = policy.check(
        actor,
        Action.CREATE if step == "proposal" else Action.EDIT,
        resource(STEP_RULE_KINDS[step], person_ref),
    ).reason
    version = write_version(
        policy,
        actor,
        year=year,
        state=state,
        code=code,
        reason=reason,
        reason_code=code_given,
        step=step,
        rule=rule,
    )
    adjustments.overtake(policy, state.rating, version)  # type: ignore[arg-type]
    manager = state.entry.manager_ref
    if step == "department" and manager and manager != actor.person_ref:
        consult(policy, actor, version, state, manager)
    return version


def write_version(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    state: cycle.PersonState,
    code: str,
    reason: str,
    reason_code: str,
    step: str,
    rule: str,
    changed_by: str | None = None,
) -> RatingVersion:
    """The version itself, its "what" score and its audit entry (8b: who,
    under which rule, from which code, why)."""
    session = policy.session
    person_ref = state.person_ref
    current = state.current
    rating = state.rating
    if rating is None:
        rating = Rating(plan_year=year, person_ref=person_ref, status="proposed")
        session.add(rating)
        session.flush()
        workflow.apply(
            session,
            policy,
            RATING_MACHINE,
            subject_id=rating.id,
            state=None,
            name="propose",
            actor=actor,
            resource=resource(KIND_RATING_PROPOSAL, person_ref),
            reason=reason,
        )
        state.rating = rating
    calculation = what.record(
        session, year, person_ref, subject_id=str(rating.id), by=actor.person_ref
    )
    version = RatingVersion(
        rating_id=rating.id,
        version_no=(current.version_no + 1) if current else 1,
        code=code,
        reason=reason,
        reason_code=reason_code,
        step=step,
        what_calculation_id=calculation.id if calculation else None,
        changed_by=changed_by or actor.person_ref,
    )
    session.add(version)
    session.flush()
    state.versions.append(version)
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create" if current is None else "change",
        subject_type="rating",
        subject_id=str(rating.id),
        reason=reason,
        detail={
            "person": person_ref,
            "plan_year": year,
            "step": step,
            "rule": rule,
            "code": code,
            "reason_code": reason_code,
            "from": current.code if current else None,
            "version": version.version_no,
        },
    )
    # The HRBP's acknowledgement where it needs one, and the flags (slice 2).
    guardrails.after_version(policy, actor, year, state, version, current)
    return version


# ---- the manager consulted on an HOD's change (A-316) ------------------------------------


def consult(
    policy: AccessMapPolicy,
    actor: Actor,
    version: RatingVersion,
    state: cycle.PersonState,
    manager_ref: str,
) -> RatingConsultation:
    from app.platform.units import person_name

    session = policy.session
    row = RatingConsultation(version_id=version.id, manager_person_ref=manager_ref)
    session.add(row)
    session.flush()
    year = state.rating.plan_year  # type: ignore[union-attr]
    notifications.notify(
        session,
        recipient=manager_ref,
        kind="rating_consultation",
        title=f"Your view on {person_name(state.person_ref).display_name}'s {year} rating",
        body=(
            f"The head of department changed the rating to {version.code}. Say whether you "
            "agree before the department is approved."
        ),
        link_path=f"/ratings?tab=people&year={year}&person={state.person_ref}",
        subject_type="rating_consultation",
        subject_id=str(row.id),
    )
    return row


def waiting_consultation(session: Session, state: cycle.PersonState) -> RatingConsultation | None:
    """The newest HOD change's consultation, while the manager has not answered."""
    changes = [v for v in state.versions if v.step == "department"]
    if not changes:
        return None
    row = session.scalar(
        select(RatingConsultation).where(RatingConsultation.version_id == changes[-1].id)
    )
    return row if row is not None and row.answered_at is None else None


def answer_consultation(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    agree: bool,
    text: str | None,
) -> RatingConsultation:
    """The manager agrees or not with the HOD's newest change, with a
    comment when they do not (A-316). It never changes the rating."""
    from app.platform.units import person_name

    session = policy.session
    cycle.require_open_year(session, year)
    if not allowed(policy, actor, Action.EDIT, KIND_RATING_CONSULTATION, person_ref):
        raise _refuse(policy, actor, person_ref, year, "The manager answers.")
    state = cycle.state_of(session, year, person_ref)
    row = waiting_consultation(session, state)
    if row is None or row.manager_person_ref != actor.person_ref:
        raise ProblemError(409, "nothing_to_answer", "No change waits for your answer.")
    if agree:
        words = (text or "").strip() or None
        if words is not None and len(words) > COMMENT_MAX:
            raise _invalid("comment", "too_long", f"At most {COMMENT_MAX} characters.")
    else:
        words = comment(session, text, "comment")
        if len(words) > COMMENT_MAX:
            raise _invalid("comment", "too_long", f"At most {COMMENT_MAX} characters.")
    row.answer = "agree" if agree else "disagree"
    row.comment = words
    row.answered_at = _now(session)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="rating_consultation",
        subject_id=str(row.id),
        reason=words,
        detail={"person": person_ref, "plan_year": year, "answer": row.answer},
    )
    department_change = next(v for v in state.versions if v.id == row.version_id)
    hod = department_change.changed_by
    if hod and hod != actor.person_ref:
        notifications.notify(
            session,
            recipient=hod,
            kind="rating_consultation_answered",
            title=(
                f"{person_name(actor.person_ref).display_name} "
                f"{'agrees' if agree else 'does not agree'} with your change"
            ),
            body=(
                f"{person_name(person_ref).display_name}'s {year} rating, {department_change.code}."
            ),
            link_path=f"/ratings?tab=people&year={year}&person={person_ref}",
            subject_type="rating_consultation",
            subject_id=str(row.id),
        )
    return row


def _now(session: Session):  # noqa: ANN202
    from sqlalchemy import func

    # Reading the clock needs nothing saved first. SQLAlchemy 2.1 flushes
    # before this query, which would save a half-changed record (a flag
    # with its status but not yet its close time) and break its checks.
    with session.no_autoflush:
        return session.scalar(select(func.clock_timestamp()))


# ---- sending a rating back (A-316) -------------------------------------------------------


SEND_BACK_WORDS = {
    "proposal": "the manager",
    "department": "the head of department",
    "unit": "the unit CXO",
}


def send_back(
    policy: AccessMapPolicy, actor: Actor, *, year: int, person_ref: str, text: str
) -> RatingSendBack:
    """Return one rating from the actor's stage to the stage below, with a
    comment (A-316): the HOD's to the manager, the unit CXO's to the HOD (the
    manager where there is none), the Group CEO's to the unit CXO. Only the
    rating returned reopens; an ELT member's rating is not returned (the
    Group CEO, their manager, changes it at the table)."""
    session = policy.session
    cycle.require_open_year(session, year)
    state = cycle.state_of(session, year, person_ref)
    if state.entry is None:
        raise ProblemError(404, "not_found")
    found = cycle.Board(policy, year)
    step = cycle.change_step(policy, actor, year, state, found)
    if step not in ("department", "unit", "elt"):
        if not cycle.has_any_step(policy, actor, person_ref):
            raise _refuse(policy, actor, person_ref, year, "This rating is not yours to return.")
        raise ProblemError(
            409,
            "rating_not_returnable",
            "This rating is not at your stage, so you cannot return it.",
        )
    if step == "elt" and state.elt:
        raise ProblemError(
            409,
            "rating_not_returnable",
            "An ELT member's rating is set at the leadership table: change it there.",
        )
    words = comment(session, text, "comment")
    rating = state.rating
    if rating is None:
        raise ProblemError(409, "rating_not_returnable", "There is no rating to return.")
    has_hod = found.hod(person_ref) is not None
    if step == "department":
        to_stage, move = "proposal", "send_back"
    elif step == "unit":
        to_stage, move = ("department", "send_back") if has_hod else ("proposal", "send_back")
    else:
        to_stage, move = ("unit", "send_back_to_unit") if has_hod else ("unit", "send_back")
    previous = rating.status
    rating.status = workflow.apply(
        session,
        policy,
        RATING_MACHINE,
        subject_id=rating.id,
        state=rating.status,
        name=move,
        actor=actor,
        resource=resource(cycle.STEP_KINDS[step], person_ref),
        reason=words,
    )
    row = RatingSendBack(
        rating_id=rating.id,
        from_status=previous,
        to_stage=to_stage,
        comment=words,
        sent_by=actor.person_ref,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="rating",
        subject_id=str(rating.id),
        reason=words,
        detail={
            "person": person_ref,
            "plan_year": year,
            "step": step,
            "reason_code": "SENDBACK",
            "to": to_stage,
        },
    )
    _tell_sent_back(policy, state, to_stage, row)
    return row


def _tell_sent_back(
    policy: AccessMapPolicy, state: cycle.PersonState, to_stage: str, row: RatingSendBack
) -> None:
    from app.platform.units import person_name

    entry = state.entry
    if entry is None:
        return
    if to_stage == "proposal":
        people = [entry.manager_ref] if entry.manager_ref else []
    elif to_stage == "department":
        hod = policy.hod_of(state.person_ref)
        people = [hod] if hod else []
    else:
        people = unit_cxos(policy, entry.unit_ref)
    year = state.rating.plan_year  # type: ignore[union-attr]
    for ref in people:
        if ref == row.sent_by:
            continue
        notifications.notify(
            policy.session,
            recipient=ref,
            kind="rating_sent_back",
            title=f"{person_name(state.person_ref).display_name}'s {year} rating is back with you",
            body=row.comment,
            link_path=f"/ratings?tab=people&year={year}&person={state.person_ref}",
            subject_type="rating_send_back",
            subject_id=str(row.id),
        )


def unit_cxos(policy: AccessMapPolicy, unit_ref: str) -> list[str]:
    """The unit CXOs covering a unit, else the CPO who stands in."""
    found = [
        ref
        for ref in policy.people_with_role(Role.UNIT_CXO)
        if unit_ref in policy.units_covered_as(ref, Role.UNIT_CXO)
    ]
    return found or policy.people_with_role(Role.CPO)


# ---- the "how" (A-191) ------------------------------------------------------------------


@dataclass(frozen=True)
class Answer:
    criterion: str
    level: str
    comment: str


def _checked_answers(criteria: cycle.Criteria, answers: list[Answer]) -> list[dict[str, str]]:
    """One answer per criterion, in the criteria's order: a level of the
    year's scale and a comment (A-191)."""
    by_code = {a.criterion: a for a in answers}
    levels = {level.code for level in criteria.rule.levels}
    errors: list[FieldError] = []
    if len(by_code) != len(answers):
        errors.append(
            FieldError(field="answers", code="criterion_twice", message="One answer per criterion.")
        )
    known = {c.code for c in criteria.rule.criteria}
    errors += [
        FieldError(
            field="answers", code="criterion_unknown", message=f"{a.criterion}: not a criterion."
        )
        for a in answers
        if a.criterion not in known
    ]
    out: list[dict[str, str]] = []
    for i, criterion in enumerate(criteria.rule.criteria):
        answer = by_code.get(criterion.code)
        if answer is None:
            errors.append(
                FieldError(
                    field=f"answers.{i}",
                    code="answer_missing",
                    message=f"{criterion.name}: choose a level and write a comment.",
                )
            )
            continue
        comment = answer.comment.strip()
        if answer.level not in levels:
            errors.append(
                FieldError(
                    field=f"answers.{i}.level", code="level_unknown", message="Choose a level."
                )
            )
        if not comment:
            errors.append(
                FieldError(
                    field=f"answers.{i}.comment", code="comment_required", message="Required."
                )
            )
        elif len(comment) > COMMENT_MAX:
            errors.append(
                FieldError(
                    field=f"answers.{i}.comment",
                    code="too_long",
                    message=f"At most {COMMENT_MAX} characters.",
                )
            )
        out.append({"criterion": criterion.code, "level": answer.level, "comment": comment})
    if errors:
        raise ProblemError(422, "answers_invalid", "Some answers need changing.", errors)
    return out


def _save_assessment(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    kind: str,
    answers: list[Answer],
) -> RatingAssessment:
    session = policy.session
    cycle.require_open_year(session, year)
    found = cycle.criteria(session, year)
    if found is None:
        raise ProblemError(
            409, "criteria_missing", f"The Manifesto criteria for {year} are not set yet."
        )
    cycle.require_window(session)
    state = cycle.state_of(session, year, person_ref)
    if not state.rated:
        raise ProblemError(409, "not_rated", "This person is not rated this year.")
    row = RatingAssessment(
        plan_year=year,
        person_ref=person_ref,
        kind=kind,
        author_person_ref=actor.person_ref,
        criteria_version=found.version,
        answers=_checked_answers(found, answers),
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="rating_assessment",
        subject_id=str(row.id),
        reason=None,
        detail={
            "person": person_ref,
            "plan_year": year,
            "kind": kind,
            "criteria_version": found.version,
            "fingerprint": fingerprint(repr(row.answers)),
        },
    )
    return row


def save_self(
    policy: AccessMapPolicy, actor: Actor, *, year: int, answers: list[Answer]
) -> RatingAssessment:
    if not allowed(policy, actor, Action.CREATE, KIND_SELF_ASSESSMENT, actor.person_ref):
        raise ProblemError(404, "not_found")
    return _save_assessment(
        policy, actor, year=year, person_ref=actor.person_ref, kind="self", answers=answers
    )


def save_manager(
    policy: AccessMapPolicy, actor: Actor, *, year: int, person_ref: str, answers: list[Answer]
) -> RatingAssessment:
    if not allowed(policy, actor, Action.CREATE, KIND_MANAGER_ASSESSMENT, person_ref):
        raise _refuse(
            policy, actor, person_ref, year, "Only the person's manager assesses the how."
        )
    return _save_assessment(
        policy, actor, year=year, person_ref=person_ref, kind="manager", answers=answers
    )


def newest_assessment(
    session: Session, year: int, person_ref: str, kind: str
) -> RatingAssessment | None:
    return session.scalar(
        select(RatingAssessment)
        .where(
            RatingAssessment.plan_year == year,
            RatingAssessment.person_ref == person_ref,
            RatingAssessment.kind == kind,
        )
        .order_by(RatingAssessment.saved_at.desc())
        .limit(1)
    )


# ---- a qualitative KPI's level (A-190) ---------------------------------------------------


def set_level(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    kpi_id: uuid.UUID,
    level: str,
    reason: str,
) -> RatingKpiLevel:
    session = policy.session
    if not allowed(policy, actor, Action.CREATE, KIND_RATING_KPI_LEVEL, person_ref):
        raise _refuse(policy, actor, person_ref, year, "Only the person's manager picks the level.")
    cycle.require_open_year(session, year)
    cycle.require_window(session)
    kpi = session.get(Kpi, kpi_id)
    found = {k.kpi.id: k for k in what.kpis_of(session, year, person_ref)}
    if kpi is None or kpi.id not in found:
        raise ProblemError(404, "not_found")
    if found[kpi.id].version.kpi_type != "qualitative":
        raise ProblemError(
            409, "not_qualitative", "Only a qualitative KPI is levelled; the others are measured."
        )
    if level not in KPI_LEVELS:
        raise _invalid(
            "level", "level_unknown", "Choose below threshold, threshold, target or stretch."
        )
    row = RatingKpiLevel(
        kpi_id=kpi.id, level=level, reason=_reason(reason), set_by=actor.person_ref
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="rating_kpi_level",
        subject_id=str(row.id),
        reason=row.reason,
        detail={"person": person_ref, "plan_year": year, "kpi": str(kpi.id), "level": level},
    )
    return row


# ---- not rated this year (A-193) --------------------------------------------------------


def set_exclusion(
    policy: AccessMapPolicy,
    actor: Actor,
    *,
    year: int,
    person_ref: str,
    excluded: bool,
    reason: str,
) -> RatingExclusion:
    session = policy.session
    if not allowed(policy, actor, Action.EDIT, KIND_RATING_EXCLUSION, person_ref):
        raise _refuse(
            policy, actor, person_ref, year, "The HRBP covering the person decides who is rated."
        )
    cycle.require_open_year(session, year)
    state = cycle.state_of(session, year, person_ref)
    if state.entry is None or state.entry.manager_ref is None:
        raise ProblemError(409, "not_rated", "Only people with a manager are rated.")
    if state.excluded == excluded:
        raise ProblemError(
            409,
            "no_change",
            "Already not rated this year." if excluded else "Already rated this year.",
        )
    row = RatingExclusion(
        plan_year=year,
        person_ref=person_ref,
        excluded=excluded,
        reason=_reason(reason),
        set_by=actor.person_ref,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="change",
        subject_type="rating_exclusion",
        subject_id=str(row.id),
        reason=row.reason,
        detail={"person": person_ref, "plan_year": year, "excluded": excluded},
    )
    return row


# ---- the marks and the lock (A-195) -----------------------------------------------------


@dataclass(frozen=True)
class Readiness:
    """Who still holds a step up: people rated whose rating has not reached it."""

    waiting: list[str]  # person refs, sorted
    to_move: list[Rating]

    @property
    def ready(self) -> bool:
        return not self.waiting and bool(self.to_move)


def _readiness(
    found: cycle.Board, people: list[cycle.PersonState], before: tuple[str, ...], at: str
) -> Readiness:
    waiting = sorted(s.person_ref for s in people if found.sits(s) in before)
    to_move = [s.rating for s in people if found.sits(s) == at]
    return Readiness(waiting, to_move)  # type: ignore[arg-type]


def department_readiness(found: cycle.Board, hod_ref: str) -> Readiness:
    """A department is approved once everyone in it has a proposal (A-313)."""
    return _readiness(
        found, found.department(hod_ref), (cycle.SITS_PROPOSAL,), cycle.SITS_DEPARTMENT
    )


def unit_readiness(found: cycle.Board, unit_ref: str) -> Readiness:
    """A unit (the division) is approved once nobody in it waits at S1 or S2."""
    return _readiness(
        found,
        found.unit(unit_ref),
        (cycle.SITS_PROPOSAL, cycle.SITS_DEPARTMENT),
        cycle.SITS_UNIT,
    )


def elt_readiness(found: cycle.Board) -> Readiness:
    """The leadership table is signed off once nobody waits below it."""
    rated = [s for s in found.states.values() if s.rated]
    return _readiness(
        found,
        rated,
        (cycle.SITS_PROPOSAL, cycle.SITS_DEPARTMENT, cycle.SITS_UNIT),
        cycle.SITS_LEADERSHIP,
    )


def lock_readiness(found: cycle.Board) -> Readiness:
    """The CPO locks once the Group CEO has signed everyone off (A-313)."""
    rated = [s for s in found.states.values() if s.rated]
    waiting = sorted(
        s.person_ref for s in rated if s.rating is None or s.rating.status != "elt_calibrated"
    )
    to_move = [
        s.rating for s in rated if s.rating is not None and s.rating.status == "elt_calibrated"
    ]
    return Readiness(waiting, to_move)  # type: ignore[arg-type]


def _not_ready(found: Readiness, what_waits: str) -> ProblemError:
    if found.waiting:
        count = len(found.waiting)
        return ProblemError(
            409,
            "not_ready",
            f"{count} {'person is' if count == 1 else 'people are'} {what_waits}.",
        )
    return ProblemError(409, "nothing_to_mark", "There is nothing left to mark.")


def _move_all(
    policy: AccessMapPolicy,
    actor: Actor,
    ratings: list[Rating],
    move: str,
    found: Resource,
) -> None:
    for rating in ratings:
        rating.status = workflow.apply(
            policy.session,
            policy,
            RATING_MACHINE,
            subject_id=rating.id,
            state=rating.status,
            name=move,
            actor=actor,
            resource=found,
        )


def waiting_consultations(
    session: Session, states: list[cycle.PersonState]
) -> list[cycle.PersonState]:
    return [s for s in states if waiting_consultation(session, s) is not None]


def mark_department(
    policy: AccessMapPolicy, actor: Actor, *, year: int
) -> RatingDepartmentCalibration:
    """The HOD approves their department (S2, A-313): every rating in it moves
    on to the unit CXO. It waits while a change waits for its manager's answer."""
    from app.platform.units import person_name

    session = policy.session
    me = actor.person_ref
    found_resource = Resource(
        DataClass.RATINGS,
        subject_person_ref=None,
        unit_ref=None,
        kind=KIND_RATING_DEPARTMENT_MARK,
        author_person_ref=me,
    )
    if not policy.check(actor, Action.APPROVE, found_resource).allowed:
        raise ProblemError(403, "forbidden", "The head of department approves the department.")
    cycle.require_open_year(session, year)
    found = cycle.Board(policy, year)
    ready = department_readiness(found, me)
    if not ready.ready:
        raise _not_ready(ready, "still waiting for a proposal")
    waiting = waiting_consultations(session, found.department(me))
    if waiting:
        count = len(waiting)
        raise ProblemError(
            409,
            "consultation_waiting",
            f"{count} {'change waits' if count == 1 else 'changes wait'} for the manager's answer.",
        )
    guardrails.require_clear(policy, year, found.department(me), "department")
    _move_all(policy, actor, ready.to_move, "calibrate_dept", found_resource)
    row = RatingDepartmentCalibration(
        plan_year=year, hod_person_ref=me, people=len(ready.to_move), marked_by=me
    )
    session.add(row)
    session.flush()
    units = sorted(
        {s.entry.unit_ref for s in found.department(me) if s.entry is not None}  # type: ignore[misc]
    )
    told: set[str] = set()
    for unit in units:
        for ref in unit_cxos(policy, unit):
            if ref in told or ref == me:
                continue
            told.add(ref)
            notifications.notify(
                session,
                recipient=ref,
                kind="rating_department_calibrated",
                title=f"{person_name(me).display_name}'s department: {year} ratings approved",
                body=f"{len(ready.to_move)} ratings are ready for unit calibration.",
                link_path=f"/ratings?tab=cycle&year={year}",
                subject_type="rating_department_calibration",
                subject_id=str(row.id),
            )
    return row


def mark_unit(
    policy: AccessMapPolicy, actor: Actor, *, year: int, unit_ref: str
) -> RatingUnitCalibration:
    """The unit CXO approves the division (S3, A-313): every rating in it
    moves on to the leadership table."""
    from app.platform.units import unit_name

    session = policy.session
    found_resource = resource(KIND_RATING_UNIT_MARK, None, unit_ref)
    if not policy.check(actor, Action.APPROVE, found_resource).allowed:
        raise ProblemError(403, "forbidden", "The unit's CXO marks it calibrated.")
    cycle.require_open_year(session, year)
    found = cycle.Board(policy, year)
    ready = unit_readiness(found, unit_ref)
    if not ready.ready:
        raise _not_ready(ready, "still with their manager or head of department")
    guardrails.require_clear(policy, year, found.unit(unit_ref), "unit")
    _move_all(policy, actor, ready.to_move, "calibrate_unit", found_resource)
    row = RatingUnitCalibration(
        plan_year=year, unit_ref=unit_ref, people=len(ready.to_move), marked_by=actor.person_ref
    )
    session.add(row)
    session.flush()
    for ref in dict.fromkeys(
        policy.people_with_role(Role.GROUP_CEO) + policy.people_with_role(Role.CPO)
    ):
        if ref == actor.person_ref:
            continue
        notifications.notify(
            session,
            recipient=ref,
            kind="rating_unit_calibrated",
            title=f"{unit_name(unit_ref)}: {year} ratings calibrated",
            body=f"{len(ready.to_move)} ratings are ready for the leadership table.",
            link_path=f"/ratings?tab=cycle&year={year}",
            subject_type="rating_unit_calibration",
            subject_id=str(row.id),
        )
    return row


def _year_step(
    policy: AccessMapPolicy, actor: Actor, year: int, step: str, people: int
) -> RatingYearStep:
    row = RatingYearStep(plan_year=year, step=step, people=people, marked_by=actor.person_ref)
    policy.session.add(row)
    policy.session.flush()
    return row


def mark_elt(policy: AccessMapPolicy, actor: Actor, *, year: int) -> RatingYearStep:
    """The Group CEO signs off the leadership table (S4, A-314), once nobody
    waits below it and no change the CPO proposed waits for an answer."""
    from app.ratings import adjustments

    session = policy.session
    found_resource = resource(KIND_RATING_SIGN_OFF, None)
    if not policy.check(actor, Action.APPROVE, found_resource).allowed:
        raise ProblemError(403, "forbidden", "The Group CEO signs off the leadership table.")
    cycle.require_open_year(session, year)
    found = cycle.Board(policy, year)
    ready = elt_readiness(found)
    if not ready.ready:
        raise _not_ready(ready, "not at the leadership table yet")
    open_count = len(adjustments.waiting(session, year))
    if open_count:
        raise ProblemError(
            409,
            "adjustments_waiting",
            f"{open_count} proposed {'change waits' if open_count == 1 else 'changes wait'} "
            "for an answer.",
        )
    guardrails.require_clear(
        policy, year, [s for s in found.states.values() if s.rated], "leadership"
    )
    _move_all(policy, actor, ready.to_move, "calibrate_elt", found_resource)
    row = _year_step(policy, actor, year, "elt_calibrated", len(ready.to_move))
    for ref in policy.people_with_role(Role.CPO):
        if ref == actor.person_ref:
            continue
        notifications.notify(
            session,
            recipient=ref,
            kind="ratings_signed_off",
            title=f"The {year} ratings are signed off",
            body="The Group CEO signed off the leadership table. The ratings wait for your lock.",
            link_path=f"/ratings?tab=cycle&year={year}",
            subject_type="rating_year_step",
            subject_id=str(row.id),
        )
    return row


def lock(policy: AccessMapPolicy, actor: Actor, *, year: int) -> RatingYearStep:
    """The CPO locks the year's ratings, once, with no unlock (A-195), after
    the Group CEO's sign-off (A-313): each "what" score is worked out again
    and kept with the rating (A-190)."""
    session = policy.session
    found = resource(KIND_RATING_YEAR, None)
    if not policy.check(actor, Action.APPROVE, found).allowed:
        raise ProblemError(403, "forbidden", "The CPO locks the ratings.")
    cycle.require_open_year(session, year)
    board = cycle.Board(policy, year)
    ready = lock_readiness(board)
    if not ready.ready:
        raise _not_ready(ready, "not signed off yet")
    guardrails.require_clear(policy, year, [s for s in board.states.values() if s.rated], "lock")
    _move_all(policy, actor, ready.to_move, "lock", found)
    for rating in ready.to_move:
        calculation = what.record(
            session, year, rating.person_ref, subject_id=str(rating.id), by=actor.person_ref
        )
        rating.locked_what_calculation_id = calculation.id if calculation else None
    row = _year_step(policy, actor, year, "locked", len(ready.to_move))
    for ref in policy.people_with_role(Role.REWARDS):
        notifications.notify(
            session,
            recipient=ref,
            kind="ratings_locked",
            title=f"The {year} ratings are locked",
            body="The CPO locked them. The pay gate's ratings check now passes for the year.",
            link_path=f"/ratings?tab=cycle&year={year}",
            subject_type="rating_year_step",
            subject_id=str(row.id),
        )
    # The four-fifths test on the locked ratings (plan R3-2C, A-253).
    from app.fairness import service as fairness

    fairness.run_at_lock(policy, actor, year)
    from app.ratings import release_notices

    release_notices.send(session)
    return row


# ---- acknowledgement (A-196) ------------------------------------------------------------


def acknowledge(
    policy: AccessMapPolicy, actor: Actor, *, year: int, response: str | None
) -> RatingAcknowledgement:
    session = policy.session
    me = actor.person_ref
    if not allowed(policy, actor, Action.CREATE, KIND_RATING_ACKNOWLEDGEMENT, me):
        raise ProblemError(404, "not_found")
    state = cycle.state_of(session, year, me)
    if state.rating is None or not cycle.released(session, year):
        raise ProblemError(409, "not_released", "Your rating is not released yet.")
    if state.rating.status != "locked":
        raise ProblemError(409, "acknowledged_already", "You have acknowledged it already.")
    text = (response or "").strip() or None
    if text is not None and len(text) > RESPONSE_MAX:
        raise _invalid("response", "too_long", f"At most {RESPONSE_MAX} characters.")
    state.rating.status = workflow.apply(
        session,
        policy,
        RATING_MACHINE,
        subject_id=state.rating.id,
        state="locked",
        name="acknowledge",
        actor=actor,
        resource=resource(KIND_RATING_ACKNOWLEDGEMENT, me),
    )
    row = RatingAcknowledgement(rating_id=state.rating.id, response=text)
    session.add(row)
    session.flush()
    if text is not None:
        audit.record(
            session,
            who=audit.person(me),
            action="create",
            subject_type="rating_acknowledgement",
            subject_id=str(row.id),
            reason=None,
            detail={"plan_year": year, "fingerprint": fingerprint(text)},
        )
    return row


def acknowledgement_of(session: Session, rating: Rating | None) -> RatingAcknowledgement | None:
    if rating is None:
        return None
    return session.scalar(
        select(RatingAcknowledgement).where(RatingAcknowledgement.rating_id == rating.id)
    )


# ---- totals (A-186: counts, never a name) ------------------------------------------------


def totals(session: Session, year: int, units: set[str] | None) -> dict[str, Counter]:
    """Counts of the current rating by unit, for the units given (None: every unit)."""
    found: dict[str, Counter] = {}
    for state in cycle.states(session, year).values():
        if not state.rated or state.entry is None:
            continue
        unit = state.entry.unit_ref
        if units is not None and unit not in units:
            continue
        counter = found.setdefault(unit, Counter())
        counter[state.current.code if state.current else "none"] += 1
    return found


def what_score_percent(value: Decimal | None) -> Decimal | None:
    """The score as the screens show it: two decimals (the record keeps all)."""
    return None if value is None else value.quantize(Decimal("0.01"))
