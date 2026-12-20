"""Check-ins (plan R2-2B; plain BRD section 6): booking, the Teams meeting on
the stand-in, notes only or a consented recording, the summary and the
employee's answer, the jobs, and evidence on KPIs. Owner's answers R-02,
A-32, A-33 (9 Oct 2026) and A-61 to A-64 (11 Oct 2026).

People from the made-up organisation. JazzCash: P010 over P011 Fatima (line
manager of P012 Ali and P013 Zainab); P030 its HRBP; P004 its CXO. Consumer:
P021 manages P022 (the stand-in's Teams policy refuses recording for P021)."""

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import select

from app.checkins import check_in_reminders
from app.checkins.models import CheckIn, Transcript
from app.goals import reminders
from app.platform import runtime_settings
from app.platform.models import AuditEntry, Notification

CPO, JC_CXO, JC_HEAD, MANAGER, ALI, ZAINAB = "P002", "P004", "P010", "P011", "P012", "P013"
HRBP_JC, CON_MANAGER, CON_PERSON = "P030", "P021", "P022"
API = "/api/v1"
CHECK_INS = f"{API}/perf/check-ins"
YEAR = 2027


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


def ended(hours_ago: int = 2) -> dict[str, str]:
    """A slot that has already ended, so the stand-in has a transcript."""
    start = datetime.now(UTC) - timedelta(hours=hours_ago)
    return {"starts_at": start.isoformat(), "ends_at": (start + timedelta(minutes=45)).isoformat()}


def book(api, manager=MANAGER, employee=ALI, **times):
    return api.post(
        CHECK_INS, json={"employee_ref": employee, **(times or ended())}, headers=as_(manager)
    )


def step(api, person, check_in_id, move, json=None):
    return api.post(f"{CHECK_INS}/{check_in_id}/{move}", json=json, headers=as_(person))


def get(api, person, check_in_id):
    return api.get(f"{CHECK_INS}/{check_in_id}", headers=as_(person))


def notices(session, recipient, kind):
    return list(
        session.scalars(
            select(Notification).where(
                Notification.recipient_person_ref == recipient, Notification.kind == kind
            )
        )
    )


SUMMARY = {
    "went_well": "The merchant drive is ahead of plan.",
    "to_improve": "Hand-offs to the onboarding team.",
    "actions": [
        {"text": "Agree a hand-off checklist", "owner_person_ref": ALI, "due_date": "2027-03-31"}
    ],
    "disagreements": [{"person_ref": ALI, "words": "I think the target is too high."}],
    "kpi_ids": [],
}


def send(api, check_in_id, person=MANAGER, **changes):
    return api.put(
        f"{CHECK_INS}/{check_in_id}/summary", json={**SUMMARY, **changes}, headers=as_(person)
    )


@pytest.fixture
def held(api) -> str:
    """A check-in between Fatima and Ali, scheduled and held, notes only."""
    check_in = book(api).json()
    assert step(api, MANAGER, check_in["id"], "schedule").status_code == 200
    assert step(api, MANAGER, check_in["id"], "held").status_code == 200
    return check_in["id"]


@pytest.fixture
def recorded(api) -> str:
    """Scheduled, set to record, both consented, then held: it has a transcript."""
    check_in = book(api).json()["id"]
    step(api, MANAGER, check_in, "schedule")
    assert step(api, MANAGER, check_in, "mode", {"mode": "record"}).status_code == 200
    step(api, MANAGER, check_in, "consent", {"give": True})
    step(api, ALI, check_in, "consent", {"give": True})
    assert step(api, MANAGER, check_in, "held").status_code == 200
    return check_in


# ---- booking (R-02) -----------------------------------------------------------------------


def test_the_line_manager_books_and_it_starts_proposed(api):
    response = book(api)
    assert response.status_code == 201, response.json()
    body = response.json()
    assert (body["status"], body["employee"]["person_ref"], body["manager"]["person_ref"]) == (
        "proposed",
        ALI,
        MANAGER,
    )
    assert body["allowed_actions"] == ["schedule"]
    assert get(api, ALI, body["id"]).json()["allowed_actions"] == []


@pytest.mark.parametrize("who", [ALI, ZAINAB, JC_HEAD, HRBP_JC, CPO])
def test_nobody_else_books(api, who):
    response = book(api, manager=who)
    assert (response.status_code, response.json()["code"]) == (422, "not_your_report")


def test_the_end_is_after_the_start(api):
    start = datetime.now(UTC)
    response = book(
        api, starts_at=start.isoformat(), ends_at=(start - timedelta(minutes=5)).isoformat()
    )
    assert (response.status_code, response.json()["code"]) == (422, "ends_before_starts")


