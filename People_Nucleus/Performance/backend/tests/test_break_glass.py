"""Break-glass access (plan 3C; plain BRD section 12: "approved by the CPO,
time-limited and logged"; R-08; owner's answers A-19 to A-22).

People from the made-up organisation: P050 Compliance and P030 HRBP
(covers JazzCash) ask; P002 is the CPO; P012 Ali (JazzCash, managed by P011)
and P022 (Consumer) are looked at."""

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import func, select, update

from app.platform import break_glass, runtime_settings
from app.platform.models import AuditEntry, BreakGlassGrant, Notification, WorkflowTransition
from app.platform.working_days import PAKISTAN

CEO, CPO, HRBP_JC, HRBP_CON, COMPLIANCE = "P001", "P002", "P030", "P031", "P050"
MANAGER, ALI, CONSUMER_TM = "P011", "P012", "P022"
API = "/api/v1"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str, key: str | None = None) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": key or str(uuid.uuid4())}


def today() -> date:
    return datetime.now(PAKISTAN).date()


def ask(api, person=COMPLIANCE, subject=ALI, days=3, reason="Case 2026-114", key=None):
    return api.post(
        f"{API}/break-glass",
        json={
            "subject_person_ref": subject,
            "ends_on": (today() + timedelta(days=days)).isoformat(),
            "reason": reason,
        },
        headers=as_(person, key),
    )


def approved(api, person=COMPLIANCE, subject=ALI, days=3, **approval) -> str:
    response = ask(api, person, subject, days)
    assert response.status_code == 201, response.json()
    grant = response.json()["id"]
    response = api.post(f"{API}/break-glass/{grant}/approve", json=approval, headers=as_(CPO))
    assert response.status_code == 200, response.json()
    return grant


def kpis_of(api, person, viewer):
    return api.get(f"{API}/perf/kpis", params={"owner": person}, headers=as_(viewer))


def reads(session, grant: str) -> list[AuditEntry]:
    return list(
        session.scalars(
            select(AuditEntry)
            .where(
                AuditEntry.subject_type == "break_glass_grant",
                AuditEntry.subject_id == grant,
                AuditEntry.action == "read",
            )
            # In the order they were written: without it the rows may come back
            # in any order, and the test failed now and then in full runs.
            .order_by(AuditEntry.id)
        )
    )


def notes(session, recipient: str, kind: str) -> list[Notification]:
    return list(
        session.scalars(
            select(Notification).where(
                Notification.recipient_person_ref == recipient, Notification.kind == kind
            )
        )
    )


# ---- asking ----------------------------------------------------------------------------


@pytest.mark.parametrize("person", [HRBP_JC, COMPLIANCE])
def test_an_hrbp_or_compliance_asks(api, person):
    response = ask(api, person)
    assert response.status_code == 201, response.json()
    body = response.json()
    assert body["state"] == "requested"
    assert body["requester"]["person_ref"] == person
    assert body["subject"]["person_ref"] == ALI
    assert body["subject_unit_name"] == "JazzCash"
    assert body["allowed_actions"] == []


@pytest.mark.parametrize("person", [CEO, CPO, MANAGER, ALI, "P032", "P060"])
def test_nobody_else_asks(api, person):
    assert ask(api, person, subject=CONSUMER_TM).status_code == 403


def test_the_cpo_is_told_and_the_person_is_not(api, session):
    grant = ask(api).json()["id"]
    told = notes(session, CPO, "break_glass_requested")
    assert [n.subject_id for n in told] == [grant]
    assert "Case 2026-114" in told[0].body
    assert told[0].link_path == f"/oversight/break-glass/{grant}"
    # A-21: the person being looked at hears nothing, now or later.
    approved_grant = api.post(f"{API}/break-glass/{grant}/approve", json={}, headers=as_(CPO))
    assert approved_grant.status_code == 200
    assert session.scalar(
        select(func.count()).where(Notification.recipient_person_ref == ALI)
    ) == session.scalar(
        select(func.count()).where(
            Notification.recipient_person_ref == ALI, Notification.kind.notlike("break_glass%")
        )
    )


@pytest.mark.parametrize(
    ("subject", "code"),
    [(COMPLIANCE, "subject_not_allowed"), ("NOBODY", "subject_not_allowed")],
)
def test_not_oneself_and_not_someone_unknown(api, subject, code):
    response = ask(api, subject=subject)
    assert response.status_code == 422
    assert [(e["field"], e["code"]) for e in response.json()["errors"]] == [
        ("subject_person_ref", code)
    ]


