"""Committee packs through the API (plan R3-5C; plain BRD section 12 and
section 14, item 18; Developer BRD UX-08 and ASR-11 *; owner's answers A-298
to A-306): made once ratings and scorecards are locked, from each plan's own
records, stored with their SHA-256 and never changed; who makes and reads
them; the logged look at named ELT members; the download with a reason.

Set up as test_payroll.py does: plan year 2026 on the made-up organisation,
the BRD's 2025 rules, the scorecards and ratings locked; the pay review
signed off by the CPO and the bonus run approved by the People Committee
(P060)."""

import io
import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
import test_bonus as tb
import test_bonus_approval as ba
import test_pay_review as tpr
from openpyxl import load_workbook
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from app.bonus import approval
from app.packs import service
from app.packs.models import CommitteePack
from app.platform import xlsx
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.models import AuditEntry, Notification
from app.platform.problems import ProblemError
from app.reward import canonical
from app.reward.calculators import total_compensation
from app.reward.models import Calculation

YEAR = tb.YEAR
BASE = f"/api/v1/pay/packs/{YEAR}"
CEO, CPO, REWARDS, REWARDS_B, PC = tb.CEO, tb.CPO, tb.REWARDS, tb.REWARDS_B, tb.PC
HRBP_JC, FINANCE, ALI = tb.HRBP_JC, tb.ASAD, tb.ALI
ELT = {"P001", "P002", "P003", "P004", "P005"}  # grade ELT in the made-up organisation


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return tb.as_(person)


def make(api, committee: str = "people_committee", by: str = REWARDS, purpose="March meeting"):
    return api.post(BASE, json={"committee": committee, "purpose": purpose}, headers=as_(by))


def made(api, committee: str = "people_committee", by: str = REWARDS) -> dict:
    answer = make(api, committee, by)
    assert answer.status_code == 201, answer.text
    return answer.json()


def pack(api, pack_id: str, by: str = REWARDS) -> dict:
    answer = api.get(f"{BASE}/{pack_id}", headers=as_(by))
    assert answer.status_code == 200, answer.text
    return answer.json()


def packs(api, by: str = REWARDS) -> dict:
    answer = api.get(BASE, headers=as_(by))
    assert answer.status_code == 200, answer.text
    return answer.json()


def everything_decided(api, session) -> None:
    """The pay review signed off, then the bonus run approved."""
    tpr.signed_off(api, session)
    tb.snapshot(api)
    tb.run(api)
    assert ba.decide(api, 1).status_code == 201


def bonus_only(api, session) -> None:
    tb.year_set_up(session)
    tb.snapshot(api)
    tb.run(api)
    assert ba.decide(api, 1).status_code == 201


# ---- when a pack is made (A-300) -----------------------------------------------------------


def test_a_pack_waits_for_the_ratings_and_the_scorecards_lock(api, session):
    tb.year_set_up(session, lock=False)
    shown = packs(api)
    assert shown["can_make"] is True and shown["packs"] == []
    assert {b["check"] for b in shown["not_ready"]} == {"scorecards", "ratings"}
    refused = make(api)
    assert refused.status_code == 409 and refused.json()["code"] == "pack_not_ready"
    assert {e["field"] for e in refused.json()["errors"]} == {"scorecards", "ratings"}
    assert session.scalars(select(CommitteePack)).all() == []


def test_the_plan_years_approval_is_not_asked(api, session):
    """A closed year still has packs to make: the gate's plan-year check is not one of A-300's."""
    tb.year_set_up(session, approve=False)
    assert packs(api)["not_ready"] == []
    assert make(api).status_code == 201


def test_what_it_is_for_is_required(api, session):
    tb.year_set_up(session)
    for purpose in ("", "   ", "x" * 201):
        assert make(api, purpose=purpose).status_code == 422
    assert make(api, "audit_committee").status_code == 422


def test_no_pack_without_a_plan_year(api, session):
    answer = api.post(
        "/api/v1/pay/packs/2099",
        json={"committee": "board", "purpose": "Board"},
        headers=as_(REWARDS),
    )
    assert answer.status_code == 404


# ---- what a pack holds (A-299, A-301, A-303, A-304) -----------------------------------------


