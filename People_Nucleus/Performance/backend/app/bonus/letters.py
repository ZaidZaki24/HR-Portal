"""Bonus letters (plan R3-3C; plain BRD section 9; Developer BRD STI-10 and
UX-10 *: "STI letters generated in bulk, released on the payout date,
acknowledged"; owner's answer A-248 of 6 Nov 2026).

- Everyone whose bonus the approved final run worked out has a letter; a
  person whose bonus an approved restatement changed has a newer one, with
  the amount before, the amount now and the difference. A letter is read
  from the approved run, so it never changes: nothing is generated or kept
  beside it.
- Letters show on the CPO's pay release date of the year (A-179), with no
  separate action; a pay hold on the bonus or an open rating dispute keeps
  that person's letter back until it ends (A-211), and the person is not
  told why (A-184).
- The person acknowledges each letter once, with an optional response
  (as the rating, A-196). The audit log keeps a fingerprint of the response.
- A notice tells each person once their letter shows: sent by the daily job,
  on the People Committee's approval and when the CPO sets a pay release
  date that has passed.

The wording around the figures is fixed by the system until Rewards supplies
official text; the "how this was calculated" panel is the calculation's
own steps.
"""

from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.bonus import approval, payout
from app.bonus.models import (
    REASON_MAX,
    StiApproval,
    StiLetterAcknowledgement,
    StiResult,
    StiRun,
)
from app.pay import release
from app.platform import audit, notifications
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.problems import FieldError, ProblemError
from app.ratings.service import fingerprint


@dataclass(frozen=True)
class Letter:
    run: StiRun  # the approved run it comes from
    result: StiResult
    approval: StiApproval
    acknowledgement: StiLetterAcknowledgement | None

    @property
    def restated(self) -> bool:
        return self.run.mode == "restatement"


def letters_by_person(
    session: Session, year: int, only: set[str] | None = None
) -> dict[str, Letter]:
    """Each person's newest letter: from the newest approved run in which their
    bonus was worked out (the final run) or changed (a restatement)."""
    decided = approval.decisions(session, year)
    approved = [
        r
        for r in approval._paid_runs(session, year)  # newest first
        if r.id in decided and decided[r.id].decision == "approved"
    ]
    found: dict[str, Letter] = {}
    settled: set[str] = set()
    for run in approved:
        stmt = select(StiResult).where(StiResult.run_id == run.id)
        if only is not None:
            stmt = stmt.where(StiResult.person_ref.in_(only))
        results = list(session.scalars(stmt))
        acks = {
            a.person_ref: a
            for a in session.scalars(
                select(StiLetterAcknowledgement).where(StiLetterAcknowledgement.run_id == run.id)
            )
        }
        for result in results:
            ref = result.person_ref
            if ref in settled:
                continue
            if run.mode == "restatement":
                if not result.difference_minor:
                    continue  # unchanged: their letter is an older run's
            elif result.status != "calculated":
                settled.add(ref)  # the final run worked out no bonus: no letter
                continue
            found[ref] = Letter(run, result, decided[run.id], acks.get(ref))
            settled.add(ref)
    return found


def letter_of(session: Session, year: int, person_ref: str) -> Letter | None:
    return letters_by_person(session, year, {person_ref}).get(person_ref)


def kept_back(session: Session, year: int, person_ref: str) -> list[str]:
    """What keeps the person's letter back: a hold, an open dispute (A-211)."""
    return payout.release_blocks(session, year, person_ref)


def shown_to_them(session: Session, year: int, person_ref: str) -> Letter | None:
    """The person's letter, if it shows to them now: the year's pay release
    date has passed and nothing keeps it back."""
    if not release.released(session, "pay", year):
        return None
    found = letter_of(session, year, person_ref)
    if found is None or kept_back(session, year, person_ref):
        return None
    return found


@dataclass(frozen=True)
class Counts:
    released: bool  # the year's pay release date has passed
    letters: int
    shown: int
    kept_back: int
    acknowledged: int


def counts(session: Session, year: int) -> Counts:
    """For those who see runs: how many letters, shown, kept back and
    acknowledged; never a name."""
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


# ---- acknowledging (A-248) --------------------------------------------------------------


def acknowledge(
    policy: AccessMapPolicy, actor: Actor, *, year: int, response: str | None
) -> StiLetterAcknowledgement:
    session = policy.session
    me = actor.person_ref
    letter = shown_to_them(session, year, me)
    if letter is None:
        raise ProblemError(409, "not_released", "You have no bonus letter to acknowledge yet.")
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
    row = StiLetterAcknowledgement(run_id=letter.run.id, person_ref=me, response=text)
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.person(me),
        action="create",
        subject_type="sti_letter_acknowledgement",
        subject_id=str(row.id),
        reason=None,
        detail={
            "plan_year": year,
            "run_no": letter.run.run_no,
            "fingerprint": fingerprint(text) if text else None,
        },
    )
    return row


# ---- telling people (A-248) -------------------------------------------------------------


def send(session: Session) -> int:
    """A notice for every letter that shows and has not been told; returns how many."""
    sent = 0
    years = sorted(
        set(
            session.scalars(select(StiApproval.plan_year).where(StiApproval.decision == "approved"))
        )
    )
    for year in years:
        if not release.released(session, "pay", year):
            continue
        for ref, letter in sorted(letters_by_person(session, year).items()):
            if notifications.already_sent(
                session, ref, "bonus_letter_released", "sti_result", str(letter.result.id)
            ):
                continue
            if kept_back(session, year, ref):
                continue
            notifications.notify(
                session,
                recipient=ref,
                kind="bonus_letter_released",
                title=f"Your {year} bonus has been restated"
                if letter.restated
                else f"Your {year} bonus letter is ready",
                body="Read the letter, see how it was worked out, and acknowledge it.",
                link_path=f"/pay?tab=bonus&year={year}",
                subject_type="sti_result",
                subject_id=str(letter.result.id),
            )
            sent += 1
    return sent
