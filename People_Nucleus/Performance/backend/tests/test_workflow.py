"""The workflow engine and the Goal state machine (docs/domain_model.md,
"Goal state machine"; DM-08). People are from the made-up organisation:
P012 owns the KPI, P011 is their line manager, P010 the skip-level, P004
the unit CXO, P022 someone in another unit."""

import uuid

import pytest
from sqlalchemy import select

from app.platform.access import DataClass, Resource
from app.platform.access_policy import KIND_KPI, KIND_TEAM_KPI
from app.platform.models import AuditEntry, WorkflowTransition
from app.platform.problems import ProblemError
from app.platform.workflow import GOAL_MACHINE, apply

OWNER, MANAGER, SKIP, CXO, ELSEWHERE = "P012", "P011", "P010", "P004", "P022"


def kpi_of(owner: str, kind: str = KIND_KPI) -> Resource:
    return Resource(DataClass.GOALS, subject_person_ref=owner, unit_ref=None, kind=kind)


@pytest.fixture
def move(session, policy, actor_for):
    """move("agree", by=MANAGER, state="submitted") -> new state."""

    def make(name, *, by, state, reason=None, in_force=False, subject_id=None, kind=KIND_KPI):
        return apply(
            session,
            policy,
            GOAL_MACHINE,
            subject_id=subject_id or uuid.uuid4(),
            state=state,
            name=name,
            actor=actor_for(by) if by else None,
            resource=kpi_of(OWNER, kind),
            reason=reason,
            in_force=in_force,
        )

    return make


def refused(call) -> ProblemError:
    with pytest.raises(ProblemError) as caught:
        call()
    return caught.value


# ---- the happy path ------------------------------------------------------------


def test_a_kpi_goes_from_new_to_active(move):
    assert move("create", by=OWNER, state=None) == "drafted"
    assert move("submit", by=OWNER, state="drafted") == "submitted"
    assert move("agree", by=MANAGER, state="submitted") == "active"


def test_agreeing_records_agreed_then_active(session, move):
    # DM-08: agreed is kept as a recorded step on the way to active.
    kpi = uuid.uuid4()
    move("agree", by=MANAGER, state="submitted", subject_id=kpi)
    rows = session.scalars(
        select(WorkflowTransition)
        .where(WorkflowTransition.subject_id == kpi)
        .order_by(WorkflowTransition.id)
    ).all()
    assert [(r.from_state, r.to_state, r.actor_person_ref) for r in rows] == [
        ("submitted", "agreed", MANAGER),
        ("agreed", "active", MANAGER),
    ]
    entries = session.scalars(select(AuditEntry).where(AuditEntry.subject_id == str(kpi))).all()
    assert [(e.action, e.actor_person_ref, e.detail["move"]) for e in entries] == [
        ("approve", MANAGER, "agree")
    ]


def test_mid_year_change_keeps_the_old_version_until_agreed(move):
    assert move("propose_change", by=OWNER, state="active", reason="Market shifted") == "submitted"
    # The manager may propose one too (Developer BRD 5.1 *).
    assert move("propose_change", by=MANAGER, state="active", reason="Target too low") == (
        "submitted"
    )
    assert move("agree_change", by=MANAGER, state="submitted", in_force=True) == "active"
    assert (
        move("decline_change", by=MANAGER, state="submitted", in_force=True, reason="Keep it")
        == "active"
    )


def test_asking_for_a_change_sends_it_back_with_the_note(session, move):
    kpi = uuid.uuid4()
    state = move(
        "request_change", by=MANAGER, state="submitted", reason="Make it measurable", subject_id=kpi
    )
    assert state == "drafted"
    row = session.scalars(
        select(WorkflowTransition).where(WorkflowTransition.subject_id == kpi)
    ).one()
    assert row.reason == "Make it measurable"


def test_the_system_closes_a_kpi(move):
    for state in ("drafted", "submitted", "agreed", "active"):
        assert move("close", by=None, state=state, reason="Left JazzWorld") == "closed"


