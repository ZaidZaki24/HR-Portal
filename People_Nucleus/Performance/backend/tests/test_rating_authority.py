"""The Calibration Authority Matrix, slice 1 (plan R3-2D; owner's answers A-312
to A-318): the HOD rule, the stages S1 to S5 and who acts in each, the
manager consulted on an HOD's change, sending a rating back, the CPO's
proposed changes at the leadership table, what each reader sees before the
lock, and the calibration room by department. On the made-up organisation."""

import pytest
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
    REWARDS,
    USMAN,
    YEAR,
    as_,
    give,
    mark_every_department,
    mark_every_unit,
    notices,
    rate_everyone,
    ready,
    released_year,
    set_window,
)

from app.platform import runtime_settings
from app.platform.access_policy import AccessMapPolicy
from app.platform.models import AccessMapEntry, RoleMapping
from app.platform.stand_in import plan_year_rules
from app.ratings import cycle
from app.ratings.models import RatingAdjustment, RatingVersion

HAMZA, MARIAM, SAAD = "P014", "P015", "P016"
SALES_HEAD, REGIONAL, TERRITORY, ZAIN = "P020", "P021", "P022", "P024"
HRBP_STAFF = "P030"
CHIEF_OF_STAFF = "P006"
LONG = "Brought in two large merchants late in the year that the proposal did not count."


@pytest.fixture
def api(client, dev_sign_in):
    return client


@pytest.fixture
def year(session):
    plan_year_rules.load(session, YEAR)
    session.commit()
    set_window(session)
    return YEAR


def detail(api, by: str, person: str) -> dict:
    answer = api.get(f"{BASE}/{YEAR}/people/{person}", headers=as_(by))
    assert answer.status_code == 200, answer.json()
    return answer.json()


def at_the_table(api, session, policy, actor_for) -> None:
    rate_everyone(policy, actor_for)
    mark_every_department(api)
    mark_every_unit(api, session)


# ---- the HOD (A-315) ---------------------------------------------------------------------------


def test_every_l5_heads_a_department_and_a_persons_hod_is_the_nearest_above(policy):
    assert policy.hod_of(ALI) == USMAN  # through their manager, an L4
    assert policy.hod_of(FATIMA) == USMAN
    assert policy.hod_of(SAAD) == MARIAM
    assert policy.hod_of(USMAN) is None  # above them only the unit's CXO, an ELT member
    assert policy.hod_of(CHIEF_OF_STAFF) is None
    assert policy.department_of(SALES_HEAD) == {REGIONAL, TERRITORY, "P023", ZAIN}
    assert "hod" in {r.value for r in policy.roles_of(USMAN)}


def test_an_l4_mapped_to_hod_heads_the_people_below_them(session):
    position = session.scalar(
        select(AccessMapEntry.position_ref).where(AccessMapEntry.person_ref == REGIONAL)
    )
    session.add(RoleMapping(position_ref=position, role="hod", covers_unit_ref=None))
    session.flush()
    fresh = AccessMapPolicy(session)
    assert fresh.hod_of(TERRITORY) == REGIONAL  # the nearest
    assert fresh.hod_of(ZAIN) == SALES_HEAD  # not below the L4
    assert fresh.hod_of(REGIONAL) == SALES_HEAD


# ---- what each reader sees before the lock (A-317) ---------------------------------------------


def test_nobody_sees_their_own_rating_before_release_whatever_their_role(
    api, session, policy, actor_for, year
):
    rate_everyone(policy, actor_for)
    for person in (CPO, REWARDS):  # both see everyone's rating
        assert api.get(f"{BASE}/{YEAR}/people/{person}", headers=as_(person)).status_code == 404
    released_year(api, session, policy, actor_for)
    assert api.get(f"{BASE}/{YEAR}/people/{REWARDS}", headers=as_(REWARDS)).status_code == 200


