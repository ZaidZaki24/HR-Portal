"""The individual KPI lifecycle through the API (plan 2B): drafting and
submitting (parent, weights; DM-05, DM-07, P-01), the line manager's answer
(section 5, DM-08), discarding a draft, mid-year changes, monthly progress
(DM-06), and who sees what (section 12).

People from the made-up organisation. JazzCash: P004 CXO; P010 head of
merchants, over P011 (line manager of P012 Ali and P013 Zainab) and P014.
P030 is the JazzCash HRBP. Consumer: P021 manages P022. P001 is the Group CEO."""

import uuid

import pytest
from sqlalchemy import select

from app.goals.models import Kpi, KpiVersion
from app.platform.models import AuditEntry, Notification, WorkflowTransition

CEO, JC_CXO, HRBP = "P001", "P004", "P030"
JC_HEAD, MANAGER, ALI, ZAINAB = "P010", "P011", "P012", "P013"
CON_PERSON = "P022"
YEAR = 2027
PERF = "/api/v1/perf"
KPIS = f"{PERF}/kpis"


@pytest.fixture
def api(client, dev_sign_in):
    return client


def as_(person: str, key: str | None = None) -> dict[str, str]:
    return {"X-Dev-Person": person, "Idempotency-Key": key or str(uuid.uuid4())}


@pytest.fixture
def line(api) -> str:
    """A published JazzCash scorecard line: the parent for most tests."""
    card = api.post(
        "/api/v1/scorecards",
        json={
            "plan_year": YEAR,
            "type": "SBU",
            "owner_unit_ref": "SBU-JAZZCASH",
            "name": f"JazzCash {YEAR}",
        },
        headers=as_(JC_CXO),
    ).json()
    for name, weight in (("Merchant growth", "70"), ("Credit quality", "30")):
        api.post(
            f"/api/v1/scorecards/{card['id']}/lines",
            json={"kpi_name": name, "weight_percent": weight},
            headers=as_(JC_CXO),
        )
    detail = api.post(f"/api/v1/scorecards/{card['id']}/publish", headers=as_(JC_CXO)).json()
    return detail["lines"][0]["id"]


def content(line_id: str | None, **changes) -> dict:
    body = {
        "kpi_type": "quant_up",
        "name": "Sign up merchants in Lahore",
        "unit": "merchants",
        "target": "400",
        "weight_percent": "20",
        "parent": {"type": "scorecard_line", "id": line_id} if line_id else None,
    }
    return {**body, **changes}


def create(api, person, line_id, submit=False, key=None, **changes):
    return api.post(
        KPIS,
        json={"plan_year": YEAR, "content": content(line_id, **changes), "submit": submit},
        headers=as_(person, key),
    )


def post(api, person, kpi_id, action, body=None):
    return api.post(f"{KPIS}/{kpi_id}/{action}", json=body, headers=as_(person))


def get(api, person, kpi_id):
    return api.get(f"{KPIS}/{kpi_id}", headers=as_(person))


def listed(api, person, owner=None, **params):
    query = {"plan_year": YEAR, **({"owner": owner} if owner else {}), **params}
    return api.get(KPIS, params=query, headers=as_(person))


def active(api, line_id, person=ALI, manager=MANAGER, **changes) -> dict:
    kpi = create(api, person, line_id, submit=True, **changes).json()
    response = post(api, manager, kpi["id"], "agree", {})
    assert response.status_code == 200, response.json()
    return response.json()


def problems(response) -> list[tuple[str, str]]:
    return [(e["field"], e["code"]) for e in response.json()["errors"]]


def told(session, person) -> list[tuple[str, str]]:
    rows = session.scalars(
        select(Notification)
        .where(Notification.recipient_person_ref == person)
        .order_by(Notification.created_at)
    ).all()
    return [(n.kind, n.title) for n in rows]


# ---- drafting -------------------------------------------------------------------------


