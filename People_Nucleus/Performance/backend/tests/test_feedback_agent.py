"""The Feedback Agent on the stand-in (plan R2-2C; plain BRD sections 6 and
11): slots, the agenda's wording, the summary draft from a consented
transcript, and the tone check. Owner's answers A-65 to A-68 and A-72 to A-75
(11 Oct 2026).

People from the made-up organisation. JazzCash: P011 Fatima is the line
manager of P012 Ali and P013 Zainab; P010 is her manager; P030 its HRBP."""

import dataclasses
import json
import uuid
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path

import pytest
from sqlalchemy import select

from app.agents import feedback_task, gateway, registry, stand_in_feedback
from app.agents.feedback_task import (
    AGENDA,
    SLOTS,
    SUMMARY,
    TONE,
    AgendaAction,
    AgendaKpi,
    AgendaRequest,
    Block,
    SlotsRequest,
    Spoken,
    SummaryRequest,
    ToneRequest,
)
from app.agents.models import AgentCall, AgentSuggestion
from app.agents.stand_in import StandInProvider
from app.checkins.models import FeedbackItem
from app.config import get_settings
from app.platform import runtime_settings
from app.platform.models import AuditEntry
from app.platform.working_days import PAKISTAN

CPO, JC_HEAD, MANAGER, ALI, ZAINAB, HRBP_JC = "P002", "P010", "P011", "P012", "P013", "P030"
API = "/api/v1"
CHECK_INS = f"{API}/perf/check-ins"
FEEDBACK = f"{API}/perf/feedback"
SCRIPTS = json.loads(
    (Path(feedback_task.__file__).parents[1] / "platform/stand_in/m365_stand_in.json").read_text(
        encoding="utf-8"
    )
)["scripts"]


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())}


def switch(session, key, on, scope_ref=None):
    runtime_settings.change(
        session, key=key, value=on, scope_ref=scope_ref, reason="Test", changed_by=CPO
    )
    session.commit()


def calls(session, task):
    return list(session.scalars(select(AgentCall).where(AgentCall.task == task)))


def suggestions(session, kind):
    return list(session.scalars(select(AgentSuggestion).where(AgentSuggestion.output_kind == kind)))


class Fixed:
    """A provider that answers with what it is given."""

    name, model = "fixed", None

    def __init__(self, body):
        self.body = body

    def answer(self, task, request):
        return self.body


# ---- nothing leaves the system (A-65) -------------------------------------------------------


def test_every_feedback_task_is_answered_inside_the_backend(monkeypatch):
    monkeypatch.setenv("PERF_AI_PROVIDER", "openai_compatible")
    get_settings.cache_clear()
    try:
        for task in (SLOTS, AGENDA, SUMMARY, TONE):
            assert task.local_only
            assert isinstance(gateway.get_provider(task), StandInProvider)
        # The Goal Agent keeps the configured provider.
        assert not isinstance(gateway.get_provider(), StandInProvider)
    finally:
        monkeypatch.delenv("PERF_AI_PROVIDER")
        get_settings.cache_clear()


def test_a_request_names_nobody():
    # People are "employee" and "manager": no name and no person reference goes out.
    for task in (SLOTS, AGENDA, SUMMARY, TONE):
        names = {f.name for f in dataclasses.fields(task.request_type)}
        assert not {n for n in names if "person" in n or "name" in n}
        assert not gateway.protected_fields(task.request_type)
    assert registry.spec("feedback").live


# ---- a slot (A-73) --------------------------------------------------------------------------


def at(day, hour, minute=0):
    return datetime.combine(day, time(hour, minute), PAKISTAN)


MONDAY = date(2027, 2, 1)


def slots_request(**changes):
    values = {
        "busy": (Block(at(MONDAY, 9), at(MONDAY, 10)),),
        "days": (MONDAY, MONDAY + timedelta(days=1)),
        "opens": time(9),
        "closes": time(17, 30),
        "utc_offset_minutes": 300,
        "minutes": 30,
        "count": 3,
        "not_before": at(MONDAY, 0),
    }
    return SlotsRequest(**{**values, **changes})


def test_the_stand_in_offers_the_earliest_free_time_each_day():
    answer = gateway.ask(SLOTS, slots_request(), StandInProvider())
    assert [(s.start, s.end) for s in answer.result.slots] == [
        (at(MONDAY, 10), at(MONDAY, 10, 30)),
        (at(MONDAY + timedelta(days=1), 9), at(MONDAY + timedelta(days=1), 9, 30)),
    ]
    assert answer.confidence.level == "high" and answer.sources


