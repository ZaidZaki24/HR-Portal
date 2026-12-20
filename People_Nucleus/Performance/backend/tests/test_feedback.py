"""Feedback (plan R2-2A; plain BRD section 6): the four kinds, asking named
people on a KPI with reminders, the upward pulse, and the monthly
self-reflection prompt. Owner's answers A-31, A-34, A-36 (9 Oct 2026) and
A-46 to A-50, A-58 to A-60 (11 Oct 2026).

People from the made-up organisation. JazzCash: P004 CXO; P010 over P011
Fatima (line manager of P012 Ali and P013 Zainab) and P014; P030 its HRBP.
Consumer: P022. P002 the CPO, line manager of P030, P031 and P032."""

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import select

from app.checkins import feedback, feedback_reminders
from app.checkins.models import FeedbackItem
from app.goals import reminders
from app.platform import runtime_settings
from app.platform.models import AuditEntry, Notification
from app.platform.working_days import PAKISTAN

CPO, JC_CXO = "P002", "P004"
JC_HEAD, MANAGER, ALI, ZAINAB, HAMZA = "P010", "P011", "P012", "P013", "P014"
HRBP_JC, HRBP_CON, REWARDS, CON_PERSON = "P030", "P031", "P032", "P022"
YEAR = 2027
API = "/api/v1"
FEEDBACK = f"{API}/perf/feedback"
REQUESTS = f"{API}/perf/feedback-requests"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


def give(api, giver, kind, about, text="Clear plan and good follow-through.", **extra):
    return api.post(
        FEEDBACK, json={"kind": kind, "about": about, "text": text, **extra}, headers=as_(giver)
    )


def items(api, viewer, **query):
    response = api.get(FEEDBACK, params=query, headers=as_(viewer))
    assert response.status_code == 200, response.json()
    return response.json()["items"]


def notices(session, recipient, kind):
    return list(
        session.scalars(
            select(Notification)
            .where(Notification.recipient_person_ref == recipient, Notification.kind == kind)
            .order_by(Notification.id)
        )
    )


@pytest.fixture
def ali_kpi(api) -> str:
    """A KPI of Ali's, under a published JazzCash scorecard."""
    card = api.post(
        f"{API}/scorecards",
        json={
            "plan_year": YEAR,
            "type": "SBU",
            "owner_unit_ref": "SBU-JAZZCASH",
            "name": "JazzCash 2027",
        },
        headers=as_(JC_CXO),
    ).json()
    api.post(
        f"{API}/scorecards/{card['id']}/lines",
        json={"kpi_name": "Merchant growth", "weight_percent": "100"},
        headers=as_(JC_CXO),
    )
    card = api.post(f"{API}/scorecards/{card['id']}/publish", headers=as_(JC_CXO)).json()
    created = api.post(
        f"{API}/perf/kpis",
        json={
            "plan_year": YEAR,
            "content": {
                "kpi_type": "quant_up",
                "name": "Sign up 400 merchants",
                "target": "400",
                "weight_percent": "20",
                "parent": {"type": "scorecard_line", "id": card["lines"][0]["id"]},
            },
            "submit": True,
        },
        headers=as_(ALI),
    )
    assert created.status_code == 201, created.json()
    return created.json()["id"]


def set_round(session, half, opens, closes):
    runtime_settings.change(
        session,
        key=f"upward_pulse_h{half}",
        value={"opens": opens.isoformat(), "closes": closes.isoformat()},
        scope_ref=None,
        reason="Test round",
        changed_by=CPO,
    )
    session.commit()  # as the settings API does


@pytest.fixture
def open_round(session):
    today = feedback.today_pk()
    half = 1 if today.month <= 6 else 2
    set_round(session, half, today - timedelta(days=3), today + timedelta(days=10))
    return f"{today.year}-H{half}"


