"""The Calibration Agent (plan R3-2C; plain BRD section 8; Developer BRD AGT-03,
RAT-03, RAT-06 *; owner's answers A-250 and A-251): the evidence pack and who
reads which part of it, the flags worked out by the year's `calibration_flags`
rules, the questions it writes for the meeting (never a rating to give), the
skew of a room's group, and its off switch. On the made-up organisation."""

import re
from datetime import UTC, datetime
from decimal import Decimal

import pytest
from pydantic import ValidationError
from sqlalchemy import select
from test_ratings import (
    ALI,
    BASE,
    CPO,
    FATIMA,
    HRBP_JC,
    JC_CXO,
    OMER,
    USMAN,
    YEAR,
    ZAIN,
    add_actual,
    add_kpi,
    as_,
    give,
    rate_everyone,
    set_window,
)

from app.agents import calibration_evidence as evidence
from app.agents.models import AgentCall
from app.checkins.models import CheckIn, CheckInSummary, FeedbackItem
from app.history.models import EnableImport, EnableRating
from app.platform import runtime_settings
from app.platform.models import AuditEntry
from app.platform.stand_in import plan_year_rules
from app.ratings import calibration
from app.reward import rules

HAMZA = "P014"
PACK = f"{BASE}/{YEAR}/people/{ALI}/evidence"
SKEW = f"{BASE}/{YEAR}/calibration/skew"
# A question for the meeting, never a rating to give (plain BRD section 8).
SUGGESTS = re.compile(r"\b(should (be|get|receive)|deserves?|recommend|we suggest)\b", re.I)


@pytest.fixture
def api(client, dev_sign_in):
    return client


@pytest.fixture
def year(session):
    plan_year_rules.load(session, YEAR)
    session.commit()
    set_window(session)
    return YEAR


def flags_rules(**changes) -> rules.CalibrationFlags:
    return rules.CalibrationFlags.model_validate(
        {**plan_year_rules.RULES_2025["calibration_flags"], **changes}
    )


def in_year(month: int = 3) -> datetime:
    return datetime(YEAR, month, 1, 9, tzinfo=UTC)


def feedback(session, kind: str, giver: str, text: str) -> FeedbackItem:
    item = FeedbackItem(
        kind=kind, giver_person_ref=giver, receiver_person_ref=ALI, text=text, created_at=in_year()
    )
    session.add(item)
    session.flush()
    return item


def confirmed_check_in(session) -> CheckIn:
    check_in = CheckIn(
        employee_person_ref=ALI,
        manager_person_ref=FATIMA,
        status="confirmed",
        starts_at=in_year(4),
        ends_at=in_year(4).replace(hour=10),
        held_at=in_year(4),
        confirmed_at=in_year(5),
        created_by=FATIMA,
    )
    session.add(check_in)
    session.flush()
    session.add(
        CheckInSummary(
            check_in_id=check_in.id,
            version_no=1,
            went_well="Merchant onboarding ran ahead of plan.",
            to_improve="Weekly pipeline notes.",
            sent_by=FATIMA,
        )
    )
    session.flush()
    return check_in


def enable_ratings(session, codes: dict[int, str]) -> None:
    for plan_year, code in codes.items():
        load = EnableImport(plan_year=plan_year, files=[], counts={}, loaded_by=CPO)
        session.add(load)
        session.flush()
        session.add(
            EnableRating(
                import_id=load.id, plan_year=plan_year, person_ref=ALI, code=code, label="Words"
            )
        )
    session.flush()


def scored_at_100(session) -> None:
    """One KPI at target: a what score of 100."""
    kpi = add_kpi(session, ALI, "quant_up", "1", threshold=90, target=100, stretch=115)
    add_actual(session, kpi, 6, "100")
    session.commit()


def switch_off(session) -> None:
    runtime_settings.change(
        session,
        key="agent_enabled.calibration",
        value=False,
        scope_ref="JAZZCASH",
        reason="Paused for review",
        changed_by=CPO,
    )
    session.commit()


def kinds(found: dict) -> list[str]:
    return [f["kind"] for f in found["flags"]]


# ---- the rules are data (A-251) -----------------------------------------------------------


def test_the_flags_rules_are_the_years_with_the_proposed_values(session, year):
    found = flags_rules()
    assert [b.code for b in found.bands] == ["EE", "ME", "NI", "U"]
    assert (found.band("EE").what_from, found.band("EE").what_to) == (Decimal(115), None)
    assert (found.band("NI").what_from, found.band("NI").what_to) == (Decimal(60), Decimal(90))
    assert found.band_margin_points == Decimal(10) and found.min_feedback == 3
    assert found.repeat_years == 3 and found.service_bands_years == [1, 3, 5, 10]
    assert evidence.flag_rules(session, YEAR)[0] == found
    bad_band = [{"code": "ME", "what_from": "115", "what_to": "90"}]
    with pytest.raises(ValidationError, match="below its 'to'"):
        flags_rules(bands=bad_band)
    with pytest.raises(ValidationError):
        flags_rules(service_bands_years=[3, 1])


