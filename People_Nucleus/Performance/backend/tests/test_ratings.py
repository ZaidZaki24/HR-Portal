"""Ratings (plan R3-2A; plain BRD sections 4, 8 and 12; owner's answers A-189
to A-200), through the API and the services: the "what" score, the "how",
proposals and the steps after them, unit and ELT calibration, the CPO's lock
and the pay gate, release, acknowledgement, disputes, hand-over notes, long
leave and "not rated this year". Who may read whose rating is
`test_access_matrix.py`'s; this file checks what each screen returns, what is
logged, and the rules of each move."""

import dataclasses
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError

from app.goals.models import Kpi, KpiProgress, KpiVersion
from app.pay import release
from app.platform import runtime_settings
from app.platform.access_refresh import refresh_access_map
from app.platform.models import AuditEntry, Notification
from app.platform.stand_in import plan_year_rules
from app.platform.stand_in.people import StandInPeopleDirectory, load_org
from app.platform.working_days import is_working_day
from app.ratings import cycle, disputes, guardrails, handover, service, timeboxes
from app.ratings.models import Rating, RatingVersion
from app.reward import gate
from app.reward.calculators import what_score
from app.scorecards import scoring

BASE = "/api/v1/ratings"
CEO, CPO, CFO, JC_CXO, CON_CXO = "P001", "P002", "P003", "P004", "P005"
USMAN, FATIMA, ALI, OMER = "P010", "P011", "P012", "P013"
ZAIN, HRBP_JC, HRBP_CON, REWARDS, PC = "P024", "P030", "P031", "P032", "P060"
YEAR = 2093
MARKERS = {"SBU-JAZZCASH": JC_CXO, "SBU-CONSUMER": CON_CXO, "FN-FINANCE": CFO}
# Every L5 heads a department (A-315): P010, P015, P020, P032, P040.
HODS = (USMAN, "P015", "P020", REWARDS, "P040")
# A rating's comment is at least 50 characters by default (A-316).
REASON = "Met the year's goals, with the KPI results to show for it in every quarter."
CURVE = scoring.Curve(1, Decimal(0), Decimal(60), Decimal(100), Decimal(150))


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


def set_window(session, open_now: bool = True) -> None:
    today = cycle.today()
    start = today - timedelta(days=2) if open_now else today + timedelta(days=2)
    runtime_settings.change(
        session,
        key="rating_window",
        value={"opens": start.isoformat(), "closes": (start + timedelta(days=9)).isoformat()},
        scope_ref=None,
        reason="Year-end ratings",
        changed_by=CPO,
    )
    session.commit()


@pytest.fixture
def year(session):
    """A plan year with the development rules (A-159, A-191), the window open."""
    plan_year_rules.load(session, YEAR)
    session.commit()
    set_window(session)
    return YEAR


def open_pack(api, by: str, person: str):
    """Evidence before opinion (plan R3-2D slice 2): a proposal waits for it."""
    return api.post(f"{BASE}/{YEAR}/people/{person}/evidence/opened", headers=as_(by))


def give(api, by: str, person: str, code: str, reason: str = REASON, reason_code: str = "EVID-KPI"):
    open_pack(api, by, person)  # refused, harmlessly, where `by` has no step
    return api.post(
        f"{BASE}/{YEAR}/people/{person}/versions",
        json={"code": code, "reason": reason, "reason_code": reason_code},
        headers=as_(by),
    )


def rated(session) -> dict[str, cycle.PersonState]:
    return {ref: s for ref, s in cycle.states(session, YEAR).items() if s.rated}


def rate_everyone(policy, actor_for, code: str = "ME") -> None:
    """Each rated person's direct manager proposes (A-194)."""
    for ref, state in sorted(rated(policy.session).items()):
        if state.rating is None:
            guardrails.open_pack(policy, actor_for(state.entry.manager_ref), YEAR, ref)
            service.give(
                policy,
                actor_for(state.entry.manager_ref),
                year=YEAR,
                person_ref=ref,
                code=code,
                reason=REASON,
                reason_code="EVID-KPI",
            )
    policy.session.commit()  # a refused request rolls back to the last savepoint


def guardrails_waiting(api, by: str) -> dict:
    waiting = api.get(f"{BASE}/{YEAR}/guardrails/waiting", headers=as_(by))
    assert waiting.status_code == 200, waiting.json()
    return waiting.json()


def acknowledge_all(api, hrbp: str) -> None:
    """The HRBP acknowledges every change waiting for them (slice 2, 8c)."""
    for row in guardrails_waiting(api, hrbp)["acknowledgements"]:
        done = api.post(
            f"{BASE}/{YEAR}/scrutiny/{row['id']}/acknowledge", json={}, headers=as_(hrbp)
        )
        assert done.status_code == 200, done.json()


def close_flags(api, by: str) -> None:
    """The stage's owner closes the open flags they hold, each with one line
    (plan R3-2D slice 2): no stage closes while one is open."""
    for flag in guardrails_waiting(api, by)["flags"]:
        closed = api.post(
            f"{BASE}/{YEAR}/flags/{flag['id']}/close",
            json={"outcome": "dismissed", "note": "Seen at calibration."},
            headers=as_(by),
        )
        assert closed.status_code == 200, closed.json()


# Who acknowledges a change (8c): the HRBP covering the unit, the CPO where none does.
HRBPS = (HRBP_JC, HRBP_CON, CPO)


def ready(api, by: str) -> None:
    """Clear the guardrails before `by` closes a stage (slice 2): every
    change acknowledged, every flag `by` holds closed."""
    for hrbp in HRBPS:
        acknowledge_all(api, hrbp)
    close_flags(api, by)