# ---- giving (F21) ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("giver", "kind", "about"),
    [(ALI, "self_reflection", ALI), (MANAGER, "manager", ALI), (ZAINAB, "peer", ALI)],
)
def test_each_kind_is_given_by_its_giver(api, session, giver, kind, about):
    response = give(api, giver, kind, about)
    assert response.status_code == 201, response.json()
    body = response.json()
    assert (body["kind"], body["about"]["person_ref"], body["given_by_me"]) == (kind, about, True)
    item = session.get(FeedbackItem, uuid.UUID(body["id"]))
    assert item.giver_person_ref == giver
    # Audited, without the text (A-31; the log is read more widely).
    entry = session.scalars(select(AuditEntry).where(AuditEntry.subject_id == body["id"])).one()
    assert "text" not in entry.detail and entry.detail["kind"] == kind


@pytest.mark.parametrize(
    ("giver", "kind", "about"),
    [
        (ZAINAB, "self_reflection", ALI),  # only about oneself
        (ZAINAB, "manager", ALI),  # only the line manager
        (JC_HEAD, "manager", ALI),  # not the manager's manager either
        (ALI, "peer", ALI),  # not about oneself
        (ALI, "upward", MANAGER),  # no round is open
        (ZAINAB, "upward", ALI),  # Ali is not her manager
    ],
)
def test_the_wrong_giver_is_refused(api, giver, kind, about):
    response = give(api, giver, kind, about)
    assert response.status_code == 422
    assert response.json()["code"] in ("not_yours_to_give", "no_open_round")


def test_feedback_is_never_edited(api):
    given = give(api, MANAGER, "manager", ALI).json()
    for method in ("put", "patch", "delete"):
        response = getattr(api, method)(f"{FEEDBACK}/{given['id']}", headers=as_(MANAGER))
        assert response.status_code in (404, 405)


def test_the_text_is_required(api):
    response = give(api, MANAGER, "manager", ALI, text="   ")
    assert response.status_code == 422
    assert [e["field"] for e in response.json()["errors"]] == ["text"]


def test_someone_outside_the_organisation_cannot_be_given_feedback(api):
    response = give(api, ALI, "peer", "NOBODY")
    assert (response.status_code, response.json()["code"]) == (422, "not_yours_to_give")


# ---- a peer's name (A-48) --------------------------------------------------------------------


def test_a_peers_name_is_shown_unless_unticked(api):
    shown = give(api, ZAINAB, "peer", ALI).json()
    assert shown["show_name"] is True
    hidden = give(api, HAMZA, "peer", ALI, show_name=False).json()
    for_ali = {i["id"]: i for i in items(api, ALI)}
    assert for_ali[shown["id"]]["giver"]["person_ref"] == ZAINAB
    assert for_ali[hidden["id"]]["giver"] is None
    # The manager always sees who gave it; so does the giver.
    assert {i["id"]: i for i in items(api, MANAGER)}[hidden["id"]]["giver"]["person_ref"] == HAMZA
    assert {i["id"]: i for i in items(api, HAMZA)}[hidden["id"]]["giver"]["person_ref"] == HAMZA


def test_only_a_peer_chooses_about_their_name(api):
    response = give(api, MANAGER, "manager", ALI, show_name=True)
    assert (response.status_code, response.json()["code"]) == (422, "show_name_peer_only")
    assert give(api, MANAGER, "manager", ALI, show_name=False).status_code == 201


# ---- KPI tags (A-60) -------------------------------------------------------------------------


def test_a_kpi_tag_is_optional_and_must_be_the_persons(api, ali_kpi):
    tagged = give(api, MANAGER, "manager", ALI, kpi_id=ali_kpi).json()
    assert tagged["kpi"] == {"id": ali_kpi, "name": "Sign up 400 merchants"}
    assert [i["id"] for i in items(api, ALI, kpi_id=ali_kpi)] == [tagged["id"]]
    wrong = give(api, MANAGER, "manager", ZAINAB, kpi_id=ali_kpi)
    assert (wrong.status_code, wrong.json()["code"]) == (422, "kpi_not_theirs")


def test_a_peer_who_cannot_see_the_kpi_cannot_tag_it(api, ali_kpi):
    # Zainab may not read Ali's goals; she may tag only from a request (A-60).
    response = give(api, ZAINAB, "peer", ALI, kpi_id=ali_kpi)
    assert (response.status_code, response.json()["code"]) == (422, "kpi_not_theirs")


