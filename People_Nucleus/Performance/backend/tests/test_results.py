"""Scorecard results through the API (plan R2-3A; plain BRD sections 5, 7
and 12; A-69, A-70, A-118 to A-127): Finance enters, a second Finance person
checks, only counting numbers are shown outside Finance, the line's year
result and the score, the feeds, the summary and the Goal Agent's parents.

People from the made-up organisation: P001 Group CEO (enters JazzWorld);
P004 JazzCash CXO; P003 Group CFO, P040 and P041 Finance; P012 a JazzCash
employee; P024 a Consumer employee."""

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.platform.access_policy import AccessMapPolicy
from app.platform.models import AuditEntry, Notification
from app.scorecards import results
from app.scorecards.models import ScorecardActual

CEO, JC_CXO, CFO, FIN_A, FIN_B = "P001", "P004", "P003", "P040", "P041"
ALI, CON_PERSON = "P012", "P024"
YEAR = 2027
API = "/api/v1"
BASE = f"{API}/scorecards"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str, key: str | None = None) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": key or str(uuid.uuid4())}


def card_with_levels(api, person=CEO, type_="JW", unit=None, publish=True, lines=None):
    """A scorecard whose lines have a target value of 100 and levels 90 / 100 / 115."""
    card = api.post(
        BASE,
        json={"plan_year": YEAR, "type": type_, "owner_unit_ref": unit, "name": f"{type_} {YEAR}"},
        headers=as_(person),
    ).json()
    for name, weight, extra in lines or (("Revenue", "60", {}), ("Customers", "40", {})):
        fields = {
            "kpi_name": name,
            "weight_percent": weight,
            "target_value": "100",
            "threshold_percent": "90",
            "target_percent": "100",
            "stretch_percent": "115",
            **extra,
        }
        api.post(f"{BASE}/{card['id']}/lines", json=fields, headers=as_(person))
    if publish:
        return api.post(f"{BASE}/{card['id']}/publish", headers=as_(person)).json()
    return api.get(f"{BASE}/{card['id']}", headers=as_(person)).json()


def enter(api, person, card, line_index=0, **fields):
    body = {
        "period_start": f"{YEAR}-01-01",
        "period_end": f"{YEAR}-12-31",
        "basis": "ytd",
        "value": "95",
        "tier": "closed",
        **fields,
    }
    line = card["lines"][line_index]["id"]
    return api.post(f"{BASE}/{card['id']}/lines/{line}/results", json=body, headers=as_(person))


def get_results(api, person, card):
    return api.get(f"{BASE}/{card['id']}/results", headers=as_(person)).json()


def approve(api, person, result_id):
    return api.post(f"{BASE}/results/{result_id}/approve", headers=as_(person))


# ---- maker-checker (section 7; A-127) ------------------------------------------------------


def test_finance_enters_a_number_that_waits_for_a_second_finance_person(api, session):
    card = card_with_levels(api)
    entered = enter(api, FIN_A, card)
    assert entered.status_code == 201, entered.json()
    body = entered.json()
    assert (body["source"], body["tier"], body["check_state"]) == ("finance", "closed", "waiting")
    assert body["maker"]["person_ref"] == FIN_A and body["checker"] is None
    assert body["arrived_at"] and body["allowed_actions"] == []  # never the maker

    # The other Finance people are told; the maker is not (A-123).
    told = session.scalars(
        select(Notification.recipient_person_ref).where(Notification.kind == "results_waiting")
    ).all()
    assert sorted(told) == [CFO, FIN_B]

    finance_view = get_results(api, FIN_B, card)
    assert finance_view["waiting_count"] == 1
    waiting = finance_view["lines"][0]["history"][0]
    assert waiting["allowed_actions"] == ["approve", "reject"]

    approved = approve(api, FIN_B, body["id"])
    assert approved.status_code == 200, approved.json()
    assert approved.json()["check_state"] == "approved"
    assert approved.json()["checker"]["person_ref"] == FIN_B
    actions = session.scalars(
        select(AuditEntry.action).where(AuditEntry.subject_id == body["id"])
    ).all()
    assert actions == ["create", "approve"]


def test_the_maker_never_checks_their_own_number(api):
    card = card_with_levels(api)
    entered = enter(api, FIN_A, card).json()
    refused = approve(api, FIN_A, entered["id"])
    assert refused.status_code == 403 and refused.json()["code"] == "own_entry"
    assert approve(api, FIN_B, entered["id"]).status_code == 200
    again = approve(api, CFO, entered["id"])
    assert again.status_code == 409 and again.json()["code"] == "already_checked"


@pytest.mark.parametrize("person", [CEO, JC_CXO, ALI, "P032"])
def test_only_finance_enters_results(api, person):
    card = card_with_levels(api)
    refused = enter(api, person, card)
    assert refused.status_code == 403 and refused.json()["code"] == "forbidden"