@pytest.mark.parametrize(("days", "code"), [(-1, "ends_in_past"), (8, "ends_too_late")])
def test_the_last_day_is_from_today_to_the_longest_allowed(api, days, code):
    response = ask(api, days=days)
    assert response.status_code == 422
    assert [(e["field"], e["code"]) for e in response.json()["errors"]] == [("ends_on", code)]


def test_today_and_the_longest_allowed_are_both_fine(api):
    assert ask(api, days=0).status_code == 201
    assert ask(api, subject=CONSUMER_TM, days=7).status_code == 201


def test_the_longest_allowed_is_the_cpos_setting(api, session):
    runtime_settings.change(
        session,
        key="break_glass_max_days",
        value=2,
        scope_ref=None,
        reason="Shorter for the pilot",
        changed_by=CPO,
        if_match=runtime_settings.etag(None),
    )
    assert ask(api, days=3).status_code == 422
    assert ask(api, days=2).status_code == 201


def test_a_reason_is_required(api):
    response = ask(api, reason="   ")
    assert response.status_code == 422
    assert [e["field"] for e in response.json()["errors"]] == ["reason"]


def test_one_open_request_per_person(api):
    assert ask(api).status_code == 201
    response = ask(api)
    assert response.status_code == 409
    assert response.json()["code"] == "grant_open"
    # Another requester, or another person, is a separate request.
    assert ask(api, person=HRBP_JC).status_code == 201
    assert ask(api, subject=CONSUMER_TM).status_code == 201


def test_a_repeated_request_is_done_once(api, session):
    key = str(uuid.uuid4())
    first = ask(api, key=key)
    again = ask(api, key=key)
    assert first.status_code == again.status_code == 201
    assert first.json()["id"] == again.json()["id"]
    assert session.scalar(select(func.count()).select_from(BreakGlassGrant)) == 1


# ---- answering -------------------------------------------------------------------------


def test_only_the_cpo_approves(api):
    grant = ask(api).json()["id"]
    for person in (CEO, HRBP_JC, COMPLIANCE):
        response = api.post(f"{API}/break-glass/{grant}/approve", json={}, headers=as_(person))
        assert response.status_code in (403, 404), person
    detail = api.get(f"{API}/break-glass/{grant}", headers=as_(CPO)).json()
    assert detail["allowed_actions"] == ["approve", "decline"]


def test_approving_as_asked_tells_the_requester(api, session):
    grant = approved(api, days=3)
    body = api.get(f"{API}/break-glass/{grant}", headers=as_(COMPLIANCE)).json()
    assert body["state"] == "active"
    assert body["ends_on"] == (today() + timedelta(days=3)).isoformat()
    assert body["decided_by"]["person_ref"] == CPO
    assert body["allowed_actions"] == ["open_goals", "end"]
    told = notes(session, COMPLIANCE, "break_glass_decided")
    assert [n.title for n in told] == ["Break-glass access approved"]


def test_the_cpo_may_shorten_but_never_lengthen(api):
    grant = ask(api, days=3).json()["id"]
    later = (today() + timedelta(days=4)).isoformat()
    response = api.post(
        f"{API}/break-glass/{grant}/approve", json={"ends_on": later}, headers=as_(CPO)
    )
    assert response.status_code == 422
    assert response.json()["errors"][0]["code"] == "ends_after_requested"
    sooner = (today() + timedelta(days=1)).isoformat()
    response = api.post(
        f"{API}/break-glass/{grant}/approve",
        json={"ends_on": sooner, "reason": "One day is enough"},
        headers=as_(CPO),
    )
    assert response.status_code == 200
    assert response.json()["ends_on"] == sooner
    assert response.json()["decision_reason"] == "One day is enough"


def test_declining_needs_a_reason_and_tells_the_requester(api, session):
    grant = ask(api).json()["id"]
    response = api.post(f"{API}/break-glass/{grant}/decline", json={"reason": ""}, headers=as_(CPO))
    assert response.status_code == 422
    response = api.post(
        f"{API}/break-glass/{grant}/decline",
        json={"reason": "Not an investigation"},
        headers=as_(CPO),
    )
    assert response.status_code == 200
    assert response.json()["state"] == "declined"
    told = notes(session, COMPLIANCE, "break_glass_decided")
    assert "Not an investigation" in told[0].body
    assert kpis_of(api, ALI, COMPLIANCE).status_code == 404


def test_an_answer_is_given_once(api):
    grant = approved(api)
    response = api.post(
        f"{API}/break-glass/{grant}/decline", json={"reason": "x"}, headers=as_(CPO)
    )
    assert response.status_code == 409
    assert response.json()["code"] == "invalid_transition"


