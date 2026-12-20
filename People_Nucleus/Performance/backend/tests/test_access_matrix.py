"""Each role sees exactly what plain BRD section 12 allows, and nothing else
(roadmap plan 1B), on the made-up organisation in
app/platform/stand_in/jazzworld_org.json.

Expected sets are written out by hand from section 12, not computed, so a rule
that grants too much fails as surely as one that grants too little.

The made-up organisation:
  P001 Group CEO
  ├── P002 CPO ── P030 HRBP (covers JazzCash), P031 HRBP (covers Consumer),
  │               P032 Head of Rewards ── P033 Rewards Analyst
  ├── P003 Group CFO (Finance, Group CFO; unit CXO of Finance) ── P040 Finance ── P041 Finance
  ├── P004 President JazzCash (unit CXO) ── P010 ── P011 ── P012, P013
  │                                          │      └── P014
  │                                          └── P015 ── P016
  ├── P005 President Consumer (unit CXO) ── P020 ── P021 ── P022, P023
  │                                                 └── P024
  ├── P006 Chief of Staff
  └── P050 Compliance
  P060 People Committee member (no manager)
"""

from datetime import UTC, date, datetime, timedelta

import pytest

from app.platform.access import Action, DataClass, Resource, Role
from app.platform.access_policy import (
    KIND_KPI,
    KIND_NOTIFICATION,
    KIND_SCORECARD,
    KIND_SETTING,
    KIND_TEAM_KPI,
)
from app.platform.stand_in.people import load_org

EVERYONE = frozenset(p.ref for p in load_org().people)
JAZZCASH = frozenset({"P004", "P010", "P011", "P012", "P013", "P014", "P015", "P016"})
CONSUMER = frozenset({"P005", "P020", "P021", "P022", "P023", "P024"})
UNITS = [
    "FN-CEO-OFFICE",
    "FN-HR",
    "FN-FINANCE",
    "FN-COMPLIANCE",
    "SBU-JAZZCASH",
    "SBU-CONSUMER",
    "BOARD",
]
UNIT_OF = {p.ref: p.unit_ref for p in load_org().people}


def goals(subject: str) -> Resource:
    return Resource(DataClass.GOALS, subject_person_ref=subject, unit_ref=None, kind=KIND_KPI)


def scorecard(unit: str | None) -> Resource:
    return Resource(
        DataClass.SCORECARDS, subject_person_ref=None, unit_ref=unit, kind=KIND_SCORECARD
    )


# ---- roles -------------------------------------------------------------------

EXPECTED_ROLES = {
    "P012": {Role.EMPLOYEE},
    "P011": {Role.EMPLOYEE, Role.LINE_MANAGER},
    "P010": {Role.EMPLOYEE, Role.LINE_MANAGER, Role.SKIP_LEVEL, Role.HOD},  # L5 (A-315)
    "P004": {Role.EMPLOYEE, Role.LINE_MANAGER, Role.SKIP_LEVEL, Role.UNIT_CXO},
    "P030": {Role.EMPLOYEE, Role.HRBP},
    "P032": {Role.EMPLOYEE, Role.LINE_MANAGER, Role.REWARDS, Role.HOD},
    "P041": {Role.EMPLOYEE, Role.FINANCE},
    "P003": {
        Role.EMPLOYEE,
        Role.LINE_MANAGER,
        Role.SKIP_LEVEL,
        Role.FINANCE,
        Role.GROUP_CFO,  # plan R2-3B (A-128)
        Role.UNIT_CXO,
    },
    "P001": {Role.EMPLOYEE, Role.LINE_MANAGER, Role.SKIP_LEVEL, Role.GROUP_CEO},
    "P002": {Role.EMPLOYEE, Role.LINE_MANAGER, Role.SKIP_LEVEL, Role.CPO},
    "P050": {Role.EMPLOYEE, Role.COMPLIANCE},
    "P060": {Role.EMPLOYEE, Role.PEOPLE_COMMITTEE},
}


@pytest.mark.parametrize("person", sorted(EXPECTED_ROLES))
def test_roles_come_from_reporting_lines_and_position(policy, person):
    assert policy.roles_of(person) == EXPECTED_ROLES[person]


def test_unknown_person_has_no_roles(policy):
    assert policy.roles_of("NOBODY") == frozenset()


# ---- goals and progress (section 12, first row) ------------------------------

EXPECTED_GOALS = {
    # Employee: own.
    "P012": {"P012"},
    "P033": {"P033"},
    # Line manager: own and line.
    "P011": {"P011", "P012", "P013"},
    # Skip-level: line, direct and indirect.
    "P010": {"P010", "P011", "P012", "P013", "P014"},
    # HRBP: unit covered (JazzCash), plus own.
    "P030": {"P030"} | JAZZCASH,
    # Unit CXO: unit.
    "P004": JAZZCASH,
    "P005": CONSUMER,
    # Rewards: nothing by role; as a manager, own line only.
    "P032": {"P032", "P033"},
    # Finance: nothing by role. The Group CFO is also unit CXO of Finance.
    "P041": {"P041"},
    "P003": {"P003", "P040", "P041"},
    # People Committee and Compliance: nothing beyond own.
    "P060": {"P060"},
    "P050": {"P050"},
    # Group CEO and CPO: all.
    "P001": EVERYONE,
    "P002": EVERYONE,
}


def resolve(policy, visible_set) -> set[str]:
    if visible_set.everyone:
        return set(EVERYONE)
    by_unit = {p for p, unit in UNIT_OF.items() if unit in visible_set.unit_refs}
    return set(visible_set.person_refs) | by_unit


@pytest.mark.parametrize("viewer", sorted(EXPECTED_GOALS))
def test_goals_visible_set_is_exactly_section_12(policy, actor_for, viewer):
    seen = resolve(policy, policy.visible(actor_for(viewer), DataClass.GOALS))
    assert seen == set(EXPECTED_GOALS[viewer])


@pytest.mark.parametrize("viewer", sorted(EXPECTED_GOALS))
def test_goals_read_check_matches_visible_set_for_every_person(policy, actor_for, viewer):
    actor = actor_for(viewer)
    allowed = {s for s in EVERYONE if policy.check(actor, Action.READ, goals(s)).allowed}
    assert allowed == set(EXPECTED_GOALS[viewer])


def test_a_persons_alignment_is_read_as_their_goals_are(client, dev_sign_in, policy, actor_for):
    """The organisation graph's alignment view (A-85) through the API: about
    P012 (Ali), for exactly those who may read his goals."""
    expected = {
        viewer
        for viewer in EVERYONE
        if policy.check(actor_for(viewer), Action.READ, goals("P012")).allowed
    }
    assert {"P012", "P011", "P010", "P004", "P030", "P001", "P002"} <= expected
    assert "P013" not in expected  # a peer
    readers = {
        person
        for person in EVERYONE
        if client.get(
            "/api/v1/perf/people/P012/alignment",
            params={"plan_year": 2027},
            headers={"X-Dev-Person": person},
        ).status_code
        == 200
    }
    assert readers == expected


def test_only_the_owner_creates_and_edits_their_goals(policy, actor_for):
    for viewer in EVERYONE:
        for action in (Action.CREATE, Action.EDIT):
            decision = policy.check(actor_for(viewer), action, goals("P012"))
            assert decision.allowed == (viewer == "P012"), (viewer, action)


def test_only_the_direct_line_manager_agrees_a_kpi(policy, actor_for):
    # Not the skip-level (P010), the unit CXO (P004), the HRBP (P030) or the CEO.
    agreed_by = {
        v for v in EVERYONE if policy.check(actor_for(v), Action.APPROVE, goals("P012")).allowed
    }
    assert agreed_by == {"P011"}


# ---- team KPIs (R-01) ----------------------------------------------------------


def give(recipient: str) -> Resource:
    return Resource(
        DataClass.GOALS, subject_person_ref=recipient, unit_ref=None, kind=KIND_TEAM_KPI
    )


@pytest.mark.parametrize(
    ("giver", "recipient", "allowed"),
    [
        ("P011", "P012", True),  # line manager, direct report
        ("P010", "P012", True),  # line manager, indirect report: still their line
        ("P011", "P014", False),  # not in their line
        ("P004", "P016", True),  # unit CXO, own unit
        ("P005", "P022", True),  # unit CXO, own unit
        ("P004", "P022", False),  # unit CXO, another unit
        ("P030", "P012", False),  # HRBP does not give KPIs
        ("P012", "P013", False),  # employee
    ],
)
def test_team_kpi_giving(policy, actor_for, giver, recipient, allowed):
    assert policy.check(actor_for(giver), Action.CREATE, give(recipient)).allowed is allowed


def team_kpi_for(unit: str | None) -> Resource:
    """Creating a team KPI: for one's line (no unit) or across a unit."""
    return Resource(DataClass.GOALS, subject_person_ref=None, unit_ref=unit, kind=KIND_TEAM_KPI)


def test_who_creates_a_team_kpi(policy, actor_for):
    # R-01: anyone with people below them, for their line; a unit CXO for a unit they lead.
    for_line = {
        v for v in EVERYONE if policy.check(actor_for(v), Action.CREATE, team_kpi_for(None)).allowed
    }
    assert for_line == {v for v in EVERYONE if Role.LINE_MANAGER in policy.roles_of(v)}
    for unit, leader in (
        ("SBU-JAZZCASH", "P004"),
        ("SBU-CONSUMER", "P005"),
        ("FN-FINANCE", "P003"),
    ):
        creators = {
            v
            for v in EVERYONE
            if policy.check(actor_for(v), Action.CREATE, team_kpi_for(unit)).allowed
        }
        assert creators == {leader}, unit