def test_a_rejected_number_needs_a_reason_and_its_maker_is_told(api, session):
    card = card_with_levels(api)
    entered = enter(api, FIN_A, card).json()
    no_reason = api.post(
        f"{BASE}/results/{entered['id']}/reject", json={"reason": " "}, headers=as_(FIN_B)
    )
    assert no_reason.status_code == 422
    rejected = api.post(
        f"{BASE}/results/{entered['id']}/reject",
        json={"reason": "That is the budget, not the actual."},
        headers=as_(FIN_B),
    )
    assert rejected.status_code == 200
    assert rejected.json()["check_state"] == "rejected"
    assert rejected.json()["check_reason"] == "That is the budget, not the actual."
    notice = session.scalars(
        select(Notification).where(Notification.kind == "result_rejected")
    ).one()
    assert notice.recipient_person_ref == FIN_A
    assert "That is the budget, not the actual." in notice.body
    # A rejected number never counts.
    line = get_results(api, FIN_B, card)["lines"][0]
    assert line["year_result"] is None and line["status"] == "no_result"


def test_approving_several_is_all_or_nothing(api, session):
    card = card_with_levels(api)
    by_a = enter(api, FIN_A, card).json()
    by_b = enter(api, FIN_B, card, line_index=1).json()
    refused = api.post(
        f"{BASE}/{card['id']}/results/approve",
        json={"result_ids": [by_a["id"], by_b["id"]]},
        headers=as_(FIN_B),
    )
    assert refused.status_code == 403  # FIN_B made one of them
    states = session.scalars(select(ScorecardActual.check_state)).all()
    assert sorted(states) == ["waiting", "waiting"]
    done = api.post(
        f"{BASE}/{card['id']}/results/approve",
        json={"result_ids": [by_a["id"], by_b["id"]]},
        headers=as_(CFO),
    )
    assert done.status_code == 200, done.json()
    assert [r["check_state"] for r in done.json()] == ["approved", "approved"]


# ---- the rules on what may be entered -----------------------------------------------------


def test_a_draft_scorecard_takes_no_results(api):
    """A draft is seen only by whoever enters it (DM-03): to other Finance
    people it does not exist; the CFO, who enters Finance's own function
    scorecard, is told it is still a draft."""
    card = card_with_levels(api, CFO, "FUNCTION", "FN-FINANCE", publish=False)
    assert enter(api, FIN_A, card).status_code == 404
    refused = enter(api, CFO, card)
    assert refused.status_code == 422 and refused.json()["code"] == "scorecard_not_published"


@pytest.mark.parametrize(
    ("fields", "code", "field"),
    [
        ({"period_start": f"{YEAR - 1}-12-01"}, "period_outside_year", "period_start"),
        ({"period_end": f"{YEAR + 1}-01-31"}, "period_outside_year", "period_end"),
        (
            {"period_start": f"{YEAR}-03-01", "period_end": f"{YEAR}-02-01", "basis": "period"},
            "period_reversed",
            "period_end",
        ),
        ({"period_start": f"{YEAR}-02-01"}, "ytd_starts_jan_1", "period_start"),
    ],
)
def test_the_period_rules(api, fields, code, field):
    card = card_with_levels(api)
    refused = enter(api, FIN_A, card, **fields)
    assert refused.status_code == 422
    assert {(e["code"], e["field"]) for e in refused.json()["errors"]} >= {(code, field)}


def test_a_locked_number_cannot_be_typed_in(api):
    card = card_with_levels(api)
    assert enter(api, FIN_A, card, tier="locked").status_code == 422  # plan R2-3B


# ---- who sees what (A-119) ---------------------------------------------------------------


def test_only_finance_sees_numbers_waiting_or_rejected(api):
    card = card_with_levels(api)
    entered = enter(api, FIN_A, card).json()
    for person in (ALI, CEO):
        line = get_results(api, person, card)["lines"][0]
        assert line["history"] == [] and line["latest"] is None
        assert get_results(api, person, card)["waiting_count"] is None
        assert api.get(f"{BASE}/{card['id']}", headers=as_(person)).json()["waiting_count"] is None
    assert api.post(f"{BASE}/results/{entered['id']}/approve", headers=as_(ALI)).status_code == 404
    assert approve(api, FIN_B, entered["id"]).status_code == 200
    line = get_results(api, ALI, card)["lines"][0]
    assert [r["id"] for r in line["history"]] == [entered["id"]]
    assert line["history"][0]["allowed_actions"] == []


