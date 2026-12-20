"""Committee packs: making, reading and downloading them (plan R3-5C; plain BRD
section 12: "Any export of pay data carries the exporter's name and the time,
and needs a reason"; Developer BRD UX-08 and ASR-11 *; owner's answers A-298
to A-306).

- Rewards or the CPO makes a pack for the Board, the People Committee or
  VEON RemCo, saying what it is for (A-302, A-306), once the year's ratings
  and every published scorecard are locked (A-300). Its figures are read from
  each plan's own records, stored with the records they came from and their
  SHA-256 (A-301), and never change.
- Rewards, the CPO and the Group CEO read every pack; the People Committee
  its own (A-302). A look at a pack that names ELT members is logged with the
  people it names, once per viewer and page (section 12).
- A download is two steps, as a pay export (A-181): it is recorded with its
  reason as an export, then its file is built from the stored figures for its
  maker within ten minutes, refused if the figures no longer match their
  SHA-256 (A-301).
- The People Committee's members are told when a People Committee pack is
  made (A-306).
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select

from app.packs import access, sections, workbook
from app.packs.models import (
    COMMITTEE_WORDS,
    COMMITTEES,
    NAMED_COMMITTEES,
    PURPOSE_MAX,
    CommitteePack,
)
from app.platform import audit, notifications
from app.platform.access import Actor, Role
from app.platform.access_policy import COMMIT_READS, AccessMapPolicy
from app.platform.models import AuditEntry
from app.platform.problems import FieldError, ProblemError
from app.reward import canonical, plan_years
from app.reward.models import PlanYear

DOWNLOAD_WINDOW = timedelta(minutes=10)  # as pay exports (A-181)
REASON_MAX = 1000
DOWNLOAD_SUBJECT = "committee_pack_download"
_LOGGED = "committee_pack_reads_logged"


def _invalid(field: str, code: str, message: str) -> ProblemError:
    return ProblemError(
        422,
        code,
        "Some answers need changing.",
        [FieldError(field=field, code=code, message=message)],
    )


def _not_found() -> ProblemError:
    return ProblemError(404, "not_found")


def _year(policy: AccessMapPolicy, year: int) -> PlanYear:
    found = plan_years.find(policy.session, year)
    if found is None:
        raise ProblemError(404, "not_found", f"There is no plan year {year}.")
    return found


def require_reader(policy: AccessMapPolicy, actor: Actor) -> None:
    """404 for anyone who reads no pack (section 12: Finance sees nothing)."""
    if not access.sees_packs(policy, actor):
        raise _not_found()


# ---- making a pack (A-299 to A-301, A-306) -------------------------------------------------


def _purpose(text: str) -> str:
    purpose = text.strip()
    if not purpose:
        raise _invalid("purpose", "purpose_required", "Say what the pack is for.")
    if len(purpose) > PURPOSE_MAX:
        raise _invalid("purpose", "purpose_too_long", f"At most {PURPOSE_MAX} characters.")
    return purpose


def not_ready(blockers: list) -> ProblemError:
    return ProblemError(
        409,
        "pack_not_ready",
        "A pack is made once the year's ratings and every published scorecard are locked.",
        [FieldError(field=c.name, code=c.reason, message=c.message) for c in blockers],
    )


def _tell_committee(policy: AccessMapPolicy, pack: CommitteePack) -> None:
    """A People Committee pack is made: its members are told (A-306)."""
    for recipient in sorted(set(policy.people_with_role(Role.PEOPLE_COMMITTEE))):
        notifications.notify(
            policy.session,
            recipient=recipient,
            kind="committee_pack_made",
            title=f"A People Committee pack for {pack.plan_year} is ready (pack {pack.pack_no})",
            body=f"For: {pack.purpose}",
            link_path=f"/pay?tab=packs&year={pack.plan_year}&pack={pack.id}",
            subject_type="committee_pack",
            subject_id=str(pack.id),
        )


def make(
    policy: AccessMapPolicy, actor: Actor, *, year: int, committee: str, purpose: str
) -> CommitteePack:
    session = policy.session
    if not access.may_make(policy, actor):
        if access.sees_packs(policy, actor):
            raise ProblemError(403, "forbidden", "Rewards and the CPO make committee packs.")
        raise _not_found()
    if committee not in COMMITTEES:
        raise _invalid("committee", "committee_unknown", "Choose a committee.")
    # One pack at a time per year: the next number is never taken twice.
    if session.scalar(select(PlanYear).where(PlanYear.year == year).with_for_update()) is None:
        raise ProblemError(404, "not_found", f"There is no plan year {year}.")
    purpose = _purpose(purpose)
    blockers = access.blockers(session, year)
    if blockers:
        raise not_ready(blockers)
    pack_id = uuid.uuid4()
    named = committee in NAMED_COMMITTEES
    made = sections.build(session, year, named=named, pack_id=pack_id, by=actor.person_ref)
    figures = canonical.plain(
        {"plan_year": year, "committee": committee, "named": named, "sections": made.sections}
    )
    sha = canonical.digest(figures)
    number = (
        session.scalar(
            select(func.max(CommitteePack.pack_no)).where(
                CommitteePack.plan_year == year, CommitteePack.committee == committee
            )
        )
        or 0
    ) + 1
    pack = CommitteePack(
        id=pack_id,
        plan_year=year,
        committee=committee,
        pack_no=number,
        purpose=purpose,
        named=named,
        sources=canonical.plain(made.sources),
        figures=figures,
        figures_sha256=sha,
        made_by=actor.person_ref,
    )
    session.add(pack)
    session.flush()
    session.refresh(pack)
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="create",
        subject_type="committee_pack",
        subject_id=str(pack.id),
        reason=purpose,
        detail={
            "plan_year": year,
            "committee": committee,
            "pack_no": number,
            "named": named,
            "people": sections.named_people(figures),
            "figures_sha256": sha,
            "statuses": {k: v["status"] for k, v in made.sections.items()},
        },
    )
    if committee == "people_committee":
        _tell_committee(policy, pack)
    return pack


# ---- reading packs (A-302) -------------------------------------------------------------------


def packs_of(policy: AccessMapPolicy, actor: Actor, year: int) -> list[CommitteePack]:
    """The year's packs this person reads, newest first (no figures read)."""
    committees = access.readable(policy, actor)
    if not committees:
        return []
    return list(
        policy.session.scalars(
            select(CommitteePack)
            .where(CommitteePack.plan_year == year, CommitteePack.committee.in_(committees))
            .order_by(CommitteePack.made_at.desc(), CommitteePack.pack_no.desc())
        )
    )


