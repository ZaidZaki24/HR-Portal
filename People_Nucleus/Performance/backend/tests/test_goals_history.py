"""A person's own goals from last year as the Goal Agent's context (owner,
20 Oct 2026, A-106), and the demo's loader for them. Made-up goals and the
made-up organisation: P002 is the CPO, reporting to P001, the CEO."""

import importlib.util
from decimal import Decimal
from pathlib import Path

import pytest
from sqlalchemy import select

from app.agents.goal_agent import history_for
from app.agents.goal_task import GoalDraftRequest, goal_draft, messages
from app.goals.models import Kpi

SCRIPT = Path(__file__).parents[1] / "scripts" / "org" / "goals_history_from_file.py"
spec = importlib.util.spec_from_file_location("goals_history_from_file", SCRIPT)
loader = importlib.util.module_from_spec(spec)  # type: ignore[arg-type]
spec.loader.exec_module(loader)  # type: ignore[union-attr]

CPO, CEO = "P002", "P001"
DATA = {
    "plan_year": 2026,
    "owner": "cpo",
    "goals": [
        {"name": "Grow the leadership bench", "measure": "Successors for 80% of critical roles."},
        {"name": "Lift AI literacy", "measure": "Reach 85% of staff."},
        {"name": "Be a top employer", "measure": ""},
    ],
}


class FixedProvider:
    name = "fixed"
    model = "test-model"

    def __init__(self, reply):
        self.reply = reply

    def answer(self, task, request):
        return self.reply


def test_the_loader_stores_last_years_goals_as_agreed_kpis(session):
    assert loader.load(session, DATA) == 3
    kpis = list(session.scalars(select(Kpi).where(Kpi.owner_person_ref == CPO)))
    assert {k.status for k in kpis} == {"active"} and {k.plan_year for k in kpis} == {2026}
    versions = [k.versions[0] for k in kpis]
    assert sum(v.weight for v in versions) == Decimal(1)
    assert {v.agreed_by for v in versions} == {CEO}
    assert all(v.agreed_at is not None for v in versions)
    # A second load for the same person and year is refused.
    with pytest.raises(SystemExit):
        loader.load(session, DATA)


def test_the_agent_is_given_last_years_goals_and_how_they_were_measured(session):
    loader.load(session, DATA)
    history = history_for(session, CPO, 2027)
    assert history == (
        "Grow the leadership bench: Successors for 80% of critical roles.",
        "Lift AI literacy: Reach 85% of staff.",
        "Be a top employer",
    )
    # Nothing for another year, or for someone with no history.
    assert history_for(session, CPO, 2028) == ()
    assert history_for(session, CEO, 2027) == ()


def test_a_number_from_last_years_goal_is_kept_and_labelled():
    request = GoalDraftRequest(
        "Grow our successor pipeline",
        2027,
        history=("Grow the leadership bench: Successors for 80% of critical roles.",),
    )
    system = messages(request)[0]["content"]
    assert "own goals for 2026 were" in system
    assert "- Grow the leadership bench" in system
    drafted = goal_draft(
        request,
        FixedProvider(
            {
                "kpi_type": "quant_up",
                "name": "Successors ready for 90% of critical roles",
                "target": "90",
                "threshold": "80",
            }
        ),
    )
    # 80 is last year's figure; 90 nobody said.
    assert drafted.content.threshold == 80 and drafted.content.target is None
    assert drafted.sources["threshold"] == "From your 2026 goal."
    assert "their goals last year" in drafted.dropped["target"]