def test_every_move_is_recorded(api, session):
    grant = approved(api)
    api.post(f"{API}/break-glass/{grant}/end", json={}, headers=as_(COMPLIANCE))
    moves = session.scalars(
        select(WorkflowTransition.to_state)
        .where(WorkflowTransition.subject_id == uuid.UUID(grant))
        .order_by(WorkflowTransition.id)
    ).all()
    assert moves == ["requested", "approved", "ended"]


# ---- what a grant opens ----------------------------------------------------------------


def test_before_approval_nothing_opens(api):
    ask(api)
    assert kpis_of(api, ALI, COMPLIANCE).status_code == 404


def test_while_active_the_requester_reads_that_persons_goals_only(api):
    approved(api)
    response = kpis_of(api, ALI, COMPLIANCE)
    assert response.status_code == 200
    assert response.json()["via_break_glass"] is True
    # Nobody else, and nothing else.
    assert kpis_of(api, ALI, HRBP_CON).status_code == 404
    assert kpis_of(api, CONSUMER_TM, COMPLIANCE).status_code == 404
    # Normal access is not marked.
    assert kpis_of(api, ALI, MANAGER).json()["via_break_glass"] is False


def test_a_grant_never_adds_the_person_to_lists(api):
    approved(api)
    team = api.get(f"{API}/perf/team", headers=as_(COMPLIANCE)).json()
    assert [p["person"]["person_ref"] for p in team["people"]] == []


def test_a_grant_is_read_only(policy, actor_for, session, api):
    from app.goals.kpis import resource
    from app.platform.access import Action

    approved(api)
    actor = actor_for(COMPLIANCE)
    assert policy.check(actor, Action.READ, resource(ALI)).allowed
    for action in (Action.CREATE, Action.EDIT, Action.APPROVE):
        assert not policy.check(actor, action, resource(ALI)).allowed, action


def test_access_stops_by_itself_at_the_end(api, session):
    grant = approved(api, days=0)
    assert kpis_of(api, ALI, COMPLIANCE).status_code == 200
    session.execute(
        update(BreakGlassGrant)
        .where(BreakGlassGrant.id == uuid.UUID(grant))
        .values(ends_at=datetime.now(UTC) - timedelta(seconds=1))
    )
    session.commit()  # so a refused write's rollback below keeps it
    assert kpis_of(api, ALI, COMPLIANCE).status_code == 404
    body = api.get(f"{API}/break-glass/{grant}", headers=as_(COMPLIANCE)).json()
    assert body["state"] == "expired"
    assert body["allowed_actions"] == []
    response = api.post(f"{API}/break-glass/{grant}/end", json={}, headers=as_(COMPLIANCE))
    assert response.status_code == 409
    # Once expired, a new request for the same person may be made.
    assert ask(api).status_code == 201


def test_access_ends_at_the_end_of_the_last_day_in_pakistan_time():
    day = date(2026, 10, 12)
    assert break_glass.end_of(day) == datetime(2026, 10, 12, 19, 0, tzinfo=UTC)
    grant = BreakGlassGrant(status="approved", ends_at=break_glass.end_of(day))
    assert break_glass.last_day(grant) == day
    assert break_glass.state_of(grant, datetime(2026, 10, 12, 18, 59, tzinfo=UTC)) == "active"
    assert break_glass.state_of(grant, datetime(2026, 10, 12, 19, 0, tzinfo=UTC)) == "expired"


@pytest.mark.parametrize("ender", [COMPLIANCE, CPO])
def test_the_requester_or_the_cpo_ends_it_early(api, ender):
    grant = approved(api)
    response = api.post(
        f"{API}/break-glass/{grant}/end", json={"reason": "Case closed"}, headers=as_(ender)
    )
    assert response.status_code == 200
    assert response.json()["state"] == "ended"
    assert response.json()["end_reason"] == "Case closed"
    assert kpis_of(api, ALI, COMPLIANCE).status_code == 404


def test_nobody_else_ends_it(api):
    grant = approved(api)
    response = api.post(f"{API}/break-glass/{grant}/end", json={}, headers=as_(HRBP_JC))
    assert response.status_code == 404


# ---- logging every look (A-22) ---------------------------------------------------------