def test_results_follow_the_scorecards_scope(api):
    """Section 12: a Consumer employee does not see JazzCash's scorecard, nor its results."""
    jc = card_with_levels(api, JC_CXO, "SBU", "SBU-JAZZCASH")
    assert api.get(f"{BASE}/{jc['id']}/results", headers=as_(CON_PERSON)).status_code == 404
    assert api.get(f"{BASE}/{jc['id']}/results", headers=as_(ALI)).status_code == 200


# ---- the year result and the score (A-70, A-118, A-121) ----------------------------------


def row(tier: str, arrived_minutes: int, start=date(YEAR, 1, 1), end=date(YEAR, 12, 31), **kw):
    defaults = {
        "basis": "ytd",
        "value": Decimal(90),
        "source": "finance",
        "check_state": "approved",
    }
    return ScorecardActual(
        id=uuid.uuid4(),
        tier=tier,
        period_start=start,
        period_end=end,
        arrived_at=datetime(YEAR + 1, 1, 10, tzinfo=UTC) + timedelta(minutes=arrived_minutes),
        **{**defaults, **kw},
    )


def test_the_year_result_is_the_highest_tier_then_the_newest():
    provisional = row("provisional", 30, check_state="not_needed")
    closed_old, closed_new = row("closed", 0), row("closed", 10)
    waiting = row("closed", 60, check_state="waiting")
    assert results.year_result([provisional, closed_old, closed_new, waiting], YEAR) is closed_new
    locked = row("locked", -100)
    assert results.year_result([closed_new, locked], YEAR) is locked
    # Only a number covering the whole year counts for the year (A-70).
    june = row("closed", 90, end=date(YEAR, 6, 30))
    assert results.year_result([june], YEAR) is None
    assert results.latest([june, provisional]) is provisional


def test_lines_are_scored_and_the_score_shows_once_every_line_is(api):
    card = card_with_levels(api)
    first = enter(api, FIN_A, card, value="95").json()
    approve(api, FIN_B, first["id"])
    view = get_results(api, ALI, card)
    revenue, customers = view["lines"]
    assert (revenue["status"], revenue["achievement_percent"], revenue["credit_percent"]) == (
        "scored",
        "95",
        "80",
    )
    assert customers["status"] == "no_result"
    assert view["score"] == {
        "score_percent": None,
        "scored_lines": 1,
        "line_count": 2,
        "rule_version": 1,
        "underpin_percent": None,  # plan R2-3B
        "final_percent": None,
    }

    second = enter(api, FIN_A, card, line_index=1, value="108").json()
    approve(api, FIN_B, second["id"])
    view = get_results(api, ALI, card)
    assert view["lines"][1]["credit_percent"] == "126.67"
    # 60% × 80 + 40% × 126.67 (full precision, then two places)
    assert view["score"]["score_percent"] == "98.67"
    assert view["score"]["final_percent"] == "98.67"  # no underpin: the score itself
    listed = api.get(BASE, params={"plan_year": YEAR}, headers=as_(ALI)).json()["scorecards"]
    assert listed[0]["score_percent"] == "98.67" and listed[0]["scored_lines"] == 2


def test_a_year_to_date_number_gives_the_share_reached_so_far(api):
    card = card_with_levels(api)
    june = enter(api, FIN_A, card, period_end=f"{YEAR}-06-30", value="48.5").json()
    approve(api, FIN_B, june["id"])
    line = get_results(api, ALI, card)["lines"][0]
    assert (line["status"], line["reached_percent"], line["reached_as_of"]) == (
        "no_full_year",
        "48.5",
        f"{YEAR}-06-30",
    )
    assert line["credit_percent"] is None  # no payout credit before the year is in


def test_a_line_without_levels_is_not_scored(api):
    card = card_with_levels(
        api,
        lines=(("Revenue", "60", {}), ("Brand", "40", {"stretch_percent": None})),
    )
    view = get_results(api, ALI, card)
    assert view["lines"][1]["status"] == "levels_missing"


def test_lower_is_better_on_a_line(api):
    """A-69: set on the line; target ÷ actual."""
    card = card_with_levels(api, lines=(("Cost to serve", "100", {"better": "lower"}),))
    assert card["lines"][0]["better"] == "lower"
    entered = enter(api, FIN_A, card, value="80").json()
    approve(api, FIN_B, entered["id"])
    line = get_results(api, ALI, card)["lines"][0]
    assert (line["achievement_percent"], line["credit_percent"]) == ("125", "150")


def test_a_line_with_results_cannot_be_removed(api):
    card = card_with_levels(api)
    enter(api, FIN_A, card)
    refused = api.delete(f"{BASE}/{card['id']}/lines/{card['lines'][0]['id']}", headers=as_(CEO))
    assert refused.status_code == 409 and refused.json()["code"] == "line_in_use"


# ---- the feeds (A-71, A-125) -------------------------------------------------------------