# ---- scorecards (section 12, scorecards row; R-04) --------------------------------

ALL_UNITS = set(UNITS)
EXPECTED_SCORECARD_UNITS = {
    # Employee, line manager, skip-level: JazzWorld summary and own unit.
    "P012": {"SBU-JAZZCASH"},
    "P011": {"SBU-JAZZCASH"},
    "P010": {"SBU-JAZZCASH"},
    "P006": {"FN-CEO-OFFICE"},
    "P050": {"FN-COMPLIANCE"},
    # HRBP: unit covered, plus own unit as an employee.
    "P030": {"FN-HR", "SBU-JAZZCASH"},
    # Unit CXO: own unit and JazzWorld.
    "P004": {"SBU-JAZZCASH"},
    # Rewards, Finance, Group CEO, CPO, People Committee: all.
    "P032": ALL_UNITS,
    "P041": ALL_UNITS,
    "P003": ALL_UNITS,
    "P001": ALL_UNITS,
    "P002": ALL_UNITS,
    "P060": ALL_UNITS,
}


@pytest.mark.parametrize("viewer", sorted(EXPECTED_SCORECARD_UNITS))
def test_scorecard_read_is_exactly_section_12(policy, actor_for, viewer):
    actor = actor_for(viewer)
    assert policy.check(actor, Action.READ, scorecard(None)).allowed, "JazzWorld scorecard"
    allowed = {u for u in UNITS if policy.check(actor, Action.READ, scorecard(u)).allowed}
    assert allowed == EXPECTED_SCORECARD_UNITS[viewer]


@pytest.mark.parametrize(
    ("unit", "only_editor"),
    [
        (None, "P001"),  # the company scorecard: the CEO
        ("SBU-JAZZCASH", "P004"),  # each CXO: their own SBU
        ("SBU-CONSUMER", "P005"),
        ("FN-FINANCE", "P003"),
        ("FN-HR", None),  # no unit CXO mapped for HR in the made-up organisation
    ],
)
def test_only_the_ceo_or_the_units_cxo_enters_a_scorecard(policy, actor_for, unit, only_editor):
    for action in (Action.CREATE, Action.EDIT):
        editors = {
            v for v in EVERYONE if policy.check(actor_for(v), action, scorecard(unit)).allowed
        }
        assert editors == ({only_editor} if only_editor else set()), action


def test_nobody_outside_the_access_map_gets_anything(policy):
    from app.platform.access import Actor

    ghost = Actor(person_ref="NOBODY", roles=frozenset({Role.GROUP_CEO}))
    assert not policy.check(ghost, Action.READ, goals("P012")).allowed
    assert not policy.check(ghost, Action.READ, scorecard(None)).allowed


def test_every_decision_names_its_rule(policy, actor_for):
    decision = policy.check(actor_for("P011"), Action.APPROVE, goals("P012"))
    assert decision.reason == "goals_direct_manager_agrees"
    decision = policy.check(actor_for("P010"), Action.APPROVE, goals("P012"))
    assert decision.reason == "goals_agree_direct_manager_only"


# ---- run-time settings (DM-09, R-07) and notifications (plan 1A) ----------------

SETTING = Resource(DataClass.SETTINGS, subject_person_ref=None, unit_ref=None, kind=KIND_SETTING)


def test_everyone_in_the_access_map_reads_the_settings(policy, actor_for):
    readers = {v for v in EVERYONE if policy.check(actor_for(v), Action.READ, SETTING).allowed}
    assert readers == set(EVERYONE)


def test_only_the_cpo_changes_settings(policy, actor_for):
    # DM-09 (owner, 7 Oct 2026) and R-07: the CPO alone. Not the Group CEO
    # (P001), not Rewards (P032), not an HRBP (P030).
    for action in (Action.CREATE, Action.EDIT):
        editors = {v for v in EVERYONE if policy.check(actor_for(v), action, SETTING).allowed}
        assert editors == {"P002"}, action
    decision = policy.check(actor_for("P001"), Action.EDIT, SETTING)
    assert decision.reason == "settings_cpo_only" and not decision.allowed


AGENT_SWITCHES = [
    ("agent_enabled_everywhere.goal", None),
    ("agent_enabled.goal", "JAZZCASH"),
    ("agent_enabled_everywhere.feedback", None),
    ("agent_enabled.feedback", "JAZZCASH"),
    ("agent_enabled_everywhere.forecast", None),
    ("agent_enabled.forecast", "JAZZ-MOBILE"),
]


@pytest.mark.parametrize(("key", "scope_ref"), AGENT_SWITCHES)
def test_only_the_cpo_switches_an_agent_off(client, dev_sign_in, key, scope_ref):
    # R-07 and A-45 (plan R2-1B): both of each agent's switches, the CPO alone.
    # Through the API, so the rule is the one the settings routes apply.
    body = {"value": False, "scope_ref": scope_ref, "reason": "Paused for review"}
    for person in [*sorted(EVERYONE - {"P002"}), "P002"]:  # the CPO last
        response = client.put(
            f"/api/v1/settings/{key}",
            json=body,
            headers={
                "X-Dev-Person": person,
                "Idempotency-Key": f"{key}-{scope_ref}-{person}",
                "If-Match": '"default"',
            },
        )
        expected = 200 if person == "P002" else 403
        assert response.status_code == expected, (person, response.json())


def test_nobody_outside_the_access_map_reads_settings(policy):
    from app.platform.access import Actor

    ghost = Actor(person_ref="NOBODY", roles=frozenset({Role.CPO}))
    assert not policy.check(ghost, Action.READ, SETTING).allowed
    assert not policy.check(ghost, Action.EDIT, SETTING).allowed


def notification_of(recipient: str) -> Resource:
    return Resource(
        DataClass.NOTIFICATIONS, subject_person_ref=recipient, unit_ref=None, kind=KIND_NOTIFICATION
    )


@pytest.mark.parametrize("recipient", ["P012", "P011", "P002"])
def test_each_person_sees_only_their_own_notifications(policy, actor_for, recipient):
    for action in (Action.READ, Action.EDIT):
        readers = {
            v
            for v in EVERYONE
            if policy.check(actor_for(v), action, notification_of(recipient)).allowed
        }
        assert readers == {recipient}, action


def test_only_the_cpo_reads_the_entry_times(policy, actor_for):
    # Plan 3A (owner, 9 Oct 2026): the 3-minute measure, medians only.
    from app.platform.access_policy import KIND_ENTRY_TIMES

    times = Resource(DataClass.GOALS, subject_person_ref=None, unit_ref=None, kind=KIND_ENTRY_TIMES)
    readers = {v for v in EVERYONE if policy.check(actor_for(v), Action.READ, times).allowed}
    assert readers == {"P002"}


# ---- break-glass (plan 3C; section 12; R-08; A-19 to A-22) ------------------------------


def grant_of(requester: str | None) -> Resource:
    from app.platform.access_policy import KIND_BREAK_GLASS_GRANT

    return Resource(
        DataClass.BREAK_GLASS,
        subject_person_ref=requester,
        unit_ref=None,
        kind=KIND_BREAK_GLASS_GRANT,
    )


def test_only_hrbps_and_compliance_ask_for_break_glass(policy, actor_for):
    # R-08 (owner, 5 Oct 2026).
    askers = {
        v for v in EVERYONE if policy.check(actor_for(v), Action.CREATE, grant_of(None)).allowed
    }
    assert askers == {"P030", "P031", "P050"}


def test_only_the_cpo_approves_break_glass(policy, actor_for):
    approvers = {
        v for v in EVERYONE if policy.check(actor_for(v), Action.APPROVE, grant_of("P050")).allowed
    }
    assert approvers == {"P002"}


@pytest.mark.parametrize("requester", ["P050", "P030"])
def test_a_grant_is_seen_and_ended_by_its_requester_and_the_cpo(policy, actor_for, requester):
    # A-22 and A-20 (owner, 9 Oct 2026).
    for action in (Action.READ, Action.EDIT):
        allowed = {
            v for v in EVERYONE if policy.check(actor_for(v), action, grant_of(requester)).allowed
        }
        assert allowed == {requester, "P002"}, action


def _grant(session, *, status: str, ends_in: timedelta | None):
    from app.platform.models import BreakGlassGrant

    session.add(
        BreakGlassGrant(
            requester_person_ref="P050",
            subject_person_ref="P012",
            reason="Case 2026-114",
            requested_until=date.today(),
            status=status,
            ends_at=datetime.now(UTC) + ends_in if ends_in is not None else None,
        )
    )
    session.flush()