def mark_every_department(api) -> None:
    """Each HOD approves their department (S2, A-313)."""
    for hod in HODS:
        ready(api, hod)
        answer = api.post(f"{BASE}/{YEAR}/department/calibrate", headers=as_(hod))
        assert answer.status_code == 200, (hod, answer.json())


def mark_every_unit(api, session) -> None:
    """Each unit CXO approves their division (S3); the CPO where none. ELT
    members go straight to the leadership table, so a unit of only them waits
    for nothing."""
    units = {s.entry.unit_ref for s in rated(session).values() if s.entry.grade != "ELT"}
    for unit in sorted(units):
        ready(api, MARKERS.get(unit, CPO))
        answer = api.post(
            f"{BASE}/{YEAR}/units/{unit}/calibrate", headers=as_(MARKERS.get(unit, CPO))
        )
        marked = answer.status_code == 200
        assert marked or answer.json()["code"] == "nothing_to_mark", (unit, answer.json())


def signed_off_year(api, session, policy, actor_for) -> None:
    """Every stage to the Group CEO's sign-off (A-313, A-314)."""
    rate_everyone(policy, actor_for)
    mark_every_department(api)
    mark_every_unit(api, session)
    ready(api, CEO)
    signed = api.post(f"{BASE}/{YEAR}/elt-calibrate", headers=as_(CEO))
    assert signed.status_code == 200, signed.json()


def locked_year(api, session, policy, actor_for) -> None:
    signed_off_year(api, session, policy, actor_for)
    assert api.post(f"{BASE}/{YEAR}/lock", headers=as_(CPO)).status_code == 200


def released_year(api, session, policy, actor_for) -> None:
    locked_year(api, session, policy, actor_for)
    release.set_date(
        policy,
        actor_for(CPO),
        year=YEAR,
        kind="ratings",
        release_on=release.today(),
        reason="Ratings day",
    )
    session.commit()


def notices(session, person: str, kind: str) -> list[Notification]:
    return list(
        session.scalars(
            select(Notification).where(
                Notification.recipient_person_ref == person, Notification.kind == kind
            )
        )
    )


def add_kpi(session, person: str, kpi_type: str, weight: str, **levels) -> Kpi:
    kpi = Kpi(plan_year=YEAR, owner_person_ref=person, status="active", created_by=person)
    session.add(kpi)
    session.flush()
    session.add(
        KpiVersion(
            kpi_id=kpi.id,
            version_no=1,
            kpi_type=kpi_type,
            name=f"A {kpi_type} KPI",
            weight=Decimal(weight),
            created_by=person,
            agreed_by=FATIMA,
            agreed_at=datetime.now(UTC),
            **levels,
        )
    )
    session.flush()
    return kpi


def add_actual(session, kpi: Kpi, month: int, actual: str) -> None:
    session.add(
        KpiProgress(
            kpi_id=kpi.id,
            period=date(YEAR, month, 1),
            actual=Decimal(actual),
            confidence="on_track",
            entered_by=kpi.owner_person_ref,
        )
    )
    session.flush()


# ---- the "what" score, pure (A-190) -------------------------------------------------------


def score(*kpis) -> dict:
    return what_score.compute({"kpis": list(kpis)}, {"payout_curve": CURVE})[1]


def measured(kind="quant_up", weight="1", actuals=(), th="90", tt="100", ts="115", **more):
    return {
        "kpi_id": str(uuid.uuid4()),
        "kpi_type": kind,
        "weight": Decimal(weight),
        "threshold": th,
        "target": tt,
        "stretch": ts,
        "due_date": None,
        "actuals": [{"period": date(YEAR, m, 1), "actual": a} for m, a in actuals],
        "level": None,
        **more,
    }


def test_a_measured_kpi_reads_its_latest_actual_on_the_slider():
    # CLAUDE.md's checks: at 95% of target (90/100/115) 80; at 108% 126.67.
    assert score(measured(actuals=[(3, "120"), (6, "95")]))["score"] == Decimal(80)
    assert round(score(measured(actuals=[(6, "108")]))["score"], 2) == Decimal("126.67")
    assert score(measured(actuals=[(6, "80")]))["score"] == Decimal(0)
    assert score(measured(actuals=[(6, "200")]))["score"] == Decimal(150)  # the cap


def test_lower_is_better_reads_the_same_lines_from_the_other_side():
    found = measured("quant_down", th="10", tt="8", ts="6", actuals=[(6, "9")])
    assert score(found)["score"] == Decimal(80)


def test_a_milestone_counts_only_if_reached_by_its_due_date():
    due = date(YEAR, 6, 30)
    on_time = measured("milestone", tt="1", due_date=due, actuals=[(5, "1")])
    late = measured("milestone", tt="1", due_date=due, actuals=[(9, "1")])
    assert score(on_time)["score"] == Decimal(100) and score(late)["score"] == Decimal(0)


def test_the_score_shows_only_once_every_kpi_is_scored():
    qualitative = measured("qualitative", weight="0.4", th=None, tt=None, ts=None)
    first = measured(weight="0.6", actuals=[(6, "95")])
    assert score(first, qualitative)["score"] is None
    found = score(first, {**qualitative, "level": "stretch"})
    assert found["score"] == Decimal("0.6") * 80 + Decimal("0.4") * 150  # 108
    assert score()["score"] is None  # no KPIs, no score


def test_a_kpi_without_levels_or_actuals_says_why():
    found = score(measured(th=None), measured(actuals=[]))
    assert [k["status"] for k in found["kpis"]] == ["levels_missing", "no_actual"]


# ---- the destination ----------------------------------------------------------------------