def test_an_elt_members_rating_is_for_the_group_ceo_and_the_cpo_until_the_lock(
    api, session, policy, actor_for, year
):
    rate_everyone(policy, actor_for)
    assert api.get(f"{BASE}/{YEAR}/people/{JC_CXO}", headers=as_(HRBP_JC)).status_code == 404
    people = api.get(f"{BASE}/{YEAR}/people", headers=as_(HRBP_JC)).json()["people"]
    assert JC_CXO not in {r["person"]["person_ref"] for r in people}
    assert detail(api, CEO, JC_CXO)["sits"] == "leadership"
    assert detail(api, CPO, JC_CXO)["code"] == "ME"
    released_year(api, session, policy, actor_for)
    assert api.get(f"{BASE}/{YEAR}/people/{JC_CXO}", headers=as_(HRBP_JC)).status_code == 200


def test_the_manager_sees_their_proposal_and_the_hods_changes_until_the_lock(
    api, session, policy, actor_for, year
):
    rate_everyone(policy, actor_for)
    give(api, USMAN, OMER, "EE", reason_code="CONSIST")
    answered = api.post(
        f"{BASE}/{YEAR}/people/{OMER}/consultation",
        json={"agree": True},
        headers=as_(FATIMA),
    )
    assert answered.status_code == 200, answered.json()
    mark_every_department(api)
    unit = give(api, JC_CXO, OMER, "NI", reason_code="DIST")
    assert unit.status_code == 201, unit.json()
    seen = detail(api, FATIMA, OMER)
    assert seen["code"] == "EE" and seen["stage"] == "proposed"
    assert [v["step"] for v in seen["versions"]] == ["department", "proposal"]
    rows = api.get(f"{BASE}/{YEAR}/people", headers=as_(FATIMA)).json()["people"]
    assert next(r for r in rows if r["person"]["person_ref"] == OMER)["code"] == "EE"
    # The HOD and the unit CXO see every step.
    assert [v["step"] for v in detail(api, USMAN, OMER)["versions"]][0] == "unit"
    mark_every_unit(api, session)
    ready(api, CEO)
    assert api.post(f"{BASE}/{YEAR}/elt-calibrate", headers=as_(CEO)).status_code == 200
    assert api.post(f"{BASE}/{YEAR}/lock", headers=as_(CPO)).status_code == 200
    after = detail(api, FATIMA, OMER)
    assert after["code"] == "NI" and [v["step"] for v in after["versions"]][0] == "unit"


# ---- the manager consulted (A-316) -------------------------------------------------------------


def test_the_department_waits_for_the_managers_answer_on_each_hod_change(
    api, session, policy, actor_for, year
):
    rate_everyone(policy, actor_for)
    give(api, USMAN, ALI, "EE", reason_code="EVID-NEW")
    # The HOD's own direct report: nobody to consult.
    give(api, USMAN, HAMZA, "EE", reason_code="EVID-NEW")
    assert detail(api, USMAN, HAMZA)["consultation"] is None
    waiting = api.post(f"{BASE}/{YEAR}/department/calibrate", headers=as_(USMAN))
    assert waiting.status_code == 409 and waiting.json()["code"] == "consultation_waiting"
    cycle_out = api.get(f"{BASE}/{YEAR}/cycle", headers=as_(USMAN)).json()
    assert cycle_out["departments"][0]["consultations_waiting"] == 1
    assert not cycle_out["departments"][0]["can_mark"]
    overview = api.get(f"{BASE}?year={YEAR}", headers=as_(FATIMA)).json()
    assert overview["waiting"]["consultations"] == 1
    assert "answer_consultation" in detail(api, FATIMA, ALI)["allowed_actions"]
    bare = api.post(
        f"{BASE}/{YEAR}/people/{ALI}/consultation", json={"agree": False}, headers=as_(FATIMA)
    )
    assert bare.status_code == 422  # a disagreement says why
    assert (
        api.post(
            f"{BASE}/{YEAR}/people/{ALI}/consultation",
            json={"agree": False, "comment": LONG},
            headers=as_(OMER),
        ).status_code
        == 404
    )
    answered = api.post(
        f"{BASE}/{YEAR}/people/{ALI}/consultation",
        json={"agree": False, "comment": LONG},
        headers=as_(FATIMA),
    ).json()
    assert answered["consultation"]["answer"] == "disagree"
    assert answered["code"] == "EE"  # the answer never changes the rating
    assert notices(session, USMAN, "rating_consultation_answered")
    ready(api, USMAN)
    marked = api.post(f"{BASE}/{YEAR}/department/calibrate", headers=as_(USMAN))
    assert marked.status_code == 200, marked.json()
    assert marked.json()["departments"][0]["approved"] == 4
    assert notices(session, JC_CXO, "rating_department_calibrated")