def test_the_manager_sees_both_peoples_busy_times(api):
    day = date(2027, 2, 3)  # a Wednesday
    found = api.get(
        f"{CHECK_INS}/busy", params={"employee": ALI, "day": day.isoformat()}, headers=as_(MANAGER)
    )
    assert found.status_code == 200
    assert [b["person"]["person_ref"] for b in found.json()] == [MANAGER, ALI]
    assert all(b["available"] for b in found.json())
    refused = api.get(
        f"{CHECK_INS}/busy", params={"employee": ALI, "day": day.isoformat()}, headers=as_(ZAINAB)
    )
    assert refused.status_code == 404


# ---- the meeting and its agenda (A-61) ----------------------------------------------------------


def test_scheduling_sends_the_invite_and_tells_the_employee(api, session):
    check_in = book(api).json()["id"]
    body = step(api, MANAGER, check_in, "schedule").json()
    assert body["status"] == "scheduled" and body["join_url"]
    assert body["allowed_actions"] == ["reschedule", "set_mode", "hold"]
    assert body["agenda"] == {"kpis_at_risk": [], "feedback_since_last": 0, "open_actions": []}
    (told,) = notices(session, ALI, "check_in_booked")
    assert told.link_path == f"/check-ins/{check_in}"
    # Only the organiser.
    other = book(api).json()["id"]
    assert step(api, ALI, other, "schedule").status_code == 403
    assert step(api, ZAINAB, other, "schedule").status_code == 404


def test_the_agenda_counts_feedback_and_carries_open_actions(api, session, held):
    send(api, held)
    # A test runs in one transaction, so its rows share one timestamp: put the
    # earlier check-in a day back, as it would be.
    session.get(CheckIn, uuid.UUID(held)).held_at = datetime.now(UTC) - timedelta(days=1)
    session.commit()
    api.post(
        f"{API}/perf/feedback",
        json={"kind": "manager", "about": ALI, "text": "Good progress since we met."},
        headers=as_(MANAGER),
    )
    later = datetime.now(UTC) + timedelta(days=30)
    following = book(
        api, starts_at=later.isoformat(), ends_at=(later + timedelta(minutes=30)).isoformat()
    ).json()["id"]
    agenda = step(api, MANAGER, following, "schedule").json()["agenda"]
    assert agenda["feedback_since_last"] == 1
    assert [a["text"] for a in agenda["open_actions"]] == ["Agree a hand-off checklist"]


def test_rescheduling_moves_it_and_keeps_it_scheduled(api, session):
    check_in = book(api).json()["id"]
    step(api, MANAGER, check_in, "schedule")
    later = datetime.now(UTC) + timedelta(days=3)
    moved = step(
        api,
        MANAGER,
        check_in,
        "reschedule",
        {"starts_at": later.isoformat(), "ends_at": (later + timedelta(minutes=30)).isoformat()},
    )
    assert moved.status_code == 200 and moved.json()["status"] == "scheduled"
    assert moved.json()["starts_at"].startswith(later.strftime("%Y-%m-%d"))
    assert len(notices(session, ALI, "check_in_moved")) == 1


# ---- notes only or record; consent (section 6; D-J) -----------------------------------------


def test_recording_runs_only_while_both_consent(api):
    check_in = book(api).json()["id"]
    step(api, MANAGER, check_in, "schedule")
    body = step(api, MANAGER, check_in, "mode", {"mode": "record"}).json()
    assert body["mode"] == "record" and body["recording"]["on"] is False
    assert "consent" in body["allowed_actions"]
    one = step(api, MANAGER, check_in, "consent", {"give": True}).json()
    assert one["recording"] == {
        "allowed": True,
        "consent": {"employee": False, "manager": True},
        "on": False,
    }
    both = step(api, ALI, check_in, "consent", {"give": True}).json()
    assert both["recording"]["on"] is True
    assert "withdraw_consent" in both["allowed_actions"]
    # Either can stop it at any point.
    stopped = step(api, ALI, check_in, "consent", {"give": False}).json()
    assert (
        stopped["recording"]["on"] is False and stopped["recording"]["consent"]["employee"] is False
    )


def test_only_the_two_people_consent(api):
    check_in = book(api).json()["id"]
    step(api, MANAGER, check_in, "schedule")
    step(api, MANAGER, check_in, "mode", {"mode": "record"})
    assert step(api, JC_HEAD, check_in, "consent", {"give": True}).status_code == 403
    assert step(api, ZAINAB, check_in, "consent", {"give": True}).status_code == 404


