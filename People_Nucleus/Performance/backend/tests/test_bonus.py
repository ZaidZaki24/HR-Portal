"""The bonus through the API (plan R3-3A; owner's answers A-201 to A-211):
the eligibility snapshot, the HRBP's exceptions and leaver marks, Rewards'
targets, final and what-if runs, the pay gate, holds (TST-20 *), the
underpin (TST-21 *) and who sees what.

The made-up organisation's 2026: P013 joins on 1 July at half time; P014
leaves on 31 August; P021 is promoted from L3 to L4 on 1 July; P023 takes
unpaid leave from 2 to 27 February; P024 moves from JazzCash to Consumer on
1 April. P032 and P033 are Rewards, P030 the JazzCash HRBP, P031 Consumer's,
P002 the CPO (and the HRBP for units no HRBP covers), P050 Compliance."""

import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.bonus.models import StiResult, StiRun
from app.pay import release
from app.paydata.models import CommissionMember, PayDataUpload
from app.platform import runtime_settings
from app.platform.access import Actor
from app.platform.access_policy import AccessMapPolicy
from app.platform.models import AuditEntry, Notification
from app.platform.people_source import get_people_directory
from app.platform.stand_in import plan_year_rules
from app.ratings.models import Rating, RatingVersion, RatingYearStep
from app.reward import engine, plan_years
from app.reward.models import Calculation, PlanYear
from app.scorecards.models import Scorecard, ScorecardScoreVersion

BASE = "/api/v1/pay/bonus"
YEAR = 2026
CEO, CPO, CFO, REWARDS, REWARDS_B = "P001", "P002", "P003", "P032", "P033"
HRBP_JC, HRBP_CON, COMPLIANCE, PC = "P030", "P031", "P050", "P060"
JC_CXO, USMAN, FATIMA, ALI, ZAINAB, HAMZA, SAAD = (
    "P004",
    "P010",
    "P011",
    "P012",
    "P013",
    "P014",
    "P016",
)
NADIA, AYESHA_N, ZAIN, ASAD = "P021", "P023", "P024", "P040"
SCORES = {
    ("SBU", "SBU-JAZZCASH"): "91.3",
    ("SBU", "SBU-CONSUMER"): "91.7",
    ("FUNCTION", "FN-HR"): "100",
    ("FUNCTION", "FN-FINANCE"): "100",
    ("FUNCTION", "FN-CEO-OFFICE"): "100",
    ("FUNCTION", "FN-COMPLIANCE"): "100",
}


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


def base(ref: str) -> Decimal:
    """The made-up monthly base, in rupees."""
    return Decimal(get_people_directory().pay_record(ref).monthly_base) / 100


def rupees(salaries: Decimal, ref: str) -> int:
    """The payout in paisa, rounded half up to whole rupees (rounding rule)."""
    return int((salaries * base(ref)).quantize(Decimal(1), rounding="ROUND_HALF_UP")) * 100


def _card(session, kind, unit, score, *, curve, penalty=None, lock=True):
    now = datetime.now(UTC)
    card = Scorecard(
        plan_year=YEAR,
        type=kind,
        owner_unit_ref=unit,
        name=f"{kind} {unit or YEAR}",
        status="published",
        created_by=CEO,
        published_by=CEO,
        published_at=now,
        locked_at=now if lock else None,
        locked_by=CFO if lock else None,
    )
    session.add(card)
    session.flush()
    if lock:
        penalty = None if penalty is None else Decimal(penalty)
        final = Decimal(score) * (1 - penalty) if penalty else Decimal(score)
        session.add(
            ScorecardScoreVersion(
                scorecard_id=card.id,
                version_no=1,
                kind="lock",
                score=Decimal(score),
                curve_version=curve,
                underpin_penalty=penalty,
                final_score=final,
                lines=[],
                created_by=CFO,
            )
        )
    return card