def test_every_look_is_logged_once_per_page(api, session):
    grant = approved(api)
    kpis_of(api, ALI, COMPLIANCE)
    kpis_of(api, ALI, COMPLIANCE)
    api.get(f"{API}/perf/weights", params={"owner": ALI}, headers=as_(COMPLIANCE))
    entries = reads(session, grant)
    # Two looks at the list (one entry each, however many KPIs), one at weights.
    assert [e.detail["path"] for e in entries] == [
        "/api/v1/perf/kpis",
        "/api/v1/perf/kpis",
        "/api/v1/perf/weights",
    ]
    assert {e.actor_person_ref for e in entries} == {COMPLIANCE}
    assert {e.detail["person"] for e in entries} == {ALI}
    assert {e.reason for e in entries} == {"Case 2026-114"}


def test_normal_reads_are_not_logged_as_break_glass(api, session):
    grant = approved(api)
    kpis_of(api, ALI, MANAGER)
    assert reads(session, grant) == []


def test_the_cpo_sees_the_reads_and_the_requester_does_not(api):
    grant = approved(api)
    kpis_of(api, ALI, COMPLIANCE)
    for_cpo = api.get(f"{API}/break-glass/{grant}", headers=as_(CPO)).json()
    assert [(r["by"]["person_ref"], r["page"]) for r in for_cpo["reads"]] == [
        (COMPLIANCE, "KPI list")
    ]
    assert api.get(f"{API}/break-glass/{grant}", headers=as_(COMPLIANCE)).json()["reads"] is None


def test_a_refused_request_keeps_no_log(session):
    """A read under break-glass marks the session; get_session commits only
    after the request succeeded (app/db.py)."""
    from app.db import get_session

    sessions = get_session()
    s = next(sessions)
    s.info["commit_reads"] = True
    with pytest.raises(RuntimeError):
        sessions.throw(RuntimeError("route failed"))
    assert "commit_reads" in s.info  # never reached the commit


@pytest.mark.parametrize(
    ("path", "label"),
    [
        ("/api/v1/perf/kpis", "KPI list"),
        (f"/api/v1/perf/kpis/{uuid.uuid4()}", "A KPI"),
        (f"/api/v1/perf/kpis/{uuid.uuid4()}/history", "A KPI's history"),
        ("/api/v1/perf/weights", "Weights"),
        ("/api/v1/perf/tree/kpi/x", "KPI tree"),
        (None, "Their goals"),
    ],
)
def test_reads_are_named_by_page(path, label):
    assert break_glass.page_label(path) == label


# ---- who sees grants (A-22) ------------------------------------------------------------


def test_requesters_see_their_own_and_the_cpo_sees_all(api):
    mine = ask(api).json()["id"]
    theirs = ask(api, person=HRBP_JC).json()["id"]

    def listed(person):
        grants = api.get(f"{API}/break-glass", headers=as_(person)).json()["grants"]
        return [g["id"] for g in grants]

    assert listed(COMPLIANCE) == [mine]
    assert listed(HRBP_JC) == [theirs]
    assert set(listed(CPO)) == {mine, theirs}
    assert listed(CEO) == []
    assert api.get(f"{API}/break-glass/{mine}", headers=as_(HRBP_JC)).status_code == 404
    assert api.get(f"{API}/break-glass/{mine}", headers=as_(CEO)).status_code == 404


def test_waiting_requests_come_first_for_the_cpo(api):
    answered = approved(api)
    waiting = ask(api, subject=CONSUMER_TM).json()["id"]
    grants = api.get(f"{API}/break-glass", headers=as_(CPO)).json()["grants"]
    assert [g["id"] for g in grants][:2] == [waiting, answered]


def test_only_requesters_may_ask(api):
    assert api.get(f"{API}/break-glass", headers=as_(COMPLIANCE)).json()["can_request"] is True
    assert api.get(f"{API}/break-glass", headers=as_(CPO)).json()["can_request"] is False


def test_candidates_are_found_by_name_never_oneself(api):
    found = api.get(
        f"{API}/break-glass/candidates", params={"q": "ali"}, headers=as_(COMPLIANCE)
    ).json()
    refs = [c["person_ref"] for c in found]
    assert ALI in refs and "P033" in refs  # Ali Raza, Waqas Ali
    assert all(c["person_ref"] != COMPLIANCE for c in found)
    assert (
        api.get(
            f"{API}/break-glass/candidates", params={"q": "Tahir"}, headers=as_(COMPLIANCE)
        ).json()
        == []
    )
    assert (
        api.get(f"{API}/break-glass/candidates", params={"q": "ali"}, headers=as_(CEO)).json() == []
    )
    assert api.get(f"{API}/break-glass/candidates", headers=as_(COMPLIANCE)).json() == []
