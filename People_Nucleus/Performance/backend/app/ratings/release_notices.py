"""Telling people their rating is released (plan R3-2A; A-196): locked
ratings show on the CPO's ratings release date with no separate action, and
a notice tells each person. Sent once each (the notice is the record), by
the daily job, when the CPO locks a year whose date has passed, and when the
CPO sets a ratings date that has passed.
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform import notifications
from app.ratings import cycle
from app.ratings.models import Rating, RatingYearStep


def send(session: Session) -> int:
    """Notices for every released rating not yet told; returns how many."""
    sent = 0
    years = session.scalars(select(RatingYearStep.plan_year).where(RatingYearStep.step == "locked"))
    for year in years:
        if not cycle.released(session, year):
            continue
        for rating in session.scalars(
            select(Rating)
            .where(Rating.plan_year == year, Rating.status.in_(("locked", "acknowledged")))
            .order_by(Rating.person_ref)
        ):
            if notifications.already_sent(
                session, rating.person_ref, "rating_released", "rating", str(rating.id)
            ):
                continue
            notifications.notify(
                session,
                recipient=rating.person_ref,
                kind="rating_released",
                title=f"Your {year} rating is released",
                body="Read it, acknowledge it and, if you wish, respond. You may dispute it "
                "within the working days shown there.",
                link_path=f"/ratings?year={year}",
                subject_type="rating",
                subject_id=str(rating.id),
            )
            sent += 1
    return sent