def rate(session, codes: dict[str, str], *, locked: bool = True) -> None:
    """Ratings as the ratings tests reach them through their steps."""
    directory = get_people_directory()
    for person in directory.all():
        if person.manager_ref is None:
            continue
        rating = Rating(
            plan_year=YEAR, person_ref=person.ref, status="locked" if locked else "proposed"
        )
        session.add(rating)
        session.flush()
        session.add(
            RatingVersion(
                rating_id=rating.id,
                version_no=1,
                code=codes.get(person.ref, "ME"),
                reason="For the bonus tests",
                step="proposal",
                changed_by=person.manager_ref,
            )
        )
    if locked:
        session.add(RatingYearStep(plan_year=YEAR, step="locked", people=0, marked_by=CPO))
    session.flush()


def year_set_up(
    session, *, codes=None, jw="103", underpin=None, lock=True, approve=True, rated=True
) -> None:
    plan_year_rules.load(session, YEAR)
    py = session.scalar(select(PlanYear).where(PlanYear.year == YEAR))
    if approve:
        py.status = "approved"  # the API way is in test_plan_years.py
    curve = plan_years.curve_version_for(session, YEAR)
    _card(session, "JW", None, jw, curve=curve, penalty=underpin, lock=lock)
    _card(session, "VEON_HQ", None, "95", curve=curve, lock=lock)
    for (kind, unit), score in SCORES.items():
        _card(session, kind, unit, score, curve=curve, lock=lock)
    if rated:
        rate(session, codes or {}, locked=lock)
    session.commit()


def snapshot(api, by: str = REWARDS):
    answer = api.post(f"{BASE}/{YEAR}/snapshots", headers=as_(by))
    assert answer.status_code == 201, answer.text
    return answer.json()


def run(api, mode: str = "final", by: str = REWARDS):
    answer = api.post(f"{BASE}/{YEAR}/runs", json={"mode": mode}, headers=as_(by))
    assert answer.status_code == 201, answer.text
    return answer.json()


def rows(api, by: str = REWARDS, **query) -> dict[str, dict]:
    answer = api.get(f"{BASE}/{YEAR}", params=query, headers=as_(by))
    assert answer.status_code == 200, answer.text
    return {r["person"]["person_ref"]: r for r in answer.json()["people"]}


def person(api, ref: str, by: str = REWARDS, **query) -> dict:
    answer = api.get(f"{BASE}/{YEAR}/people/{ref}", params=query, headers=as_(by))
    assert answer.status_code == 200, answer.text
    return answer.json()


def codes_of(row: dict) -> list[str]:
    return [r["code"] for r in row["reasons"]]


def result_of(session, ref: str) -> StiResult:
    newest = session.scalar(select(StiRun).order_by(StiRun.run_no.desc()).limit(1))
    return session.scalar(
        select(StiResult).where(StiResult.run_id == newest.id, StiResult.person_ref == ref)
    )


# ---- who is in the bonus (A-202, A-204 to A-207) ------------------------------------------


def test_the_snapshot_holds_everyone_with_a_pay_record(api, session):
    year_set_up(session)
    taken = snapshot(api)
    assert taken["snapshot_no"] == 1 and taken["people"] == 25 and taken["waiting"] == 1
    found = rows(api)
    assert found[CEO]["status"] == "not_eligible" and codes_of(found[CEO]) == ["no_tier_group_ceo"]
    assert found[HAMZA]["status"] == "waiting" and codes_of(found[HAMZA]) == ["leaver_unmarked"]
    assert PC not in found  # no pay record
    assert found[ALI]["status"] == "eligible" and found[ALI]["tier_code"] == "L1_3"


def test_each_segment_has_its_tier_and_days(api, session):
    year_set_up(session)
    snapshot(api)

    def segments(ref):
        return [
            (s["tier_code"], s["target_tier_code"], s["days"], s["unit_kind"])
            for s in person(api, ref)["eligibility"]["segments"]
        ]

    assert segments(CFO) == [("CFO", "CFO", 365, "corporate_function")]
    assert segments(JC_CXO) == [("PRES", "PRES", 365, "business_unit")]
    assert segments(CPO) == [("ELT", "ELT", 365, "corporate_function")]
    # Reports to the JazzCash President, in JazzCash: its leadership team, L5's target.
    assert segments(USMAN) == [("ENTITY_ELT", "L5", 365, "business_unit")]
    assert segments(ZAINAB) == [("L1_3", "L1_3", 184, "business_unit")]
    assert person(api, ZAINAB)["eligibility"]["fte"] == "0.5"
    assert segments(NADIA) == [
        ("L1_3", "L1_3", 181, "business_unit"),
        ("L4", "L4", 184, "business_unit"),
    ]
    # 2 to 27 February unpaid: 26 days out.
    shown = person(api, AYESHA_N)["eligibility"]["segments"][0]
    assert (shown["days"], shown["unpaid_leave_days"]) == (339, 26)
    moved = person(api, ZAIN)["eligibility"]["segments"]
    assert [(s["unit_name"], s["days"]) for s in moved] == [
        (moved[0]["unit_name"], 90),
        (moved[1]["unit_name"], 275),
    ]
    assert moved[0]["unit_name"] != moved[1]["unit_name"]