def test_the_owner_discards_a_draft(move):
    # Owner, 8 Oct 2026. The goals service allows it only if never submitted.
    assert move("discard", by=OWNER, state="drafted") == "closed"
    assert refused(lambda: move("discard", by=MANAGER, state="drafted")).status == 403
    problem = refused(lambda: move("discard", by=OWNER, state="submitted"))
    assert (problem.status, problem.code) == (409, "invalid_transition")


def test_a_line_manager_creates_a_kpi_by_giving_a_team_kpi(move):
    # R-01: the policy allows it for the team KPI kind, not for a plain KPI.
    assert move("create", by=MANAGER, state=None, kind=KIND_TEAM_KPI) == "drafted"
    assert move("create", by=CXO, state=None, kind=KIND_TEAM_KPI) == "drafted"


# ---- who -----------------------------------------------------------------------


@pytest.mark.parametrize("who", [SKIP, CXO, "P030", "P002", "P001"])
def test_only_the_direct_manager_agrees(move, who):
    # The skip-level, unit CXO, HRBP, CPO and CEO can all see the KPI: 403.
    problem = refused(lambda: move("agree", by=who, state="submitted"))
    assert (problem.status, problem.code) == (403, "forbidden")


def test_someone_who_cannot_see_the_kpi_gets_not_found(move):
    problem = refused(lambda: move("agree", by=ELSEWHERE, state="submitted"))
    assert (problem.status, problem.code) == (404, "not_found")


def test_only_the_owner_submits(move):
    problem = refused(lambda: move("submit", by=MANAGER, state="drafted"))
    assert problem.status == 403


def test_a_manager_cannot_create_a_plain_kpi_for_someone(move):
    assert refused(lambda: move("create", by=MANAGER, state=None)).status == 403


def test_a_person_cannot_make_a_system_move(move):
    with pytest.raises(ValueError, match="person"):
        move("agree", by=None, state="submitted")
    problem = refused(lambda: move("close", by=OWNER, state="active", reason="x"))
    assert problem.status == 403


# ---- from where, and why --------------------------------------------------------


@pytest.mark.parametrize(
    ("name", "state", "in_force"),
    [
        ("submit", "active", False),
        ("agree", "drafted", False),
        ("agree", "submitted", True),  # a mid-year change is agreed with agree_change
        ("agree_change", "submitted", False),  # nothing in force yet: use agree
        ("close", "closed", False),
    ],
)
def test_a_move_from_the_wrong_state_is_refused(move, name, state, in_force):
    by = None if name == "close" else (OWNER if name == "submit" else MANAGER)
    problem = refused(lambda: move(name, by=by, state=state, in_force=in_force, reason="r"))
    assert (problem.status, problem.code) == (409, "invalid_transition")


@pytest.mark.parametrize(
    ("name", "by", "state", "in_force"),
    [
        ("request_change", MANAGER, "submitted", False),
        ("propose_change", OWNER, "active", False),
        ("decline_change", MANAGER, "submitted", True),
        ("close", None, "active", False),
    ],
)
@pytest.mark.parametrize("reason", [None, "", "   "])
def test_moves_that_need_a_reason_refuse_without_one(move, name, by, state, in_force, reason):
    problem = refused(lambda: move(name, by=by, state=state, in_force=in_force, reason=reason))
    assert (problem.status, problem.code) == (422, "reason_required")
    assert [e.field for e in problem.errors] == ["reason"]


def test_a_refused_move_records_nothing(session, move):
    kpi = uuid.uuid4()
    refused(lambda: move("agree", by=SKIP, state="submitted", subject_id=kpi))
    rows = session.scalars(select(WorkflowTransition).where(WorkflowTransition.subject_id == kpi))
    assert rows.all() == []


def test_unknown_moves_are_a_programming_error(move):
    with pytest.raises(ValueError, match="no move"):
        move("approve", by=MANAGER, state="submitted")


def test_the_goal_machine_has_the_domain_model_states():
    assert GOAL_MACHINE.states() == {"drafted", "submitted", "agreed", "active", "closed"}
    assert GOAL_MACHINE.moves_from("submitted", in_force=False) == [
        "request_change",
        "agree",
        "close",
    ]
    assert GOAL_MACHINE.moves_from("submitted", in_force=True) == [
        "agree_change",
        "decline_change",
        "close",
    ]
