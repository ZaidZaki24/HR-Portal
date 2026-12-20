"""Salary letters (plan R3-4B; plain BRD section 10: "Letters go out on a set
date, and every employee can open a 'how was this calculated' panel that
shows their rating, compa-ratio, cell, minimum and final number"; Developer
BRD UX-10 *; owner's answer A-258 of 6 Nov 2026), as the bonus letter (A-248).

- Everyone with a recommendation on the signed-off desk has a letter, read
  from its calculation (the manager's, if they changed it; a correction the
  CPO approved after a pay dispute, A-295), so nothing is generated or kept
  beside it.
- Letters show on the CPO's pay release date of the year (A-179); a pay hold
  on the increment or an open rating dispute keeps that person's letter back
  until it ends, and the person is not told why (A-184, A-211).
- The person acknowledges it once, with an optional response; the audit log
  keeps a fingerprint of the response.
- A notice tells each person once their letter shows: sent by the daily job,
  at the sign-off and when the CPO sets a pay release date that has passed.

The wording around the figures is the system's until Rewards supplies the
official text.
"""

from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.pay import holds, release
from app.platform import audit, notifications
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.problems import FieldError, ProblemError
from app.ratings import disputes
from app.ratings.service import fingerprint
from app.salary_review import desk as desks
from app.salary_review.models import (
    REASON_MAX,
    SalaryReviewDesk,
    SalaryReviewLetterAcknowledgement,
    SalaryReviewRecommendation,
)


@dataclass(frozen=True)
class Letter:
    desk: SalaryReviewDesk
    row: desks.Row
    acknowledgement: SalaryReviewLetterAcknowledgement | None
    # An approved correction after a pay dispute: the letter shows it (A-295).
    correction: Any = None

    @property
    def calculation_id(self) -> Any:
        return self.correction.calculation_id if self.correction else self.row.calculation_id


def _signed_off_desk(session: Session, year: int) -> SalaryReviewDesk | None:
    found = desks.newest(session, year)
    return found if found is not None and desks.complete(session, found) else None


def letters_by_person(session: Session, year: int) -> dict[str, Letter]:
    found = _signed_off_desk(session, year)
    if found is None:
        return {}
    acks = {
        a.person_ref: a
        for a in session.scalars(
            select(SalaryReviewLetterAcknowledgement).where(
                SalaryReviewLetterAcknowledgement.desk_id == found.id
            )
        )
    }
    from app.paydispute import corrections

    corrected = corrections.approved_by_person(session, year)
    return {
        r.rec.person_ref: Letter(
            found, r, acks.get(r.rec.person_ref), corrected.get(r.rec.person_ref)
        )
        for r in desks.rows_of(session, found)
    }


def letter_of(session: Session, year: int, person_ref: str) -> Letter | None:
    found = _signed_off_desk(session, year)
    if found is None:
        return None
    rec = session.scalar(
        select(SalaryReviewRecommendation).where(
            SalaryReviewRecommendation.desk_id == found.id,
            SalaryReviewRecommendation.person_ref == person_ref,
        )
    )
    if rec is None:
        return None
    row = next(r for r in desks.rows_of(session, found, [rec.sheet_id]) if r.rec.id == rec.id)
    ack = session.scalar(
        select(SalaryReviewLetterAcknowledgement).where(
            SalaryReviewLetterAcknowledgement.desk_id == found.id,
            SalaryReviewLetterAcknowledgement.person_ref == person_ref,
        )
    )
    from app.paydispute import corrections

    return Letter(found, row, ack, corrections.approved_of(session, year, person_ref))


def kept_back(session: Session, year: int, person_ref: str) -> list[str]:
    """What keeps the letter back: a hold on the increment, an open dispute."""
    found = []
    if holds.is_held(session, person_ref, "increment"):
        found.append("pay_hold")
    if disputes.is_open(session, year, person_ref):
        found.append("rating_dispute")
    return found


def shown_to_them(session: Session, year: int, person_ref: str) -> Letter | None:
    if not release.released(session, "pay", year):
        return None
    found = letter_of(session, year, person_ref)
    if found is None or kept_back(session, year, person_ref):
        return None
    return found


@dataclass(frozen=True)
class Counts:
    released: bool
    letters: int
    shown: int
    kept_back: int
    acknowledged: int


def counts(session: Session, year: int) -> Counts:
    released = release.released(session, "pay", year)
    found = letters_by_person(session, year)
    held = sum(1 for ref in found if kept_back(session, year, ref))
    return Counts(
        released=released,
        letters=len(found),
        shown=(len(found) - held) if released else 0,
        kept_back=held,
        acknowledged=sum(1 for letter in found.values() if letter.acknowledgement is not None),
    )


def acknowledge(
    policy: AccessMapPolicy, actor: Actor, *, year: int, response: str | None
) -> SalaryReviewLetterAcknowledgement:
    session = policy.session
    me = actor.person_ref
    letter = shown_to_them(session, year, me)
    if letter is None:
        raise ProblemError(409, "not_released", "You have no salary letter to acknowledge yet.")
    if letter.acknowledgement is not None:
        raise ProblemError(409, "acknowledged_already", "You have acknowledged it already.")
    text = (response or "").strip() or None
    if text is not None and len(text) > REASON_MAX:
        raise ProblemError(
            422,
            "acknowledgement_invalid",
            "Some answers need changing.",
            [
                FieldError(
                    field="response", code="too_long", message=f"At most {REASON_MAX} characters."
                )
            ],
        )
    row = SalaryReviewLetterAcknowledgement(desk_id=letter.desk.id, person_ref=me, response=text)
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(me),
        action="create",
        subject_type="asr_letter_acknowledgement",
        subject_id=str(row.id),
        reason=None,
        detail={
            "plan_year": year,
            "desk_no": letter.desk.desk_no,
            "fingerprint": fingerprint(text) if text else None,
        },
    )
    return row


def send(session: Session) -> int:
    """A notice for every letter that shows and has not been told; returns how many."""
    sent = 0
    years = sorted(set(session.scalars(select(SalaryReviewDesk.plan_year))))
    for year in years:
        if not release.released(session, "pay", year):
            continue
        for ref, letter in sorted(letters_by_person(session, year).items()):
            subject = str(letter.row.rec.id)
            if notifications.already_sent(
                session, ref, "salary_letter_released", "asr_recommendation", subject
            ):
                continue
            if kept_back(session, year, ref):
                continue
            notifications.notify(
                session,
                recipient=ref,
                kind="salary_letter_released",
                title=f"Your {year} salary letter is ready",
                body="Read the letter, see how your increase was worked out, and acknowledge it.",
                link_path=f"/pay?tab=pay-review&year={year}",
                subject_type="asr_recommendation",
                subject_id=subject,
            )
            sent += 1
    return sent