def test_a_slot_that_is_not_free_is_never_offered():
    def slot(day, hour, minute=0, minutes=30):
        start = at(day, hour, minute)
        return {"start": start.isoformat(), "end": (start + timedelta(minutes=minutes)).isoformat()}

    body = {
        "slots": [
            slot(MONDAY, 9, 30),  # one of the two is busy
            slot(MONDAY, 17, 15),  # runs past working hours
            slot(MONDAY + timedelta(days=5), 10),  # not a day in the window
            slot(MONDAY, 11, 0, minutes=60),  # not the length asked for
            {"start": "soon", "end": "later"},
            slot(MONDAY, 14),
        ]
    }
    answer = gateway.ask(SLOTS, slots_request(), Fixed(body))
    assert [s.start for s in answer.result.slots] == [at(MONDAY, 14)]
    assert len(answer.dropped) == 5
    assert answer.confidence.level == "medium"


def test_the_manager_is_offered_slots_and_nobody_else_is(api, session):
    body = {"employee_ref": ALI, "from_day": "2027-02-01"}
    found = api.post(f"{CHECK_INS}/slots", json=body, headers=as_(MANAGER))
    assert found.status_code == 200, found.json()
    out = found.json()
    assert out["available"] is True and out["provider"] == "stand-in"
    assert 1 <= len(out["slots"]) <= 3
    days = [
        datetime.fromisoformat(s["starts_at"]).astimezone(PAKISTAN).date() for s in out["slots"]
    ]
    assert len(set(days)) == len(days)  # at most one a day
    for s in out["slots"]:
        start, end = datetime.fromisoformat(s["starts_at"]), datetime.fromisoformat(s["ends_at"])
        assert end - start == timedelta(minutes=30)
    # Both calendars really are free then.
    for s in out["slots"]:
        day = datetime.fromisoformat(s["starts_at"]).astimezone(PAKISTAN).date()
        busy = api.get(
            f"{CHECK_INS}/busy",
            params={"employee": ALI, "day": day.isoformat()},
            headers=as_(MANAGER),
        ).json()
        for person in busy:
            for block in person["blocks"]:
                starts, ends = (datetime.fromisoformat(s[k]) for k in ("starts_at", "ends_at"))
                busy_from, busy_to = (datetime.fromisoformat(block[k]) for k in ("start", "end"))
                assert not (starts < busy_to and busy_from < ends)
    # Kept, logged, and not for the acceptance report (A-67).
    (kept,) = suggestions(session, "slot_suggestion")
    assert (kept.acting_person_ref, kept.input_ref_type, kept.input_ref_id) == (
        MANAGER,
        "person",
        ALI,
    )
    assert not registry.spec("feedback").output("slot_suggestion").counted
    for who in (ALI, JC_HEAD, HRBP_JC, CPO):
        assert api.post(f"{CHECK_INS}/slots", json=body, headers=as_(who)).status_code == 404


def test_the_slot_settings_are_used(api, session):
    switch(session, "checkin_slot_minutes", 45)
    switch(session, "checkin_slot_suggestions", 1)
    out = api.post(
        f"{CHECK_INS}/slots",
        json={"employee_ref": ALI, "from_day": "2027-02-01"},
        headers=as_(MANAGER),
    ).json()
    (slot,) = out["slots"]
    length = datetime.fromisoformat(slot["ends_at"]) - datetime.fromisoformat(slot["starts_at"])
    assert length == timedelta(minutes=45)


def test_with_the_agent_off_the_manager_picks_a_time_by_hand(api, session):
    switch(session, "agent_enabled.feedback", False, "JAZZCASH")
    out = api.post(
        f"{CHECK_INS}/slots",
        json={"employee_ref": ALI, "from_day": "2027-02-01"},
        headers=as_(MANAGER),
    )
    assert out.status_code == 200
    assert (out.json()["available"], out.json()["slots"]) == (False, [])
    assert "switched off" in out.json()["message"]
    assert [c.result for c in calls(session, "feedback.slots")] == ["switched_off"]


# ---- the agenda (A-61, A-74) ----------------------------------------------------------------