@pytest.mark.parametrize(
    ("status", "ends_in", "extra"),
    [
        ("approved", timedelta(hours=1), {"P012"}),  # active: that one person only
        ("approved", timedelta(seconds=-1), set()),  # expired by itself
        ("requested", None, set()),
        ("declined", None, set()),
        ("ended", timedelta(hours=1), set()),
    ],
)
def test_break_glass_opens_one_persons_goals_while_active(
    policy, actor_for, session, status, ends_in, extra
):
    _grant(session, status=status, ends_in=ends_in)
    actor = actor_for("P050")
    allowed = {s for s in EVERYONE if policy.check(actor, Action.READ, goals(s)).allowed}
    assert allowed == {"P050"} | extra
    # Lists never grow (A-19): the visible set is the normal one.
    assert resolve(policy, policy.visible(actor, DataClass.GOALS)) == {"P050"}
    # Read only: never create, edit or agree.
    for action in (Action.CREATE, Action.EDIT, Action.APPROVE):
        assert not policy.check(actor, action, goals("P012")).allowed
    if extra:
        decision = policy.check(actor, Action.READ, goals("P012"))
        assert (decision.reason, decision.via_break_glass) == ("goals_break_glass", True)


# ---- the AI acceptance report (R-09; A-26) ----------------------------------------------


def report(kind: str, unit: str | None = None) -> Resource:
    return Resource(DataClass.AGENT_REPORT, subject_person_ref=None, unit_ref=unit, kind=kind)


def test_who_reads_the_acceptance_summary(policy, actor_for):
    from app.platform.access_policy import KIND_ACCEPTANCE_SUMMARY

    readers = {
        v
        for v in EVERYONE
        if policy.check(actor_for(v), Action.READ, report(KIND_ACCEPTANCE_SUMMARY)).allowed
    }
    assert readers == {"P060", "P002", "P001", "P030", "P031"}


@pytest.mark.parametrize(
    ("unit", "expected"),
    [
        (None, {"P001", "P002"}),  # a manager with no unit known: CPO and Group CEO
        ("SBU-JAZZCASH", {"P001", "P002", "P030"}),
        ("SBU-CONSUMER", {"P001", "P002", "P031"}),
        ("FN-HR", {"P001", "P002"}),
    ],
)
def test_who_reads_each_managers_figures(policy, actor_for, unit, expected):
    from app.platform.access_policy import KIND_ACCEPTANCE_MANAGERS

    readers = {
        v
        for v in EVERYONE
        if policy.check(actor_for(v), Action.READ, report(KIND_ACCEPTANCE_MANAGERS, unit)).allowed
    }
    assert readers == expected


# ---- the audit-chain check's results (A-28) ---------------------------------------------


def test_only_the_cpo_reads_the_audit_checks(policy, actor_for):
    from app.platform.access_policy import KIND_AUDIT_CHECKS

    checks = Resource(
        DataClass.AUDIT, subject_person_ref=None, unit_ref=None, kind=KIND_AUDIT_CHECKS
    )
    readers = {v for v in EVERYONE if policy.check(actor_for(v), Action.READ, checks).allowed}
    assert readers == {"P002"}


# ---- release 2: feedback and check-ins (P2), transcripts (P5); plan R2-1A ---------------
#
# Sections 6 and 12, built as both allow until the BRD author rules (C-01,
# C-02, C-08): the employee, their manager, the manager's manager (C-08: one
# person, not the whole line), the HRBP for the unit, and the giver of each
# item (A-31). Unit CXOs, the Group CEO and the CPO see none of it yet.


def p2(kind: str, subject: str, author: str | None = None) -> Resource:
    return Resource(
        DataClass.FEEDBACK,
        subject_person_ref=subject,
        unit_ref=None,
        kind=kind,
        author_person_ref=author,
    )


def who_may(policy, actor_for, action, resource) -> set[str]:
    return {v for v in EVERYONE if policy.check(actor_for(v), action, resource).allowed}


@pytest.mark.parametrize(
    ("kind", "subject", "author", "expected"),
    [
        # Self-reflection: the employee and the manager (section 6).
        ("feedback_self_reflection", "P012", "P012", {"P012", "P011"}),
        # Peer: the employee, the manager and the giver (C-02; A-31).
        ("feedback_peer", "P012", "P022", {"P012", "P011", "P022"}),
        # Manager feedback: employee, manager, manager's manager, HRBP.
        ("feedback_manager", "P012", "P011", {"P012", "P011", "P010", "P030"}),
        # Two levels up from P016 is the President: P004 is the manager's manager.
        ("feedback_manager", "P016", "P015", {"P016", "P015", "P004", "P030"}),
        # A check-in and its summary: the same people (C-01; C-08).
        ("check_in", "P012", "P011", {"P012", "P011", "P010", "P030"}),
        ("check_in", "P010", "P004", {"P010", "P004", "P001", "P030"}),
        ("check_in", "P022", "P021", {"P022", "P021", "P020", "P031"}),
        # One upward answer: its giver only, not even the manager (C-02).
        ("feedback_upward", "P011", "P012", {"P012"}),
        # The combined upward view: the manager it is about, only.
        ("feedback_upward_combined", "P011", None, {"P011"}),
        # A feedback request: requester, the KPI's owner, their manager.
        ("feedback_request", "P012", "P012", {"P012", "P011"}),
        ("feedback_request", "P012", "P011", {"P012", "P011"}),
        # One person's ask: that person.
        ("feedback_ask", "P022", "P012", {"P022"}),
        # Consent taps: the two people in the meeting.
        ("check_in_consent", "P012", "P011", {"P012", "P011"}),
    ],
)
def test_p2_read_is_exactly_sections_6_and_12(policy, actor_for, kind, subject, author, expected):
    assert who_may(policy, actor_for, Action.READ, p2(kind, subject, author)) == expected


def test_a_check_in_stays_visible_to_the_manager_who_took_part(policy, actor_for):
    # P014's check-in held by P011 (say, before a move): P011 still sees it.
    readers = who_may(policy, actor_for, Action.READ, p2("check_in", "P014", "P011"))
    assert readers == {"P014", "P011", "P010", "P004", "P030"}


@pytest.mark.parametrize(
    ("kind", "subject", "expected"),
    [
        ("feedback_self_reflection", "P012", {"P012"}),
        ("feedback_manager", "P012", {"P011"}),  # the line manager only
        ("feedback_upward", "P011", {"P012", "P013"}),  # P011's direct reports
        ("check_in", "P012", {"P011"}),  # R-02: only the manager books
        ("feedback_request", "P012", {"P012", "P011"}),  # A-34
    ],
)
def test_who_gives_feedback_and_books_check_ins(policy, actor_for, kind, subject, expected):
    assert who_may(policy, actor_for, Action.CREATE, p2(kind, subject)) == expected


def test_anyone_but_the_person_gives_peer_feedback(policy, actor_for):
    givers = who_may(policy, actor_for, Action.CREATE, p2("feedback_peer", "P012"))
    assert givers == set(EVERYONE) - {"P012"}


def test_consent_is_given_by_the_two_people_in_the_meeting(policy, actor_for):
    tap = p2("check_in_consent", "P012", "P011")
    assert who_may(policy, actor_for, Action.CREATE, tap) == {"P012", "P011"}


def test_the_organiser_runs_a_check_in_and_the_employee_answers(policy, actor_for):
    check_in = p2("check_in", "P012", "P011")
    assert who_may(policy, actor_for, Action.EDIT, check_in) == {"P011"}
    assert who_may(policy, actor_for, Action.APPROVE, check_in) == {"P012"}


@pytest.mark.parametrize(
    "kind",
    ["feedback_self_reflection", "feedback_manager", "feedback_peer", "feedback_upward"],
)
def test_feedback_is_never_edited(policy, actor_for, kind):
    # A-31: not even by its giver.
    item = p2(kind, "P012", "P011")
    for action in (Action.EDIT, Action.APPROVE):
        assert who_may(policy, actor_for, action, item) == set(), action


@pytest.mark.parametrize(
    "kind", ["feedback_self_reflection", "feedback_peer", "feedback_manager", "check_in"]
)
@pytest.mark.parametrize("viewer", sorted(EVERYONE))
def test_feedback_visible_set_matches_the_read_check(policy, actor_for, viewer, kind):
    # Lists filter by visible_feedback(); a row's giver or participant is
    # added by the query, so compare with an author who is nobody here.
    actor = actor_for(viewer)
    listed = resolve(policy, policy.visible_feedback(actor, kind))
    allowed = {s for s in EVERYONE if policy.check(actor, Action.READ, p2(kind, s)).allowed}
    assert listed == allowed


def test_upward_answers_are_never_listed_and_the_combined_view_is_ones_own(policy, actor_for):
    assert resolve(policy, policy.visible_feedback(actor_for("P011"), "feedback_upward")) == set()
    combined = policy.visible_feedback(actor_for("P011"), "feedback_upward_combined")
    assert resolve(policy, combined) == {"P011"}


def test_unit_cxo_ceo_and_cpo_see_no_p2_until_c01_is_ruled(policy, actor_for):
    # P005 (unit CXO of Consumer) is not P022's manager or manager's manager.
    for viewer in ("P005", "P001", "P002"):
        actor = actor_for(viewer)
        for kind in ("feedback_manager", "check_in"):
            assert not policy.check(actor, Action.READ, p2(kind, "P022", "P021")).allowed


def transcript(subject: str, author: str) -> Resource:
    return Resource(
        DataClass.TRANSCRIPTS,
        subject_person_ref=subject,
        unit_ref=None,
        kind="transcript",
        author_person_ref=author,
    )