def test_an_employee_drafts_a_kpi_for_themselves(api, line):
    response = create(api, ALI, line)
    assert response.status_code == 201, response.json()
    kpi = response.json()
    assert (kpi["status"], kpi["owner"]["person_ref"]) == ("drafted", ALI)
    assert kpi["in_force"] is None and kpi["pending"]["version_no"] == 1
    assert kpi["current"]["content"]["name"] == "Sign up merchants in Lahore"
    assert kpi["current"]["weight_percent"] == "20"
    assert kpi["current"]["parent"] == {
        "type": "scorecard_line",
        "id": line,
        "name": "Merchant growth",
        "path": ["JazzCash 2027", "Merchant growth"],
    }
    assert kpi["allowed_actions"] == ["edit", "submit", "discard", "ask_feedback"]
    assert [(m["from_state"], m["to_state"]) for m in kpi["history"]] == [(None, "drafted")]

    mine = listed(api, ALI).json()
    assert mine["is_self"] and mine["allowed_actions"] == ["create"]
    assert [k["id"] for k in mine["kpis"]] == [kpi["id"]]
    # A draft takes nothing of the 100% until it is submitted.
    assert mine["weights"] == {
        "allocated_percent": "0",
        "unallocated_percent": "100",
        "drafted_percent": "20",
        "min_each_percent": "5",
        "max_each_percent": "40",
    }


def test_a_draft_may_be_incomplete_but_not_name_a_parent_it_cannot_have(api, line):
    bare = api.post(
        KPIS,
        json={"plan_year": YEAR, "content": {"kpi_type": "milestone", "name": "Launch"}},
        headers=as_(ALI),
    )
    assert bare.status_code == 201, bare.json()
    assert bare.json()["current"]["parent"] is None
    # Someone in Consumer cannot link to a JazzCash line (they may not see it).
    hidden = create(api, CON_PERSON, line)
    assert hidden.status_code == 422
    assert problems(hidden) == [("content.parent", "parent_not_available")]


def test_the_owner_edits_a_draft_in_place(api, session, line):
    kpi = create(api, ALI, line).json()
    edited = api.patch(
        f"{KPIS}/{kpi['id']}",
        json={"content": content(line, name="Sign up merchants in Punjab", target="500")},
        headers=as_(ALI),
    )
    assert edited.status_code == 200, edited.json()
    body = edited.json()
    assert len(body["versions"]) == 1
    assert body["current"]["content"]["name"] == "Sign up merchants in Punjab"
    assert body["current"]["content"]["target"] == "500"
    entries = session.scalars(
        select(AuditEntry).where(AuditEntry.subject_type == "kpi_version").order_by(AuditEntry.id)
    ).all()
    assert [e.action for e in entries] == ["create", "change"]
    assert entries[1].detail["name"] == {
        "from": "Sign up merchants in Lahore",
        "to": "Sign up merchants in Punjab",
    }
    # Nobody else edits it.
    theirs = api.patch(f"{KPIS}/{kpi['id']}", json={"content": content(line)}, headers=as_(MANAGER))
    assert theirs.status_code == 403


def test_a_repeated_create_creates_one_kpi(api, session, line):
    first = create(api, ALI, line, key="once")
    second = create(api, ALI, line, key="once")
    assert first.json() == second.json()
    assert len(session.scalars(select(Kpi).where(Kpi.owner_person_ref == ALI)).all()) == 1


# ---- submitting (DM-05, DM-07, P-01) ---------------------------------------------------


def test_submitting_sends_it_to_the_line_manager(api, session, line):
    kpi = create(api, ALI, line).json()
    response = post(api, ALI, kpi["id"], "submit")
    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["status"] == "submitted" and body["allowed_actions"] == ["ask_feedback"]
    assert told(session, MANAGER) == [
        ("kpi_submitted", "Ali Raza submitted a KPI: Sign up merchants in Lahore")
    ]
    assert get(api, MANAGER, kpi["id"]).json()["allowed_actions"] == [
        "request_change",
        "agree",
        "ask_feedback",
    ]
    waiting = api.get(f"{KPIS}/to-agree", headers=as_(MANAGER)).json()
    assert [k["id"] for k in waiting["kpis"]] == [kpi["id"]]
    # It waits for the direct manager only.
    assert api.get(f"{KPIS}/to-agree", headers=as_(JC_HEAD)).json()["kpis"] == []
    assert listed(api, ALI).json()["weights"]["allocated_percent"] == "20"