AGENDA_REQUEST = AgendaRequest(
    kpis_at_risk=(AgendaKpi("Sign 400 merchants", "at risk"),),
    feedback_since_last=2,
    open_actions=(AgendaAction("Agree a hand-off checklist", "employee", "2027-03-31"),),
)


def test_the_stand_in_words_every_fact():
    answer = gateway.ask(AGENDA, AGENDA_REQUEST, StandInProvider())
    wording = answer.result
    assert [name for name, _ in wording.kpis] == ["Sign 400 merchants"]
    assert "2 pieces of feedback" in wording.feedback_line
    assert [index for index, _ in wording.actions] == [0]
    assert not answer.dropped and answer.confidence.level == "high"


@pytest.mark.parametrize(
    ("body", "part"),
    [
        (
            {"kpis": [{"name": "Another KPI", "line": "Talk about it."}], "feedback_line": "x"},
            "kpis.0",
        ),
        (
            {
                "kpis": [{"name": "Sign 400 merchants", "line": "Only 37 signed so far."}],
                "feedback_line": "x",
            },
            "kpis.0",
        ),
        ({"kpis": [], "feedback_line": "9 pieces of feedback came in."}, "feedback_line"),
        ({"feedback_line": "x", "actions": [{"index": 4, "line": "Done?"}]}, "actions.0"),
    ],
)
def test_an_agenda_line_from_nowhere_is_dropped(body, part):
    try:
        answer = gateway.ask(AGENDA, AGENDA_REQUEST, Fixed(body))
    except gateway.CitationError as nothing_left:
        answer = nothing_left.answer
    assert part in answer.dropped
    assert answer.confidence.level == "low"


def book(api, hours_ago=2):
    start = datetime.now(UTC) - timedelta(hours=hours_ago)
    body = {
        "employee_ref": ALI,
        "starts_at": start.isoformat(),
        "ends_at": (start + timedelta(minutes=45)).isoformat(),
    }
    return api.post(CHECK_INS, json=body, headers=as_(MANAGER)).json()["id"]


def step(api, person, check_in_id, move, body=None):
    return api.post(f"{CHECK_INS}/{check_in_id}/{move}", json=body, headers=as_(person))


def test_scheduling_uses_the_agents_wording_and_logs_it(api, session):
    check_in = book(api)
    assert step(api, MANAGER, check_in, "schedule").status_code == 200
    assert [c.result for c in calls(session, "feedback.agenda")] == ["answered"]
    (kept,) = suggestions(session, "agenda")
    assert kept.input_ref_id == check_in
    assert kept.output["text"].startswith("KPIs at risk:")
    assert "No feedback has come in since the last check-in." in kept.output["text"]


def test_scheduling_carries_on_by_rules_when_the_agent_is_off(api, session):
    switch(session, "agent_enabled_everywhere.feedback", False)
    check_in = book(api)
    done = step(api, MANAGER, check_in, "schedule")
    assert (done.status_code, done.json()["status"]) == (200, "scheduled")
    assert [c.result for c in calls(session, "feedback.agenda")] == ["switched_off"]
    assert suggestions(session, "agenda") == []


def test_scheduling_carries_on_by_rules_when_the_agent_fails(api, session, monkeypatch):
    def broken(request):
        raise RuntimeError("down")

    monkeypatch.setattr(stand_in_feedback, "agenda", broken)
    done = step(api, MANAGER, book(api), "schedule")
    assert (done.status_code, done.json()["status"]) == (200, "scheduled")
    assert [c.result for c in calls(session, "feedback.agenda")] == ["provider_failed"]


# ---- the summary draft (A-68, A-75) ---------------------------------------------------------


def script(index):
    words = {
        "organiser": "Fatima",
        "attendee": "Ali",
        "in_two_weeks": "17 February 2027",
        "in_a_month": "5 March 2027",
    }
    return tuple(
        Spoken("manager" if who == "organiser" else "employee", text.format(**words))
        for who, text in SCRIPTS[index]["lines"]
    )


HELD_ON = date(2027, 2, 3)