def test_a_pack_reads_each_plans_records_with_their_status(api, session):
    everything_decided(api, session)
    out = made(api)
    assert out["committee"] == "people_committee" and out["pack_no"] == 1 and out["named"]
    assert "figures" not in out  # nothing about pay kept with the idempotency key
    found = pack(api, out["id"])
    assert found["intact"] is True and found["purpose"] == "March meeting"
    statuses = found["statuses"]
    assert statuses == {
        "bonus_pool": "final",
        "ratings": "final",
        "merit_matrix": "final",
        "fairness": "not_final",  # increments tested at the sign-off; ratings never here
        "cycle": "not_final",  # the year is open
        "total_compensation": "final",
    }
    figures = found["figures"]
    run = approval.in_force(session, YEAR)
    assert figures["bonus_pool"]["run_no"] == run.run_no
    assert {(t["currency"], t["payout_minor"]) for t in figures["bonus_pool"]["paid"]} == {
        (t.currency, t.payout_minor) for t in approval.totals(session, run)
    }
    # The ratings against the curve, overall and by unit.
    overall = figures["ratings"]["overall"]
    assert sum(s["count"] for s in overall["shares"]) == overall["with_rating"]
    assert sum(u["with_rating"] for u in figures["ratings"]["units"]) == overall["with_rating"]
    # The approved option of each budget, cell by cell.
    [budget] = figures["merit_matrix"]["budgets"]
    assert budget["status"] == "approved" and budget["option"] == "A"
    assert sum(c["cost_minor"] for c in budget["cells"]) >= 0 and budget["cells"]
    # The increases tested at the sign-off; the ratings not tested here.
    kinds = {r["kind"]: r for r in figures["fairness"]["reports"]}
    assert kinds["increments"]["status"] == "final" and kinds["ratings"]["status"] == "missing"
    cycle = figures["cycle"]
    assert cycle["bonus"]["run_no"] == run.run_no and cycle["bonus"]["in_force"] is True
    assert cycle["increments"]["signed_off"] is True
    assert cycle["ratings"]["rated"] > 0 and cycle["ratings"]["disputes_open"] == 0
    assert {p["element"] for p in cycle["payroll"]} == {"bonus", "merit", "promotion"}


def test_total_compensation_is_an_engine_calculation_naming_the_elt(api, session):
    everything_decided(api, session)
    found = pack(api, made(api)["id"])
    section = found["figures"]["total_compensation"]
    assert section["status"] == "final" and section["pay_review"] is True
    run = approval.in_force(session, YEAR)
    paid = {t.currency: t.payout_minor for t in approval.totals(session, run)}
    for currency in section["currencies"]:
        calc = session.get(Calculation, uuid.UUID(currency["calculation_id"]))
        assert calc.kind == "total_compensation" and calc.subject_type == "committee_pack"
        assert calc.subject_id == found["id"] and calc.mode == "final"
        total = currency["total"]
        # Every bonus of the run in force is in it, once.
        assert total["bonus_minor"] == paid.get(currency["currency"], 0)
        assert total["total_minor"] == total["new_annual_base_minor"] + total["bonus_minor"]
        parts = currency["elt"] + currency["groups"]
        for key in ("annual_base_minor", "new_annual_base_minor", "bonus_minor", "total_minor"):
            assert sum(p[key] or 0 for p in parts) == total[key]
        assert {p["person_ref"] for p in currency["elt"]} <= ELT
    named = {p["person_ref"] for c in section["currencies"] for p in c["elt"]}
    assert named and CEO not in named  # the Group CEO is not calculated (A-204)
    elt_ratings = {p["person_ref"] for p in found["figures"]["ratings"]["elt"]}
    assert elt_ratings <= ELT


def test_the_board_pack_names_nobody_but_adds_up_the_same(api, session):
    everything_decided(api, session)
    named = pack(api, made(api)["id"])["figures"]
    board = pack(api, made(api, "board")["id"])
    assert board["named"] is False
    figures = board["figures"]
    assert figures["ratings"]["elt"] == []
    assert all(c["elt"] == [] for c in figures["total_compensation"]["currencies"])
    assert [c["total"] for c in figures["total_compensation"]["currencies"]] == [
        c["total"] for c in named["total_compensation"]["currencies"]
    ]
    # Nobody's name anywhere in the Board's figures.
    words = canonical.dumps(figures)
    assert not any(ref in words for ref in ELT)