def test_a_joiner_after_the_cut_off_is_out_and_the_hrbp_may_bring_them_in(api, session):
    year_set_up(session, approve=False)
    # 2026's cut-off moved to 30 June: Zainab, who joined on 1 July, is out.
    rule = dict(plan_year_rules.RULES_2025["sti_eligibility"], joiner_cutoff_month=6)
    policy = AccessMapPolicy(session)
    current = plan_years.rules_in_force(session, YEAR)["sti_eligibility"]
    plan_years.change_rule(
        policy,
        Actor(REWARDS, policy.roles_of(REWARDS)),
        plan_years.get(session, YEAR),
        "sti_eligibility",
        rule,
        "Cut-off to the end of June",
        plan_years.etag(current),
    )
    session.commit()
    snapshot(api)
    assert codes_of(rows(api)[ZAINAB]) == ["joined_after_cutoff"]
    brought = api.post(
        f"{BASE}/{YEAR}/people/{ZAINAB}/exception",
        json={"effect": "include", "reason": "Joined on a signed offer from June"},
        headers=as_(HRBP_JC),
    )
    assert brought.status_code == 201, brought.text
    taken = snapshot(api)
    after = rows(api)[ZAINAB]
    assert after["status"] == "eligible"
    assert codes_of(after) == ["joined_after_cutoff", "included_by_hrbp"]
    assert taken["changes"] == [
        {"person": after["person"], "before": "not_eligible", "after": "eligible"}
    ]


def test_a_leaver_waits_for_the_hrbp_and_the_hrbp_is_told(api, session):
    year_set_up(session)
    snapshot(api)
    told = session.scalars(
        select(Notification).where(Notification.kind == "bonus_leaver_waiting")
    ).all()
    assert [n.recipient_person_ref for n in told] == [HRBP_JC]
    assert person(api, HAMZA, by=HRBP_JC)["can_mark_leaver"] is True
    assert person(api, ALI, by=HRBP_JC)["can_mark_leaver"] is False  # not a leaver
    marked = api.post(
        f"{BASE}/{YEAR}/people/{HAMZA}/leaver",
        json={"kind": "good_leaver", "reason": "Left for family reasons, agreed exit"},
        headers=as_(HRBP_JC),
    )
    assert marked.status_code == 201, marked.text
    snapshot(api)
    shown = person(api, HAMZA)["eligibility"]
    assert shown["status"] == "eligible" and shown["leaver_kind"] == "good_leaver"
    # 1 January to 31 August.
    assert [s["days"] for s in shown["segments"]] == [243]
    api.post(
        f"{BASE}/{YEAR}/people/{HAMZA}/leaver",
        json={"kind": "resigned", "reason": "Corrected: resigned"},
        headers=as_(HRBP_JC),
    )
    snapshot(api)
    assert codes_of(rows(api)[HAMZA]) == ["resigned"]
    # The second snapshot told nobody again.
    assert (
        len(
            session.scalars(
                select(Notification).where(Notification.kind == "bonus_leaver_waiting")
            ).all()
        )
        == 1
    )