# ---- notices (A-50) --------------------------------------------------------------------------


def test_the_person_is_told_of_manager_and_peer_feedback_only(api, session):
    give(api, MANAGER, "manager", ALI)
    give(api, ZAINAB, "peer", ALI, show_name=False)
    give(api, ALI, "self_reflection", ALI)
    told = {n.title: n.body for n in notices(session, ALI, "feedback_received")}
    assert set(told) == {"New manager feedback", "New peer feedback"}
    assert told["New manager feedback"].startswith("Fatima Zaidi gave you feedback")
    # A hidden name stays hidden in the notice too.
    assert told["New peer feedback"].startswith("A colleague gave you feedback")
    assert notices(session, MANAGER, "feedback_received") == []


# ---- reading (C-01, C-02, C-08 as built) -----------------------------------------------------


def test_the_giver_always_sees_what_they_gave(api):
    given = give(api, ZAINAB, "peer", ALI).json()
    assert [i["id"] for i in items(api, ZAINAB, about=ALI)] == [given["id"]]


def test_filters_by_kind(api):
    give(api, MANAGER, "manager", ALI)
    give(api, ALI, "self_reflection", ALI)
    assert {i["kind"] for i in items(api, MANAGER, about=ALI, kind="manager")} == {"manager"}


# ---- asking on a KPI (F23; A-34, A-36) -------------------------------------------------------


def ask(api, requester, kpi_id, people, message="How is the merchant drive going?"):
    return api.post(
        REQUESTS,
        json={"kpi_id": kpi_id, "person_refs": people, "message": message},
        headers=as_(requester),
    )


@pytest.mark.parametrize("requester", [ALI, MANAGER])
def test_the_owner_or_their_manager_asks_named_people(api, session, ali_kpi, requester):
    response = ask(api, requester, ali_kpi, [ZAINAB, CON_PERSON])
    assert response.status_code == 201, response.json()
    body = response.json()
    assert [a["person"]["person_ref"] for a in body["asked"]] == [ZAINAB, CON_PERSON]
    assert not any(a["answered"] for a in body["asked"])
    (told,) = notices(session, ZAINAB, "feedback_requested")
    assert "Sign up 400 merchants" in told.body
    assert told.link_path == f"/feedback/new?about={ALI}&request={body['id']}"


def test_nobody_else_may_ask(api, ali_kpi):
    # Usman sees Ali's goals (skip-level) but may not ask (A-34).
    assert ask(api, JC_HEAD, ali_kpi, [ZAINAB]).status_code == 403
    # Someone who cannot see the KPI is told nothing about it.
    response = ask(api, ZAINAB, ali_kpi, [HAMZA])
    assert (response.status_code, response.json()["code"]) == (422, "kpi_not_found")


@pytest.mark.parametrize(
    ("people", "code"),
    [([ALI], "asked_oneself"), ([MANAGER], "asked_oneself"), (["NOBODY"], "not_in_organisation")],
)
def test_who_may_be_asked(api, ali_kpi, people, code):
    response = ask(api, MANAGER, ali_kpi, people)
    assert (response.status_code, response.json()["code"]) == (422, code)


def test_answering_a_request_tags_the_kpi_and_marks_the_ask(api, ali_kpi):
    request = ask(api, ALI, ali_kpi, [ZAINAB]).json()
    answered = give(api, ZAINAB, "peer", ALI, request_id=request["id"]).json()
    assert answered["kpi"]["id"] == ali_kpi and answered["request_id"] == request["id"]
    again = give(api, ZAINAB, "peer", ALI, request_id=request["id"])
    assert (again.status_code, again.json()["code"]) == (409, "already_answered")
    mine = api.get(REQUESTS, headers=as_(ALI)).json()
    assert [(a["person"]["person_ref"], a["answered"]) for a in mine["made"][0]["asked"]] == [
        (ZAINAB, True)
    ]
    hers = api.get(REQUESTS, headers=as_(ZAINAB)).json()["asked_of_me"]
    assert (hers[0]["request_id"], hers[0]["answered"]) == (request["id"], True)