def test_recording_is_refused_when_the_setting_is_off(api, session):
    runtime_settings.change(
        session,
        key="checkin_recording_allowed",
        value=False,
        scope_ref=None,
        reason="Legal review (D-J)",
        changed_by=CPO,
    )
    session.commit()
    check_in = book(api).json()["id"]
    step(api, MANAGER, check_in, "schedule")
    refused = step(api, MANAGER, check_in, "mode", {"mode": "record"})
    assert (refused.status_code, refused.json()["code"]) == (409, "recording_off")
    assert step(api, MANAGER, check_in, "mode", {"mode": "notes_only"}).status_code == 200


def test_recording_is_refused_where_teams_does_not_allow_it(api):
    check_in = book(api, manager=CON_MANAGER, employee=CON_PERSON).json()["id"]
    step(api, CON_MANAGER, check_in, "schedule")
    refused = step(api, CON_MANAGER, check_in, "mode", {"mode": "record"})
    assert (refused.status_code, refused.json()["code"]) == (409, "recording_off")
    assert "Teams" in refused.json()["detail"]


# ---- held: the transcript (A-64) -----------------------------------------------------------------


def test_a_consented_recording_leaves_a_transcript_for_the_two_only(api, session, recorded):
    assert session.get(Transcript, uuid.UUID(recorded)) is not None
    for person, expected in (
        (ALI, 200),
        (MANAGER, 200),
        (JC_HEAD, 404),
        (HRBP_JC, 404),
        (CPO, 404),
    ):
        response = api.get(f"{CHECK_INS}/{recorded}/transcript", headers=as_(person))
        assert response.status_code == expected, person
    text = api.get(f"{CHECK_INS}/{recorded}/transcript", headers=as_(ALI)).json()["text"]
    assert "Fatima Zaidi:" in text and "Ali Raza:" in text
    assert "read_transcript" in get(api, ALI, recorded).json()["allowed_actions"]
    # The manager's read is logged; the employee's own is not (section 12).
    reads = session.scalars(
        select(AuditEntry).where(
            AuditEntry.subject_type == "transcript",
            AuditEntry.subject_id == recorded,
            AuditEntry.action == "read",
        )
    ).all()
    assert [r.actor_person_ref for r in reads] == [MANAGER]


def test_no_transcript_without_both_consents(api, session):
    check_in = book(api).json()["id"]
    step(api, MANAGER, check_in, "schedule")
    step(api, MANAGER, check_in, "mode", {"mode": "record"})
    step(api, MANAGER, check_in, "consent", {"give": True})  # Ali never taps
    step(api, MANAGER, check_in, "held")
    assert session.get(Transcript, uuid.UUID(check_in)) is None
    assert api.get(f"{CHECK_INS}/{check_in}/transcript", headers=as_(ALI)).status_code == 404


def test_notes_only_keeps_no_transcript(session, held):
    assert session.get(Transcript, uuid.UUID(held)) is None


# ---- the summary and the employee's answer (A-32) -----------------------------------------------


def test_the_manager_sends_the_summary_and_the_employee_is_told(api, session, held):
    response = send(api, held)
    assert response.status_code == 200, response.json()
    body = response.json()
    summary = body["summary"]
    assert (body["status"], summary["version_no"], summary["from_agent"]) == (
        "summarised",
        1,
        False,
    )
    assert summary["actions"][0]["owner"]["person_ref"] == ALI
    assert summary["disagreements"][0]["words"] == "I think the target is too high."
    assert body["confirm_by"] is not None
    (told,) = notices(session, ALI, "summary_sent")
    assert "Confirm it or add a comment by" in told.body
    for_ali = get(api, ALI, held).json()
    assert for_ali["allowed_actions"] == ["confirm", "comment"]


def test_only_the_organiser_sends_and_only_once_held(api, held):
    assert send(api, held, person=ALI).status_code == 403
    fresh = book(api).json()["id"]
    assert send(api, fresh).status_code == 409


@pytest.mark.parametrize(
    ("changes", "code"),
    [
        ({"actions": [{"text": "x", "owner_person_ref": ZAINAB}]}, "owner_not_in_check_in"),
        ({"disagreements": [{"person_ref": JC_HEAD, "words": "No."}]}, "person_not_in_check_in"),
        ({"kpi_ids": [str(uuid.uuid4())]}, "kpi_not_theirs"),
    ],
)
def test_the_summary_names_only_the_two_and_their_kpis(api, held, changes, code):
    response = send(api, held, **changes)
    assert (response.status_code, response.json()["code"]) == (422, code)