def test_quarters_on_the_commission_list_do_not_count(api, session):
    year_set_up(session)
    upload = PayDataUpload(
        kind="commission_population",
        file_name="q2.xlsx",
        sha256="b" * 64,
        row_count=1,
        plan_year=YEAR,
        quarter=2,
        maker_person_ref=REWARDS,
        check_state="approved",
        checker_person_ref=REWARDS_B,
        checked_at=datetime.now(UTC),
    )
    session.add(upload)
    session.flush()
    session.add(CommissionMember(upload_id=upload.id, person_ref=ALI, plan_name="Field sales"))
    session.commit()
    snapshot(api)
    shown = person(api, ALI)["eligibility"]["segments"][0]
    # April to June: 91 days out.
    assert (shown["days"], shown["commission_days"]) == (274, 91)


def test_the_hrbp_leaves_out_and_undoes_and_only_for_their_unit(api, session):
    year_set_up(session)

    def exception(ref, effect, by):
        return api.post(
            f"{BASE}/{YEAR}/people/{ref}/exception",
            json={"effect": effect, "reason": "Under investigation"},
            headers=as_(by),
        )

    assert exception(ALI, "exclude", HRBP_JC).status_code == 201
    assert exception(ALI, "exclude", HRBP_JC).status_code == 409  # already so
    snapshot(api)
    assert rows(api)[ALI]["status"] == "not_eligible"
    assert codes_of(rows(api)[ALI]) == ["excluded_by_hrbp"]
    assert exception(ALI, "none", HRBP_JC).status_code == 201
    snapshot(api)
    assert rows(api)[ALI]["status"] == "eligible"
    assert exception(ZAIN, "exclude", HRBP_JC).status_code == 404  # not their unit
    assert exception(ZAIN, "exclude", HRBP_CON).status_code == 201
    assert exception(HRBP_JC, "exclude", HRBP_JC).status_code == 404  # not their own
    # No HRBP covers Finance: the CPO stands in.
    assert exception(ASAD, "exclude", CPO).status_code == 201
    assert exception(ALI, "exclude", REWARDS).status_code == 403  # sees pay, not an HRBP
    assert person(api, ALI, by=REWARDS)["history"][0]["value"] == "none"
    # After a run, Rewards' desk shows the newest snapshot; the rows keep the run's.
    run(api, "what_if")
    snapshot(api)
    desk = api.get(f"{BASE}/{YEAR}", headers=as_(REWARDS)).json()
    assert desk["snapshot"]["snapshot_no"] == 3 and desk["shown"]["snapshot_no"] == 2


# ---- the final run (A-209 to A-211) -------------------------------------------------------


def test_a_final_run_waits_for_the_pay_gate_and_a_what_if_does_not(api, session):
    year_set_up(session, lock=False)
    snapshot(api)
    refused = api.post(f"{BASE}/{YEAR}/runs", json={"mode": "final"}, headers=as_(REWARDS))
    assert refused.status_code == 409 and refused.json()["code"] == "pay_gate_closed"
    trial = run(api, "what_if")
    assert trial["mode"] == "what_if"
    # Scorecards with no lines have no standing score: everyone needing one stops.
    found = rows(api)
    assert found[ALI]["status"] == "stopped" and codes_of(found[ALI]) == ["score_missing:SBU"]
    assert session.scalar(select(Calculation).where(Calculation.kind == "sti_payout")) is None


def test_the_final_run_pays_by_the_brds_method(api, session):
    year_set_up(session, codes={REWARDS: "EE", FATIMA: "EE", ZAIN: "NI", SAAD: "U"})
    snapshot(api)
    done = run(api)
    assert done["run_no"] == 1 and done["mode"] == "final" and done["stopped"] == 0
    found = rows(api)

    def paid(ref):
        return found[ref]["payout_minor"]

    # TST-05 shape: an L5 in a corporate function, EE, JazzWorld 103%: 6.072 salaries.
    assert paid(REWARDS) == rupees(Decimal("6.072"), REWARDS)
    assert found[REWARDS]["salaries"] == "6.07"
    # TST-09 shape: a President, unit 91.3%, JazzWorld 103%: 94.225% of 9.6.
    assert paid(JC_CXO) == rupees(Decimal("9.6") * Decimal("0.94225"), JC_CXO)
    # TST-08 shape: JazzCash's leadership team at L5, ME, unit 91.3%: 93.475% of 4.8.
    assert paid(USMAN) == rupees(Decimal("4.8") * Decimal("0.93475"), USMAN)
    # TST-22 shape: the CFO, ME: 52.5% x 103 + 17.5% x 100 + 30% x 95 = 100.075%.
    assert paid(CFO) == rupees(Decimal("9.6") * Decimal("1.00075"), CFO)
    # TST-12, TST-13: NI a flat 1.0 salaries, U nothing.
    assert found[ZAIN]["salaries"] == "1" and paid(ZAIN) == rupees(Decimal(1), ZAIN)
    assert paid(SAAD) == 0
    # TST-11 shape, at half time: 184 of 365 days of an L2 at 3.0, unit 91.3%, ME.
    expected = Decimal(3) * Decimal("0.9565") * 184 / 365 * Decimal("0.5")
    assert paid(ZAINAB) == rupees(expected, ZAINAB)
    # A promotion: 181 days at L1-L3's 3.0, 184 at L4's 3.96, unit 91.7%, ME.
    shown = person(api, NADIA)["result"]
    assert [s["target_salaries"] for s in shown["steps"]] == ["3", "3.96"]
    assert shown["steps"][0]["achievement"] == "95.85"
    assert shown["monthly_base_minor"] == get_people_directory().pay_record(NADIA).monthly_base