def years_of(policy: AccessMapPolicy, actor: Actor) -> list[int]:
    """Plan years, newest first: every year for a maker, else years with a
    pack this person reads."""
    session = policy.session
    if access.may_make(policy, actor):
        return [y.year for y in plan_years.all_years(session)]
    committees = access.readable(policy, actor)
    if not committees:
        return []
    return list(
        session.scalars(
            select(CommitteePack.plan_year)
            .where(CommitteePack.committee.in_(committees))
            .distinct()
            .order_by(CommitteePack.plan_year.desc())
        )
    )


def _get(policy: AccessMapPolicy, actor: Actor, year: int, pack_id: uuid.UUID) -> CommitteePack:
    pack = policy.session.get(CommitteePack, pack_id)
    if pack is None or pack.plan_year != year:
        raise _not_found()
    if not access.may_read(policy, actor, pack.committee):
        raise _not_found()
    return pack


def _log_look(policy: AccessMapPolicy, actor: Actor, pack: CommitteePack, page: str) -> None:
    """Section 12: a look at named people's pay and ratings is logged, once per
    viewer, pack and page."""
    people = [p for p in sections.named_people(pack.figures) if p != actor.person_ref]
    if not people:
        return
    session = policy.session
    logged: set[tuple[str, str, str]] = session.info.setdefault(_LOGGED, set())
    look = (actor.person_ref, str(pack.id), page)
    if look in logged:
        return
    logged.add(look)
    audit.record(
        session,
        who=audit.person(actor.person_ref),
        action="read",
        subject_type="committee_pack",
        subject_id=str(pack.id),
        reason=f"A {COMMITTEE_WORDS[pack.committee]} pack naming ELT members",
        detail={"plan_year": pack.plan_year, "people": people, "page": page},
    )
    session.info[COMMIT_READS] = True