def test_the_overview_says_what_each_person_may_use(api, year):
    shown = {
        p: api.get(BASE, params={"year": YEAR}, headers=as_(p)).json()
        for p in (ALI, FATIMA, CPO, PC, CEO)
    }
    assert shown[ALI]["rated"] is True and shown[ALI]["sees_people"] is False
    assert shown[ALI]["window_open"] and shown[ALI]["criteria_set"] and shown[ALI]["slider_set"]
    assert shown[FATIMA]["sees_people"] is True and shown[FATIMA]["sees_cycle"] is False
    assert shown[CPO]["sees_cycle"] is True and shown[PC]["sees_cycle"] is True
    assert shown[CEO]["rated"] is False  # no manager (A-193)
    assert shown[ALI]["dispute_days"] == 10 and shown[ALI]["locked"] is False


def test_the_years_criteria_are_the_development_placeholders(api, year):
    mine = api.get(f"{BASE}/{YEAR}/mine", headers=as_(ALI)).json()
    assert [c["code"] for c in mine["criteria"]["criteria"]] == ["C1", "C2", "C3"]
    assert [lv["name"] for lv in mine["criteria"]["levels"]] == ["Below", "Meets", "Above"]
    assert mine["stage"] == "in_progress" and "self_assess" in mine["allowed_actions"]


def test_a_year_not_set_up_is_not_found(api):
    assert api.get(f"{BASE}/2092/mine", headers=as_(ALI)).status_code == 404


# ---- proposing and the steps after it (A-194, A-195) ---------------------------------------


def test_the_manager_proposes_with_a_reason_code_and_the_hod_changes_it(
    api, session, policy, actor_for, year
):
    answer = give(api, FATIMA, ALI, "ME")
    assert answer.status_code == 201, answer.json()
    body = answer.json()
    assert body["stage"] == "proposed" and body["code"] == "ME"
    assert [(v["step"], v["code"], v["reason_code"]) for v in body["versions"]] == [
        ("proposal", "ME", "EVID-KPI")
    ]
    assert body["sits"] == "department" and body["department_head"]["person_ref"] == USMAN
    # S2 opens only once everyone in the department has a proposal (A-313).
    early = give(api, USMAN, ALI, "EE", reason_code="CONSIST")
    assert early.status_code == 409, early.json()
    rate_everyone(policy, actor_for)
    changed = give(api, USMAN, ALI, "EE", reason_code="CONSIST").json()
    assert [(v["step"], v["code"]) for v in changed["versions"]] == [
        ("department", "EE"),
        ("proposal", "ME"),
    ]
    assert changed["versions"][0]["changed_by"]["person_ref"] == USMAN
    # The manager is consulted (A-316).
    assert changed["consultation"]["manager"]["person_ref"] == FATIMA
    assert changed["consultation"]["answer"] is None
    assert notices(session, FATIMA, "rating_consultation")
    # The first is kept; nothing updated.
    assert session.scalar(select(RatingVersion.code).where(RatingVersion.version_no == 1)) == "ME"


def test_the_person_learns_only_that_their_rating_is_in_progress(api, year):
    give(api, FATIMA, ALI, "NI")
    mine = api.get(f"{BASE}/{YEAR}/mine", headers=as_(ALI)).json()
    assert mine["stage"] == "in_progress"
    assert mine["code"] is None and mine["versions"] == [] and mine["what_score"] is None
    assert api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(ALI)).status_code == 404


def test_nobody_outside_the_rules_rates_or_reads(api, year):
    assert give(api, ZAIN, ALI, "EE").status_code == 404
    assert give(api, HRBP_CON, ALI, "EE").status_code == 404
    assert api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(ZAIN)).status_code == 404
    assert give(api, FATIMA, FATIMA, "EE").status_code in (403, 404)  # nobody rates themselves


def test_a_reason_code_and_a_long_enough_comment_are_required(api, year):
    assert give(api, FATIMA, ALI, "ME", "  ").status_code == 422
    short = give(api, FATIMA, ALI, "ME", "Met the goals")
    assert short.status_code == 422 and short.json()["errors"][0]["code"] == "comment_too_short"
    # A proposal rests on the evidence or the role's scope, never on the distribution.
    dist = give(api, FATIMA, ALI, "ME", reason_code="DIST")
    assert dist.status_code == 422 and dist.json()["errors"][0]["field"] == "reason_code"
    give(api, FATIMA, ALI, "ME")
    again = give(api, FATIMA, ALI, "ME")
    assert again.status_code == 422 and again.json()["code"] == "code_unchanged"


def test_proposals_wait_for_the_rating_window(api, session, year):
    set_window(session, open_now=False)
    answer = give(api, FATIMA, ALI, "ME")
    assert answer.status_code == 409 and answer.json()["detail"] == "The rating window is closed."


def test_once_the_department_opens_the_proposal_is_over(api, policy, actor_for, year):
    give(api, FATIMA, ALI, "ME")
    assert give(api, FATIMA, ALI, "NI").status_code == 201  # still the manager's
    rate_everyone(policy, actor_for)
    late = give(api, FATIMA, ALI, "EE")
    assert late.status_code == 409
    assert late.json()["detail"] == "This rating is in department calibration, which is not yours."
    # The HRBP challenges, never changes (A-313).
    assert give(api, HRBP_JC, ALI, "EE").status_code == 403
    unit = give(api, JC_CXO, ALI, "EE")
    assert unit.status_code == 409  # S3 waits for the department
    detail = api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(USMAN)).json()
    assert detail["change_step"] == "department" and "give" in detail["allowed_actions"]
    assert "send_back" in detail["allowed_actions"]