def test_every_result_is_a_calculation_that_replays(api, session):
    year_set_up(session)
    snapshot(api)
    run(api)
    result = result_of(session, ALI)
    record = session.get(Calculation, result.calculation_id)
    assert record.kind == "sti_payout" and record.mode == "final"
    assert record.subject_type == "sti_result" and record.subject_id == str(result.id)
    assert set(record.rule_versions) == {
        "rating_scale",
        "sti_tiers",
        "sti_mix",
        "sti_eligibility",
        "rounding",
    }
    assert engine.replay(session, record).matched is True
    entry = session.scalar(select(AuditEntry).where(AuditEntry.subject_type == "sti_run"))
    assert entry.detail["calculated"] == 23 and entry.detail["mode"] == "final"


def test_the_underpin_reaches_every_jazzworld_part(api, session):
    # TST-21 *: JazzWorld 103% with a 20% penalty is 82.4% for every part using it.
    year_set_up(session, underpin="0.2", codes={REWARDS: "EE"})
    snapshot(api)
    run(api)
    steps = person(api, REWARDS)["result"]["steps"]
    assert [p["score"] for p in steps[0]["parts"] if p["component"] == "JW"] == ["82.4"]
    assert steps[0]["achievement"] == "116.2"  # 50% x 82.4 + 50% x 150


def test_rewards_sets_a_persons_own_target(api, session):
    year_set_up(session)
    answer = api.post(
        f"{BASE}/{YEAR}/people/{FATIMA}/target",
        json={"target_percent": "45", "reason": "Retention agreement"},
        headers=as_(REWARDS),
    )
    assert answer.status_code == 201, answer.text
    own = api.post(
        f"{BASE}/{YEAR}/people/{REWARDS}/target",
        json={"target_percent": "45", "reason": "Mine"},
        headers=as_(REWARDS),
    )
    assert own.status_code == 403
    by_hrbp = api.post(
        f"{BASE}/{YEAR}/people/{FATIMA}/target",
        json={"target_percent": "45", "reason": "x"},
        headers=as_(HRBP_JC),
    )
    assert by_hrbp.status_code == 403
    snapshot(api)
    run(api)
    shown = person(api, FATIMA)
    assert shown["own_target_percent"] == "45"
    assert shown["result"]["steps"][0]["target_from"] == "person"
    assert shown["result"]["steps"][0]["target_salaries"] == "5.4"


def test_a_hold_or_a_dispute_does_not_stop_the_calculation(api, session):
    # TST-20 *: calculated, not released; only the hold's readers are told.
    year_set_up(session)
    raised = api.post(
        "/api/v1/pay/holds",
        json={
            "person_ref": SAAD,
            "hold_type": "compliance",
            "applies_to": "bonus",
            "case_reference": f"BONUS-{uuid.uuid4().hex[:6]}",
            "reason": "Open case",
        },
        headers=as_(COMPLIANCE),
    )
    assert raised.status_code == 201, raised.text
    snapshot(api)
    run(api)
    found = rows(api)[SAAD]
    assert found["status"] == "calculated" and found["payout_minor"] > 0
    assert [b["code"] for b in found["blocks"]] == ["pay_hold"]
    assert rows(api, by=HRBP_JC)[SAAD]["blocks"] == []