def test_only_people_asked_may_answer(api, ali_kpi):
    request = ask(api, ALI, ali_kpi, [ZAINAB]).json()
    response = give(api, HAMZA, "peer", ALI, request_id=request["id"])
    assert (response.status_code, response.json()["code"]) == (422, "not_asked")


def test_a_person_asked_sees_only_their_own_ask(api, ali_kpi):
    request = ask(api, ALI, ali_kpi, [ZAINAB, HAMZA]).json()
    as_asked = api.get(f"{REQUESTS}/{request['id']}", headers=as_(ZAINAB)).json()
    assert [a["person"]["person_ref"] for a in as_asked["asked"]] == [ZAINAB]
    assert as_asked["allowed_actions"] == ["answer"]
    whole = api.get(f"{REQUESTS}/{request['id']}", headers=as_(MANAGER)).json()
    assert len(whole["asked"]) == 2 and whole["allowed_actions"] == []
    assert api.get(f"{REQUESTS}/{request['id']}", headers=as_(CON_PERSON)).status_code == 404


def test_the_manager_sees_requests_about_their_team(api, ali_kpi):
    request = ask(api, ALI, ali_kpi, [ZAINAB]).json()
    team = api.get(REQUESTS, headers=as_(MANAGER)).json()["about_my_team"]
    assert [r["id"] for r in team] == [request["id"]]


def test_reminders_after_5_and_10_working_days_once_each(api, session, ali_kpi):
    request = ask(api, ALI, ali_kpi, [ZAINAB, HAMZA]).json()
    give(api, HAMZA, "peer", ALI, request_id=request["id"])  # Hamza answered: no reminders
    created = session.get(feedback.FeedbackRequest, uuid.UUID(request["id"])).created_at
    cal = reminders.calendar(session)
    before = cal.after(created, 5) - timedelta(minutes=1)
    assert feedback_reminders.remind_requests(session, before, cal) == 0
    fifth = cal.after(created, 5)
    assert feedback_reminders.remind_requests(session, fifth, cal) == 1
    assert feedback_reminders.remind_requests(session, fifth, cal) == 0  # once
    tenth = cal.after(created, 10)
    assert feedback_reminders.remind_requests(session, tenth, cal) == 1
    assert feedback_reminders.remind_requests(session, tenth + timedelta(days=3), cal) == 0
    sent = notices(session, ZAINAB, "feedback_request_reminder")
    assert len(sent) == 2 and sent[0].title == "Ali Raza is still waiting for your feedback"
    assert notices(session, HAMZA, "feedback_request_reminder") == []


def test_a_late_run_sends_only_the_second_reminder(api, session, ali_kpi):
    request = ask(api, ALI, ali_kpi, [ZAINAB]).json()
    created = session.get(feedback.FeedbackRequest, uuid.UUID(request["id"])).created_at
    cal = reminders.calendar(session)
    late = cal.after(created, 12)
    assert feedback_reminders.remind_requests(session, late, cal) == 1
    assert feedback_reminders.remind_requests(session, late, cal) == 0


# ---- the upward pulse (F24; A-46, A-47) ------------------------------------------------------


def test_upward_needs_an_open_round(api, session):
    today = feedback.today_pk()
    half = 1 if today.month <= 6 else 2
    set_round(session, half, today + timedelta(days=1), today + timedelta(days=10))
    response = give(api, HRBP_JC, "upward", CPO)
    assert (response.status_code, response.json()["code"]) == (422, "no_open_round")


def test_a_round_must_open_in_its_half(session):
    from app.platform.problems import ProblemError

    with pytest.raises(ProblemError) as caught:
        runtime_settings.change(
            session,
            key="upward_pulse_h1",
            value={"opens": "2027-08-01", "closes": "2027-08-31"},
            scope_ref=None,
            reason="Wrong half",
            changed_by=CPO,
        )
    assert caught.value.code == "round_opens_in_other_half"


