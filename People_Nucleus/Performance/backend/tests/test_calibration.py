"""The calibration room (plan R3-2B; plain BRD sections 8 and 12; Developer BRD
UX-05 *; D-A): the agreed curve as part of the year's rating scale, the
distribution against it, who uses the room (the HOD their department, A-315),
the preview that keeps nothing, changes saved together or not at all, and the
curve that only advises (A-318). On the made-up organisation (A-189)."""

from collections import Counter
from decimal import Decimal

import pytest
from pydantic import ValidationError
from sqlalchemy import select
from test_ratings import (
    ALI,
    BASE,
    CEO,
    CPO,
    FATIMA,
    HRBP_JC,
    JC_CXO,
    OMER,
    REASON,
    USMAN,
    YEAR,
    ZAIN,
    as_,
    give,
    mark_every_department,
    mark_every_unit,
    rate_everyone,
    rated,
    ready,
    set_window,
)

from app.platform import runtime_settings
from app.platform.models import AuditEntry
from app.platform.stand_in import plan_year_rules
from app.ratings import calibration, cycle
from app.ratings.models import RatingVersion
from app.reward import rules

HAMZA, MARIAM, SAAD = "P014", "P015", "P016"
ROOM = f"{BASE}/{YEAR}/calibration"
WALLET = "Led the wallet launch, which carried the unit's year against its plan."
MISSED = "Missed two of three KPIs, with no new evidence since the proposal was made."


@pytest.fixture
def api(client, dev_sign_in):
    return client


@pytest.fixture
def year(session):
    plan_year_rules.load(session, YEAR)
    session.commit()
    set_window(session)
    return YEAR


def curve(**changes) -> calibration.Curve:
    found = {
        "version": 1,
        "order": ["EE", "ME", "NI", "U"],
        "targets": {"EE": Decimal(20), "ME": Decimal(70), "NI": Decimal(10), "U": Decimal(0)},
        "tolerance": Decimal(5),
        "min_people": 10,
    }
    return calibration.Curve(**{**found, **changes})


def share(shape: calibration.Distribution, code: str) -> calibration.Share:
    return next(s for s in shape.shares if s.code == code)


# ---- the curve is data (D-A) --------------------------------------------------------------


def scale(**shares) -> dict:
    content = plan_year_rules.RULES_2025["rating_scale"]
    rows = [{**row, "curve_percent": shares.get(row["code"])} for row in content["rows"]]
    return {**content, "rows": rows}


def test_the_curve_is_every_ratings_share_or_none_and_adds_up_to_100():
    found = rules.RatingScale.model_validate(plan_year_rules.RULES_2025["rating_scale"])
    assert found.has_curve and found.row("ME").curve_percent == Decimal(70)
    assert found.curve_tolerance_points == Decimal(5) and found.curve_min_people == 10
    assert not rules.RatingScale.model_validate(scale()).has_curve  # none is fine
    with pytest.raises(ValidationError, match="its share of the curve, or none"):
        rules.RatingScale.model_validate(scale(EE="20", ME="80"))
    with pytest.raises(ValidationError, match="add up to 100"):
        rules.RatingScale.model_validate(scale(EE="20", ME="70", NI="15", U="0"))


def test_the_distribution_flags_only_past_the_tolerance_with_enough_people():
    counts = Counter({"EE": 5, "ME": 13, "NI": 2, calibration.NOT_PROPOSED: 3})
    shape = calibration.distribution(counts, curve())
    assert (shape.rated, shape.with_rating, shape.not_proposed) == (23, 20, 3)
    assert share(shape, "EE").percent == Decimal(25) and share(shape, "EE").flag == "on"
    assert share(shape, "ME").difference == Decimal(-5) and share(shape, "ME").flag == "on"
    assert share(shape, "U").flag == "on" and shape.within
    skewed = calibration.distribution(Counter({"EE": 8, "ME": 12}), curve())
    assert share(skewed, "EE").flag == "above" and share(skewed, "NI").flag == "below"
    assert not skewed.within
    # Too few people with a rating: shown, never flagged.
    few = calibration.distribution(Counter({"EE": 9}), curve())
    assert not few.applies and few.within and share(few, "EE").percent == Decimal(100)
    assert share(few, "EE").flag is None
    # No curve in the year's rules: counts only.
    plain = calibration.distribution(Counter({"ME": 20}), curve(targets=None))
    assert not plain.targets_set and share(plain, "ME").target is None and plain.within


# ---- who uses the room ------------------------------------------------------------------------