def test_a_missing_scorecard_stops_only_those_who_need_it(api, session):
    # A-209: Consumer's scorecard is not published, so it does not count.
    year_set_up(session)
    consumer = session.scalar(
        select(Scorecard).where(
            Scorecard.plan_year == YEAR, Scorecard.owner_unit_ref == "SBU-CONSUMER"
        )
    )
    consumer.status = "draft"
    session.commit()
    snapshot(api)
    done = run(api)
    found = rows(api)
    assert found[NADIA]["status"] == "stopped"
    assert codes_of(found[NADIA]) == ["score_missing:SBU"]
    # Zain's JazzCash months are scored, his Consumer ones are not: he stops too.
    assert found[ZAIN]["status"] == "stopped"
    assert found[ALI]["status"] == "calculated"
    assert done["stopped"] == sum(1 for r in found.values() if r["status"] == "stopped")


# ---- who sees what (section 12; A-178 to A-186, A-211) -----------------------------------


def test_the_bonus_tab_shows_for_those_who_see_runs_or_someones_pay(api, session):
    def overview(by: str) -> dict:
        return api.get("/api/v1/pay", headers=as_(by)).json()

    assert overview(REWARDS)["sees_bonus"] is False  # no plan year yet
    year_set_up(session)
    for viewer in (REWARDS, CPO, CEO, HRBP_JC):
        assert overview(viewer)["sees_bonus"] is True, viewer
        assert overview(viewer)["bonus_year"] == YEAR
    assert overview(ALI)["sees_bonus"] is False  # own pay only after the release date
    assert overview(COMPLIANCE)["sees_bonus"] is False
    # Plan R3-3B: Finance, the CFO and the People Committee read the pool's totals
    # (or its projection), which sit in the same tab, though they see no one's bonus.
    for viewer in (ASAD, CFO, PC):
        assert overview(viewer)["sees_bonus"] is True, viewer


def test_what_if_runs_are_for_rewards_the_cpo_and_the_ceo(api, session):
    year_set_up(session)
    snapshot(api)
    run(api, "what_if")
    for viewer in (REWARDS, CPO, CEO):
        assert rows(api, by=viewer)[ALI]["status"] == "calculated"
    hrbp = api.get(f"{BASE}/{YEAR}", headers=as_(HRBP_JC)).json()
    assert hrbp["shown"] is None and hrbp["runs"] == [] and hrbp["gate"] is None
    shown = {r["person"]["person_ref"]: r for r in hrbp["people"]}
    assert shown[ALI]["status"] == "eligible" and shown[ALI]["payout_minor"] is None
    assert set(shown) <= {JC_CXO, USMAN, FATIMA, ALI, ZAINAB, HAMZA, "P015", SAAD, "P014"}
    assert api.get(f"{BASE}/{YEAR}?run=1", headers=as_(HRBP_JC)).status_code == 404
    refused = api.post(f"{BASE}/{YEAR}/snapshots", headers=as_(HRBP_JC))
    assert refused.status_code == 404
    assert api.post(f"{BASE}/{YEAR}/snapshots", headers=as_(CPO)).status_code == 403