def test_with_no_pay_review_yet_total_compensation_is_not_final(api, session):
    bonus_only(api, session)
    found = pack(api, made(api)["id"])
    assert found["statuses"]["merit_matrix"] == "missing"
    section = found["figures"]["total_compensation"]
    assert section["status"] == "not_final" and "no pay review yet" in section["words"]
    assert section["pay_review"] is False
    for currency in section["currencies"]:
        total = currency["total"]
        assert total["in_review"] == 0
        assert total["new_annual_base_minor"] == total["annual_base_minor"]
    # Nobody has a grade band before a pay review: the workbook says so, not "Not in
    # the salary review".
    recorded = download(api, found["id"]).json()
    answer = api.get(f"/api/v1/pay/packs/downloads/{recorded['download_id']}", headers=as_(REWARDS))
    bands = {
        row[1]
        for row in load_workbook(io.BytesIO(answer.content))["Total compensation"].iter_rows(
            values_only=True
        )
    }
    assert "No pay review yet" in bands and "Not in the salary review" not in bands


def test_packs_are_numbered_per_committee_and_never_change(api, session):
    everything_decided(api, session)
    first = made(api)
    second = made(api, by=CPO)
    board = made(api, "board")
    assert (first["pack_no"], second["pack_no"], board["pack_no"]) == (1, 2, 1)
    assert second["made_by"]["person_ref"] == CPO
    row = session.get(CommitteePack, uuid.UUID(first["id"]))
    assert row.figures_sha256 == canonical.digest(row.figures)
    with pytest.raises(DBAPIError), session.begin_nested():
        session.execute(
            text("UPDATE committee_pack SET purpose = 'Changed' WHERE id = :id"),
            {"id": first["id"]},
        )
    listed = packs(api)["packs"]
    assert [p["id"] for p in listed] == [board["id"], second["id"], first["id"]]


def test_making_a_pack_is_audited_and_tells_the_people_committee(api, session):
    everything_decided(api, session)
    out = made(api)
    entry = session.scalar(
        select(AuditEntry).where(
            AuditEntry.subject_type == "committee_pack",
            AuditEntry.subject_id == out["id"],
            AuditEntry.action == "create",
        )
    )
    assert entry.actor_person_ref == REWARDS and entry.reason == "March meeting"
    assert entry.detail["figures_sha256"] == out["figures_sha256"]
    assert set(entry.detail["people"]) <= ELT and entry.detail["people"]
    told = list(
        session.scalars(select(Notification).where(Notification.kind == "committee_pack_made"))
    )
    assert {n.recipient_person_ref for n in told} == {PC}
    assert told[0].link_path == f"/pay?tab=packs&year={YEAR}&pack={out['id']}"
    made(api, "board")
    made(api, "veon_remco")
    again = session.scalars(select(Notification).where(Notification.kind == "committee_pack_made"))
    assert len(list(again)) == 1  # only a People Committee pack


# ---- who makes and reads packs (A-302) -------------------------------------------------------


@pytest.mark.parametrize(
    ("person", "status"),
    [(REWARDS, 201), (CPO, 201), (CEO, 403), (PC, 403), (FINANCE, 404), (HRBP_JC, 404), (ALI, 404)],
)
def test_rewards_and_the_cpo_make_packs(api, session, person, status):
    tb.year_set_up(session)
    assert make(api, "board", by=person).status_code == status