def test_the_stand_in_drafts_from_what_was_said():
    answer = gateway.ask(SUMMARY, SummaryRequest(script(0), HELD_ON), StandInProvider())
    draft = answer.result
    assert "ahead of plan" in draft.went_well
    assert "improve" in draft.to_improve
    assert [(a.owner, a.due_date) for a in draft.actions] == [
        ("employee", date(2027, 2, 17)),
        ("manager", date(2027, 3, 5)),
    ]
    # Both versions, in each person's own words.
    said = {d.speaker: d.words for d in draft.disagreements}
    assert said["employee"].startswith("I do not agree.")
    assert "I still think the current target is too easy now." in said["manager"]
    for d in draft.disagreements:
        assert any(d.words in line.text for line in script(0) if line.speaker == d.speaker)
    assert not answer.dropped


@pytest.mark.parametrize("index", [0, 1, 2])
def test_every_scripted_transcript_gives_a_draft_that_holds_up(index):
    answer = gateway.ask(SUMMARY, SummaryRequest(script(index), HELD_ON), StandInProvider())
    draft = answer.result
    assert draft.went_well and draft.to_improve
    assert 1 <= len(draft.actions) <= 3
    assert not answer.dropped  # nothing it wrote had to be taken out
    assert answer.confidence.level == "medium"  # a draft is always for checking


def test_an_invented_quote_is_dropped():
    body = {
        "went_well": "The onboarding numbers are ahead of plan.",
        "to_improve": "The reporting.",
        "disagreements": [
            {"speaker": "employee", "words": "I do not agree."},
            {"speaker": "employee", "words": "The target is unfair and I will not accept it."},
            # The manager's words, put in the employee's mouth.
            {"speaker": "employee", "words": "I still think the current target is too easy now."},
        ],
    }
    answer = gateway.ask(SUMMARY, SummaryRequest(script(0), HELD_ON), Fixed(body))
    assert [d.words for d in answer.result.disagreements] == ["I do not agree."]
    assert set(answer.dropped) == {"disagreements.1", "disagreements.2"}
    assert answer.confidence.level == "medium"


def test_a_number_or_a_date_from_nowhere_is_not_shown():
    lines = script(0)
    with pytest.raises(gateway.CitationError):
        gateway.ask(
            SUMMARY,
            SummaryRequest(lines, HELD_ON),
            Fixed({"went_well": "Signed 4,000 merchants.", "to_improve": "Reporting."}),
        )
    body = {
        "went_well": "Onboarding is ahead of plan.",
        "to_improve": "Reporting.",
        "actions": [
            {"text": "Send the progress on time", "owner": "employee", "due_date": "2027-02-17"},
            {"text": "Ask about campaigns", "owner": "manager", "due_date": "2027-06-30"},
            {"text": "Someone else's job", "owner": "hrbp", "due_date": None},
        ],
    }
    answer = gateway.ask(SUMMARY, SummaryRequest(lines, HELD_ON), Fixed(body))
    assert [(a.owner, a.due_date) for a in answer.result.actions] == [
        ("employee", date(2027, 2, 17)),
        ("manager", None),  # 30 June was never said
    ]
    assert set(answer.dropped) == {"actions.1.due_date", "actions.2"}


@pytest.fixture
def recorded(api) -> str:
    """Scheduled, set to record, both consented, then held: it has a transcript."""
    check_in = book(api)
    step(api, MANAGER, check_in, "schedule")
    assert step(api, MANAGER, check_in, "mode", {"mode": "record"}).status_code == 200
    step(api, MANAGER, check_in, "consent", {"give": True})
    step(api, ALI, check_in, "consent", {"give": True})
    assert step(api, MANAGER, check_in, "held").status_code == 200
    return check_in


@pytest.fixture
def notes_only(api) -> str:
    check_in = book(api)
    step(api, MANAGER, check_in, "schedule")
    assert step(api, MANAGER, check_in, "held").status_code == 200
    return check_in


def draft(api, check_in, person=MANAGER):
    return api.post(f"{CHECK_INS}/{check_in}/summary-draft", headers=as_(person))


def as_summary(drafted, **changes):
    body = {
        "went_well": drafted["went_well"],
        "to_improve": drafted["to_improve"],
        "actions": [
            {
                "text": a["text"],
                "owner_person_ref": a["owner"]["person_ref"],
                "due_date": a["due_date"],
            }
            for a in drafted["actions"]
        ],
        "disagreements": [
            {"person_ref": d["person"]["person_ref"], "words": d["words"]}
            for d in drafted["disagreements"]
        ],
        "kpi_ids": [],
        "agent_suggestion_id": drafted["suggestion_id"],
    }
    return {**body, **changes}