def test_upward_answers_are_combined_only_at_three(api, session, open_round):
    texts = [
        "Listens well in team meetings.",
        "Shares context early with everyone.",
        "Could delegate more of the reviews.",
    ]
    first = give(api, HRBP_JC, "upward", CPO, text=texts[0]).json()
    assert first["upward_round"] == open_round
    # A single answer: its giver only (C-02).
    assert [i["id"] for i in items(api, HRBP_JC)] == [first["id"]]
    assert all(i["kind"] != "upward" for i in items(api, CPO))
    give(api, HRBP_CON, "upward", CPO, text=texts[1])
    view = api.get(f"{FEEDBACK}/upward/{CPO}", headers=as_(CPO)).json()
    assert (view["round"], view["answers"], view["texts"]) == (open_round, 2, None)
    assert notices(session, CPO, "upward_round_ready") == []

    give(api, REWARDS, "upward", CPO, text=texts[2])
    view = api.get(f"{FEEDBACK}/upward/{CPO}", headers=as_(CPO)).json()
    assert view["answers"] == 3 and sorted(view["texts"]) == sorted(texts)
    assert "giver" not in str(view) and view["min_answers"] == 3
    # The order is stable from one look to the next.
    assert api.get(f"{FEEDBACK}/upward/{CPO}", headers=as_(CPO)).json()["texts"] == view["texts"]
    assert len(notices(session, CPO, "upward_round_ready")) == 1


def test_only_the_manager_sees_their_combined_view(api, open_round):
    for person in (CPO, HRBP_JC, "P001", REWARDS):
        expected = 200 if person == CPO else 404
        response = api.get(f"{FEEDBACK}/upward/{CPO}", headers=as_(person))
        assert response.status_code == expected, person


def test_one_upward_answer_per_round(api, open_round):
    assert give(api, HRBP_JC, "upward", CPO).status_code == 201
    again = give(api, HRBP_JC, "upward", CPO)
    assert (again.status_code, again.json()["code"]) == (409, "already_answered")


def test_upward_invites_go_once_per_round(session, open_round):
    today = feedback.today_pk()
    sent = feedback_reminders.invite_upward(session, today)
    assert sent > 0
    assert feedback_reminders.invite_upward(session, today) == 0
    (invite,) = notices(session, ALI, "upward_round_open")
    assert "Fatima Zaidi" in invite.body and invite.subject_id == open_round
    # Nobody without a manager is invited.
    assert notices(session, "P001", "upward_round_open") == []


def test_no_invites_without_an_open_round(session):
    assert feedback_reminders.invite_upward(session, feedback.today_pk()) == 0


# ---- the self-reflection prompt (F25; A-49) --------------------------------------------------


def test_the_monthly_prompt_skips_those_who_wrote_one(api, session):
    give(api, ALI, "self_reflection", ALI)
    today = feedback.today_pk()
    cal = reminders.calendar(session)
    first = cal.nth_working_day(today.year, today.month, 1)
    sent = feedback_reminders.prompt_self_reflection(session, max(today, first), cal)
    assert sent > 0
    assert notices(session, ALI, "self_reflection_prompt") == []
    (prompt,) = notices(session, ZAINAB, "self_reflection_prompt")
    assert prompt.link_path == f"/feedback/new?about={ZAINAB}&kind=self_reflection"
    assert feedback_reminders.prompt_self_reflection(session, max(today, first), cal) == 0


def test_the_prompt_day_is_the_cpos_setting(session):
    runtime_settings.change(
        session,
        key="self_reflection_prompt_working_day",
        value=10,
        scope_ref=None,
        reason="Later in the month",
        changed_by=CPO,
    )
    cal = reminders.calendar(session)
    day = cal.nth_working_day(2026, 10, 10)
    before = day - timedelta(days=1)
    assert feedback_reminders.prompt_self_reflection(session, before, cal) == 0
    assert feedback_reminders.prompt_self_reflection(session, day, cal) > 0


def test_the_daily_job_runs_the_feedback_reminders(session, open_round):
    now = datetime.now(UTC)
    sent = reminders.run(session, now)
    if reminders.calendar(session).working(now.astimezone(PAKISTAN).date()):
        assert sent.upward_invites > 0
    else:
        assert sent.total == 0