def test_a_comment_keeps_it_open_and_the_manager_sends_again(api, session, held):
    send(api, held)
    blank = step(api, ALI, held, "comment", {"reason": "  "})
    assert (blank.status_code, blank.json()["code"]) == (422, "reason_required")
    commented = step(api, ALI, held, "comment", {"reason": "The second action is not mine."})
    assert commented.status_code == 200 and commented.json()["status"] == "summarised"
    assert commented.json()["allowed_actions"] == []  # it waits for the manager
    assert len(notices(session, MANAGER, "summary_commented")) == 1
    again = send(api, held, went_well="The merchant drive is ahead of plan, with Ali's lead.")
    body = again.json()
    assert (body["summary"]["version_no"], len(body["earlier_summaries"])) == (2, 1)
    assert body["earlier_summaries"][0]["responses"][0]["kind"] == "comment"
    # Without a comment, it cannot be sent again.
    assert send(api, held).status_code == 409


def test_confirming_closes_it_and_deletes_the_transcript(api, session, recorded):
    send(api, recorded)
    assert step(api, MANAGER, recorded, "confirm", {}).status_code == 403
    confirmed = step(api, ALI, recorded, "confirm", {"comment": "Agreed."})
    assert confirmed.status_code == 200
    body = confirmed.json()
    assert (body["status"], body["has_transcript"], body["allowed_actions"]) == (
        "confirmed",
        False,
        [],
    )
    assert body["summary"]["responses"] == [
        {"kind": "confirm", "comment": "Agreed.", "at": body["summary"]["responses"][0]["at"]}
    ]
    assert session.get(Transcript, uuid.UUID(recorded)) is None
    deleted = session.scalars(
        select(AuditEntry).where(
            AuditEntry.subject_type == "transcript",
            AuditEntry.subject_id == recorded,
            AuditEntry.reason == "confirmed",
        )
    ).all()
    assert any(e.detail.get("deleted") for e in deleted)
    assert any("microsoft_copy_deleted" in e.detail for e in deleted)
    assert len(notices(session, MANAGER, "summary_confirmed")) == 1


# ---- who reads a check-in (C-01, C-08) ----------------------------------------------------------


def test_who_reads_a_check_in_and_lists_it(api, held):
    send(api, held)
    for person, expected in (
        (ALI, 200),
        (MANAGER, 200),
        (JC_HEAD, 200),  # the manager's manager (C-08)
        (HRBP_JC, 200),
        (JC_CXO, 404),  # no P2 for unit CXOs until C-01 is ruled
        (CPO, 404),
        (ZAINAB, 404),
    ):
        assert get(api, person, held).status_code == expected, person
        listed = api.get(CHECK_INS, params={"person": ALI}, headers=as_(person)).json()["check_ins"]
        assert (held in [c["id"] for c in listed]) == (expected == 200), person


def test_a_plan_years_check_ins(api, held):
    year = datetime.now(UTC).year
    mine = api.get(CHECK_INS, params={"person": ALI, "plan_year": year}, headers=as_(ALI)).json()
    assert [c["id"] for c in mine["check_ins"]] == [held]
    other = api.get(
        CHECK_INS, params={"person": ALI, "plan_year": year + 3}, headers=as_(ALI)
    ).json()
    assert other["check_ins"] == []


# ---- evidence on KPIs (F29) and the team list ---------------------------------------------------


@pytest.fixture
def ali_kpi(api) -> str:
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
    return created.json()["id"]


def test_a_confirmed_summary_is_evidence_on_its_kpis(api, held, ali_kpi):
    body = send(api, held, kpi_ids=[ali_kpi]).json()
    assert body["summary"]["kpis"] == [{"id": ali_kpi, "name": "Sign up 400 merchants"}]
    kpi = api.get(f"{API}/perf/kpis/{ali_kpi}", headers=as_(ALI)).json()
    assert kpi["check_ins"] == []  # not until it is confirmed
    step(api, ALI, held, "confirm", {})
    kpi = api.get(f"{API}/perf/kpis/{ali_kpi}", headers=as_(ALI)).json()
    assert [e["check_in_id"] for e in kpi["check_ins"]] == [held]
    assert kpi["check_ins"][0]["went_well"] == SUMMARY["went_well"]
    # The unit CXO sees the KPI but not the check-in summary (C-01).
    assert api.get(f"{API}/perf/kpis/{ali_kpi}", headers=as_(JC_CXO)).json()["check_ins"] == []