@pytest.mark.parametrize(
    ("changes", "expected"),
    [
        ({"parent": None}, [("content.parent", "parent_required")]),
        ({"weight_percent": None}, [("content.weight_percent", "weight_required")]),
        ({"weight_percent": "4"}, [("content.weight_percent", "weight_out_of_range")]),
        ({"weight_percent": "41"}, [("content.weight_percent", "weight_out_of_range")]),
        ({"target": None}, [("content.target", "target_required")]),
        (
            {"kpi_type": "milestone", "target": None},
            [("content.due_date", "due_date_required")],
        ),
        (
            {"target": None, "parent": None},
            [("content.target", "target_required"), ("content.parent", "parent_required")],
        ),
    ],
)
def test_what_a_kpi_needs_before_it_is_submitted(api, line, changes, expected):
    kpi = create(api, ALI, line, **changes).json()
    response = post(api, ALI, kpi["id"], "submit")
    assert response.status_code == 422
    assert problems(response) == expected
    assert get(api, ALI, kpi["id"]).json()["status"] == "drafted"


def test_a_submit_may_not_take_the_person_above_100_percent(api, line):
    # DM-07: each KPI is submitted on its own; the total is only capped.
    for name in ("One", "Two"):
        assert create(api, ALI, line, submit=True, name=name, weight_percent="40").json()[
            "status"
        ] == ("submitted")
    over = create(api, ALI, line, submit=True, name="Three", weight_percent="25")
    assert over.status_code == 422
    assert problems(over) == [("content.weight_percent", "weight_total_exceeded")]
    assert over.json()["errors"][0]["message"] == (
        "Only 20% is unallocated; weights can total at most 100%."
    )
    assert create(api, ALI, line, submit=True, name="Three", weight_percent="20").status_code == 201
    weights = listed(api, ALI).json()["weights"]
    assert (weights["allocated_percent"], weights["unallocated_percent"]) == ("100", "0")


def test_create_and_submit_in_one_step_creates_nothing_if_it_cannot_be_submitted(
    api, session, line
):
    refused = create(api, ALI, line, submit=True, weight_percent="60")
    assert refused.status_code == 422
    assert session.scalars(select(Kpi).where(Kpi.owner_person_ref == ALI)).all() == []
    done = create(api, ALI, line, submit=True)
    assert done.status_code == 201 and done.json()["status"] == "submitted"
    assert [(m["from_state"], m["to_state"]) for m in done.json()["history"]] == [
        (None, "drafted"),
        ("drafted", "submitted"),
    ]


def test_only_the_owner_submits(api, line):
    kpi = create(api, ALI, line).json()
    assert post(api, MANAGER, kpi["id"], "submit").status_code == 403
    assert post(api, CON_PERSON, kpi["id"], "submit").status_code == 404


# ---- the line manager (section 5, DM-08) -----------------------------------------------


def test_the_line_manager_agrees_and_the_kpi_is_active(api, session, line):
    kpi = create(api, ALI, line, submit=True).json()
    response = post(api, MANAGER, kpi["id"], "agree", {})
    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["status"] == "active" and body["pending"] is None
    assert body["in_force"]["agreed_by"]["person_ref"] == MANAGER
    assert body["in_force"]["state"] == "in_force"
    assert [(m["from_state"], m["to_state"]) for m in body["history"]][-2:] == [
        ("submitted", "agreed"),
        ("agreed", "active"),
    ]
    assert body["allowed_actions"] == ["propose_change", "ask_feedback"]  # manager: propose, ask
    mine = get(api, ALI, kpi["id"]).json()
    assert mine["allowed_actions"] == ["propose_change", "record_progress", "ask_feedback"]
    assert told(session, ALI) == [
        ("kpi_agreed", "Fatima Zaidi agreed your KPI: Sign up merchants in Lahore")
    ]
    assert api.get(f"{KPIS}/to-agree", headers=as_(MANAGER)).json()["kpis"] == []