def test_a_transcript_is_for_the_two_people_in_the_meeting_only(policy, actor_for):
    # Section 12: "Own meetings, until deleted"; not the skip-level, the
    # HRBP, the CPO or the Group CEO.
    assert who_may(policy, actor_for, Action.READ, transcript("P012", "P011")) == {"P012", "P011"}
    for action in (Action.CREATE, Action.EDIT, Action.APPROVE):
        assert who_may(policy, actor_for, action, transcript("P012", "P011")) == set()


def test_break_glass_opens_neither_feedback_nor_transcripts(policy, actor_for, session):
    _grant(session, status="approved", ends_in=timedelta(hours=1))  # P050 on P012
    actor = actor_for("P050")
    assert policy.check(actor, Action.READ, goals("P012")).allowed  # goals only (A-19)
    assert not policy.check(actor, Action.READ, p2("check_in", "P012", "P011")).allowed
    assert not policy.check(actor, Action.READ, p2("feedback_manager", "P012", "P011")).allowed
    assert not policy.check(actor, Action.READ, transcript("P012", "P011")).allowed


def test_nobody_outside_the_access_map_gets_feedback_or_transcripts(policy):
    from app.platform.access import Actor

    ghost = Actor(person_ref="NOBODY", roles=frozenset({Role.CPO}))
    assert not policy.check(ghost, Action.READ, p2("feedback_self_reflection", "NOBODY")).allowed
    assert not policy.check(ghost, Action.READ, transcript("P012", "NOBODY")).allowed
    assert resolve(policy, policy.visible_feedback(ghost, "check_in")) == set()
    # Data about someone who is not in the map is refused for everyone.
    assert not policy.check(ghost, Action.CREATE, p2("feedback_peer", "GONE")).allowed


# ---- release 2: scorecard results (section 7; U-11) -----------------------------------


def result(unit: str | None, maker: str | None = None) -> Resource:
    return Resource(
        DataClass.SCORECARDS,
        subject_person_ref=None,
        unit_ref=unit,
        kind="scorecard_result",
        author_person_ref=maker,
    )


def test_finance_enters_results_and_a_second_finance_person_approves(policy, actor_for):
    assert who_may(policy, actor_for, Action.CREATE, result("SBU-JAZZCASH")) == {
        "P003",
        "P040",
        "P041",
    }
    # Maker-checker: never the maker.
    approvers = who_may(policy, actor_for, Action.APPROVE, result("SBU-JAZZCASH", "P041"))
    assert approvers == {"P003", "P040"}
    assert who_may(policy, actor_for, Action.EDIT, result(None, "P041")) == set()


@pytest.mark.parametrize("viewer", sorted(EXPECTED_SCORECARD_UNITS))
def test_results_are_read_as_scorecards_are(policy, actor_for, viewer):
    actor = actor_for(viewer)
    assert policy.check(actor, Action.READ, result(None)).allowed, "JazzWorld"
    allowed = {u for u in UNITS if policy.check(actor, Action.READ, result(u)).allowed}
    assert allowed == EXPECTED_SCORECARD_UNITS[viewer]


def unchecked(unit: str | None) -> Resource:
    return Resource(
        DataClass.SCORECARDS,
        subject_person_ref=None,
        unit_ref=unit,
        kind="scorecard_result_unchecked",
    )


@pytest.mark.parametrize("unit", [None, "SBU-JAZZCASH", "FN-FINANCE"])
def test_only_finance_reads_numbers_waiting_for_a_check_or_rejected(policy, actor_for, unit):
    """A-119 (owner, 23 Oct 2026); the Group CEO and the CPO, who see every
    scorecard, see only numbers that count."""
    assert who_may(policy, actor_for, Action.READ, unchecked(unit)) == {"P003", "P040", "P041"}
    assert who_may(policy, actor_for, Action.CREATE, unchecked(unit)) == set()


def test_a_feed_number_has_no_maker_so_any_finance_person_checks_it(policy, actor_for):
    """A-125: Finance's closed numbers from the feed wait for one Finance person."""
    assert who_may(policy, actor_for, Action.APPROVE, result("SBU-JAZZCASH")) == {
        "P003",
        "P040",
        "P041",
    }


# ---- release 2: lock, restatement and underpin (plan R2-3B; A-128 to A-133) -------------


def scorecard_kind(kind: str, unit: str | None, maker: str | None = None) -> Resource:
    return Resource(
        DataClass.SCORECARDS,
        subject_person_ref=None,
        unit_ref=unit,
        kind=kind,
        author_person_ref=maker,
    )


@pytest.mark.parametrize("unit", [None, *UNITS])
def test_only_the_group_cfo_locks_every_scorecards_results(policy, actor_for, unit):
    """Section 7: "locked by the Group CFO", for JazzWorld and each unit (A-128):
    not the unit's CXO, not the other Finance people."""
    lock = scorecard_kind("scorecard_lock", unit)
    assert who_may(policy, actor_for, Action.APPROVE, lock) == {"P003"}
    for action in (Action.CREATE, Action.EDIT):
        assert who_may(policy, actor_for, action, lock) == set()


@pytest.mark.parametrize("viewer", sorted(EXPECTED_SCORECARD_UNITS))
def test_the_lock_and_its_versions_are_read_as_scorecards_are(policy, actor_for, viewer):
    actor = actor_for(viewer)
    for kind in ("scorecard_lock", "scorecard_restatement", "scorecard_underpin"):
        assert policy.check(actor, Action.READ, scorecard_kind(kind, None)).allowed, kind
        allowed = {
            u for u in UNITS if policy.check(actor, Action.READ, scorecard_kind(kind, u)).allowed
        }
        assert allowed == EXPECTED_SCORECARD_UNITS[viewer], kind


def test_finance_enters_a_restatement_and_the_group_cfo_approves_it(policy, actor_for):
    """A-131: Finance enters it; the Group CFO approves; never the maker."""
    restated = scorecard_kind("scorecard_restatement", "SBU-JAZZCASH")
    assert who_may(policy, actor_for, Action.CREATE, restated) == {"P003", "P040", "P041"}
    by_finance = scorecard_kind("scorecard_restatement", "SBU-JAZZCASH", "P040")
    assert who_may(policy, actor_for, Action.APPROVE, by_finance) == {"P003"}
    # The Group CFO's own restatement: another Finance person approves it.
    by_cfo = scorecard_kind("scorecard_restatement", None, "P003")
    assert who_may(policy, actor_for, Action.APPROVE, by_cfo) == {"P040", "P041"}
    assert who_may(policy, actor_for, Action.EDIT, by_finance) == set()


@pytest.mark.parametrize("unit", [None, "SBU-JAZZCASH"])
def test_nobody_records_the_underpin_until_i19_is_answered(policy, actor_for, unit):
    """A-132: I-19 is open, so no role records the penalty."""
    underpin = scorecard_kind("scorecard_underpin", unit)
    for action in (Action.CREATE, Action.EDIT, Action.APPROVE):
        assert who_may(policy, actor_for, action, underpin) == set(), action


def test_the_underpin_rule_takes_the_role_i19_names(policy, actor_for, monkeypatch):
    """Once I-19 is answered its role goes in UNDERPIN_RECORDED_BY; the CPO stands in here."""
    monkeypatch.setattr("app.platform.access_policy.UNDERPIN_RECORDED_BY", frozenset({Role.CPO}))
    underpin = scorecard_kind("scorecard_underpin", None)
    assert who_may(policy, actor_for, Action.CREATE, underpin) == {"P002"}


def test_the_lock_rules_are_named(policy, actor_for):
    decision = policy.check(
        actor_for("P003"), Action.APPROVE, scorecard_kind("scorecard_lock", None)
    )
    assert decision.reason == "scorecard_lock_group_cfo"
    decision = policy.check(
        actor_for("P040"), Action.APPROVE, scorecard_kind("scorecard_lock", None)
    )
    assert decision.reason == "scorecard_lock_group_cfo_only"
    by_cfo = scorecard_kind("scorecard_restatement", None, "P003")
    assert policy.check(actor_for("P041"), Action.APPROVE, by_cfo).reason == (
        "restatement_second_finance_for_cfo"
    )
    underpin = scorecard_kind("scorecard_underpin", None)
    assert policy.check(actor_for("P002"), Action.CREATE, underpin).reason == "underpin_awaits_i19"


# ---- the Forecast Agent (plan R2-3C) -------------------------------------------------

# A-143: the ELT note goes to the ELT (unit CXOs: P003, P004, P005), the
# Group CEO and the CPO; Finance (P003, P040, P041) sends and reads it.
FORECAST_NOTE_READERS = {"P001", "P002", "P003", "P004", "P005", "P040", "P041"}
FORECAST_NOTE_SENDERS = {"P003", "P040", "P041"}
# Section 12, scorecards row, for a JazzCash scorecard: its own people, the
# HRBP covering it, and Rewards, Finance, the Group CEO, the CPO and the
# People Committee.
JAZZCASH_SCORECARD_READERS = JAZZCASH | {
    "P030",
    "P032",
    "P033",
    "P003",
    "P040",
    "P041",
    "P001",
    "P002",
    "P060",
}