def test_the_team_list_shows_the_last_check_in(api, held):
    rows = api.get(f"{API}/perf/team", headers=as_(MANAGER)).json()["people"]
    by_person = {r["person"]["person_ref"]: r for r in rows}
    assert by_person[ALI]["last_check_in"] is not None and by_person[ALI]["can_book_check_in"]
    assert by_person[ZAINAB]["last_check_in"] is None
    # The unit CXO sees Ali's goals but not his check-ins, and does not book them.
    for_cxo = {
        r["person"]["person_ref"]: r
        for r in api.get(f"{API}/perf/team", headers=as_(JC_CXO)).json()["people"]
    }
    assert for_cxo[ALI]["last_check_in"] is None and for_cxo[ALI]["can_book_check_in"] is False


# ---- the jobs (A-62 to A-64) -------------------------------------------------------------------


def test_after_five_working_days_both_are_told_once(api, session, held):
    send(api, held)
    check_in = session.get(CheckIn, uuid.UUID(held))
    cal = reminders.calendar(session)
    sent_at = datetime.now(UTC)
    assert check_in_reminders.remind_unconfirmed(session, cal.after(sent_at, 4), cal) == 0
    due = cal.after(sent_at, 5) + timedelta(minutes=5)
    assert check_in_reminders.remind_unconfirmed(session, due, cal) == 2
    assert check_in_reminders.remind_unconfirmed(session, due + timedelta(days=4), cal) == 0
    assert len(notices(session, ALI, "summary_reminder")) == 1
    (overdue,) = notices(session, MANAGER, "summary_overdue")
    assert overdue.title == "Ali Raza has not answered the check-in summary"
    # It stays open and can still be confirmed (A-62).
    assert check_in.status == "summarised"
    assert step(api, ALI, held, "confirm", {}).status_code == 200


def test_no_reminder_while_a_comment_waits_for_the_manager(api, session, held):
    send(api, held)
    step(api, ALI, held, "comment", {"reason": "Not quite."})
    cal = reminders.calendar(session)
    later = cal.after(datetime.now(UTC), 8)
    assert check_in_reminders.remind_unconfirmed(session, later, cal) == 0


def test_the_day_80_nudge_names_who_has_had_no_check_in(api, session, held):
    today = datetime.now(UTC).date()
    number, start, end = check_in_reminders.quarter_of(today)
    day_80 = start + timedelta(days=79)
    assert check_in_reminders.nudge_quarter(session, day_80 - timedelta(days=1)) == 0
    sent = check_in_reminders.nudge_quarter(session, day_80)
    assert sent > 0
    (nudge,) = notices(session, MANAGER, "check_in_nudge")
    if start <= today < end and today <= day_80:
        # Ali's check-in was held this quarter: only Zainab is named.
        assert "Ali Raza" not in nudge.body
    assert nudge.subject_id == f"{day_80.year}-Q{number}"
    assert check_in_reminders.nudge_quarter(session, day_80 + timedelta(days=1)) == 0  # once


def test_quarters():
    assert check_in_reminders.quarter_of(date(2027, 2, 14)) == (
        1,
        date(2027, 1, 1),
        date(2027, 4, 1),
    )
    assert check_in_reminders.quarter_of(date(2027, 12, 31)) == (
        4,
        date(2027, 10, 1),
        date(2028, 1, 1),
    )


def test_a_transcript_is_deleted_after_thirty_days_at_most(session, recorded):
    now = datetime.now(UTC)
    assert check_in_reminders.expire_transcripts(session, now + timedelta(days=29)) == 0
    assert check_in_reminders.expire_transcripts(session, now + timedelta(days=30, minutes=1)) == 1
    assert session.get(Transcript, uuid.UUID(recorded)) is None
    logged = session.scalars(
        select(AuditEntry).where(
            AuditEntry.subject_type == "transcript",
            AuditEntry.subject_id == recorded,
            AuditEntry.reason == "expired",
        )
    ).all()
    assert logged and all("text" not in e.detail for e in logged)
    assert check_in_reminders.expire_transcripts(session, now + timedelta(days=40)) == 0


def test_a_summary_never_confirmed_is_marked_at_year_end(session, api, held):
    from app.checkins import check_ins

    send(api, held)
    check_in = session.get(CheckIn, uuid.UUID(held))
    year = check_in.starts_at.year
    assert not check_ins.unconfirmed_at_year_end(check_in, date(year, 12, 31))
    assert check_ins.unconfirmed_at_year_end(check_in, date(year + 1, 1, 1))