# ---- the flags, pure (A-251) --------------------------------------------------------------


def flags_for(code, score, *, proposed=None, feedback_items=3, history=None):
    return [
        f.kind
        for f in evidence.person_flags(
            flags_rules(),
            year=YEAR,
            code=code,
            proposed=proposed,
            score=None if score is None else Decimal(score),
            feedback=feedback_items,
            history=history or {},
        )
    ]


def past(code: str, source: str = "enable") -> evidence.PastRating:
    return evidence.PastRating(0, code, None, source)


def test_a_rating_more_than_the_margin_outside_its_band_is_flagged():
    assert flags_for("ME", "100") == []
    assert flags_for("EE", "106") == []  # 9 points under EE's 115: inside the margin
    assert flags_for("EE", "100") == ["above_evidence"]  # 15 under
    assert flags_for("ME", "130") == ["below_evidence"]  # 15 over ME's 115
    assert flags_for("ME", None) == []  # no score, no evidence flag


def test_a_change_after_the_proposal_away_from_the_evidence_is_an_override():
    assert flags_for("U", "100", proposed="ME") == ["below_evidence", "override"]
    # Back towards the evidence: no override.
    assert flags_for("ME", "100", proposed="U") == []


def test_the_same_rating_years_running_and_thin_evidence_are_flagged():
    history = {YEAR - 1: past("ME"), YEAR - 2: past("ME", "system")}
    assert flags_for("ME", "100", history=history) == ["repeat"]
    assert flags_for("ME", "100", history={YEAR - 1: past("ME"), YEAR - 2: past("EE")}) == []
    assert flags_for("ME", "100", feedback_items=2) == ["thin_evidence"]
    found = evidence.person_flags(
        flags_rules(),
        year=YEAR,
        code="ME",
        proposed=None,
        score=Decimal(100),
        feedback=0,
        history=history,
    )
    repeat = next(f for f in found if f.kind == "repeat")
    assert repeat.words == f"ME in {YEAR}, {YEAR - 1} and {YEAR - 2}."
    assert repeat.sources == (f"ENABLE {YEAR - 1}", f"Locked rating {YEAR - 2}")


# ---- the pack: who reads which part (A-250) -----------------------------------------------


def test_the_pack_is_for_whoever_has_a_step_in_the_rating(api, session, year):
    assert give(api, FATIMA, ALI, "ME").status_code == 201
    for person in (FATIMA, USMAN, HRBP_JC, JC_CXO, CPO):
        assert api.get(PACK, headers=as_(person)).status_code == 200, person
    assert api.get(PACK, headers=as_(ALI)).status_code == 404  # never the person
    assert api.get(PACK, headers=as_(ZAIN)).status_code == 404
    looks = session.scalars(
        select(AuditEntry).where(
            AuditEntry.action == "read",
            AuditEntry.subject_type == "rating",
            AuditEntry.actor_person_ref == FATIMA,
        )
    ).all()
    assert any(e.detail["page"] == PACK for e in looks)


def test_words_follow_todays_rules_and_counts_go_to_everyone(api, session, year):
    feedback(session, "manager", FATIMA, "Clear merchant plans.")
    feedback(session, "peer", ZAIN, "Helpful in the joint launch.")
    feedback(session, "self_reflection", ALI, "I want to own the north region.")
    confirmed_check_in(session)
    session.commit()

    def pack(person):
        return api.get(PACK, headers=as_(person)).json()

    manager, skip, hrbp, cpo = pack(FATIMA), pack(USMAN), pack(HRBP_JC), pack(CPO)
    for found in (manager, skip, hrbp, cpo):
        assert (found["feedback_count"], found["check_in_count"]) == (2, 1)
    assert sorted(f["kind"] for f in manager["feedback"]) == ["manager", "peer", "self_reflection"]
    assert [f["kind"] for f in skip["feedback"]] == ["manager"]
    assert [f["kind"] for f in hrbp["feedback"]] == ["manager"]
    assert cpo["feedback"] == [] and cpo["check_ins"] == []  # C-01: counts only
    assert [c["went_well"] for c in skip["check_ins"]] == ["Merchant onboarding ran ahead of plan."]