def test_the_room_is_for_whoever_calibrates(api, year):
    def groups(person):
        answer = api.get(ROOM, headers=as_(person))
        return answer.status_code, [g["key"] for g in answer.json().get("groups", [])]

    status, keys = groups(CPO)
    assert status == 200 and keys[0] == "all" and {"SBU-JAZZCASH", "SBU-CONSUMER"} <= set(keys)
    assert groups(CEO)[1][0] == "all"
    assert groups(JC_CXO) == (200, ["SBU-JAZZCASH"])
    assert groups(HRBP_JC) == (200, ["SBU-JAZZCASH"])
    assert groups(USMAN) == (200, ["SBU-JAZZCASH"])  # an HOD, their department only
    assert groups(FATIMA)[0] == 404 and groups(ALI)[0] == 404
    assert api.get(ROOM, params={"group": "SBU-CONSUMER"}, headers=as_(JC_CXO)).status_code == 404
    assert api.get(ROOM, params={"group": "all"}, headers=as_(JC_CXO)).status_code == 404
    seen = {p: api.get(BASE, params={"year": YEAR}, headers=as_(p)).json() for p in (CPO, FATIMA)}
    assert seen[CPO]["sees_calibration"] is True and seen[FATIMA]["sees_calibration"] is False


def test_the_room_shows_the_curve_and_the_people_each_look_logged(
    api, session, policy, actor_for, year
):
    rate_everyone(policy, actor_for)
    room = api.get(ROOM, params={"group": "all", "rating": "all"}, headers=as_(CPO)).json()
    everyone = len(rated(session))
    assert room["curve"]["set"] and "hard_rule" not in room["curve"]
    shape = room["distribution"]
    assert shape["rated"] == shape["with_rating"] == everyone and shape["applies"]
    me = next(s for s in shape["shares"] if s["code"] == "ME")
    assert (me["percent"], me["target"], me["difference"]) == ("100.0", "70", "30.0")
    assert me["flag"] == "above" and me["flag_words"] == "Above the curve"
    assert shape["within"] is False
    names = {r["person"]["person_ref"] for r in room["people"]}
    assert len(names) == everyone - 1 and CPO not in names  # never one's own
    ali = next(r for r in room["people"] if r["person"]["person_ref"] == ALI)
    assert ali["requested"] == ali["code"] == "ME"
    assert ali["manager"]["person_ref"] == FATIMA and ali["last_reason"] == REASON
    looks = session.scalars(
        select(AuditEntry.subject_id).where(
            AuditEntry.subject_type == "rating",
            AuditEntry.action == "read",
            AuditEntry.actor_person_ref == CPO,
        )
    ).all()
    assert set(looks) == names
    # One rating's people only; the unit too small to measure is shown, not flagged.
    none = api.get(ROOM, params={"group": "all", "rating": "EE"}, headers=as_(CPO)).json()
    assert none["people"] == [] and none["rating"] == "EE"
    unit = api.get(ROOM, params={"rating": "ME"}, headers=as_(JC_CXO)).json()
    # The unit's CXO is at the leadership table, not in the unit's curve (A-317).
    assert unit["distribution"]["rated"] == 7 and unit["distribution"]["applies"] is False
    assert all(s["flag"] is None for s in unit["distribution"]["shares"])
    assert unit["pool_unit_ref"] == "SBU-JAZZCASH" and unit["can_change"] is True
    steps = {r["person"]["person_ref"]: r["change_step"] for r in unit["people"]}
    # Ali sits with his HOD; the unit CXO is Mariam's manager and her unit has not opened.
    assert steps[ALI] is None and steps[MARIAM] == "proposal"


def test_a_department_is_the_people_whose_nearest_hod_is_its_head(api, year):
    give(api, FATIMA, ALI, "EE")
    room = api.get(ROOM, headers=as_(JC_CXO)).json()
    assert room["people"] == []  # nobody is listed, or logged, until asked for
    departments = {d["hod_ref"]: d for d in room["groups"][0]["departments"]}
    assert set(departments) == {USMAN, MARIAM}  # every L5 heads one (A-315)
    assert departments[USMAN]["people"] == 4 and departments[MARIAM]["people"] == 1
    assert departments[USMAN]["head"]["person_ref"] == USMAN
    part = api.get(ROOM, params={"department": USMAN, "rating": "all"}, headers=as_(JC_CXO)).json()
    assert part["department"] == USMAN and part["distribution"]["rated"] == 4
    assert {r["person"]["person_ref"] for r in part["people"]} == {FATIMA, ALI, OMER, HAMZA}
    assert api.get(ROOM, params={"department": ZAIN}, headers=as_(JC_CXO)).status_code == 404


# ---- the preview keeps nothing; changes are saved together --------------------------------------


