"""Where a year's committee packs stand, without their figures (plan R3-5C;
owner's answer A-305): for Alex and the Pay overview.

Only what A-305 lets reach Anthropic and ElevenLabs: each pack's committee,
number, maker and date, and its sections' statuses (final, not final, not
yet); for a maker, what keeps a pack from being made. Never a figure, a name
the pack holds or what it is for. Nothing here imports the sections or the
fairness test (tests/test_data_boundaries.py).
"""

from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import select

from app.packs import access
from app.packs.models import COMMITTEE_WORDS, SECTION_KEYS, SECTION_TITLES, CommitteePack
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.units import person_name
from app.platform.working_days import PAKISTAN

STATUS_WORDS = {"final": "final", "not_final": "not final", "missing": "not yet"}


@dataclass(frozen=True)
class PackLine:
    committee: str  # in words
    pack_no: int
    made_by: str
    made_on: str
    sections: dict[str, str]  # title -> status in words


@dataclass(frozen=True)
class YearStatus:
    plan_year: int
    can_make: bool
    not_ready: list[str]  # for a maker: what keeps a pack from being made
    packs: list[PackLine]  # newest first


def _day(at: datetime) -> str:
    return f"{at.astimezone(PAKISTAN):%d %b %Y}"


def of_year(policy: AccessMapPolicy, actor: Actor, year: int) -> YearStatus | None:
    """None for anyone who reads no pack (Finance included, A-302)."""
    committees = access.readable(policy, actor)
    if not committees:
        return None
    session = policy.session
    can_make = access.may_make(policy, actor)
    packs = session.scalars(
        select(CommitteePack)
        .where(CommitteePack.plan_year == year, CommitteePack.committee.in_(committees))
        .order_by(CommitteePack.made_at.desc(), CommitteePack.pack_no.desc())
    )
    lines = []
    for pack in packs:
        stored = pack.figures.get("sections", {})
        lines.append(
            PackLine(
                committee=COMMITTEE_WORDS[pack.committee],
                pack_no=pack.pack_no,
                made_by=person_name(pack.made_by).display_name,
                made_on=_day(pack.made_at),
                sections={
                    SECTION_TITLES[k]: STATUS_WORDS.get(stored.get(k, {}).get("status"), "not yet")
                    for k in SECTION_KEYS
                },
            )
        )
    return YearStatus(
        plan_year=year,
        can_make=can_make,
        not_ready=[c.message for c in access.blockers(session, year)] if can_make else [],
        packs=lines,
    )