def test_every_look_at_someone_elses_rating_is_logged_with_its_rule(api, session, year):
    give(api, FATIMA, ALI, "ME")
    rows = api.get(f"{BASE}/{YEAR}/people", headers=as_(FATIMA)).json()["people"]
    assert {r["person"]["person_ref"] for r in rows} == {ALI, OMER}
    looks = session.scalars(
        select(AuditEntry).where(
            AuditEntry.subject_type == "rating",
            AuditEntry.action == "read",
            AuditEntry.actor_person_ref == FATIMA,
        )
    ).all()
    assert {(e.subject_id, e.reason) for e in looks} == {
        (ALI, "In their line"),
        (OMER, "In their line"),
    }
    hrbp = api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(HRBP_JC)).json()
    assert hrbp["seen_as"] == "HRBP of the person's unit"


# ---- the "how" (A-191) and a qualitative KPI's level (A-190) ------------------------------------


def answers(level: str = "meets", skip: str | None = None) -> dict:
    return {
        "answers": [
            {"criterion": c, "level": level, "comment": f"On {c}: worked as one team."}
            for c in ("C1", "C2", "C3")
            if c != skip
        ]
    }


def test_the_person_and_the_manager_each_assess_the_how(api, year):
    path = f"{BASE}/{YEAR}/mine/self-assessment"
    missing = api.put(path, json=answers(skip="C2"), headers=as_(ALI))
    assert missing.status_code == 422
    mine = api.put(path, json=answers("above"), headers=as_(ALI)).json()
    assert [a["level_name"] for a in mine["self_assessment"]["answers"]] == ["Above"] * 3
    manager = api.put(
        f"{BASE}/{YEAR}/people/{ALI}/manager-assessment", json=answers(), headers=as_(FATIMA)
    )
    assert manager.status_code == 200
    assert manager.json()["manager_assessment"]["author"]["person_ref"] == FATIMA
    assert manager.json()["self_assessment"]["kind"] == "self"  # the manager reads the person's
    # The person reads the manager's only after the release.
    assert api.get(f"{BASE}/{YEAR}/mine", headers=as_(ALI)).json()["manager_assessment"] is None
    assert (
        api.put(f"{BASE}/{YEAR}/people/{ALI}/manager-assessment", json=answers(), headers=as_(ZAIN))
    ).status_code == 404


def test_the_what_score_is_worked_out_from_the_kpis(api, session, year):
    measured_kpi = add_kpi(session, ALI, "quant_up", "0.6", threshold=90, target=100, stretch=115)
    add_actual(session, measured_kpi, 6, "95")
    qualitative = add_kpi(session, ALI, "qualitative", "0.4")
    session.commit()
    detail = api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(FATIMA)).json()
    assert detail["what"]["score"] is None
    assert detail["what"]["note"] == "The score shows once every KPI is scored."
    shown = {k["kpi_id"]: k for k in detail["what"]["kpis"]}
    assert (shown[str(measured_kpi.id)]["can_level"], shown[str(qualitative.id)]["can_level"]) == (
        False,
        True,
    )
    assert shown[str(measured_kpi.id)]["basis"] == f"Latest actual 95 (Jun {YEAR})"
    assert shown[str(measured_kpi.id)]["credit"] == "80.00"
    path = f"{BASE}/{YEAR}/people/{ALI}/kpi-levels/{qualitative.id}"
    assert (
        api.put(path, json={"level": "stretch", "reason": "Led the audit"}, headers=as_(ZAIN))
    ).status_code == 404
    levelled = api.put(
        path, json={"level": "stretch", "reason": "Led the audit"}, headers=as_(FATIMA)
    )
    assert levelled.status_code == 200
    assert levelled.json()["what"]["score"] == "108.00"
    measured_path = f"{BASE}/{YEAR}/people/{ALI}/kpi-levels/{measured_kpi.id}"
    assert (
        api.put(measured_path, json={"level": "target", "reason": "x"}, headers=as_(FATIMA))
    ).status_code == 409
    # Each proposal keeps the score of its moment (A-163).
    given = give(api, FATIMA, ALI, "EE").json()
    assert given["versions"][0]["what_score"] == "108.00"


# ---- not rated this year (A-193) ------------------------------------------------------------


def test_the_hrbp_marks_someone_not_rated_and_undoes_it(api, year):
    path = f"{BASE}/{YEAR}/people/{OMER}/exclusion"
    body = {"excluded": True, "reason": "Joined in December"}
    assert api.post(path, json=body, headers=as_(HRBP_CON)).status_code == 404
    assert api.post(path, json=body, headers=as_(FATIMA)).status_code == 403
    out = api.post(path, json=body, headers=as_(HRBP_JC)).json()
    assert out["stage"] == "not_rated" and "include" in out["allowed_actions"]
    refused = give(api, FATIMA, OMER, "ME")
    assert (
        refused.status_code == 409
        and refused.json()["detail"] == "This person is not rated this year."
    )
    back = api.post(
        path, json={"excluded": False, "reason": "Entered in error"}, headers=as_(HRBP_JC)
    )
    assert back.json()["stage"] == "not_proposed"


# ---- calibration, the lock and the pay gate (A-195, A-189) ---------------------------------------