def test_only_the_hod_approves_their_department(api, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    for person in (JC_CXO, CPO, FATIMA):
        refused = api.post(f"{BASE}/{YEAR}/department/calibrate", headers=as_(person))
        assert refused.status_code == 403, person


# ---- sending a rating back (A-316) -------------------------------------------------------------


def test_the_hod_sends_one_rating_back_to_its_manager(api, session, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    short = api.post(
        f"{BASE}/{YEAR}/people/{ALI}/send-back", json={"comment": "Look again"}, headers=as_(USMAN)
    )
    assert short.status_code == 422
    sent = api.post(
        f"{BASE}/{YEAR}/people/{ALI}/send-back", json={"comment": LONG}, headers=as_(USMAN)
    )
    assert sent.status_code == 201, sent.json()
    assert sent.json()["back_with_manager"]["comment"] == LONG
    assert notices(session, FATIMA, "rating_sent_back")
    assert api.get(f"{BASE}?year={YEAR}", headers=as_(FATIMA)).json()["waiting"]["sent_back"] == 1
    waiting = api.post(f"{BASE}/{YEAR}/department/calibrate", headers=as_(USMAN))
    assert waiting.status_code == 409 and waiting.json()["code"] == "not_ready"
    # Back with the manager whatever the rating window says.
    set_window(session, open_now=False)
    again = give(api, FATIMA, ALI, "EE", reason_code="EVID-NEW")
    assert again.status_code == 201, again.json()
    assert again.json()["back_with_manager"] is None and again.json()["sits"] == "department"
    ready(api, USMAN)
    assert api.post(f"{BASE}/{YEAR}/department/calibrate", headers=as_(USMAN)).status_code == 200


def test_each_stage_returns_to_the_one_below(api, session, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    mark_every_department(api)
    # The unit CXO to the HOD: the department reopens for that rating only.
    back = api.post(
        f"{BASE}/{YEAR}/people/{ALI}/send-back", json={"comment": LONG}, headers=as_(JC_CXO)
    )
    assert back.status_code == 201 and back.json()["sits"] == "department"
    assert detail(api, USMAN, OMER)["sits"] == "unit"
    ready(api, USMAN)
    assert api.post(f"{BASE}/{YEAR}/department/calibrate", headers=as_(USMAN)).status_code == 200
    # Someone with no HOD goes back to their manager.
    to_manager = api.post(
        f"{BASE}/{YEAR}/people/{USMAN}/send-back", json={"comment": LONG}, headers=as_(JC_CXO)
    )
    assert to_manager.json()["back_with_manager"]["to_stage"] == "proposal"
    give(api, JC_CXO, USMAN, "EE", reason_code="EVID-NEW")
    mark_every_unit(api, session)
    # The Group CEO to the unit CXO; never an ELT member's.
    up = api.post(f"{BASE}/{YEAR}/people/{ALI}/send-back", json={"comment": LONG}, headers=as_(CEO))
    assert up.status_code == 201 and up.json()["sits"] == "unit"
    assert up.json()["stage"] == "dept_calibrated"
    elt = api.post(
        f"{BASE}/{YEAR}/people/{JC_CXO}/send-back", json={"comment": LONG}, headers=as_(CEO)
    )
    assert elt.status_code == 409 and elt.json()["code"] == "rating_not_returnable"
    # The HRBP never returns one.
    hrbp = api.post(
        f"{BASE}/{YEAR}/people/{OMER}/send-back", json={"comment": LONG}, headers=as_(HRBP_JC)
    )
    assert hrbp.status_code == 403


# ---- the CPO's proposed changes (A-314) --------------------------------------------------------


def propose(api, person: str, code: str = "EE", by: str = CPO):
    return api.post(
        f"{BASE}/{YEAR}/people/{person}/adjustments",
        json={"code": code, "reason_code": "CONSIST", "comment": LONG},
        headers=as_(by),
    )


def test_the_unit_cxo_agrees_and_the_change_is_made(api, session, policy, actor_for, year):
    at_the_table(api, session, policy, actor_for)
    assert propose(api, ALI, by=CEO).status_code == 403  # the Group CEO changes directly
    proposed = propose(api, ALI)
    assert proposed.status_code == 201, proposed.json()
    row = proposed.json()["adjustments"][0]
    assert row["status"] == "open" and row["unit_cxo"]["person_ref"] == JC_CXO
    assert proposed.json()["code"] == "ME"  # nothing changes yet
    assert propose(api, ALI, "NI").json()["code"] == "adjustment_waiting"
    assert notices(session, JC_CXO, "rating_adjustment_proposed")
    held = api.post(f"{BASE}/{YEAR}/elt-calibrate", headers=as_(CEO))
    assert held.status_code == 409 and held.json()["code"] == "adjustments_waiting"
    assert (
        api.get(f"{BASE}?year={YEAR}", headers=as_(JC_CXO)).json()["waiting"][
            "adjustments_to_answer"
        ]
        == 1
    )
    agreed = api.post(
        f"{BASE}/{YEAR}/adjustments/{row['id']}/answer", json={"agree": True}, headers=as_(JC_CXO)
    )
    assert agreed.status_code == 200, agreed.json()
    assert agreed.json()["adjustments"][0]["status"] == "agreed"
    shown = detail(api, CPO, ALI)
    assert shown["code"] == "EE"
    assert (shown["versions"][0]["step"], shown["versions"][0]["changed_by"]["person_ref"]) == (
        "adjust",
        CPO,
    )
    ready(api, CEO)
    assert api.post(f"{BASE}/{YEAR}/elt-calibrate", headers=as_(CEO)).status_code == 200


def test_a_disagreement_goes_to_the_group_ceo_whose_ruling_is_final(
    api, session, policy, actor_for, year
):
    at_the_table(api, session, policy, actor_for)
    row = propose(api, SAAD, "NI").json()["adjustments"][0]
    bare = api.post(
        f"{BASE}/{YEAR}/adjustments/{row['id']}/answer", json={"agree": False}, headers=as_(JC_CXO)
    )
    assert bare.status_code == 422
    referred = api.post(
        f"{BASE}/{YEAR}/adjustments/{row['id']}/answer",
        json={"agree": False, "comment": LONG},
        headers=as_(JC_CXO),
    ).json()["adjustments"][0]
    assert referred["status"] == "referred" and referred["unit_cxo_comment"] == LONG
    assert notices(session, CEO, "rating_adjustment_referred")
    assert (
        api.post(
            f"{BASE}/{YEAR}/adjustments/{row['id']}/ruling",
            json={"uphold": True, "comment": LONG},
            headers=as_(CPO),
        ).status_code
        == 403
    )
    ruled = api.post(
        f"{BASE}/{YEAR}/adjustments/{row['id']}/ruling",
        json={"uphold": True, "comment": REASON},
        headers=as_(CEO),
    ).json()["adjustments"][0]
    assert ruled["status"] == "upheld" and ruled["ruled_by"]["person_ref"] == CEO
    assert detail(api, CEO, SAAD)["code"] == "NI"
    # Both positions are kept.
    kept = session.scalar(select(RatingAdjustment).where(RatingAdjustment.status == "upheld"))
    assert kept.cxo_comment == LONG and kept.ruling_comment == REASON


def test_without_a_unit_cxo_to_ask_it_goes_straight_to_the_group_ceo(
    api, session, policy, actor_for, year
):
    at_the_table(api, session, policy, actor_for)
    elt = propose(api, JC_CXO, "EE").json()["adjustments"][0]
    assert elt["status"] == "referred" and elt["unit_cxo"] is None
    staff = propose(api, HRBP_STAFF, "EE").json()["adjustments"][0]
    assert staff["status"] == "referred"  # FN-HR has no unit CXO
    declined = api.post(
        f"{BASE}/{YEAR}/adjustments/{staff['id']}/ruling",
        json={"uphold": False, "comment": REASON},
        headers=as_(CEO),
    ).json()
    assert {a["status"] for a in declined["adjustments"]} >= {"declined", "referred"}
    withdrawn = api.post(f"{BASE}/{YEAR}/adjustments/{elt['id']}/withdraw", headers=as_(CPO))
    assert withdrawn.status_code == 200
    ready(api, CEO)
    assert api.post(f"{BASE}/{YEAR}/elt-calibrate", headers=as_(CEO)).status_code == 200


def test_a_change_at_the_table_overtakes_a_waiting_proposal(api, session, policy, actor_for, year):
    at_the_table(api, session, policy, actor_for)
    row = propose(api, ALI, "NI").json()["adjustments"][0]
    assert give(api, CEO, ALI, "EE", reason_code="CONSIST").status_code == 201
    late = api.post(
        f"{BASE}/{YEAR}/adjustments/{row['id']}/answer", json={"agree": True}, headers=as_(JC_CXO)
    )
    assert late.status_code == 409
    assert session.get(RatingAdjustment, row["id"]).status == "withdrawn"


# ---- the calibration room by department (A-315) ------------------------------------------------


def test_an_hod_calibrates_their_own_department_only(api, policy, actor_for, year):
    rate_everyone(policy, actor_for)
    room = api.get(f"{BASE}/{YEAR}/calibration?rating=all", headers=as_(USMAN)).json()
    assert [g["key"] for g in room["groups"]] == ["SBU-JAZZCASH"]
    assert room["department"] == USMAN
    assert {r["person"]["person_ref"] for r in room["people"]} == {FATIMA, ALI, OMER, HAMZA}
    assert room["distribution"]["rated"] == 4
    assert room["can_change"] is True
    assert (
        api.get(
            f"{BASE}/{YEAR}/calibration?group=SBU-JAZZCASH&department={MARIAM}",
            headers=as_(USMAN),
        ).status_code
        == 404
    )
    # The unit's own CXO is at the leadership table, not in the unit's curve.
    unit = api.get(f"{BASE}/{YEAR}/calibration?group=SBU-JAZZCASH", headers=as_(JC_CXO)).json()
    assert unit["distribution"]["rated"] == 7
    assert {d["hod_ref"] for d in unit["groups"][0]["departments"]} == {USMAN, MARIAM}


def test_the_cpos_changes_in_the_room_are_proposals(api, session, policy, actor_for, year):
    at_the_table(api, session, policy, actor_for)
    saved = api.post(
        f"{BASE}/{YEAR}/calibration/changes",
        json={
            "group": "all",
            "changes": [
                {"person_ref": ALI, "code": "EE", "reason_code": "CONSIST", "reason": LONG}
            ],
        },
        headers=as_(CPO),
    )
    assert saved.status_code == 201, saved.json()
    assert saved.json()["saved"] == 1 and saved.json()["proposed"] == 1
    assert session.scalar(select(RatingAdjustment.status)) == "open"
    current = session.scalars(select(RatingVersion.step)).all()
    assert "adjust" not in current


def test_the_curve_only_advises():
    assert "rating_curve_hard_rule" not in runtime_settings.SPECS
    assert runtime_settings.SPECS["rating_comment_min_chars"].default == 50


def test_the_comment_length_is_the_cpos_setting(api, session, year):
    runtime_settings.change(
        session,
        key="rating_comment_min_chars",
        value=10,
        scope_ref=None,
        reason="Shorter comments for the pilot",
        changed_by=CPO,
    )
    session.commit()
    assert give(api, FATIMA, ALI, "ME", "Met the KPIs well").status_code == 201
    assert cycle.state_of(session, YEAR, ALI).current.reason_code == "EVID-KPI"