def get_pack(
    policy: AccessMapPolicy, actor: Actor, year: int, pack_id: uuid.UUID, page: str
) -> CommitteePack:
    pack = _get(policy, actor, year, pack_id)
    _log_look(policy, actor, pack, page)
    return pack


def intact(pack: CommitteePack) -> bool:
    """The stored figures still match their SHA-256 (A-301)."""
    return canonical.digest(pack.figures) == pack.figures_sha256


# ---- downloads (section 12, A-181, A-301, A-302) ---------------------------------------------


@dataclass(frozen=True)
class Download:
    id: uuid.UUID
    at: datetime
    file_name: str


def record_download(
    policy: AccessMapPolicy, actor: Actor, year: int, pack_id: uuid.UUID, reason: str
) -> Download:
    """Records a download with its reason as an export; its file is fetched
    within DOWNLOAD_WINDOW by the same person."""
    pack = _get(policy, actor, year, pack_id)
    reason = reason.strip()
    if not reason:
        raise _invalid("reason", "reason_required", "Required.")
    if len(reason) > REASON_MAX:
        raise _invalid("reason", "reason_too_long", f"At most {REASON_MAX} characters.")
    if not intact(pack):
        raise figures_changed()
    download_id = uuid.uuid4()
    entry = audit.record(
        policy.session,
        who=audit.person(actor.person_ref),
        action="export",
        subject_type=DOWNLOAD_SUBJECT,
        subject_id=str(download_id),
        reason=reason,
        detail={
            "pack_id": str(pack.id),
            "plan_year": pack.plan_year,
            "committee": pack.committee,
            "pack_no": pack.pack_no,
            "figures_sha256": pack.figures_sha256,
            "people": sections.named_people(pack.figures),
        },
    )
    at = entry.occurred_at or datetime.now(UTC)
    return Download(download_id, at, workbook.file_name(pack))


def figures_changed() -> ProblemError:
    return ProblemError(
        409,
        "figures_changed",
        "This pack's figures no longer match their SHA-256. Nothing was downloaded; tell the CPO.",
    )


def download(
    policy: AccessMapPolicy, actor: Actor, download_id: uuid.UUID, now: datetime | None = None
) -> tuple[bytes, str]:
    """The workbook of a download just recorded by this person (404 otherwise)."""
    now = now or datetime.now(UTC)
    session = policy.session
    entry = session.scalar(
        select(AuditEntry).where(
            AuditEntry.subject_type == DOWNLOAD_SUBJECT,
            AuditEntry.subject_id == str(download_id),
            AuditEntry.action == "export",
            AuditEntry.actor_person_ref == actor.person_ref,
        )
    )
    if entry is None:
        raise _not_found()
    pack = session.get(CommitteePack, uuid.UUID((entry.detail or {})["pack_id"]))
    if pack is None or not access.may_read(policy, actor, pack.committee):
        raise _not_found()
    if now - entry.occurred_at > DOWNLOAD_WINDOW:
        raise ProblemError(
            410, "download_expired", "This download has expired. Download again, with a reason."
        )
    if not intact(pack):
        raise figures_changed()
    content = workbook.build(
        pack, downloaded_by=actor.person_ref, downloaded_at=entry.occurred_at, reason=entry.reason
    )
    return content, workbook.file_name(pack)