@pytest.mark.parametrize(("who", "status"), [(JC_HEAD, 403), (HRBP, 403), (CON_PERSON, 404)])
def test_only_the_direct_manager_agrees(api, line, who, status):
    kpi = create(api, ALI, line, submit=True).json()
    assert post(api, who, kpi["id"], "agree", {}).status_code == status
    assert post(api, who, kpi["id"], "request-change", {"reason": "x"}).status_code == status


def test_the_manager_edits_and_agrees_and_both_versions_are_kept(api, line):
    kpi = create(api, ALI, line, submit=True).json()
    response = post(
        api, MANAGER, kpi["id"], "agree", {"content": content(line, target="450", stretch="500")}
    )
    assert response.status_code == 200, response.json()
    body = response.json()
    assert [
        (v["version_no"], v["state"], v["created_by"]["person_ref"], v["content"]["target"])
        for v in body["versions"]
    ] == [(1, "not_agreed", ALI, "400"), (2, "in_force", MANAGER, "450")]
    assert body["status"] == "active" and body["in_force"]["content"]["stretch"] == "500"


def test_the_managers_edit_follows_the_same_rules(api, line):
    kpi = create(api, ALI, line, submit=True).json()
    response = post(api, MANAGER, kpi["id"], "agree", {"content": content(line, weight_percent=50)})
    assert response.status_code == 422
    assert problems(response) == [("content.weight_percent", "weight_out_of_range")]
    assert get(api, ALI, kpi["id"]).json()["status"] == "submitted"


def test_asking_for_a_change_sends_it_back_with_the_note(api, session, line):
    kpi = create(api, ALI, line, submit=True).json()
    missing = post(api, MANAGER, kpi["id"], "request-change", {})
    assert missing.status_code == 422 and problems(missing) == [("reason", "reason_required")]
    response = post(api, MANAGER, kpi["id"], "request-change", {"reason": "Say which segment."})
    assert response.status_code == 200, response.json()
    mine = get(api, ALI, kpi["id"]).json()
    assert mine["status"] == "drafted"
    assert mine["last_move"]["reason"] == "Say which segment."
    assert mine["last_move"]["actor"]["person_ref"] == MANAGER
    # It was submitted once, so it can be changed and sent again, not discarded.
    assert mine["allowed_actions"] == ["edit", "submit", "ask_feedback"]
    assert post(api, ALI, kpi["id"], "discard").status_code == 409
    assert told(session, ALI) == [
        (
            "kpi_sent_back",
            "Fatima Zaidi asked for a change to your KPI: Sign up merchants in Lahore",
        )
    ]
    again = api.patch(
        f"{KPIS}/{kpi['id']}",
        json={"content": content(line, name="Sign up retail merchants"), "submit": True},
        headers=as_(ALI),
    )
    assert again.status_code == 200 and again.json()["status"] == "submitted"
    assert post(api, MANAGER, kpi["id"], "agree", {}).json()["status"] == "active"


def test_a_kpi_given_from_a_team_kpi_is_agreed_the_same_way(api, line):
    team = api.post(
        f"{PERF}/team-kpis",
        json={
            "plan_year": YEAR,
            "assign_scope": "unit",
            "parent_line_id": line,
            "content": {"kpi_type": "quant_up", "name": "Active merchants", "target": "1200"},
        },
        headers=as_(JC_CXO),
    ).json()
    given = api.post(
        f"{PERF}/team-kpis/{team['id']}/give",
        json={"person_refs": [ALI], "weight_percent": "30"},
        headers=as_(JC_CXO),
    ).json()["created"][0]
    mine = get(api, ALI, given["kpi_id"]).json()
    assert (mine["status"], mine["from_team_kpi_id"]) == ("submitted", team["id"])
    assert mine["current"]["parent"]["path"] == [
        "JazzCash 2027",
        "Merchant growth",
        "Active merchants",
    ]
    # The giver was the CXO; the person's own line manager agrees it (DM-04).
    assert post(api, JC_CXO, given["kpi_id"], "agree", {}).status_code == 403
    assert post(api, MANAGER, given["kpi_id"], "agree", {}).json()["status"] == "active"