def test_who_reads_and_sends_the_elt_note(policy, actor_for):
    note = scorecard_kind("forecast_note", None)
    assert who_may(policy, actor_for, Action.READ, note) == FORECAST_NOTE_READERS
    assert who_may(policy, actor_for, Action.CREATE, note) == FORECAST_NOTE_SENDERS
    for action in (Action.EDIT, Action.APPROVE):
        assert who_may(policy, actor_for, action, note) == set(), action
    assert policy.check(actor_for("P040"), Action.CREATE, note).reason == (
        "forecast_note_finance_sends"
    )
    assert policy.check(actor_for("P012"), Action.READ, note).reason == (
        "forecast_note_elt_and_finance_only"
    )


def test_the_forecast_is_read_as_its_scorecard_through_the_api(client, dev_sign_in):
    """Section 12: the agent sees what the person sees; a JazzCash scorecard's
    forecast is read exactly by those who read the scorecard, and only
    Finance may draft the note (for JazzWorld only)."""
    cxo = {"X-Dev-Person": "P004"}
    card = client.post(
        "/api/v1/scorecards",
        json={"plan_year": 2027, "type": "SBU", "owner_unit_ref": "SBU-JAZZCASH", "name": "JC"},
        headers={**cxo, "Idempotency-Key": "matrix-forecast-card"},
    ).json()
    client.post(
        f"/api/v1/scorecards/{card['id']}/lines",
        json={"kpi_name": "Revenue", "weight_percent": "100"},
        headers={**cxo, "Idempotency-Key": "matrix-forecast-line"},
    )
    client.post(
        f"/api/v1/scorecards/{card['id']}/publish",
        headers={**cxo, "Idempotency-Key": "matrix-forecast-publish"},
    )
    readers = {
        person
        for person in EVERYONE
        if client.get(
            f"/api/v1/scorecards/{card['id']}/forecast", headers={"X-Dev-Person": person}
        ).status_code
        == 200
    }
    assert readers == JAZZCASH_SCORECARD_READERS


# ---- release 3: reference files for pay (plan R3-1C; A-167, A-168) ----------------------


def pay_data(kind: str, maker: str | None = None) -> Resource:
    return Resource(
        DataClass.PAY_DATA,
        subject_person_ref=None,
        unit_ref=None,
        kind=kind,
        author_person_ref=maker,
    )


@pytest.mark.parametrize("kind", ["benchmark", "commission_population"])
def test_only_rewards_the_ceo_and_the_cpo_read_pay_data(policy, actor_for, kind):
    """Section 12: pay is "All" for Rewards, the Group CEO and the CPO (A-168);
    Finance sees pool totals only, so not these files."""
    assert who_may(policy, actor_for, Action.READ, pay_data(kind)) == {
        "P001",
        "P002",
        "P032",
        "P033",
    }


@pytest.mark.parametrize("kind", ["benchmark", "commission_population"])
def test_rewards_loads_and_a_second_rewards_person_approves(policy, actor_for, kind):
    """A-167: Rewards loads a file; another Rewards person approves it."""
    assert who_may(policy, actor_for, Action.CREATE, pay_data(kind)) == {"P032", "P033"}
    assert who_may(policy, actor_for, Action.APPROVE, pay_data(kind, "P032")) == {"P033"}
    assert who_may(policy, actor_for, Action.APPROVE, pay_data(kind, "P033")) == {"P032"}
    assert who_may(policy, actor_for, Action.EDIT, pay_data(kind, "P032")) == set()


def test_pay_data_of_an_unknown_kind_is_refused(policy, actor_for):
    assert who_may(policy, actor_for, Action.READ, pay_data("salary")) == set()


def test_the_veon_scorecard_is_read_by_the_all_scorecards_roles_and_the_group_cfo(
    policy, actor_for
):
    """A-168: Rewards, Finance, the Group CEO, the CPO and the People Committee
    see every scorecard; the Group CFO is measured on it. Not everyone, as
    the JazzWorld scorecard is."""
    veon = scorecard_kind("veon_scorecard", None)
    assert who_may(policy, actor_for, Action.READ, veon) == {
        "P001",
        "P002",
        "P003",
        "P032",
        "P033",
        "P040",
        "P041",
        "P060",
    }


def test_finance_loads_the_veon_scorecard_and_nobody_else_changes_it(policy, actor_for):
    """A-169: Finance loads VEON's file; the Group CEO, who enters the
    JazzWorld scorecard, does not enter this one."""
    veon = scorecard_kind("veon_scorecard", None)
    for action in (Action.CREATE, Action.EDIT):
        assert who_may(policy, actor_for, action, veon) == {"P003", "P040", "P041"}, action
    assert who_may(policy, actor_for, Action.APPROVE, veon) == set()


def test_results_through_the_api(client, dev_sign_in):
    """The template and the numbers waiting for a check, by person: only
    Finance downloads it and sees what waits (A-119, A-120)."""
    headers = {"X-Dev-Person": "P001"}
    card = client.post(
        "/api/v1/scorecards",
        json={"plan_year": 2027, "type": "JW", "name": "JazzWorld 2027"},
        headers={**headers, "Idempotency-Key": "matrix-results-card"},
    ).json()
    line = {"kpi_name": "Revenue", "weight_percent": "100", "target_value": "100"}
    client.post(
        f"/api/v1/scorecards/{card['id']}/lines",
        json=line,
        headers={**headers, "Idempotency-Key": "matrix-results-line"},
    )
    card = client.post(
        f"/api/v1/scorecards/{card['id']}/publish",
        headers={**headers, "Idempotency-Key": "matrix-results-publish"},
    ).json()
    entered = client.post(
        f"/api/v1/scorecards/{card['id']}/lines/{card['lines'][0]['id']}/results",
        json={
            "period_start": "2027-01-01",
            "period_end": "2027-03-31",
            "basis": "ytd",
            "value": "20",
            "tier": "closed",
        },
        headers={"X-Dev-Person": "P040", "Idempotency-Key": "matrix-results-enter"},
    )
    assert entered.status_code == 201, entered.json()

    downloads, sees_waiting = set(), set()
    for person in EVERYONE:
        as_person = {"X-Dev-Person": person}
        template = client.get(
            f"/api/v1/scorecards/{card['id']}/results/template", headers=as_person
        )
        if template.status_code == 200:
            downloads.add(person)
        shown = client.get(f"/api/v1/scorecards/{card['id']}/results", headers=as_person).json()
        if shown["lines"][0]["history"]:
            sees_waiting.add(person)
    assert downloads == {"P003", "P040", "P041"}
    assert sees_waiting == {"P003", "P040", "P041"}


# ---- release 3: ratings (P3) and pay (P4); plan R3-1B (A-176 to A-186) -------------------
#
# Section 12, written out by hand. Ratings: employee own after release; line
# manager and skip-level Line; HRBP Unit; Rewards All; Finance none; unit CXO
# Unit; Group CEO, CPO All; People Committee totals, named for ELT. Pay: the
# same, except the line manager and skip-level see their Line only during the
# salary-review window (A-178) and Finance sees the pool's totals only.

ALL_PAY = {"P001", "P002", "P032", "P033"}  # Group CEO, CPO, Rewards
ELT = {"P001", "P002", "P003", "P004", "P005"}  # grade ELT (A-186)


def pay_of(subject: str | None, kind: str = "pay_record", unit: str | None = None, year=None):
    return Resource(
        DataClass.PAY, subject_person_ref=subject, unit_ref=unit, kind=kind, plan_year=year
    )


def rating_of(subject: str | None, kind: str = "rating", unit: str | None = None, year=None):
    return Resource(
        DataClass.RATINGS, subject_person_ref=subject, unit_ref=unit, kind=kind, plan_year=year
    )


def _window(session, open_now: bool) -> None:
    from app.pay import release
    from app.platform import runtime_settings

    today = release.today()
    start = today - timedelta(days=3) if open_now else today + timedelta(days=3)
    runtime_settings.change(
        session,
        key="salary_review_window",
        value={"opens": start.isoformat(), "closes": (start + timedelta(days=10)).isoformat()},
        scope_ref=None,
        reason="Matrix",
        changed_by="P002",
    )
    session.flush()


def _release(session, year: int, kind: str, days_from_today: int) -> None:
    from app.pay import release
    from app.pay.models import PayReleaseDate
    from app.reward.models import PlanYear

    found = session.query(PlanYear).filter_by(year=year).one_or_none()
    if found is None:
        found = PlanYear(year=year, created_by="P032")
        session.add(found)
        session.flush()
    session.add(
        PayReleaseDate(
            plan_year_id=found.id,
            kind=kind,
            release_on=release.today() + timedelta(days=days_from_today),
            reason="Matrix",
            set_by="P002",
        )
    )
    session.flush()


PAY_READERS_WINDOW_CLOSED = {
    "P012": ALL_PAY | {"P030", "P004"},  # + HRBP JazzCash, JazzCash CXO
    "P041": ALL_PAY | {"P003"},  # + the Finance unit's CXO; no HRBP covers Finance
    "P004": ALL_PAY | {"P030", "P004", "P060"},  # an ELT member: + People Committee
    "P033": ALL_PAY,
    "P060": ALL_PAY,  # nobody manages the People Committee member
}
LINE_ABOVE = {"P012": {"P011", "P010", "P004", "P001"}, "P041": {"P040", "P003", "P001"}}