def test_a_unit_is_marked_only_once_nobody_in_it_waits_below(api, session, policy, actor_for, year):
    give(api, FATIMA, ALI, "ME")
    early = api.post(f"{BASE}/{YEAR}/units/SBU-JAZZCASH/calibrate", headers=as_(JC_CXO))
    assert early.status_code == 409 and early.json()["code"] == "not_ready"
    rate_everyone(policy, actor_for)
    waiting = api.post(f"{BASE}/{YEAR}/units/SBU-JAZZCASH/calibrate", headers=as_(JC_CXO))
    assert waiting.status_code == 409  # the departments first (A-313)
    mark_every_department(api)
    assert (
        api.post(f"{BASE}/{YEAR}/units/SBU-JAZZCASH/calibrate", headers=as_(HRBP_JC)).status_code
        == 403
    )
    ready(api, JC_CXO)
    cycle_out = api.post(f"{BASE}/{YEAR}/units/SBU-JAZZCASH/calibrate", headers=as_(JC_CXO)).json()
    unit = next(u for u in cycle_out["units"] if u["unit_ref"] == "SBU-JAZZCASH")
    # The unit's CXO is an ELT member, counted at the leadership table only (A-317).
    assert (
        unit["calibrated"] == unit["rated"] == 7 and unit["last_marked_by"]["person_ref"] == JC_CXO
    )
    assert notices(session, CPO, "rating_unit_calibrated")
    assert notices(session, CEO, "rating_unit_calibrated")
    # The leadership table opens once nobody waits below it.
    assert give(api, CEO, ALI, "EE").status_code == 409
    mark_every_unit(api, session)
    elt = give(api, CEO, ALI, "EE", reason_code="CONSIST")
    assert elt.status_code == 201 and elt.json()["versions"][0]["step"] == "elt"
    assert give(api, FATIMA, ALI, "NI").status_code == 409
    # The CPO proposes at the table; never changes directly (A-314).
    direct = give(api, CPO, ALI, "ME", reason_code="CONSIST")
    assert direct.status_code == 409 and direct.json()["code"] == "rating_propose_change"