# ---- discarding a draft -----------------------------------------------------------------


def test_the_owner_discards_a_draft_never_submitted(api, session, line):
    kpi = create(api, ALI, line).json()
    assert post(api, MANAGER, kpi["id"], "discard").status_code == 403
    response = post(api, ALI, kpi["id"], "discard")
    assert response.status_code == 200, response.json()
    body = response.json()
    assert (body["status"], body["closed_reason"], body["allowed_actions"]) == (
        "closed",
        "discarded",
        [],
    )
    assert listed(api, ALI).json()["kpis"] == []
    assert listed(api, ALI).json()["weights"]["drafted_percent"] == "0"
    assert [k["id"] for k in listed(api, ALI, status="closed").json()["kpis"]] == [kpi["id"]]
    # Kept, not deleted.
    assert session.get(Kpi, uuid.UUID(kpi["id"])).closed_at is not None


def test_a_submitted_kpi_cannot_be_discarded(api, line):
    kpi = create(api, ALI, line, submit=True).json()
    assert post(api, ALI, kpi["id"], "discard").status_code == 409


# ---- mid-year change (section 5) --------------------------------------------------------


def test_a_mid_year_change_keeps_the_agreed_version_until_the_manager_agrees(api, session, line):
    kpi = active(api, line)
    no_reason = post(api, ALI, kpi["id"], "changes", {"content": content(line, target="300")})
    assert no_reason.status_code == 422 and problems(no_reason) == [("reason", "reason_required")]
    same = post(api, ALI, kpi["id"], "changes", {"content": content(line), "reason": "No change"})
    assert (same.status_code, same.json()["code"]) == (422, "nothing_changed")

    proposed = post(
        api,
        ALI,
        kpi["id"],
        "changes",
        {"content": content(line, target="300"), "reason": "Two territories moved to Karachi."},
    )
    assert proposed.status_code == 200, proposed.json()
    body = proposed.json()
    assert body["status"] == "submitted"
    assert (body["in_force"]["content"]["target"], body["pending"]["content"]["target"]) == (
        "400",
        "300",
    )
    assert body["last_move"]["reason"] == "Two territories moved to Karachi."
    # Progress still goes on the version in force.
    assert body["allowed_actions"] == ["record_progress", "ask_feedback"]
    assert get(api, MANAGER, kpi["id"]).json()["allowed_actions"] == [
        "agree_change",
        "decline_change",
        "ask_feedback",
    ]
    assert told(session, MANAGER)[-1] == (
        "kpi_submitted",
        "Ali Raza proposed a change to a KPI: Sign up merchants in Lahore",
    )

    agreed = post(api, MANAGER, kpi["id"], "agree", {}).json()
    assert agreed["status"] == "active"
    assert [(v["version_no"], v["state"]) for v in agreed["versions"]] == [
        (1, "superseded"),
        (2, "in_force"),
    ]
    assert told(session, ALI)[-1] == (
        "kpi_agreed",
        "Fatima Zaidi agreed the change to your KPI: Sign up merchants in Lahore",
    )


def test_a_declined_change_leaves_the_agreed_version_in_force(api, session, line):
    kpi = active(api, line)
    post(api, ALI, kpi["id"], "changes", {"content": content(line, target="300"), "reason": "r"})
    assert post(api, MANAGER, kpi["id"], "request-change", {}).status_code == 422
    declined = post(api, MANAGER, kpi["id"], "request-change", {"reason": "Keep the target."})
    assert declined.status_code == 200, declined.json()
    body = declined.json()
    assert body["status"] == "active" and body["pending"] is None
    assert body["current"]["content"]["target"] == "400"
    assert [(v["version_no"], v["state"]) for v in body["versions"]] == [
        (1, "in_force"),
        (2, "not_agreed"),
    ]
    assert told(session, ALI)[-1] == (
        "kpi_sent_back",
        "Fatima Zaidi declined the change to your KPI: Sign up merchants in Lahore",
    )