@pytest.mark.parametrize("subject", sorted(PAY_READERS_WINDOW_CLOSED))
def test_pay_read_is_exactly_section_12_outside_the_review_window(policy, actor_for, subject):
    assert (
        who_may(policy, actor_for, Action.READ, pay_of(subject))
        == (PAY_READERS_WINDOW_CLOSED[subject])
    )


@pytest.mark.parametrize("subject", ["P012", "P041"])
def test_line_managers_and_skip_levels_see_pay_only_in_the_review_window(
    policy, actor_for, session, subject
):
    _window(session, open_now=False)  # set, but not yet open
    assert (
        who_may(policy, actor_for, Action.READ, pay_of(subject))
        == (PAY_READERS_WINDOW_CLOSED[subject])
    )
    _window(session, open_now=True)
    assert who_may(policy, actor_for, Action.READ, pay_of(subject)) == (
        PAY_READERS_WINDOW_CLOSED[subject] | LINE_ABOVE[subject]
    )
    decision = policy.check(
        actor_for("P011" if subject == "P012" else "P040"), Action.READ, pay_of(subject)
    )
    assert decision.reason == "pay_line_review_window"


def test_a_person_sees_their_own_pay_only_after_the_cpos_release_date(policy, actor_for, session):
    actor = actor_for("P012")
    assert not policy.check(actor, Action.READ, pay_of("P012")).allowed
    assert policy.check(actor, Action.READ, pay_of("P012")).reason == "pay_own_before_release"
    _release(session, 2091, "pay", 5)  # set, still to come
    assert not policy.check(actor, Action.READ, pay_of("P012")).allowed
    _release(session, 2091, "ratings", -1)  # the ratings date opens no pay
    assert not policy.check(actor, Action.READ, pay_of("P012")).allowed
    _release(session, 2092, "pay", 0)  # today: released
    assert policy.check(actor, Action.READ, pay_of("P012")).reason == "pay_own_after_release"
    # A year's own outcomes wait for that year's date (A-179).
    assert policy.check(actor, Action.READ, pay_of("P012", year=2092)).allowed
    assert not policy.check(actor, Action.READ, pay_of("P012", year=2091)).allowed
    # Never anyone else's.
    assert not policy.check(actor, Action.READ, pay_of("P013")).allowed


def test_a_moved_release_date_counts_from_its_newest_row(policy, actor_for, session):
    _release(session, 2093, "pay", -2)
    assert policy.check(actor_for("P012"), Action.READ, pay_of("P012", year=2093)).allowed
    _release(session, 2093, "pay", 4)  # the CPO moves it later
    assert not policy.check(actor_for("P012"), Action.READ, pay_of("P012", year=2093)).allowed


RATING_READERS = {
    # Line (no window for ratings); P010 is also P012's HOD (A-317).
    "P012": ALL_PAY | {"P030", "P004", "P011", "P010"},
    "P041": ALL_PAY | {"P003", "P040"},
    "P004": ALL_PAY | {"P030", "P004", "P060"},
}
# A-317: nobody reads their own before release, whatever their role; an ELT
# member's rating is the closed session's until the lock (the Group CEO and
# the CPO; Rewards still reads every rating, section 12).
BEFORE_THE_LOCK = {"P004": ALL_PAY}


def _lock(session, year: int) -> None:
    from app.ratings.models import RatingYearStep

    session.add(RatingYearStep(plan_year=year, step="locked", people=1, marked_by="P002"))
    session.flush()


@pytest.mark.parametrize("subject", sorted(RATING_READERS))
def test_rating_read_is_exactly_section_12(policy, actor_for, session, subject):
    readers = RATING_READERS[subject] - {subject}
    before = BEFORE_THE_LOCK.get(subject, readers)
    assert who_may(policy, actor_for, Action.READ, rating_of(subject, year=2091)) == before
    _release(session, 2091, "ratings", 0)
    assert who_may(policy, actor_for, Action.READ, rating_of(subject, year=2091)) == (
        before | {subject}
    )
    _lock(session, 2091)
    assert who_may(policy, actor_for, Action.READ, rating_of(subject, year=2091)) == (
        readers | {subject}
    )


def test_nobody_changes_a_rating_or_pay_yet(policy, actor_for):
    # A-176: approving and signing off pay come with R3-3 and R3-4; a rating
    # changes only through its steps' kinds below (plan R3-2A).
    for action in (Action.CREATE, Action.EDIT, Action.APPROVE):
        assert who_may(policy, actor_for, action, rating_of("P012")) == set()
        assert who_may(policy, actor_for, action, pay_of("P012")) == set()


# ---- the moves on ratings; plans R3-2A (A-189 to A-199) and R3-2D (A-313 to A-317) ----------
#
# Nobody acts on their own rating. The CPO stands in where no position covers
# the unit: the unit step and mark with no unit CXO (FN-CEO-OFFICE, FN-HR,
# FN-COMPLIANCE), and the HRBP's moves with no HRBP (built as proposed).


@pytest.mark.parametrize(
    ("kind", "action", "subject", "unit", "expected"),
    [
        # A-194: the direct manager proposes, the Group CEO for the CXOs.
        ("rating_proposal", Action.CREATE, "P012", None, {"P011"}),
        ("rating_proposal", Action.CREATE, "P004", None, {"P001"}),
        # A-313, A-315: S2, the nearest HOD above; none above an HOD.
        ("rating_department_step", Action.EDIT, "P012", None, {"P010"}),
        ("rating_department_step", Action.EDIT, "P011", None, {"P010"}),
        ("rating_department_step", Action.EDIT, "P016", None, {"P015"}),
        ("rating_department_step", Action.EDIT, "P010", None, set()),
        ("rating_department_step", Action.EDIT, "P006", None, set()),
        # A-313: S3, the unit CXO; never the HRBP; an ELT member at S4 only.
        ("rating_unit_step", Action.EDIT, "P012", None, {"P004"}),
        ("rating_unit_step", Action.EDIT, "P010", None, {"P004"}),
        ("rating_unit_step", Action.EDIT, "P004", None, set()),
        ("rating_unit_step", Action.EDIT, "P041", None, {"P003"}),
        ("rating_unit_step", Action.EDIT, "P006", None, {"P002"}),
        # A-313, A-314: S4, the Group CEO changes; the CPO proposes; the unit
        # CXO answers; the Group CEO rules.
        ("rating_elt_step", Action.EDIT, "P012", None, {"P001"}),
        ("rating_elt_step", Action.EDIT, "P004", None, {"P001"}),
        ("rating_adjustment", Action.CREATE, "P012", None, {"P002"}),
        ("rating_adjustment", Action.CREATE, "P002", None, set()),
        ("rating_adjustment_answer", Action.APPROVE, "P012", None, {"P004"}),
        ("rating_adjustment_answer", Action.APPROVE, "P004", None, set()),
        ("rating_adjustment_answer", Action.APPROVE, "P033", None, set()),
        ("rating_adjustment_ruling", Action.APPROVE, "P012", None, {"P001"}),
        ("rating_unit_mark", Action.APPROVE, None, "SBU-JAZZCASH", {"P004"}),
        ("rating_unit_mark", Action.APPROVE, None, "FN-HR", {"P002"}),
        ("rating_sign_off", Action.APPROVE, None, None, {"P001"}),
        ("rating_year", Action.APPROVE, None, None, {"P002"}),
        # A-316: the direct manager is consulted on an HOD's change.
        ("rating_consultation", Action.EDIT, "P012", None, {"P011"}),
        # A-193, A-199: the HRBP covering the person.
        ("rating_exclusion", Action.EDIT, "P012", None, {"P030"}),
        ("rating_exclusion", Action.EDIT, "P041", None, {"P002"}),
        ("rating_leave", Action.CREATE, "P012", None, {"P030"}),
        # Plan R3-2D slice 2 (8c, 8d): the HRBP covering the person acknowledges
        # a change and records a concern, the CPO where none does; the CPO's reports.
        ("rating_scrutiny", Action.APPROVE, "P012", None, {"P030"}),
        ("rating_scrutiny", Action.APPROVE, "P041", None, {"P002"}),
        ("rating_concern", Action.CREATE, "P012", None, {"P030"}),
        ("rating_concern", Action.CREATE, "P041", None, {"P002"}),
        ("rating_guardrail_report", Action.READ, None, None, {"P002"}),
        # A-190, A-191, A-196.
        ("rating_kpi_level", Action.CREATE, "P012", None, {"P011"}),
        ("rating_self_assessment", Action.CREATE, "P012", None, {"P012"}),
        ("rating_manager_assessment", Action.CREATE, "P012", None, {"P011"}),
        ("rating_acknowledgement", Action.CREATE, "P012", None, {"P012"}),
        # A-321 (the matrix's dispute file): the person files and reads it; the
        # CPO, the HOD and unit CXO above, and the manager (statement only) read
        # it; the Group CEO reads and decides those of a head of department or
        # above; the CPO appoints a panel for everyone else; the manager states.
        ("rating_dispute", Action.CREATE, "P012", None, {"P012"}),
        ("rating_dispute", Action.READ, "P012", None, {"P012", "P011", "P010", "P004", "P002"}),
        ("rating_dispute", Action.READ, "P010", None, {"P010", "P004", "P002", "P001"}),
        ("rating_dispute", Action.APPROVE, "P012", None, set()),
        ("rating_dispute_panel", Action.APPROVE, "P012", None, {"P002"}),
        ("rating_dispute_panel", Action.APPROVE, "P041", None, {"P002"}),
        ("rating_dispute_panel", Action.APPROVE, "P010", None, set()),
        ("rating_dispute_statement", Action.EDIT, "P012", None, {"P011"}),
        ("rating_dispute_outcome", Action.APPROVE, "P012", None, set()),  # a panel first
        ("rating_dispute_outcome", Action.APPROVE, "P010", None, {"P001"}),
        ("rating_dispute_outcome", Action.APPROVE, "P004", None, {"P001"}),
        ("rating_dispute_summary", Action.READ, None, None, {"P060", "P002", "P001"}),
        # A-320: the fairness test live, the CPO and the Group CEO everyone's, a
        # unit's for its unit CXO and HRBP.
        ("fairness_live", Action.READ, None, None, {"P001", "P002"}),
        ("fairness_live", Action.READ, None, "SBU-JAZZCASH", {"P001", "P002", "P004", "P030"}),
    ],
)
def test_who_makes_each_move_on_a_rating(policy, actor_for, kind, action, subject, unit, expected):
    assert who_may(policy, actor_for, action, rating_of(subject, kind, unit)) == expected