def send(api, check_in, body, person=MANAGER):
    return api.put(f"{CHECK_INS}/{check_in}/summary", json=body, headers=as_(person))


def outcome(session, suggestion_id):
    session.expire_all()
    return session.get(AgentSuggestion, uuid.UUID(suggestion_id)).outcome


def test_the_organiser_gets_a_draft_from_the_transcript(api, session, recorded):
    shown = api.get(f"{CHECK_INS}/{recorded}", headers=as_(MANAGER)).json()
    assert "draft_summary" in shown["allowed_actions"]
    made = draft(api, recorded)
    assert made.status_code == 201, made.json()
    out = made.json()
    assert out["went_well"] and out["to_improve"] and out["actions"]
    assert out["provider"] == "stand-in" and out["confidence"]["level"] == "medium"
    assert {s["part"] for s in out["sources"]} >= {"What went well", "What to improve", "Actions"}
    assert {a["owner"]["person_ref"] for a in out["actions"]} <= {ALI, MANAGER}
    # Kept by reference: nothing of the transcript is the suggestion's input (P-05).
    kept = session.get(AgentSuggestion, uuid.UUID(out["suggestion_id"]))
    assert (kept.input_text, kept.input_ref_type, kept.input_ref_id) == (
        None,
        "check_in",
        recorded,
    )
    assert (kept.output_kind, kept.provider, kept.outcome) == ("summary_draft", "stand-in", None)
    # Drafting read the transcript as the manager: logged like any other read.
    reads = session.scalars(
        select(AuditEntry).where(
            AuditEntry.subject_type == "transcript", AuditEntry.action == "read"
        )
    ).all()
    assert [r.detail["person"] for r in reads] == [ALI]
    # Nothing was sent: the check-in is still waiting for its summary.
    assert api.get(f"{CHECK_INS}/{recorded}", headers=as_(ALI)).json()["status"] == "held"


def test_no_draft_without_a_transcript(api, notes_only):
    shown = api.get(f"{CHECK_INS}/{notes_only}", headers=as_(MANAGER)).json()
    assert "draft_summary" not in shown["allowed_actions"]
    refused = draft(api, notes_only)
    assert (refused.status_code, refused.json()["code"]) == (409, "no_transcript")


def test_only_the_organiser_drafts(api, recorded):
    assert draft(api, recorded, ALI).status_code == 403
    assert draft(api, recorded, JC_HEAD).status_code == 403  # reads it, does not organise
    assert draft(api, recorded, ZAINAB).status_code == 404
    assert (
        "draft_summary"
        not in (api.get(f"{CHECK_INS}/{recorded}", headers=as_(ALI)).json()["allowed_actions"])
    )


def test_the_draft_says_so_when_the_agent_is_off(api, session, recorded):
    switch(session, "agent_enabled.feedback", False, "JAZZCASH")
    shown = api.get(f"{CHECK_INS}/{recorded}", headers=as_(MANAGER)).json()
    assert "draft_summary" not in shown["allowed_actions"]
    refused = draft(api, recorded)
    assert (refused.status_code, refused.json()["code"]) == (409, "agent_off")
    assert [c.result for c in calls(session, "feedback.summary")] == ["switched_off"]
    # The transcript was not opened for an agent that is off.
    assert not session.scalars(
        select(AuditEntry).where(
            AuditEntry.subject_type == "transcript", AuditEntry.action == "read"
        )
    ).all()


def test_a_failing_agent_leaves_the_summary_to_the_manager(api, session, recorded, monkeypatch):
    rules = stand_in_feedback.summary
    monkeypatch.setattr(stand_in_feedback, "summary", lambda request: {"went_well": 5})
    refused = draft(api, recorded)
    assert (refused.status_code, refused.json()["code"]) == (502, "agent_unavailable")
    assert [c.result for c in calls(session, "feedback.summary")] == ["citation_failure"]
    monkeypatch.setattr(stand_in_feedback, "summary", rules)
    written = {"went_well": "Good.", "to_improve": "Less.", "kpi_ids": []}
    assert send(api, recorded, written).status_code == 200


def test_a_draft_sent_unchanged_is_accepted(api, session, recorded):
    drafted = draft(api, recorded).json()
    sent = send(api, recorded, as_summary(drafted))
    assert sent.status_code == 200, sent.json()
    assert sent.json()["summary"]["from_agent"] is True
    assert outcome(session, drafted["suggestion_id"]) == "accepted"