def test_the_group_ceo_signs_off_then_the_cpo_locks_once(api, session, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    assert api.post(f"{BASE}/{YEAR}/elt-calibrate", headers=as_(CEO)).status_code == 409
    mark_every_department(api)
    mark_every_unit(api, session)
    assert api.post(f"{BASE}/{YEAR}/lock", headers=as_(CPO)).status_code == 409  # sign-off first
    assert api.post(f"{BASE}/{YEAR}/elt-calibrate", headers=as_(CPO)).status_code == 403
    ready(api, CEO)
    shown = api.post(f"{BASE}/{YEAR}/elt-calibrate", headers=as_(CEO)).json()
    assert shown["can_lock"] is False and shown["elt_marks"][0]["people"] == len(rated(session))
    assert notices(session, CPO, "ratings_signed_off")
    assert api.get(f"{BASE}/{YEAR}/cycle", headers=as_(CPO)).json()["can_lock"] is True
    assert not gate.check(session, YEAR).checks[2].passed
    locked = api.post(f"{BASE}/{YEAR}/lock", headers=as_(CPO)).json()
    assert locked["locked"]["people"] == len(rated(session)) and locked["can_lock"] is False
    assert gate.check(session, YEAR).checks[2].reason == "ratings_locked"
    assert notices(session, REWARDS, "ratings_locked")
    assert (
        api.post(f"{BASE}/{YEAR}/lock", headers=as_(CPO)).status_code == 409
    )  # no unlock, no relock
    late = give(api, CEO, ALI, "EE")
    assert late.status_code == 409 and late.json()["code"] == "ratings_locked"
    # The lock keeps each "what" score again with the rating (A-190).
    assert all(r.locked_what_calculation_id for r in session.scalars(select(Rating)))


def test_the_counts_never_name_anyone(api, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    shown = api.get(f"{BASE}/{YEAR}/cycle", headers=as_(PC)).json()
    consumer = next(t for t in shown["totals"] if t["unit_name"] == "Jazz Mobile (Consumer)")
    assert (consumer["me"], consumer["ee"], consumer["none"]) == (6, 0, 0)
    assert "person" not in str(shown["totals"])
    hrbp = api.get(f"{BASE}/{YEAR}/cycle", headers=as_(HRBP_JC)).json()
    assert [t["unit_name"] for t in hrbp["totals"]] == ["JazzCash"]


def test_a_rating_version_is_never_updated(session, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    session.commit()
    with pytest.raises(DBAPIError), session.begin_nested():
        session.execute(text("UPDATE rating_version SET code = 'U'"))


# ---- release and acknowledgement (A-196) ------------------------------------------------------


def test_a_locked_rating_shows_on_the_release_date_with_a_notice(
    api, session, policy, actor_for, year
):
    locked_year(api, session, policy, actor_for)
    assert api.get(f"{BASE}/{YEAR}/mine", headers=as_(ALI)).json()["stage"] == "in_progress"
    assert not notices(session, ALI, "rating_released")
    release.set_date(
        policy, actor_for(CPO), year=YEAR, kind="ratings", release_on=release.today(), reason="Day"
    )
    session.commit()
    assert len(notices(session, ALI, "rating_released")) == 1
    mine = api.get(f"{BASE}/{YEAR}/mine", headers=as_(ALI)).json()
    assert mine["stage"] == "released" and mine["code"] == "ME"
    assert set(mine["allowed_actions"]) == {"acknowledge", "dispute"}


def test_the_person_acknowledges_once_with_a_response_their_managers_read(
    api, session, policy, actor_for, year
):
    released_year(api, session, policy, actor_for)
    path = f"{BASE}/{YEAR}/mine/acknowledge"
    done = api.post(
        path, json={"response": "Thank you; I'd like more lending work."}, headers=as_(ALI)
    )
    assert done.status_code == 200 and done.json()["stage"] == "acknowledged"
    assert api.post(path, json={}, headers=as_(ALI)).status_code == 409
    for reader in (FATIMA, USMAN, HRBP_JC):
        detail = api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(reader)).json()
        assert detail["acknowledgement"]["response"] == "Thank you; I'd like more lending work."


# ---- disputes (A-197; A-321 and A-322 of plan R3-2D slice 3) -------------------------------


def raise_dispute(api, by: str = ALI, reason: str = "My launch is missing"):
    return api.post(f"{BASE}/{YEAR}/mine/dispute", json={"reason": reason}, headers=as_(by))


def test_a_dispute_goes_to_a_panel_the_cpo_appoints_and_its_hrbp_records_the_outcome(
    api, session, policy, actor_for, year
):
    released_year(api, session, policy, actor_for)
    raised = raise_dispute(api)
    assert raised.status_code == 200 and raised.json()["dispute"]["status"] == "raised"
    assert notices(session, CPO, "rating_dispute_raised")
    assert notices(session, FATIMA, "rating_dispute_statement")
    assert not notices(session, HRBP_JC, "rating_dispute_raised")  # A-197's decider no more
    assert disputes.is_open(session, YEAR, ALI)
    assert give(api, CEO, ALI, "EE").status_code == 409  # frozen but for the case
    case = f"{BASE}/{YEAR}/people/{ALI}/dispute"
    listed = api.get(f"{BASE}/{YEAR}/disputes", headers=as_(CPO)).json()["disputes"]
    assert [d["allowed_actions"] for d in listed] == [["appoint_panel"]]
    assert listed[0]["decided_by_group_ceo"] is False and listed[0]["outcome_by"]
    # Strictly as written (A-322): no HRBP of the person's unit, nobody above
    # the person, nobody who gave a version of the rating.
    assert api.get(f"{case}/panel-candidates", headers=as_(HRBP_JC)).status_code == 404
    assert api.get(f"{case}/panel-candidates", headers=as_(JC_CXO)).status_code == 403
    found = api.get(f"{case}/panel-candidates", headers=as_(CPO)).json()
    assert [p["person_ref"] for p in found["hrbps"]] == [HRBP_CON]
    assert [p["person_ref"] for p in found["leaders"]] == [
        CPO,
        CFO,
        CON_CXO,
        "P015",
        "P020",
        REWARDS,
        "P040",
    ]
    wrong = api.post(
        f"{case}/panel", json={"hrbp_ref": HRBP_JC, "leader_ref": "P015"}, headers=as_(CPO)
    )
    assert wrong.status_code == 422 and wrong.json()["errors"][0]["code"] == "hrbp_not_eligible"
    above = api.post(
        f"{case}/panel", json={"hrbp_ref": HRBP_CON, "leader_ref": USMAN}, headers=as_(CPO)
    )
    assert above.status_code == 422 and above.json()["errors"][0]["code"] == ("leader_not_eligible")
    # Before the panel sits, the leader reads nothing of the person's rating.
    assert api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_("P015")).status_code == 404
    appointed = api.post(
        f"{case}/panel", json={"hrbp_ref": HRBP_CON, "leader_ref": "P015"}, headers=as_(CPO)
    )
    assert appointed.status_code == 200, appointed.json()
    assert appointed.json()["status"] == "panel"
    assert notices(session, HRBP_CON, "rating_dispute_panel")
    assert notices(session, "P015", "rating_dispute_panel")
    assert notices(session, ALI, "rating_dispute_panel")
    # The panel reads the rating, its change log and the evidence pack (A-321).
    for member in (HRBP_CON, "P015"):
        detail = api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(member))
        assert detail.status_code == 200, member
        assert detail.json()["versions"]
        pack = api.get(f"{BASE}/{YEAR}/people/{ALI}/evidence", headers=as_(member))
        assert pack.status_code == 200, member
    # The manager's view: the case's state and their own statement, nothing more.
    seen = api.get(f"{BASE}/{YEAR}/disputes", headers=as_(FATIMA)).json()["disputes"]
    assert [(d["statement_only"], d["reason"], d["panel_hrbp"]) for d in seen] == [
        (True, None, None)
    ]
    assert seen[0]["allowed_actions"] == ["give_statement"]
    statement = {"statement": "The launch slipped to the next year; I rated what landed."}
    assert api.post(f"{case}/statement", json=statement, headers=as_(USMAN)).status_code == 403
    given = api.post(f"{case}/statement", json=statement, headers=as_(FATIMA))
    assert given.status_code == 200 and given.json()["statement"] == statement["statement"]
    again = api.post(f"{case}/statement", json=statement, headers=as_(FATIMA))
    assert again.status_code == 409 and again.json()["code"] == "statement_given"
    body = {"outcome": "changed", "code": "EE", "reason": "The launch counts"}
    for outside in (HRBP_JC, CEO):  # neither reads this case (A-321)
        assert api.post(f"{case}/decide", json=body, headers=as_(outside)).status_code == 404
    for other in ("P015", CPO, FATIMA, JC_CXO):
        assert api.post(f"{case}/decide", json=body, headers=as_(other)).status_code == 403, other
    decided = api.post(f"{case}/decide", json=body, headers=as_(HRBP_CON))
    assert decided.status_code == 200, decided.json()
    shown = decided.json()
    assert shown["status"] == "closed" and shown["final_by"]["person_ref"] == HRBP_CON
    assert shown["final_outcome"] == "changed" and shown["is_open"] is False
    for told in (ALI, FATIMA, "P015", CPO):
        assert notices(session, told, "rating_dispute_closed"), told
    assert not disputes.is_open(session, YEAR, ALI)
    mine = api.get(f"{BASE}/{YEAR}/mine", headers=as_(ALI)).json()
    assert mine["code"] == "EE" and [v["step"] for v in mine["versions"]][:2] == [
        "dispute",
        "proposal",
    ]
    assert "escalate" not in mine["allowed_actions"]  # the outcome is final (A-321)
    gone = api.post(
        f"{BASE}/{YEAR}/mine/dispute/escalate", json={"reason": "More"}, headers=as_(ALI)
    )
    assert gone.status_code in (404, 405)
    assert raise_dispute(api, reason="Again").status_code == 409
    # The People Committee sees the year's outcomes in total, never a name (10c).
    committee = api.get(f"{BASE}/{YEAR}/disputes", headers=as_(PC)).json()
    assert committee["disputes"] == []
    assert committee["summary"] == {
        "raised": 1,
        "waiting_for_panel": 0,
        "with_panel": 0,
        "upheld": 0,
        "amended": 1,
        "by_group_ceo": 0,
    }
    assert api.get(f"{BASE}/{YEAR}/disputes", headers=as_(FATIMA)).json()["summary"] is None