def test_who_reads_which_pack(api, session):
    tb.year_set_up(session)
    board = made(api, "board")["id"]
    committee = made(api)["id"]
    remco = made(api, "veon_remco")["id"]
    for person in (REWARDS, REWARDS_B, CPO, CEO):
        assert {p["id"] for p in packs(api, person)["packs"]} == {board, committee, remco}
        for pack_id in (board, committee, remco):
            assert api.get(f"{BASE}/{pack_id}", headers=as_(person)).status_code == 200
    mine = packs(api, PC)
    assert [p["id"] for p in mine["packs"]] == [committee] and mine["can_make"] is False
    assert mine["committees"] == ["people_committee"] and mine["not_ready"] == []
    assert api.get(f"{BASE}/{committee}", headers=as_(PC)).status_code == 200
    for pack_id in (board, remco):
        assert api.get(f"{BASE}/{pack_id}", headers=as_(PC)).status_code == 404
    for person in (FINANCE, HRBP_JC, ALI):
        assert api.get(BASE, headers=as_(person)).status_code == 404
        assert api.get(f"{BASE}/{committee}", headers=as_(person)).status_code == 404


def test_the_pay_destination_shows_the_tab_to_its_readers(api, session):
    tb.year_set_up(session)
    seen = {
        person: api.get("/api/v1/pay", headers=as_(person)).json()["sees_packs"]
        for person in (REWARDS, CPO, CEO, PC, FINANCE, HRBP_JC, ALI)
    }
    assert seen == {
        REWARDS: True,
        CPO: True,
        CEO: True,
        PC: True,
        FINANCE: False,
        HRBP_JC: False,
        ALI: False,
    }


def test_a_look_at_a_pack_naming_elt_members_is_logged(api, session):
    everything_decided(api, session)
    named = made(api)["id"]
    board = made(api, "board")["id"]
    pack(api, named, by=CEO)
    pack(api, named, by=CEO)  # the same page again: one entry
    pack(api, board, by=CEO)  # names nobody: no entry
    looks = list(
        session.scalars(
            select(AuditEntry).where(
                AuditEntry.subject_type == "committee_pack",
                AuditEntry.action == "read",
                AuditEntry.actor_person_ref == CEO,
            )
        )
    )
    assert [e.subject_id for e in looks] == [named]
    assert set(looks[0].detail["people"]) <= ELT - {CEO}


# ---- downloads (section 12, A-301, A-302) ---------------------------------------------------


def download(api, pack_id: str, by: str = REWARDS, reason="For the committee's papers"):
    return api.post(f"{BASE}/{pack_id}/downloads", json={"reason": reason}, headers=as_(by))


def test_a_download_asks_a_reason_and_is_logged_as_an_export(api, session):
    everything_decided(api, session)
    out = made(api)
    assert download(api, out["id"], reason="  ").status_code == 422
    recorded = download(api, out["id"], by=PC)
    assert recorded.status_code == 201, recorded.text
    found = recorded.json()
    assert found["file_name"] == f"People Committee pack {YEAR} no 1.xlsx"
    entry = session.scalar(
        select(AuditEntry).where(
            AuditEntry.subject_type == "committee_pack_download",
            AuditEntry.subject_id == found["download_id"],
        )
    )
    assert entry.action == "export" and entry.actor_person_ref == PC
    assert entry.reason == "For the committee's papers"
    assert entry.detail["pack_id"] == out["id"]
    path = f"/api/v1/pay/packs/downloads/{found['download_id']}"
    assert api.get(path, headers=as_(REWARDS)).status_code == 404  # its maker's only
    answer = api.get(path, headers=as_(PC))
    assert answer.status_code == 200
    assert answer.headers["content-type"].startswith(xlsx.MEDIA_TYPE)
    assert answer.headers["cache-control"] == "no-store"
    book = load_workbook(io.BytesIO(answer.content))
    assert book.sheetnames == [
        "Cover",
        "Bonus pool",
        "Rating distribution",
        "Merit matrix",
        "Fairness test",
        "Cycle figures",
        "Total compensation",
    ]
    cover = {row[0]: row[1] for row in book["Cover"].iter_rows(min_row=2, values_only=True)}
    assert cover["Committee"] == "People Committee" and cover["Plan year"] == YEAR
    assert cover["SHA-256 of the figures"] == out["figures_sha256"]
    assert cover["Why"] == "For the committee's papers"
    assert cover["Downloaded by"].startswith("Shazia Karim")


def test_a_board_pack_is_not_downloaded_by_the_people_committee(api, session):
    tb.year_set_up(session)
    board = made(api, "board")["id"]
    assert download(api, board, by=PC).status_code == 404
    assert download(api, board, by=FINANCE).status_code == 404
    assert download(api, board, by=CEO).status_code == 201