def test_each_hod_approves_their_own_department_and_nobody_elses(policy, actor_for):
    def approvers(author: str) -> set[str]:
        mark = Resource(
            DataClass.RATINGS,
            subject_person_ref=None,
            unit_ref=None,
            kind="rating_department_mark",
            author_person_ref=author,
        )
        return who_may(policy, actor_for, Action.APPROVE, mark)

    for hod in ("P010", "P015", "P020", "P032", "P040"):  # every L5 (A-315)
        assert approvers(hod) == {hod}
    assert approvers("P011") == set()  # an L4 not mapped to hod heads nobody


def test_leave_and_hand_over_notes_are_read_as_the_rating(policy, actor_for):
    readers = RATING_READERS["P012"]
    assert who_may(policy, actor_for, Action.READ, rating_of("P012", "rating_leave")) == readers
    note = Resource(
        DataClass.RATINGS,
        subject_person_ref="P012",
        unit_ref=None,
        kind="rating_handover",
        author_person_ref="P013",
    )
    assert who_may(policy, actor_for, Action.READ, note) == readers | {"P013"}  # + its writer
    assert who_may(policy, actor_for, Action.EDIT, note) == {"P013"}


@pytest.mark.parametrize(
    ("kind", "unit", "expected"),
    [
        ("pay_totals", None, ALL_PAY | {"P060"}),
        ("pay_totals", "SBU-JAZZCASH", ALL_PAY | {"P060", "P030", "P004"}),
        ("pay_totals", "FN-FINANCE", ALL_PAY | {"P060", "P003"}),
        # Section 12: Finance "Pool totals only".
        ("pool_totals", None, ALL_PAY | {"P060", "P003", "P040", "P041"}),
    ],
)
def test_who_reads_pay_totals(policy, actor_for, kind, unit, expected):
    assert who_may(policy, actor_for, Action.READ, pay_of(None, kind, unit)) == expected


def test_who_reads_rating_totals(policy, actor_for):
    assert who_may(policy, actor_for, Action.READ, rating_of(None, "rating_totals")) == (
        ALL_PAY | {"P060"}
    )
    assert who_may(
        policy, actor_for, Action.READ, rating_of(None, "rating_totals", "SBU-CONSUMER")
    ) == ALL_PAY | {"P060", "P031", "P005"}
    # Finance sees no ratings at all.
    assert who_may(policy, actor_for, Action.READ, rating_of(None, "pool_totals")) == set()


def test_the_people_committee_sees_the_elt_by_name_and_nobody_else(policy, actor_for):
    pc = actor_for("P060")
    named = {s for s in EVERYONE if policy.check(pc, Action.READ, pay_of(s)).allowed}
    assert named == ELT
    assert resolve(policy, policy.visible(pc, DataClass.PAY)) == ELT


@pytest.mark.parametrize("viewer", sorted(EVERYONE))
def test_pay_visible_set_matches_the_read_check(policy, actor_for, session, viewer):
    _window(session, open_now=True)
    _release(session, 2094, "pay", -1)
    actor = actor_for(viewer)
    readable = {s for s in EVERYONE if policy.check(actor, Action.READ, pay_of(s)).allowed}
    assert resolve(policy, policy.visible(actor, DataClass.PAY)) == readable


def test_pay_holds_are_for_compliance_rewards_the_cpo_and_the_ceo(policy, actor_for):
    # A-184: the person, their managers and HRBPs are not shown.
    hold = pay_of("P012", "pay_hold")
    assert who_may(policy, actor_for, Action.READ, hold) == {"P050", "P032", "P033", "P001", "P002"}
    # A-182, A-183: Compliance raises and lifts; never on themselves.
    assert who_may(policy, actor_for, Action.CREATE, hold) == {"P050"}
    assert who_may(policy, actor_for, Action.EDIT, hold) == {"P050"}
    assert who_may(policy, actor_for, Action.CREATE, pay_of("P050", "pay_hold")) == set()


def test_rewards_runs_the_bonus_and_the_hrbp_marks_its_people(policy, actor_for):
    # Plan R3-3A (A-201, A-206, A-208, A-211).
    runs = pay_of(None, "bonus_run")
    assert who_may(policy, actor_for, Action.CREATE, runs) == {"P032", "P033"}
    assert who_may(policy, actor_for, Action.READ, runs) == ALL_PAY
    assert who_may(policy, actor_for, Action.EDIT, pay_of("P012", "bonus_target")) == {
        "P032",
        "P033",
    }
    assert who_may(policy, actor_for, Action.EDIT, pay_of("P033", "bonus_target")) == {"P032"}
    for kind in ("bonus_exception", "bonus_leaver"):
        assert who_may(policy, actor_for, Action.EDIT, pay_of("P012", kind)) == {"P030"}
        assert who_may(policy, actor_for, Action.EDIT, pay_of("P024", kind)) == {"P031"}
        # No HRBP covers Finance: the CPO stands in; never for themselves.
        assert who_may(policy, actor_for, Action.EDIT, pay_of("P041", kind)) == {"P002"}
        assert who_may(policy, actor_for, Action.EDIT, pay_of("P002", kind)) == set()


def test_only_rewards_the_cpo_and_the_ceo_export_pay(policy, actor_for):
    # R-06 (A-181).
    assert who_may(policy, actor_for, Action.CREATE, pay_of(None, "pay_export")) == ALL_PAY


def test_rewards_and_the_cpo_make_committee_packs_and_the_committee_reads_its_own(
    policy, actor_for
):
    # Plan R3-5C (A-302): Rewards and the CPO make; Rewards, the CPO and the
    # Group CEO read every pack; the People Committee its own; Finance none.
    any_pack, own_pack = pay_of(None, "committee_pack"), pay_of(None, "people_committee_pack")
    assert who_may(policy, actor_for, Action.CREATE, any_pack) == {"P002", "P032", "P033"}
    assert who_may(policy, actor_for, Action.READ, any_pack) == ALL_PAY
    assert who_may(policy, actor_for, Action.READ, own_pack) == ALL_PAY | {"P060"}
    for action in (Action.EDIT, Action.APPROVE):
        assert who_may(policy, actor_for, action, any_pack) == set()
    assert who_may(policy, actor_for, Action.CREATE, own_pack) == set()


def test_everyone_reads_the_release_dates_and_only_the_cpo_sets_them(policy, actor_for):
    dates = pay_of(None, "release_dates")
    assert who_may(policy, actor_for, Action.READ, dates) == set(EVERYONE)
    assert who_may(policy, actor_for, Action.CREATE, dates) == {"P002"}


def _pay_grant(session, opens: list[str]):
    from app.platform.models import BreakGlassGrant

    session.add(
        BreakGlassGrant(
            requester_person_ref="P031",  # HRBP of Consumer
            subject_person_ref="P012",  # in JazzCash, outside P031's unit
            reason="Case 2026-201",
            opens=opens,
            requested_until=date.today(),
            status="approved",
            ends_at=datetime.now(UTC) + timedelta(hours=1),
        )
    )
    session.flush()


@pytest.mark.parametrize(
    ("opens", "goals_open", "ratings_open", "pay_open"),
    [
        (["goals"], True, False, False),
        (["pay"], False, False, True),
        (["ratings", "pay"], False, True, True),
        (["goals", "ratings", "pay"], True, True, True),
    ],
)
def test_break_glass_opens_only_the_classes_it_names(
    policy, actor_for, session, opens, goals_open, ratings_open, pay_open
):
    # A-185: what the requester ticked, for that one person, read only.
    _pay_grant(session, opens)
    actor = actor_for("P031")
    assert policy.check(actor, Action.READ, goals("P012")).allowed is goals_open
    assert policy.check(actor, Action.READ, rating_of("P012")).allowed is ratings_open
    decision = policy.check(actor, Action.READ, pay_of("P012"))
    assert decision.allowed is pay_open
    if pay_open:
        assert (decision.reason, decision.via_break_glass) == ("pay_break_glass", True)
        assert "P012" not in resolve(policy, policy.visible(actor, DataClass.PAY))
    assert not policy.check(actor, Action.READ, pay_of("P013")).allowed