def test_the_manager_may_propose_a_change_and_it_follows_the_weight_rules(api, session, line):
    kpi = active(api, line)
    active(api, line, name="Second", weight_percent="40")
    active(api, line, name="Third", weight_percent="40")
    too_much = post(
        api,
        MANAGER,
        kpi["id"],
        "changes",
        {"content": content(line, weight_percent="25"), "reason": "More focus"},
    )
    assert problems(too_much) == [("content.weight_percent", "weight_total_exceeded")]
    proposed = post(
        api,
        MANAGER,
        kpi["id"],
        "changes",
        {"content": content(line, weight_percent="10"), "reason": "Less focus"},
    )
    assert proposed.status_code == 200, proposed.json()
    assert proposed.json()["pending"]["created_by"]["person_ref"] == MANAGER
    assert told(session, ALI)[-1] == (
        "kpi_submitted",
        "Fatima Zaidi proposed a change to your KPI: Sign up merchants in Lahore",
    )
    # While it waits, the proposed weight is the one counted.
    assert listed(api, ALI).json()["weights"]["allocated_percent"] == "90"
    agreed = post(api, MANAGER, kpi["id"], "agree", {}).json()
    assert agreed["in_force"]["weight_percent"] == "10"
    # Nobody above the line manager proposes one.
    refused = post(
        api, JC_HEAD, kpi["id"], "changes", {"content": content(line, target="1"), "reason": "x"}
    )
    assert refused.status_code == 403


def test_a_change_cannot_be_proposed_before_the_kpi_is_active(api, line):
    kpi = create(api, ALI, line, submit=True).json()
    response = post(
        api, ALI, kpi["id"], "changes", {"content": content(line, target="1"), "reason": "r"}
    )
    assert (response.status_code, response.json()["code"]) == (409, "invalid_transition")


# ---- monthly progress (section 5, DM-06) ------------------------------------------------


def progress(api, person, kpi_id, period, **body):
    return api.put(
        f"{KPIS}/{kpi_id}/progress/{period}",
        json={"confidence": "on_track", **body},
        headers=as_(person),
    )


def test_the_owner_records_a_months_progress(api, line):
    kpi = active(api, line)
    response = progress(
        api, ALI, kpi["id"], "2027-01-01", actual="35", evidence_url="https://example.com/jan"
    )
    assert response.status_code == 200, response.json()
    row = response.json()["progress"][0]
    assert (row["period"], row["actual"], row["confidence"], row["can_correct"]) == (
        "2027-01-01",
        "35",
        "on_track",
        True,
    )
    assert row["entered_by"]["person_ref"] == ALI
    assert listed(api, MANAGER, owner=ALI).json()["kpis"][0]["latest_progress"]["actual"] == "35"
    assert api.get(f"{KPIS}/{kpi['id']}/progress", headers=as_(MANAGER)).json() == [row]


def test_a_month_can_be_corrected_until_a_later_month_is_recorded(api, session, line):
    kpi = active(api, line)
    progress(api, ALI, kpi["id"], "2027-01-01", actual="35")
    corrected = progress(api, ALI, kpi["id"], "2027-01-01", actual="38", confidence="at_risk")
    assert corrected.status_code == 200, corrected.json()
    assert [(r["actual"], r["confidence"]) for r in corrected.json()["progress"]] == [
        ("38", "at_risk")
    ]
    entries = session.scalars(
        select(AuditEntry).where(AuditEntry.subject_type == "kpi_progress").order_by(AuditEntry.id)
    ).all()
    assert [e.action for e in entries] == ["create", "change"]
    assert entries[1].detail["actual"] == {"from": "35.000000", "to": "38"}

    progress(api, ALI, kpi["id"], "2027-02-01", actual="80")
    closed = progress(api, ALI, kpi["id"], "2027-01-01", actual="40")
    assert (closed.status_code, closed.json()["code"]) == (409, "progress_closed")
    rows = get(api, ALI, kpi["id"]).json()["progress"]
    assert [(r["period"], r["actual"], r["can_correct"]) for r in rows] == [
        ("2027-01-01", "38", False),
        ("2027-02-01", "80", True),
    ]