def test_a_preview_keeps_nothing_and_refuses_what_is_not_the_callers(
    api, session, policy, actor_for, year
):
    rate_everyone(policy, actor_for)
    mark_every_department(api)  # the unit's step opens (A-313)
    before = session.scalar(select(RatingVersion.id).order_by(RatingVersion.changed_at.desc()))
    shown = api.post(
        f"{ROOM}/preview",
        json={"group": "SBU-JAZZCASH", "changes": {ALI: "EE", OMER: "NI"}},
        headers={"X-Dev-Person": JC_CXO},
    )
    assert shown.status_code == 200
    counts = {s["code"]: s["count"] for s in shown.json()["shares"]}
    assert counts["EE"] == counts["NI"] == 1
    after = session.scalar(select(RatingVersion.id).order_by(RatingVersion.changed_at.desc()))
    assert before == after
    outside = api.post(
        f"{ROOM}/preview",
        json={"group": "SBU-JAZZCASH", "changes": {ZAIN: "EE"}},
        headers={"X-Dev-Person": JC_CXO},
    )
    assert outside.status_code == 422
    assert outside.json()["errors"][0]["field"] == f"changes.{ZAIN}"


def test_changes_are_saved_together_each_with_its_reason_or_not_at_all(
    api, session, policy, actor_for, year
):
    rate_everyone(policy, actor_for)
    mark_every_department(api)  # S3 opens once the departments are approved (A-313)
    count = session.query(RatingVersion).count()
    refused = api.post(
        f"{ROOM}/changes",
        json={
            "group": "SBU-JAZZCASH",
            "changes": [
                {"person_ref": ALI, "code": "EE", "reason_code": "CONSIST", "reason": WALLET},
                {"person_ref": OMER, "code": "ME", "reason_code": "CONSIST", "reason": WALLET},
            ],
        },
        headers=as_(JC_CXO),
    )
    assert refused.status_code == 422 and refused.json()["code"] == "calibration_refused"
    assert refused.json()["errors"][0]["field"] == "changes.1.code"
    session.expire_all()
    assert session.query(RatingVersion).count() == count  # nothing kept
    blank = api.post(
        f"{ROOM}/changes",
        json={
            "group": "SBU-JAZZCASH",
            "changes": [{"person_ref": ALI, "code": "EE", "reason_code": "CONSIST", "reason": " "}],
        },
        headers=as_(JC_CXO),
    )
    assert blank.status_code == 422  # every change asks for a reason
    saved = api.post(
        f"{ROOM}/changes",
        json={
            "group": "SBU-JAZZCASH",
            "changes": [
                {"person_ref": ALI, "code": "EE", "reason_code": "CONSIST", "reason": WALLET},
                {"person_ref": SAAD, "code": "NI", "reason_code": "EVID-KPI", "reason": MISSED},
            ],
        },
        headers=as_(JC_CXO),
    )
    assert saved.status_code == 201 and saved.json()["saved"] == 2
    assert saved.json()["proposed"] == 0
    counts = {s["code"]: s["count"] for s in saved.json()["distribution"]["shares"]}
    assert (counts["EE"], counts["ME"], counts["NI"]) == (1, 5, 1)
    session.expire_all()
    states = cycle.states(session, YEAR, {ALI, SAAD})
    assert [(v.step, v.code, v.reason, v.reason_code) for v in states[ALI].versions[-1:]] == [
        ("unit", "EE", WALLET, "CONSIST")
    ]
    assert states[SAAD].current.changed_by == JC_CXO
    # The manager's own proposal is over once the department has opened (A-313).
    assert give(api, FATIMA, ALI, "ME").status_code == 409


def test_one_person_is_changed_once_a_save(api, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    twice = api.post(
        f"{ROOM}/changes",
        json={
            "group": "SBU-JAZZCASH",
            "changes": [
                {"person_ref": ALI, "code": "EE", "reason_code": "CONSIST", "reason": WALLET},
                {"person_ref": ALI, "code": "NI", "reason_code": "CONSIST", "reason": MISSED},
            ],
        },
        headers=as_(JC_CXO),
    )
    assert twice.status_code == 422


# ---- the curve only advises (A-318) ------------------------------------------------------------


def test_the_curve_only_advises_however_far_off_the_ratings_are(
    api, session, policy, actor_for, year, monkeypatch
):
    rate_everyone(policy, actor_for)  # everyone ME: far above the curve's 70%
    found = calibration.curve(session, YEAR)
    smaller = calibration.Curve(**{**found.__dict__, "min_people": 5})
    monkeypatch.setattr(calibration, "curve", lambda *_: smaller)
    room = api.get(ROOM, params={"group": "all"}, headers=as_(CPO)).json()
    assert room["distribution"]["within"] is False
    mark_every_department(api)
    mark_every_unit(api, session)
    ready(api, CEO)
    assert api.post(f"{BASE}/{YEAR}/elt-calibrate", headers=as_(CEO)).status_code == 200
    assert api.post(f"{BASE}/{YEAR}/lock", headers=as_(CPO)).status_code == 200
    assert "rating_curve_hard_rule" not in runtime_settings.SPECS