def test_a_draft_the_manager_changes_is_edited(api, session, recorded):
    drafted = draft(api, recorded).json()
    sent = send(api, recorded, as_summary(drafted, to_improve="Reporting on time, every month."))
    assert sent.status_code == 200
    assert outcome(session, drafted["suggestion_id"]) == "edited"


def test_a_draft_may_be_discarded_and_is_then_spent(api, session, recorded):
    drafted = draft(api, recorded).json()
    address = f"{CHECK_INS}/{recorded}/summary-draft/{drafted['suggestion_id']}/reject"
    assert api.post(address, headers=as_(ALI)).status_code == 422  # not theirs
    done = api.post(address, headers=as_(MANAGER))
    assert (done.status_code, done.json()["outcome"]) == (200, "rejected")
    refused = send(api, recorded, as_summary(drafted))
    assert (refused.status_code, refused.json()["code"]) == (422, "outcome_recorded")
    # Written by hand instead: nothing links it to the agent.
    written = as_summary(drafted, agent_suggestion_id=None)
    assert send(api, recorded, written).json()["summary"]["from_agent"] is False


def test_a_draft_belongs_to_its_check_in_and_its_maker(api, session, recorded):
    drafted = draft(api, recorded).json()
    # Another check-in of the same manager, held with notes only.
    other = book(api, hours_ago=5)
    step(api, MANAGER, other, "schedule")
    step(api, MANAGER, other, "held")
    refused = send(api, other, as_summary(drafted))
    assert (refused.status_code, refused.json()["code"]) == (422, "not_your_suggestion")
    unknown = send(api, recorded, as_summary(drafted, agent_suggestion_id=str(uuid.uuid4())))
    assert (unknown.status_code, unknown.json()["code"]) == (422, "not_your_suggestion")
    assert outcome(session, drafted["suggestion_id"]) is None


def test_a_summary_draft_counts_under_the_manager_who_sends_it(api, session, recorded):
    drafted = draft(api, recorded).json()
    send(api, recorded, as_summary(drafted))
    report = api.get(f"{API}/agents/acceptance?months=1", headers=as_(CPO)).json()
    month = next(m for m in report["months"] if m["agent"] == "feedback")
    # The agenda's wording was logged too, and is not counted (A-67).
    assert (month["drafts"], month["accepted"]) == (1, 1)
    row = next(m for m in report["managers"] if m["agent"] == "feedback")
    assert row["manager"]["person_ref"] == MANAGER


# ---- the tone check (A-66, A-72) ------------------------------------------------------------

HARSH = "Ali is always late with the monthly report and never tells anyone."
REWRITE = "Ali is often late with the monthly report and rarely tells anyone."
PLAIN = "The monthly report was late twice this quarter. Please send it on the first."


def test_the_stand_in_flags_absolute_words_and_softens_them():
    answer = gateway.ask(TONE, ToneRequest(HARSH, "manager"), StandInProvider())
    check = answer.result
    assert [f.about for f in check.findings] == ["tone", "tone"]
    assert check.rewrite == REWRITE
    assert gateway.ask(TONE, ToneRequest(PLAIN, "manager"), StandInProvider()).result == (
        feedback_task.ToneCheck((), None)
    )
    short = gateway.ask(TONE, ToneRequest("Do better.", "peer"), StandInProvider()).result
    assert [f.about for f in short.findings] == ["specificity"] and short.rewrite is None


def test_a_rewrite_with_a_number_from_nowhere_is_dropped():
    body = {
        "findings": [{"about": "tone", "detail": "Harsh."}, {"about": "grammar", "detail": "x"}],
        "rewrite": "Ali was late 7 times with the monthly report.",
    }
    answer = gateway.ask(TONE, ToneRequest(HARSH, "manager"), Fixed(body))
    assert answer.result.rewrite is None
    assert set(answer.dropped) == {"findings.1", "rewrite"}


def give(api, giver, kind, about, text, **extra):
    return api.post(
        FEEDBACK, json={"kind": kind, "about": about, "text": text, **extra}, headers=as_(giver)
    )


def feedback_items(session):
    return list(session.scalars(select(FeedbackItem)))