def test_flags_cite_and_the_questions_never_name_a_rating_to_give(api, session, year):
    scored_at_100(session)
    enable_ratings(session, {YEAR - 1: "EE", YEAR - 2: "EE"})
    session.commit()
    assert give(api, FATIMA, ALI, "EE").status_code == 201
    found = api.get(PACK, headers=as_(FATIMA)).json()
    assert found["enabled"] is True and found["what_score"] == "100.0"
    assert found["rules_version"] == 1
    assert kinds(found) == ["above_evidence", "repeat", "thin_evidence"]
    assert [p["plan_year"] for p in found["history"]] == [YEAR - 1, YEAR - 2]
    assert {p["source_words"] for p in found["history"]} == {"ENABLE's final rating"}
    for flag in found["flags"]:
        assert flag["sources"] and flag["kind_words"]
    assert [p["flag"] for p in found["prompts"]] == kinds(found)
    for prompt in found["prompts"]:
        assert prompt["text"].endswith("?") and prompt["source"].startswith("Flag: ")
        assert not SUGGESTS.search(prompt["text"]), prompt["text"]
    assert found["prompts_note"] is None
    call = session.scalars(
        select(AgentCall).where(AgentCall.agent == "calibration").order_by(AgentCall.id.desc())
    ).first()
    assert call is not None and call.result == "answered"


def test_an_hod_change_against_the_evidence_is_an_override(api, session, year):
    scored_at_100(session)
    assert give(api, FATIMA, ALI, "ME").status_code == 201
    # S2 opens once everyone in Usman's department has a proposal (A-313).
    for by, person in ((FATIMA, OMER), (USMAN, FATIMA), (USMAN, HAMZA)):
        assert give(api, by, person, "ME").status_code == 201
    missed = "Missed the north launch, which the proposal does not weigh against the KPIs."
    assert give(api, USMAN, ALI, "U", reason=missed, reason_code="EVID-NEW").status_code == 201
    found = api.get(PACK, headers=as_(HRBP_JC)).json()
    assert {"below_evidence", "override"} <= set(kinds(found))
    override = next(f for f in found["flags"] if f["kind"] == "override")
    assert override["words"] == (
        "Changed from ME to U after the proposal, further from the what score of 100.0."
    )


def test_switched_off_the_pack_shows_nothing_and_the_rating_still_works(api, session, year):
    assert give(api, FATIMA, ALI, "EE").status_code == 201
    switch_off(session)
    found = api.get(PACK, headers=as_(FATIMA)).json()
    assert found["enabled"] is False and found["off_message"].startswith(
        "The Calibration Agent is switched off"
    )
    assert found["flags"] == [] and found["feedback"] == [] and found["history"] == []
    assert api.get(f"{BASE}/{YEAR}/people/{ALI}", headers=as_(FATIMA)).status_code == 200
    skew = api.get(SKEW, headers=as_(JC_CXO)).json()
    assert skew["flags_on"] is False and skew["skew"] == []


# ---- skew in a room's group (A-251) -------------------------------------------------------


def test_the_skew_names_the_parts_of_the_group_off_the_curve(
    api, session, policy, actor_for, year, monkeypatch
):
    rate_everyone(policy, actor_for)  # everyone ME: far off EE 20 / ME 70 / NI 10
    found = calibration.curve(session, YEAR)
    smaller = calibration.Curve(**{**found.__dict__, "min_people": 3})
    monkeypatch.setattr(calibration, "curve", lambda *_: smaller)
    answer = api.get(SKEW, headers=as_(CPO))
    assert answer.status_code == 200
    skew = answer.json()
    assert skew["flags_on"] is True and skew["rules_version"] == 1 and skew["curve_set"]
    by = {s["by"] for s in skew["skew"]}
    assert {"manager", "unit", "grade", "service"} <= by
    labels = {s["label"] for s in skew["skew"]}
    assert "JazzCash" in labels or any(label.startswith("Reporting to ") for label in labels)
    for part in skew["skew"]:
        assert part["people"] >= 3
        assert {s["flag"] for s in part["shares"]} <= {"above", "below"}
    # One unit's room has no "by unit" part: its skew is the room's own curve.
    unit = api.get(SKEW, params={"group": "SBU-JAZZCASH"}, headers=as_(JC_CXO)).json()
    assert "unit" not in {s["by"] for s in unit["skew"]}
    assert api.get(SKEW, params={"group": "SBU-JAZZCASH"}, headers=as_(ZAIN)).status_code == 404


def test_without_the_flags_rules_no_flag_and_no_skew(api, session, policy, actor_for, year):
    monkeypatch_rules = evidence.flag_rules
    try:
        evidence.flag_rules = lambda *_: (None, None)  # type: ignore[assignment]
        assert give(api, FATIMA, ALI, "EE").status_code == 201
        found = api.get(PACK, headers=as_(FATIMA)).json()
        assert found["rules_version"] is None and found["flags"] == [] and found["prompts"] == []
        skew = api.get(SKEW, headers=as_(CPO)).json()
        assert skew["rules_version"] is None and skew["skew"] == []
    finally:
        evidence.flag_rules = monkeypatch_rules  # type: ignore[assignment]