def test_the_group_ceo_decides_a_dispute_of_a_head_of_department_alone(
    api, session, policy, actor_for, year
):
    released_year(api, session, policy, actor_for)
    assert raise_dispute(api, USMAN, "My unit's results").status_code == 200
    assert notices(session, CEO, "rating_dispute_raised")
    assert not notices(session, CPO, "rating_dispute_raised")
    case = f"{BASE}/{YEAR}/people/{USMAN}/dispute"
    panel = api.post(
        f"{case}/panel", json={"hrbp_ref": HRBP_CON, "leader_ref": "P020"}, headers=as_(CPO)
    )
    assert panel.status_code == 409 and panel.json()["code"] == "group_ceo_decides"
    listed = api.get(f"{BASE}/{YEAR}/disputes", headers=as_(CEO)).json()["disputes"]
    assert [
        (d["decided_by_group_ceo"], d["allowed_actions"], d["status_words"]) for d in listed
    ] == [(True, ["decide"], "With the Group CEO")]
    body = {"outcome": "stands", "reason": "The unit's results were weighed"}
    assert api.post(f"{case}/decide", json=body, headers=as_(CPO)).status_code == 403
    decided = api.post(f"{case}/decide", json=body, headers=as_(CEO)).json()
    assert decided["status"] == "closed" and decided["final_by"]["person_ref"] == CEO
    assert not disputes.is_open(session, YEAR, USMAN)
    summary = api.get(f"{BASE}/{YEAR}/disputes", headers=as_(PC)).json()["summary"]
    assert (summary["upheld"], summary["by_group_ceo"]) == (1, 1)


def test_a_dispute_comes_within_the_working_days(
    api, session, policy, actor_for, year, monkeypatch
):
    released_year(api, session, policy, actor_for)
    late = cycle.today() + timedelta(days=30)
    monkeypatch.setattr(cycle, "today", lambda: late)
    answer = api.post(f"{BASE}/{YEAR}/mine/dispute", json={"reason": "Too late"}, headers=as_(ALI))
    assert answer.status_code == 409 and answer.json()["code"] == "dispute_too_late"
    assert (
        "dispute" not in api.get(f"{BASE}/{YEAR}/mine", headers=as_(ALI)).json()["allowed_actions"]
    )


# ---- time-boxes (A-319, plan R3-2D slice 3) --------------------------------------------------


def stage_notices(session, person: str, kind: str) -> list[Notification]:
    """This year's time-box notices only (their subject starts with the year)."""
    return [n for n in notices(session, person, kind) if n.subject_id.startswith(f"{YEAR}:")]


def next_day(session, day: date, *, working: bool = True) -> date:
    weekend = runtime_settings.get(session, "working_week_weekend_days")
    holidays = set(runtime_settings.get(session, "holidays"))
    day += timedelta(days=1)
    while is_working_day(day, weekend, holidays) != working:
        day += timedelta(days=1)
    return day


def test_a_late_stage_tells_its_owner_once_then_the_next_level_and_the_cpo(
    api, session, policy, actor_for, year
):
    assert give(api, "P020", ZAIN, "ME").status_code == 201
    s1 = {c.scope: c for c in timeboxes.clocks(policy, YEAR) if c.stage == "S1"}
    window = runtime_settings.get(session, "rating_window")
    fatima = s1[FATIMA]
    assert (fatima.owners, fatima.next_level, fatima.waiting) == ((FATIMA,), (USMAN,), 2)
    assert s1[USMAN].next_level == (JC_CXO,)  # a head of department's own team: the unit CXO
    assert s1["P020"].waiting == 1  # Zain is proposed
    assert fatima.started_on == window.opens
    assert fatima.due_on == disputes.deadline_after(session, window.opens, 5)
    assert fatima.escalate_on == disputes.deadline_after(session, fatima.due_on, 2)
    late = next_day(session, fatima.due_on)
    assert [fatima.state(d) for d in (fatima.due_on, late, fatima.escalate_on)] == [
        "on_time",
        "overdue",
        "escalated",
    ]
    # Nothing is sent on a day off, nor before the box ends.
    assert timeboxes.send(session, next_day(session, fatima.due_on, working=False)) == 0
    timeboxes.send(session, fatima.due_on)
    assert stage_notices(session, FATIMA, "rating_stage_overdue") == []
    timeboxes.send(session, late)
    timeboxes.send(session, late)  # once each
    told = stage_notices(session, FATIMA, "rating_stage_overdue")
    assert len(told) == 1 and told[0].link_path == f"/ratings?tab=people&year={YEAR}"
    assert stage_notices(session, USMAN, "rating_stage_escalated") == []
    timeboxes.send(session, fatima.escalate_on)
    timeboxes.send(session, fatima.escalate_on)
    assert len(stage_notices(session, FATIMA, "rating_stage_overdue")) == 1
    above = [
        n
        for n in stage_notices(session, USMAN, "rating_stage_escalated")
        if n.subject_id == fatima.subject_id
    ]
    assert len(above) == 1
    assert [
        n
        for n in stage_notices(session, CPO, "rating_stage_escalated")
        if n.subject_id == fatima.subject_id
    ]
    assert stage_notices(session, FATIMA, "rating_stage_escalated") == []
    # Late never blocks: Fatima still proposes.
    assert give(api, FATIMA, ALI, "ME").status_code == 201