def test_a_download_expires_after_ten_minutes(api, session):
    tb.year_set_up(session)
    out = made(api, "board")
    recorded = download(api, out["id"]).json()
    policy = AccessMapPolicy(session)
    actor = Actor(REWARDS, policy.roles_of(REWARDS))
    later = datetime.now(UTC) + timedelta(minutes=11)
    with pytest.raises(ProblemError) as refused:
        service.download(policy, actor, uuid.UUID(recorded["download_id"]), now=later)
    assert refused.value.status == 410 and refused.value.code == "download_expired"


def test_figures_that_no_longer_match_their_hash_are_never_downloaded(api, session):
    tb.year_set_up(session)
    out = made(api, "board")
    recorded = download(api, out["id"]).json()
    policy = AccessMapPolicy(session)
    actor = Actor(REWARDS, policy.roles_of(REWARDS))
    row = session.get(CommitteePack, uuid.UUID(out["id"]))
    with session.no_autoflush:
        row.figures = {**row.figures, "plan_year": YEAR + 1}  # never written: the trigger
        assert service.intact(row) is False
        with pytest.raises(ProblemError) as refused:
            service.download(policy, actor, uuid.UUID(recorded["download_id"]))
    assert refused.value.status == 409 and refused.value.code == "figures_changed"
    session.expunge(row)


# ---- the calculator (A-304) ------------------------------------------------------------------


class _Rounding:
    pkr_places = 0
    usd_places = 2
    mode = "half_up"


def _person(ref, *, elt=False, entity="JAZZCASH", band="L1-L2", new=None, bonus=None):
    return {
        "person_ref": ref,
        "entity_ref": entity,
        "grade_band": band if new is not None else None,
        "elt": elt,
        "monthly_base_minor": 10_000_050,  # 100,000.50
        "new_monthly_base_minor": new,
        "fte": "0.5",
        "bonus_minor": bonus,
        "increase_percent": "10" if new is not None else None,
        "promotion_percent": None,
    }


def test_the_total_compensation_calculator():
    people = [
        _person("P900", elt=True, bonus=50_000_00),
        _person("P901", new=11_000_000, bonus=10_000_00),
        _person("P902", new=11_000_000),
        _person("P903"),
    ]
    steps, out = total_compensation.compute(
        {"currency": "PKR", "name_elt": True, "people": people}, {"rounding": _Rounding()}
    )
    # 100,000.50 x 12 x 0.5 = 600,003 rupees: whole rupees in PKR, in paisa.
    [elt] = out["elt"]
    assert elt["annual_base_minor"] == 600_003_00 and elt["new_annual_base_minor"] == 600_003_00
    assert elt["total_minor"] == 600_003_00 + 50_000_00
    groups = {(g["entity_ref"], g["grade_band"]): g for g in out["groups"]}
    in_review = groups[("JAZZCASH", "L1-L2")]
    assert (in_review["people"], in_review["in_review"], in_review["with_bonus"]) == (2, 2, 1)
    assert in_review["new_annual_base_minor"] == 2 * 660_000_00
    outside = groups[("JAZZCASH", None)]
    assert (outside["people"], outside["in_review"]) == (1, 0)
    total = out["total"]
    assert total["people"] == 4 and total["bonus_minor"] == 60_000_00
    assert total["total_minor"] == sum(g["total_minor"] for g in out["groups"]) + elt["total_minor"]
    assert [s["step"] for s in steps] == ["people", "named", "groups"]
    # Without names, the ELT member is summed with their entity.
    _, unnamed = total_compensation.compute(
        {"currency": "PKR", "name_elt": False, "people": people}, {"rounding": _Rounding()}
    )
    assert unnamed["elt"] == [] and unnamed["total"] == total
    assert sum(g["people"] for g in unnamed["groups"]) == 4
    # Cents for dollars.
    _, usd = total_compensation.compute(
        {"currency": "USD", "name_elt": False, "people": [_person("P904")]},
        {"rounding": _Rounding()},
    )
    assert usd["total"]["annual_base_minor"] == int(
        Decimal("100000.50") * 12 * Decimal("0.5") * 100
    )