def test_the_final_result_follows_the_pay_record_rules_and_every_look_is_logged(api, session):
    year_set_up(session)
    snapshot(api)
    run(api)
    assert set(rows(api, by=HRBP_JC)) >= {ALI, SAAD}
    assert ZAIN not in rows(api, by=HRBP_JC)
    # The line manager: only while the salary-review window is open (A-178).
    assert ALI not in rows(api, by=FATIMA)
    today = release.today()
    runtime_settings.change(
        session,
        key="salary_review_window",
        value={
            "opens": (today - timedelta(days=1)).isoformat(),
            "closes": (today + timedelta(days=5)).isoformat(),
        },
        scope_ref=None,
        reason="Salary review",
        changed_by=CPO,
    )
    session.commit()
    assert ALI in rows(api, by=FATIMA)
    # The People Committee: the ELT by name.
    assert set(rows(api, by=PC)) == {CEO, CPO, CFO, JC_CXO, "P005"}
    # One's own: only after the CPO's pay release date of that year (A-179);
    # another year's lets them see their current pay record, not this bonus.
    assert api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(ALI)).status_code == 404
    session.add(PlanYear(year=YEAR - 1, created_by=REWARDS))
    session.commit()
    last_year = api.post(
        f"/api/v1/pay/release-dates/{YEAR - 1}",
        json={"kind": "pay", "release_on": today.isoformat(), "reason": "Last year's letters"},
        headers=as_(CPO),
    )
    assert last_year.status_code in (200, 201), last_year.text
    assert api.get(f"/api/v1/pay/people/{ALI}", headers=as_(ALI)).status_code == 200
    assert api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(ALI)).status_code == 404
    assert api.get(f"{BASE}/{YEAR}", headers=as_(ALI)).json()["people"] == []
    api.post(
        f"/api/v1/pay/release-dates/{YEAR}",
        json={"kind": "pay", "release_on": today.isoformat(), "reason": "Letters out"},
        headers=as_(CPO),
    )
    mine = person(api, ALI, by=ALI)
    assert mine["seen_as"] == "Their own, after release" and mine["history"] == []
    looks = session.scalars(
        select(AuditEntry).where(
            AuditEntry.subject_type == "pay_record",
            AuditEntry.action == "read",
            AuditEntry.subject_id == ALI,
        )
    ).all()
    assert {e.actor_person_ref for e in looks} == {HRBP_JC, FATIMA}
    assert ALI not in {e.actor_person_ref for e in looks}
    assert all(e.detail["page"].startswith(f"/api/v1/pay/bonus/{YEAR}") for e in looks)


def test_a_year_without_the_bonus_rules_cannot_be_snapshotted(api, session):
    session.add(PlanYear(year=YEAR, created_by=REWARDS))
    session.commit()
    answer = api.post(f"{BASE}/{YEAR}/snapshots", headers=as_(REWARDS))
    assert answer.status_code == 409 and answer.json()["code"] == "bonus_rules_missing"
    assert api.post(f"{BASE}/2099/snapshots", headers=as_(REWARDS)).status_code == 404
    no_snapshot = api.post(f"{BASE}/{YEAR}/runs", json={"mode": "what_if"}, headers=as_(REWARDS))
    assert no_snapshot.status_code == 409


def test_runs_and_snapshots_are_never_changed(session, api):
    year_set_up(session)
    snapshot(api)
    run(api)
    from sqlalchemy.exc import DBAPIError

    with pytest.raises(DBAPIError):
        session.execute(StiRun.__table__.update().values(people=0))


def test_try_bonus_opens_the_gate_through_the_approvals(session):
    from app.platform.stand_in import bonus_try

    tried = bonus_try.load(session, 2093)
    assert tried.set_up and tried.scorecards == 8 and tried.ratings == 24
    assert session.scalar(select(PlanYear).where(PlanYear.year == 2093)).status == "approved"
    assert bonus_try.load(session, 2093).set_up is False  # run again: nothing changes
    session.add(Scorecard(plan_year=2094, type="JW", name="x", status="draft", created_by=CEO))
    session.flush()
    with pytest.raises(ValueError):
        bonus_try.load(session, 2094)


def test_the_browser_tests_years_are_cleared_with_their_bonus(session, api):
    from app.bonus.models import StiSnapshot
    from app.platform.stand_in import bonus_try
    from app.platform.stand_in.load import clear_plan_years

    bonus_try.load(session, 2093)
    session.commit()
    assert api.post(f"{BASE}/2093/snapshots", headers=as_(REWARDS)).status_code == 201
    final = api.post(f"{BASE}/2093/runs", json={"mode": "final"}, headers=as_(REWARDS))
    assert final.status_code == 201 and final.json()["calculated"] > 0
    removed = clear_plan_years(session, 2030)
    assert removed["bonus_runs"] == 1 and removed["plan_years"] == 1
    assert session.scalars(select(StiRun).where(StiRun.plan_year == 2093)).all() == []
    assert session.scalars(select(StiSnapshot).where(StiSnapshot.plan_year == 2093)).all() == []