def test_the_cycle_tab_shows_each_reader_the_clocks_they_own_or_answer_for(
    api, session, policy, actor_for, year
):
    rate_everyone(policy, actor_for)
    cpo = api.get(f"{BASE}/{YEAR}/cycle", headers=as_(CPO)).json()["time_boxes"]
    s2 = [b for b in cpo if b["stage"] == "S2"]
    assert {b["owners"][0]["person_ref"] for b in s2} == set(HODS)
    usman = next(b for b in s2 if b["owners"][0]["person_ref"] == USMAN)
    assert usman["next_level"][0]["person_ref"] == JC_CXO and usman["state"] == "on_time"
    assert usman["working_days"] == 3 and usman["scope_words"].endswith("'s department")
    assert usman["started_on"] == cycle.today().isoformat()
    assert not [b for b in cpo if b["stage"] == "S1"]  # every proposal is in
    mine = api.get(f"{BASE}/{YEAR}/cycle", headers=as_(USMAN)).json()["time_boxes"]
    assert [(b["stage"], b["owners"][0]["person_ref"]) for b in mine] == [("S2", USMAN)]
    cxo = api.get(f"{BASE}/{YEAR}/cycle", headers=as_(JC_CXO)).json()["time_boxes"]
    assert {b["owners"][0]["person_ref"] for b in cxo} == {USMAN, "P015"}  # the next level
    assert api.get(f"{BASE}/{YEAR}/cycle", headers=as_(ALI)).json()["time_boxes"] == []


def test_a_dispute_runs_on_its_own_clock_from_the_filing(api, session, policy, actor_for, year):
    released_year(api, session, policy, actor_for)
    assert raise_dispute(api).status_code == 200
    found = timeboxes.clocks(policy, YEAR)
    assert [(c.stage, c.scope, c.owners) for c in found] == [("S8", ALI, (CPO,))]
    assert found[0].due_on == disputes.deadline_after(session, cycle.today(), 15)
    appointed = api.post(
        f"{BASE}/{YEAR}/people/{ALI}/dispute/panel",
        json={"hrbp_ref": HRBP_CON, "leader_ref": "P015"},
        headers=as_(CPO),
    )
    assert appointed.status_code == 200
    assert [c.owners for c in timeboxes.clocks(policy, YEAR)] == [(HRBP_CON,)]
    seen = api.get(f"{BASE}/{YEAR}/cycle", headers=as_(FATIMA)).json()["time_boxes"]
    assert [(b["stage"], b["scope_words"].endswith("'s dispute")) for b in seen] == [("S8", True)]
    assert api.get(f"{BASE}/{YEAR}/cycle", headers=as_(ALI)).json()["time_boxes"] == []


# ---- hand-over notes (A-198) ------------------------------------------------------------------


def test_a_manager_change_asks_the_old_manager_for_a_note(api, session, year, monkeypatch):
    monkeypatch.setattr(handover, "_year_for", lambda s: YEAR)
    moved = [
        dataclasses.replace(p, manager_ref=USMAN) if p.ref == ALI else p for p in load_org().people
    ]
    refresh_access_map(session, StandInPeopleDirectory(moved), source="test")
    session.commit()
    asked = notices(session, FATIMA, "rating_handover_asked")
    assert len(asked) == 1
    shown = api.get(BASE, params={"year": YEAR}, headers=as_(FATIMA)).json()["handovers_to_write"]
    assert [(h["person"]["person_ref"], h["can_write"]) for h in shown] == [(ALI, True)]
    path = f"{BASE}/handovers/{shown[0]['id']}"
    assert api.put(path, json={"note": "Strong quarter"}, headers=as_(USMAN)).status_code == 403
    written = api.put(path, json={"note": "Strong first half on merchants."}, headers=as_(FATIMA))
    assert (
        written.status_code == 200 and written.json()["note"] == "Strong first half on merchants."
    )
    detail = api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(USMAN)).json()
    assert [h["note"] for h in detail["handovers"]] == ["Strong first half on merchants."]
    assert api.get(f"{BASE}/{YEAR}/mine", headers=as_(ALI)).json()["handovers"] == []
    entry = session.scalar(select(AuditEntry).where(AuditEntry.subject_type == "rating_handover"))
    assert "Strong" not in str(entry.detail)  # a fingerprint, never the words


# ---- long leave (A-199) ----------------------------------------------------------------------


def test_the_hrbp_records_long_leave_and_withdraws_it_with_a_reason(api, session, year):
    body = {
        "person_ref": ALI,
        "kind": "medical",
        "starts_on": f"{YEAR}-03-01",
        "ends_on": f"{YEAR}-05-31",
        "note": "Surgery",
    }
    assert api.post(f"{BASE}/leave", json=body, headers=as_(FATIMA)).status_code == 403
    assert api.post(f"{BASE}/leave", json=body, headers=as_(ZAIN)).status_code == 404
    backwards = {**body, "ends_on": f"{YEAR}-01-31"}
    assert api.post(f"{BASE}/leave", json=backwards, headers=as_(HRBP_JC)).status_code == 422
    made = api.post(f"{BASE}/leave", json=body, headers=as_(HRBP_JC))
    assert made.status_code == 201 and made.json()["kind_words"] == "Medical leave"
    detail = api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(FATIMA)).json()
    assert [row["note"] for row in detail["leave"]] == ["Surgery"]
    withdrawn = api.post(
        f"{BASE}/leave/{made.json()['id']}/withdraw",
        json={"reason": "Wrong person"},
        headers=as_(HRBP_JC),
    ).json()
    assert withdrawn["withdrawn"] is True and withdrawn["withdraw_reason"] == "Wrong person"
    with pytest.raises(DBAPIError), session.begin_nested():
        session.execute(text("DELETE FROM rating_leave"))
    assert (
        runtime_settings.get(session, "long_leave_protection") is False
    )  # nothing behind it (D-G)