# ---- the give form's options -----------------------------------------------------------------


def test_options_offer_only_what_the_caller_may_give(api, ali_kpi, open_round):
    for_manager = api.get(f"{FEEDBACK}/options", params={"about": ALI}, headers=as_(MANAGER)).json()
    assert for_manager["kinds"] == ["manager", "peer"]
    assert [k["id"] for k in for_manager["kpis"]] == [ali_kpi]
    for_ali = api.get(f"{FEEDBACK}/options", params={"about": MANAGER}, headers=as_(ALI)).json()
    assert for_ali["kinds"] == ["peer", "upward"]
    assert for_ali["open_round"]["id"] == open_round
    for_zainab = api.get(f"{FEEDBACK}/options", params={"about": ALI}, headers=as_(ZAINAB)).json()
    assert (for_zainab["kinds"], for_zainab["kpis"]) == (["peer"], [])
    mine = api.get(f"{FEEDBACK}/options", params={"about": ALI}, headers=as_(ALI)).json()
    assert mine["kinds"] == ["self_reflection"]
    assert (
        api.get(f"{FEEDBACK}/options", params={"about": "NOBODY"}, headers=as_(ALI)).status_code
        == 404
    )


def test_options_list_open_asks(api, ali_kpi):
    request = ask(api, ALI, ali_kpi, [ZAINAB]).json()
    options = api.get(f"{FEEDBACK}/options", params={"about": ALI}, headers=as_(ZAINAB)).json()
    assert [(a["request_id"], a["kpi"]["name"]) for a in options["asks"]] == [
        (request["id"], "Sign up 400 merchants")
    ]


def test_people_search_finds_colleagues_but_not_oneself(api):
    found = api.get(f"{FEEDBACK}/people", params={"q": "a"}, headers=as_(ALI)).json()
    refs = [p["person_ref"] for p in found]
    assert ALI not in refs and len(refs) <= 20 and refs
    assert set(found[0]) == {"person_ref", "display_name", "unit_name"}
    assert api.get(f"{FEEDBACK}/people", params={"q": " "}, headers=as_(ALI)).json() == []


# ---- the team list's count (A-58) ------------------------------------------------------------


def test_the_team_count_is_only_what_the_viewer_may_read(api, session):
    give(api, MANAGER, "manager", ALI)
    give(api, ZAINAB, "peer", ALI)
    give(api, ALI, "self_reflection", ALI)
    year = datetime.now(PAKISTAN).year

    def count(viewer):
        rows = api.get(f"{API}/perf/team", params={"plan_year": year}, headers=as_(viewer)).json()
        return {r["person"]["person_ref"]: r["feedback_count"] for r in rows["people"]}[ALI]

    assert count(MANAGER) == 3  # manager, peer and self-reflection
    assert count(JC_HEAD) == 1  # manager feedback only (C-08)
    assert count(JC_CXO) == 0  # no P2 for unit CXOs until C-01 is ruled
    # Another year: nothing.
    rows = api.get(f"{API}/perf/team", params={"plan_year": year - 1}, headers=as_(MANAGER)).json()
    assert {r["person"]["person_ref"]: r["feedback_count"] for r in rows["people"]}[ALI] == 0


def test_a_round_has_its_own_id_from_its_open_date(session):
    set_round(session, 2, date(2026, 9, 1), date(2026, 12, 15))
    assert feedback.open_round(session, date(2026, 10, 1)).id == "2026-H2"
    assert feedback.open_round(session, date(2026, 12, 16)) is None


def test_my_performance_shows_one_plan_years_feedback(api):
    # My performance shows one plan year: feedback given in that year only.
    given = give(api, MANAGER, "manager", ALI).json()
    this_year = datetime.now(PAKISTAN).year
    assert [i["id"] for i in items(api, ALI, about=ALI, plan_year=this_year)] == [given["id"]]
    assert items(api, ALI, about=ALI, plan_year=this_year + 4) == []