def test_plain_feedback_is_sent_at_once(api, session):
    sent = give(api, MANAGER, "manager", ALI, PLAIN)
    assert sent.status_code == 201 and sent.json()["text"] == PLAIN
    assert [c.result for c in calls(session, "feedback.tone")] == ["answered"]
    assert suggestions(session, "tone_rewrite") == []


def test_harsh_feedback_comes_back_with_a_rewrite_and_nothing_is_saved(api, session):
    review = give(api, MANAGER, "manager", ALI, HARSH)
    assert review.status_code == 200, review.json()
    out = review.json()
    assert out["needs_review"] is True and out["rewrite"] == REWRITE
    assert [f["about"] for f in out["findings"]] == ["tone", "tone"]
    assert out["provider"] == "stand-in"
    assert feedback_items(session) == []
    # The giver's words are not kept with the suggestion: only fingerprints.
    (kept,) = suggestions(session, "tone_rewrite")
    assert kept.input_text is None and kept.input_ref_type == "feedback_text_sha256"
    assert "late" not in json.dumps(kept.output)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (REWRITE, "accepted"),
        (HARSH, "rejected"),  # "Send as written": the giver may ignore it (section 6)
        ("Ali was late with the monthly report in March and April.", "edited"),
    ],
)
def test_what_the_giver_sends_after_the_check_is_recorded(api, session, text, expected):
    review = give(api, MANAGER, "manager", ALI, HARSH).json()
    sent = give(api, MANAGER, "manager", ALI, text, tone_suggestion_id=review["suggestion_id"])
    assert sent.status_code == 201, sent.json()
    assert sent.json()["text"] == text
    assert outcome(session, review["suggestion_id"]) == expected
    # Not checked a second time.
    assert len(calls(session, "feedback.tone")) == 1


def test_a_tone_suggestion_is_its_givers_and_used_once(api, session):
    review = give(api, MANAGER, "manager", ALI, HARSH).json()
    theirs = give(
        api, JC_HEAD, "manager", MANAGER, HARSH, tone_suggestion_id=review["suggestion_id"]
    )
    assert (theirs.status_code, theirs.json()["code"]) == (422, "not_your_suggestion")
    assert (
        give(
            api, MANAGER, "manager", ALI, REWRITE, tone_suggestion_id=review["suggestion_id"]
        ).status_code
        == 201
    )
    again = give(api, MANAGER, "manager", ALI, REWRITE, tone_suggestion_id=review["suggestion_id"])
    assert (again.status_code, again.json()["code"]) == (422, "outcome_recorded")
    assert len(feedback_items(session)) == 1


def test_self_reflection_is_never_checked(api, session):
    sent = give(api, ALI, "self_reflection", ALI, "I am always late and never plan.")
    assert sent.status_code == 201
    assert calls(session, "feedback.tone") == []


def test_peer_feedback_is_checked(api, session):
    review = give(api, ZAINAB, "peer", ALI, "Useless in meetings, to be honest with you.")
    assert review.status_code == 200 and review.json()["needs_review"] is True
    assert "not useful" in review.json()["rewrite"].lower()


def test_feedback_that_could_not_be_sent_is_refused_before_any_check(api, session):
    refused = give(api, ALI, "manager", ZAINAB, HARSH)  # Ali is not Zainab's manager
    assert (refused.status_code, refused.json()["code"]) == (422, "not_yours_to_give")
    assert calls(session, "feedback.tone") == []


def test_with_the_agent_off_feedback_is_sent_unchecked(api, session):
    switch(session, "agent_enabled.feedback", False, "JAZZCASH")
    sent = give(api, MANAGER, "manager", ALI, HARSH)
    assert sent.status_code == 201 and sent.json()["text"] == HARSH
    assert [c.result for c in calls(session, "feedback.tone")] == ["switched_off"]


def test_a_tone_rewrite_counts_under_the_givers_line_manager(api, session):
    review = give(api, MANAGER, "manager", ALI, HARSH).json()
    give(api, MANAGER, "manager", ALI, REWRITE, tone_suggestion_id=review["suggestion_id"])
    report = api.get(f"{API}/agents/acceptance?months=1", headers=as_(CPO)).json()
    row = next(m for m in report["managers"] if m["agent"] == "feedback")
    assert (row["manager"]["person_ref"], row["accepted"]) == (JC_HEAD, 1)