# ---- feedback through the API (plan R2-2A; C-01, C-02, C-08 as built) --------------------------


def _give(client, giver, kind, about, **extra):
    response = client.post(
        "/api/v1/perf/feedback",
        json={"kind": kind, "about": about, "text": f"Feedback of kind {kind} by {giver}", **extra},
        headers={"X-Dev-Person": giver, "Idempotency-Key": f"matrix-{giver}-{kind}-{about}"},
    )
    assert response.status_code == 201, response.json()
    return response.json()["id"]


def test_who_reads_each_kind_of_feedback_through_the_api(client, dev_sign_in):
    """One item of each kind about P012 (Ali): the readers of each, written
    out by hand from sections 6 and 12 and the owner's rulings."""
    ids = {
        "self_reflection": _give(client, "P012", "self_reflection", "P012"),
        "manager": _give(client, "P011", "manager", "P012"),
        "peer": _give(client, "P013", "peer", "P012", show_name=False),
    }
    expected = {
        # Section 6: employee and manager.
        "self_reflection": {"P012", "P011"},
        # Employee, manager, the manager's manager only (C-08), the unit's HRBP (C-01).
        "manager": {"P012", "P011", "P010", "P030"},
        # Employee and manager (C-02), and the giver (A-31).
        "peer": {"P012", "P011", "P013"},
    }
    seen: dict[str, set[str]] = {kind: set() for kind in ids}
    for person in sorted(EVERYONE):
        response = client.get(
            "/api/v1/perf/feedback", params={"about": "P012"}, headers={"X-Dev-Person": person}
        )
        assert response.status_code == 200
        for item in response.json()["items"]:
            seen[item["kind"]].add(person)
            if item["kind"] == "peer":
                # The peer unticked their name: hidden from Ali only (A-48).
                assert (item["giver"] is None) == (person == "P012"), person
    assert seen == expected


def test_a_single_upward_answer_is_its_givers_alone(client, dev_sign_in, session):
    from datetime import timedelta

    from app.checkins import feedback
    from app.platform import runtime_settings

    today = feedback.today_pk()
    half = 1 if today.month <= 6 else 2
    runtime_settings.change(
        session,
        key=f"upward_pulse_h{half}",
        value={
            "opens": (today - timedelta(days=1)).isoformat(),
            "closes": (today + timedelta(days=5)).isoformat(),
        },
        scope_ref=None,
        reason="Matrix round",
        changed_by="P002",
    )
    session.commit()
    answer = _give(client, "P030", "upward", "P002")
    readers = set()
    for person in sorted(EVERYONE):
        found = client.get(
            "/api/v1/perf/feedback", params={"about": "P002"}, headers={"X-Dev-Person": person}
        ).json()["items"]
        if any(i["id"] == answer for i in found):
            readers.add(person)
        view = client.get("/api/v1/perf/feedback/upward/P002", headers={"X-Dev-Person": person})
        # The combined view: the manager it is about, nobody else (C-02).
        assert view.status_code == (200 if person == "P002" else 404), person
    assert readers == {"P030"}


# ---- check-ins through the API (plan R2-2B; C-01, C-08; section 12) ------------------------------


def _post(client, person, path, json=None):
    return client.post(
        f"/api/v1/perf/check-ins{path}",
        json=json,
        headers={"X-Dev-Person": person, "Idempotency-Key": f"m-{person}-{path}-{json}"},
    )


def test_who_reads_and_moves_a_check_in_through_the_api(client, dev_sign_in):
    """A recorded check-in between P011 (manager) and P012 (employee), with a
    summary sent: who reads it and its transcript, and who may make each move,
    written out by hand from sections 6 and 12 and the owner's rulings."""
    start = datetime.now(UTC) - timedelta(hours=2)
    times = {"starts_at": start.isoformat(), "ends_at": (start + timedelta(minutes=30)).isoformat()}
    # Only the line manager books (R-02).
    for person in sorted(EVERYONE - {"P011"}):
        refused = _post(client, person, "", {"employee_ref": "P012", **times})
        assert refused.status_code == 422, person
    check_in = _post(client, "P011", "", {"employee_ref": "P012", **times}).json()["id"]
    path = f"/{check_in}"
    readers = {"P012", "P011", "P010", "P030"}  # the two, the manager's manager, the HRBP

    # Proposed: only the organiser schedules; readers are refused, others see nothing.
    for person in sorted(EVERYONE - {"P011"}):
        expected = 403 if person in readers else 404
        assert _post(client, person, f"{path}/schedule").status_code == expected, person
    assert _post(client, "P011", f"{path}/schedule").status_code == 200
    assert _post(client, "P011", f"{path}/mode", {"mode": "record"}).status_code == 200

    # Consent: each of the two, for themselves; nobody else.
    for person in sorted(EVERYONE - {"P011", "P012"}):
        expected = 403 if person in readers else 404
        assert _post(client, person, f"{path}/consent", {"give": True}).status_code == expected
    for person in ("P011", "P012"):
        assert _post(client, person, f"{path}/consent", {"give": True}).status_code == 200
    assert _post(client, "P012", f"{path}/held").status_code == 403  # the organiser holds
    assert _post(client, "P011", f"{path}/held").status_code == 200

    # The Feedback Agent (plan R2-2C) acts as the person using it: it offers
    # slots only to who may book, and drafts the summary only for the organiser.
    slots = {"employee_ref": "P012", "from_day": "2027-02-01"}
    offered = {
        person
        for person in sorted(EVERYONE)
        if _post(client, person, "/slots", slots).status_code == 200
    }
    assert offered == {"P011"}
    for person in sorted(EVERYONE - {"P011"}):
        expected = 403 if person in readers else 404
        assert _post(client, person, f"{path}/summary-draft").status_code == expected, person
    assert _post(client, "P011", f"{path}/summary-draft").status_code == 201

    summary = {"went_well": "Good.", "to_improve": "Less.", "actions": [], "disagreements": []}
    sent = client.put(
        f"/api/v1/perf/check-ins{path}/summary",
        json=summary,
        headers={"X-Dev-Person": "P011", "Idempotency-Key": "m-summary"},
    )
    assert sent.status_code == 200, sent.json()

    seen, heard = set(), set()
    for person in sorted(EVERYONE):
        headers = {"X-Dev-Person": person}
        if client.get(f"/api/v1/perf/check-ins{path}", headers=headers).status_code == 200:
            seen.add(person)
        if (
            client.get(f"/api/v1/perf/check-ins{path}/transcript", headers=headers).status_code
            == 200
        ):
            heard.add(person)
    assert seen == readers
    # Section 12: the transcript is the two people's alone.
    assert heard == {"P011", "P012"}

    # Only the employee confirms.
    for person in sorted(EVERYONE - {"P012"}):
        expected = 403 if person in readers else 404
        assert _post(client, person, f"{path}/confirm", {}).status_code == expected, person
    assert _post(client, "P012", f"{path}/confirm", {}).status_code == 200


# ---- plan-year rules (plan R3-1A; section 12; R-03, A-155, A-162) -------------------


def reward(kind: str) -> Resource:
    return Resource(DataClass.REWARD_RULES, subject_person_ref=None, unit_ref=None, kind=kind)


# Section 12, pay row: Rewards "All, sets the rules"; Group CEO and CPO "All";
# People Committee "Totals only"; Finance "Pool totals only" (A-155).
RULE_READERS = {"P001", "P002", "P032", "P033", "P060"}
YEAR_AND_BUDGET_READERS = RULE_READERS | {"P003", "P040", "P041"}
REWARDS_TEAM = {"P032", "P033"}


@pytest.mark.parametrize(
    ("kind", "expected"),
    [
        ("plan_year", YEAR_AND_BUDGET_READERS),
        ("plan_budget", YEAR_AND_BUDGET_READERS),
        ("plan_rule", RULE_READERS),
        ("plan_approval", RULE_READERS),
        ("calculation_checks", {"P002", "P032", "P033"}),
    ],
)
def test_who_reads_the_plan_year_rules(policy, actor_for, kind, expected):
    readers = {v for v in EVERYONE if policy.check(actor_for(v), Action.READ, reward(kind)).allowed}
    assert readers == expected


@pytest.mark.parametrize("kind", ["plan_year", "plan_rule", "plan_budget", "plan_approval"])
def test_only_rewards_sets_the_rules_and_records_approvals(policy, actor_for, kind):
    for action in (Action.CREATE, Action.EDIT):
        editors = {v for v in EVERYONE if policy.check(actor_for(v), action, reward(kind)).allowed}
        assert editors == REWARDS_TEAM, (kind, action)


def test_only_the_cpo_approves_a_plan_year(policy, actor_for):
    approvers = {
        v
        for v in EVERYONE
        if policy.check(actor_for(v), Action.APPROVE, reward("plan_year")).allowed
    }
    assert approvers == {"P002"}
    # Rewards records the approvals but never approves the year itself (R-03).
    decision = policy.check(actor_for("P032"), Action.APPROVE, reward("plan_year"))
    assert not decision.allowed and decision.reason == "plan_year_cpo_approves_only"


def test_nobody_changes_the_calculation_checks(policy, actor_for):
    for action in (Action.CREATE, Action.EDIT, Action.APPROVE):
        assert not any(
            policy.check(actor_for(v), action, reward("calculation_checks")).allowed
            for v in EVERYONE
        )