def test_progress_rules(api, line):
    drafted = create(api, ALI, line).json()
    not_yet = progress(api, ALI, drafted["id"], "2027-01-01")
    assert (not_yet.status_code, not_yet.json()["code"]) == (409, "not_active")

    kpi = active(api, line)
    assert progress(api, MANAGER, kpi["id"], "2027-01-01").status_code == 403
    assert progress(api, CON_PERSON, kpi["id"], "2027-01-01").status_code == 404
    for period in ("2026-12-01", "2027-01-15"):
        outside = progress(api, ALI, kpi["id"], period)
        assert problems(outside) == [("period", "period_outside_plan_year")]
    unknown = progress(api, ALI, kpi["id"], "2027-01-01", confidence="fine")
    assert unknown.status_code == 422
    assert [e["field"] for e in unknown.json()["errors"]] == ["confidence"]
    link = progress(api, ALI, kpi["id"], "2027-01-01", evidence_url="see the shared drive")
    assert problems(link) == [("evidence_url", "evidence_url_not_a_link")]


# ---- who sees what (section 12) ---------------------------------------------------------


def test_a_persons_kpis_are_read_by_those_section_12_allows(api, line):
    kpi = create(api, ALI, line, submit=True).json()
    for reader in (ALI, MANAGER, JC_HEAD, JC_CXO, HRBP, CEO):
        found = listed(api, reader, owner=ALI)
        assert found.status_code == 200, reader
        assert [k["id"] for k in found.json()["kpis"]] == [kpi["id"]], reader
        assert found.json()["is_self"] is (reader == ALI)
        assert get(api, reader, kpi["id"]).status_code == 200
    for stranger in (ZAINAB, CON_PERSON):
        assert listed(api, stranger, owner=ALI).status_code == 404
        assert get(api, stranger, kpi["id"]).status_code == 404
        assert (
            api.get(f"{PERF}/weights", params={"owner": ALI}, headers=as_(stranger)).status_code
            == 404
        )
    assert api.get(f"{KPIS}/{kpi['id']}/versions", headers=as_(HRBP)).json()[0]["version_no"] == 1
    assert len(api.get(f"{KPIS}/{kpi['id']}/history", headers=as_(HRBP)).json()) == 2


def test_weights_count_submitted_and_agreed_kpis(api, line):
    active(api, line, weight_percent="40")
    create(api, ALI, line, submit=True, name="Waiting", weight_percent="25")
    create(api, ALI, line, name="Draft", weight_percent="10")
    weights = api.get(
        f"{PERF}/weights", params={"owner": ALI, "plan_year": YEAR}, headers=as_(MANAGER)
    ).json()
    assert weights == {
        "allocated_percent": "65",
        "unallocated_percent": "35",
        "drafted_percent": "10",
        "min_each_percent": "5",
        "max_each_percent": "40",
    }


def test_every_move_is_recorded_with_who_made_it(api, session, line):
    kpi = active(api, line)
    moves = session.scalars(
        select(WorkflowTransition)
        .where(WorkflowTransition.subject_id == uuid.UUID(kpi["id"]))
        .order_by(WorkflowTransition.id)
    ).all()
    assert [(m.from_state, m.to_state, m.actor_person_ref) for m in moves] == [
        (None, "drafted", ALI),
        ("drafted", "submitted", ALI),
        ("submitted", "agreed", MANAGER),
        ("agreed", "active", MANAGER),
    ]
    version = session.scalars(
        select(KpiVersion).where(KpiVersion.kpi_id == uuid.UUID(kpi["id"]))
    ).one()
    assert (version.agreed_by, str(version.weight)) == (MANAGER, "0.200000")