def test_the_stand_in_feeds(api, session):
    card = card_with_levels(api)
    policy = AccessMapPolicy(session)
    added = results.load_feed(policy, YEAR, date(YEAR, 3, 1))
    # Two lines × three months × (data warehouse + Finance).
    assert added == 12
    assert results.load_feed(policy, YEAR, date(YEAR, 3, 1)) == 0  # already loaded
    rows = session.scalars(select(ScorecardActual)).all()
    warehouse = [r for r in rows if r.source == "data_warehouse"]
    finance = [r for r in rows if r.source == "finance"]
    assert {(r.tier, r.check_state, r.basis) for r in warehouse} == {
        ("provisional", "not_needed", "ytd")
    }
    assert {(r.tier, r.check_state, r.basis) for r in finance} == {("closed", "waiting", "period")}
    assert all(r.maker_person_ref is None for r in rows)

    # A provisional number counts at once; the share reached comes from it.
    line = get_results(api, ALI, card)["lines"][0]
    assert line["latest"]["source"] == "data_warehouse"
    assert line["reached_as_of"] == f"{YEAR}-03-31"
    # A closed number from the feed has no maker: any Finance person checks it.
    finance_row = finance[0]
    for person in (CFO, FIN_A, FIN_B):
        assert results.may_approve(
            policy, _actor(policy, person), _card(session, card), finance_row
        )

    # December brings the full-year closed number, which scores the line once approved.
    results.load_feed(policy, YEAR, date(YEAR, 12, 1))
    year_rows = [
        r
        for r in session.scalars(select(ScorecardActual)).all()
        if results.covers_year(r, YEAR) and r.tier == "closed"
    ]
    assert len(year_rows) == 2
    done = api.post(
        f"{BASE}/{card['id']}/results/approve",
        json={"result_ids": [str(r.id) for r in year_rows]},
        headers=as_(CFO),
    )
    assert done.status_code == 200, done.json()
    assert get_results(api, ALI, card)["score"]["score_percent"] is not None


def _actor(policy, person):
    from app.platform.access import Actor

    return Actor(person, policy.roles_of(person))


def _card(session, card):
    from app.scorecards.models import Scorecard

    return session.get(Scorecard, uuid.UUID(card["id"]))


# ---- the summary (A-122) and the Goal Agent's parents (section 5) ------------------------


def test_everyone_sees_jazzworld_and_their_own_units_summary(api):
    jw = card_with_levels(api)
    jc = card_with_levels(api, JC_CXO, "SBU", "SBU-JAZZCASH")
    entered = enter(api, FIN_A, jw).json()
    approve(api, FIN_B, entered["id"])

    mine = api.get(f"{BASE}/summary", params={"plan_year": YEAR}, headers=as_(ALI)).json()
    assert mine["jazzworld"]["scorecard_id"] == jw["id"]
    assert (mine["jazzworld"]["scored_lines"], mine["jazzworld"]["line_count"]) == (1, 2)
    assert mine["jazzworld"]["score_percent"] is None
    assert mine["jazzworld"]["latest_arrived_at"] is not None
    assert mine["own_unit"]["scorecard_id"] == jc["id"]
    assert mine["own_unit"]["unit_name"] == "JazzCash"

    other = api.get(f"{BASE}/summary", params={"plan_year": YEAR}, headers=as_(CON_PERSON)).json()
    assert other["jazzworld"]["scorecard_id"] == jw["id"] and other["own_unit"] is None


def test_a_waiting_number_never_reaches_the_summary(api):
    jw = card_with_levels(api)
    enter(api, FIN_A, jw)
    mine = api.get(f"{BASE}/summary", params={"plan_year": YEAR}, headers=as_(ALI)).json()
    assert mine["jazzworld"]["latest_arrived_at"] is None


def test_the_goal_agents_parents_show_how_they_are_doing(api):
    jc = card_with_levels(
        api,
        JC_CXO,
        "SBU",
        "SBU-JAZZCASH",
        lines=(("Merchant growth", "60", {"unit": "merchants"}), ("Credit quality", "40", {})),
    )
    june = enter(api, FIN_A, jc, period_end=f"{YEAR}-06-30", value="62").json()
    approve(api, FIN_B, june["id"])
    drafted = api.post(
        f"{API}/agents/goal/drafts",
        json={"plan_year": YEAR, "text": "Sign up 400 new merchants in Lahore by end of June"},
        headers=as_(ALI),
    ).json()
    by_name = {p["name"]: p for p in drafted["parents"]}
    assert by_name["Merchant growth"]["progress"] == {
        "value": "62",
        "unit": "merchants",
        "tier": "closed",
        "period_end": f"{YEAR}-06-30",
        "reached_percent": "62",
        "reached_as_of": f"{YEAR}-06-30",
    }
    assert by_name["Credit quality"]["progress"] is None
