"""Dummy 2026 data for the local People & Organization demo (owner, 21 Oct
2026, A-116): goal setting for 2026 seen from the middle of the year, with
every person in the demo organisation filled in.

Everything is entered through the API in-process, as each person, with dev
sign-in, so the rules, the audit log and the notices are the real ones. The
AI provider is forced to the written-rules stand-in, so no text leaves this
machine. The data comes from a git-ignored file (the P&O lines are the CPO's
real 2026 goals; never commit it):

    PERF_STAND_IN_ORG_FILE=local/org_people_and_org.json \\
        python scripts/demo/seed_2026.py --file local/demo_2026.json

What it makes, for plan year 2026:
- the goal-setting window in January 2026, so every screen opens on 2026;
- the JazzWorld scorecard (the CEO's goals) and the People & Organization
  scorecard (the CPO's goals), each line naming the JazzWorld line it
  supports, both published;
- 3-4 KPIs for everyone else, each linked to one of their direct manager's
  goals (goal_parent_rule=manager), agreed in January, with progress for
  January to September; a team KPI from each manager with three or more
  reports; a few KPIs waiting for agreement and one draft;
- a held, summarised check-in for every manager and report, and booked ones
  for about half; feedback given and asked.

Only plan year 2026 is touched: 2026 goals already in the database are
removed first (feedback and check-ins are append-only, so it refuses to run
where any exist). The seeded KPIs' dates, including their workflow history,
are moved back to January; for that one update the workflow table's
append-only trigger is lifted and put back, as the schema owner. The audit
log is not touched. Refused outside a developer's machine and outside the
demo organisation. Prints counts only.
"""

import argparse
import json
import random
import sys
import uuid
from collections import Counter, defaultdict
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, delete, func, select, text, update  # noqa: E402

import app.main  # noqa: E402  (every model must be known before any is used)
from app.checkins.models import CheckIn, FeedbackItem  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.goals.models import Kpi, KpiProgress, KpiVersion, TeamKpi  # noqa: E402
from app.platform import runtime_settings  # noqa: E402
from app.platform.models import AccessMapEntry, Notification, WorkflowTransition  # noqa: E402
from app.platform.people_source import get_people_directory  # noqa: E402
from app.scorecards.models import Scorecard, ScorecardLine  # noqa: E402

API = "/api/v1"
PKT = timedelta(hours=5)  # Pakistan time, for check-in slots
LAST_MONTH = 9  # progress is in up to September
UNREAD_KEPT = 3  # notices left unread for each person in the chain


class Api:
    """The API in-process, as one person at a time (dev sign-in)."""

    def __init__(self) -> None:
        self.client = TestClient(app.main.app)
        self.refused: Counter[str] = Counter()

    def __call__(
        self, person: str, method: str, path: str, body: Any = None, *, must: bool = True
    ) -> Any:
        response = self.client.request(
            method,
            f"{API}{path}",
            json=body,
            headers={"X-Dev-Person": person, "Idempotency-Key": str(uuid.uuid4())},
        )
        if response.status_code in (200, 201):
            return response.json()
        if must:
            raise SystemExit(
                f"{method} {path} answered {response.status_code}: {response.text[:400]}"
            )
        code = response.json().get("code", "") if response.content else ""
        self.refused[f"{method} {path.split('/')[2]} {response.status_code} {code}"] += 1
        return None


def number(value: float | int) -> str:
    return str(Decimal(str(value)).normalize()) if value != int(value) else str(int(value))


def content_of(template: dict, weight: int | None, parent: dict | None) -> dict:
    kind = template["type"]
    content: dict[str, Any] = {"kpi_type": kind, "name": template["name"]}
    if kind in ("quant_up", "quant_down"):
        content["unit"] = template["unit"]
        for field in ("baseline", "threshold", "target", "stretch"):
            content[field] = number(template[field])
    elif kind == "milestone":
        content["due_date"] = template["due"]
        content["target"] = "1"
    else:
        content["evidence_source"] = template["evidence"]
    if weight is not None:
        content["weight_percent"] = str(weight)
    if parent is not None:
        content["parent"] = parent
    return content


def actual_for(template: dict, month: int, pace: float) -> str | None:
    """The month's actual on a straight road from baseline to target, at the
    person's pace (1.0 on plan)."""
    kind = template["type"]
    if kind == "qualitative":
        return None
    if kind == "milestone":
        due = date.fromisoformat(template["due"])
        return "1" if pace >= 0.9 and (due.year, due.month) <= (2026, month) else "0"
    start, target = float(template["baseline"]), float(template["target"])
    value = start + (target - start) * (month / 12) * pace
    whole = all(float(template[f]).is_integer() for f in ("baseline", "target"))
    return number(round(value)) if whole else number(round(value, 1))


class Seed:
    def __init__(self, data: dict) -> None:
        self.data = data
        self.year = int(data["plan_year"])
        self.chain = data["chain"]
        self.api = Api()
        self.random = random.Random(2026)  # noqa: S311 (made-up data, repeatable)
        self.directory = get_people_directory()
        with SessionLocal() as session:
            entries = list(session.scalars(select(AccessMapEntry)))
        self.manager = {e.person_ref: e.manager_ref for e in entries}
        self.reports: dict[str, list[str]] = defaultdict(list)
        for entry in sorted(entries, key=lambda e: e.person_ref):
            if entry.manager_ref:
                self.reports[entry.manager_ref].append(entry.person_ref)
        # Each person's goals in force, for the people below them to link to.
        self.goals: dict[str, list[tuple[str, str]]] = defaultdict(list)  # (kpi id, theme)
        self.templates: dict[str, dict] = {}  # kpi id -> template, for progress
        self.agreed: set[str] = set()
        self.team_given: dict[str, tuple[str, str]] = {}  # report -> (kpi id, theme)
        self.counts: Counter[str] = Counter()

    def name(self, ref: str) -> str:
        person = self.directory.get(ref)
        return person.display_name if person else ref

    # ---- checks and clearing ------------------------------------------------------------

    def check(self) -> None:
        settings = get_settings()
        if settings.deployed or not settings.dev_sign_in_allowed:
            raise SystemExit("refused: this is for a developer's machine with dev sign-in")
        if self.manager.get(self.chain["cpo"]) != self.chain["ceo"]:
            raise SystemExit("refused: the access map is not the demo organisation")
        with SessionLocal() as session:
            if session.scalar(select(func.count()).select_from(FeedbackItem)) or session.scalar(
                select(func.count()).select_from(CheckIn)
            ):
                raise SystemExit(
                    "refused: this database already has feedback or check-ins, which cannot be "
                    "removed (append-only). Seed a fresh demo database."
                )

    def clear_year(self) -> None:
        with SessionLocal.begin() as session:
            kpis = select(Kpi.id).where(Kpi.plan_year == self.year)
            cards = select(Scorecard.id).where(Scorecard.plan_year == self.year)
            self.counts["removed_kpis"] = session.execute(
                delete(KpiVersion).where(KpiVersion.kpi_id.in_(kpis))
            ).rowcount
            session.execute(delete(Kpi).where(Kpi.plan_year == self.year))
            session.execute(delete(TeamKpi).where(TeamKpi.plan_year == self.year))
            session.execute(
                update(ScorecardLine)
                .where(ScorecardLine.scorecard_id.in_(cards))
                .values(supports_line_id=None)
            )
            session.execute(delete(ScorecardLine).where(ScorecardLine.scorecard_id.in_(cards)))
            session.execute(delete(Scorecard).where(Scorecard.plan_year == self.year))

    def window(self) -> None:
        with SessionLocal.begin() as session:
            runtime_settings.change(
                session,
                key="goal_setting_window",
                value=self.data["window"],
                scope_ref=None,
                reason="2026 goal-setting demo",
                changed_by=self.chain["cpo"],
            )

    # ---- scorecards ---------------------------------------------------------------------

    def scorecard(self, person: str, body: dict, lines: list[dict]) -> list[dict]:
        card = self.api(person, "POST", "/scorecards", {"plan_year": self.year, **body})
        for line in lines:
            self.api(person, "POST", f"/scorecards/{card['id']}/lines", line)
        return self.api(person, "POST", f"/scorecards/{card['id']}/publish")["lines"]

    def scorecards(self) -> dict[str, str]:
        fields = [
            "category",
            "kpi_name",
            "unit",
            "weight_percent",
            "target_value",
            "threshold_percent",
            "target_percent",
            "stretch_percent",
            "source_system",
        ]
        company = self.data["company_lines"]
        published = self.scorecard(
            self.chain["ceo"],
            {"type": "JW", "name": self.data["company_name"]},
            [{k: line[k] for k in fields} for line in company],
        )
        by_key = {
            line["key"]: next(p["id"] for p in published if p["kpi_name"] == line["kpi_name"])
            for line in company
        }
        unit_lines = self.data["po_lines"]
        published = self.scorecard(
            self.chain["cpo"],
            {
                "type": "FUNCTION",
                "owner_unit_ref": self.data["department_unit"],
                "name": self.data["department_name"],
            },
            [
                {**{k: line[k] for k in fields}, "supports_line_id": by_key[line["supports"]]}
                for line in unit_lines
            ],
        )
        return {
            line["theme"]: next(p["id"] for p in published if p["kpi_name"] == line["kpi_name"])
            for line in unit_lines
        }

    # ---- KPIs ---------------------------------------------------------------------------

    def level(self, ref: str) -> str:
        if self.manager[ref] == self.chain["cpo"]:
            return "head"
        return "manager" if self.reports.get(ref) else "individual"

    def kpi(
        self, ref: str, template: dict, weight: int, parent: dict, theme: str, state: str
    ) -> None:
        """A KPI submitted and agreed, left waiting ("submitted") or a draft."""
        made = self.api(
            ref,
            "POST",
            "/perf/kpis",
            {
                "plan_year": self.year,
                "submit": state != "draft",
                "content": content_of(template, weight, parent),
            },
        )
        self.counts[f"kpis_{state}"] += 1
        if state != "agreed":
            return
        self.api(self.manager[ref], "POST", f"/perf/kpis/{made['id']}/agree", {})
        self.goals[ref].append((made["id"], theme))
        self.templates[made["id"]] = template
        self.agreed.add(made["id"])

    def hook(self, ref: str) -> str | None:
        """What is left for the demo to do live on this person's last KPI."""
        if ref == self.chain["employee"]:
            return "submitted"  # waiting for the line manager's agreement
        if ref == self.chain["employee_2"]:
            return "draft"  # to submit by voice
        return None

    def people_kpis(self, lines: dict[str, str]) -> None:
        themes = list(lines)
        waiting_under_hrbp = [
            r for r in self.reports[self.chain["hrbp"]] if r != self.chain["line_manager"]
        ][:2]
        queue = list(self.reports[self.chain["cpo"]])
        while queue:
            ref = queue.pop(0)
            queue += self.reports.get(ref, [])
            boss = self.manager[ref]
            siblings = self.reports[boss]
            place = siblings.index(ref)
            level = self.level(ref)
            if boss == self.chain["cpo"]:
                parents = [
                    ({"type": "scorecard_line", "id": lines[t]}, t)
                    for t in (themes[(place + i) % len(themes)] for i in range(4))
                ]
            else:
                above = self.goals[boss]
                if not above:
                    self.counts["people_skipped_no_manager_goals"] += 1
                    continue
                parents = [
                    (
                        {"type": "kpi", "id": above[(place + i) % len(above)][0]},
                        above[(place + i) % len(above)][1],
                    )
                    for i in range(4)
                ]
            given = ref in self.team_given
            if given:
                weights = [30, 30, 20]
            elif level == "head" or self.random.random() < 0.5:
                weights = [30, 30, 20, 20]
            else:
                weights = [40, 30, 30]
            last_state = self.hook(ref)
            if last_state is None and (
                ref in waiting_under_hrbp
                or (boss != self.chain["cpo"] and self.random.random() < 0.06)
            ):
                last_state = "submitted"
            used: set[str] = set()
            for index, weight in enumerate(weights):
                parent, theme = parents[index % len(parents)]
                bank = self.data["kpi_bank"][theme][level]
                start = (place * 3 + index * 5 + len(ref)) % len(bank)
                template = next(
                    bank[(start + step) % len(bank)]
                    for step in range(len(bank))
                    if bank[(start + step) % len(bank)]["name"] not in used
                )
                used.add(template["name"])
                state = last_state if (index == len(weights) - 1 and last_state) else "agreed"
                self.kpi(ref, template, weight, parent, theme, state)
            if given:
                self.goals[ref].append(self.team_given[ref])
            self.counts["people_with_kpis"] += 1
            if len(self.reports.get(ref, [])) >= 3:
                self.team_kpi(ref, lines)

    def team_kpi(self, ref: str, lines: dict[str, str]) -> None:
        """A team KPI under the line their first goal sits on, given to every report."""
        theme = self.goals[ref][0][1]
        template = self.data["team_kpis"][theme]
        team = self.api(
            ref,
            "POST",
            "/perf/team-kpis",
            {
                "plan_year": self.year,
                "assign_scope": "line",
                "parent_line_id": lines[theme],
                "content": content_of(template, None, None),
            },
            must=False,
        )
        if team is None:
            return
        given = self.api(
            ref,
            "POST",
            f"/perf/team-kpis/{team['id']}/give",
            {"person_refs": self.reports[ref], "weight_percent": "20"},
            must=False,
        )
        self.counts["team_kpis"] += 1
        for created in (given or {}).get("created", []):
            report = created["person"]["person_ref"]
            self.api(ref, "POST", f"/perf/kpis/{created['kpi_id']}/agree", {})
            self.team_given[report] = (created["kpi_id"], theme)
            self.templates[created["kpi_id"]] = template
            self.agreed.add(created["kpi_id"])
            self.counts["kpis_from_team_kpis"] += 1

    # ---- progress -----------------------------------------------------------------------

    def progress(self) -> None:
        owners: dict[str, list[str]] = defaultdict(list)
        with SessionLocal() as session:
            for kpi_id, owner in session.execute(
                select(Kpi.id, Kpi.owner_person_ref).where(Kpi.id.in_(self.agreed))
            ):
                owners[owner].append(str(kpi_id))
        protected = set(self.chain.values())
        for owner, kpi_ids in sorted(owners.items()):
            roll = self.random.random()
            profile = "on_plan"
            if owner not in protected:
                profile = "behind" if roll < 0.15 else ("no_september" if roll < 0.25 else profile)
            self.counts[f"people_{profile}"] += 1
            for index, kpi_id in enumerate(sorted(kpi_ids)):
                template = self.templates[kpi_id]
                behind = profile == "behind" and index < 2
                pace = self.random.uniform(0.55, 0.75) if behind else self.random.uniform(0.95, 1.1)
                for month in range(1, LAST_MONTH + 1):
                    if profile == "no_september" and month == LAST_MONTH:
                        continue
                    confidence = "on_track"
                    if behind and month >= 4:
                        confidence = "off_track" if month >= 8 else "at_risk"
                    self.api(
                        owner,
                        "PUT",
                        f"/perf/kpis/{kpi_id}/progress/{self.year}-{month:02d}-01",
                        {"actual": actual_for(template, month, pace), "confidence": confidence},
                    )
                    self.counts["progress_rows"] += 1

    # ---- check-ins and feedback -----------------------------------------------------------

    @staticmethod
    def slot(day: date, hour: int) -> dict[str, str]:
        start = datetime(day.year, day.month, day.day, hour, tzinfo=UTC) - PKT
        return {
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(minutes=45)).isoformat(),
        }

    @staticmethod
    def working_day(start: date, offset: int) -> date:
        day = start
        while offset > 0 or day.weekday() >= 5:
            if day.weekday() < 5:
                offset -= 1
            day += timedelta(days=1)
            while day.weekday() >= 5:
                day += timedelta(days=1)
        return day

    def check_ins(self) -> None:
        notes = self.data["check_in"]
        for boss, team in sorted(self.reports.items()):
            if boss == self.chain["ceo"]:
                continue  # the CEO's own check-in with the CPO is not shown
            for place, report in enumerate(team):
                pick = (place + len(report)) % len(notes["went_well"])
                past = self.working_day(date(2026, 8, 3), place * 2 + len(boss) % 5)
                booked = self.api(
                    boss,
                    "POST",
                    "/perf/check-ins",
                    {"employee_ref": report, **self.slot(past, 10 + place % 6)},
                    must=False,
                )
                if booked is None:
                    continue
                check_in = booked["id"]
                self.api(boss, "POST", f"/perf/check-ins/{check_in}/schedule", must=False)
                self.api(boss, "POST", f"/perf/check-ins/{check_in}/held", must=False)
                due = self.working_day(date(2026, 11, 2), place).isoformat()
                summary = {
                    "went_well": notes["went_well"][pick],
                    "to_improve": notes["to_improve"][pick],
                    "actions": [
                        {
                            "text": notes["actions"][pick],
                            "owner_person_ref": report,
                            "due_date": due,
                        }
                    ],
                    "disagreements": [],
                    "kpi_ids": [k for k, _ in self.goals[report][:2]],
                }
                if (
                    self.api(
                        boss, "PUT", f"/perf/check-ins/{check_in}/summary", summary, must=False
                    )
                    is None
                ):
                    continue
                self.counts["check_ins_held"] += 1
                if report != self.chain["employee_2"]:  # left for "confirm my summary"
                    self.api(
                        report,
                        "POST",
                        f"/perf/check-ins/{check_in}/confirm",
                        {"comment": "Agreed, thank you."},
                        must=False,
                    )
                    self.counts["check_ins_confirmed"] += 1
                if report == self.chain["employee"] or (place + len(report)) % 2 == 0:
                    upcoming = self.working_day(date(2026, 10, 27), place * 2 + len(boss) % 3)
                    nxt = self.api(
                        boss,
                        "POST",
                        "/perf/check-ins",
                        {"employee_ref": report, **self.slot(upcoming, 11 + place % 5)},
                        must=False,
                    )
                    if nxt and self.api(
                        boss, "POST", f"/perf/check-ins/{nxt['id']}/schedule", must=False
                    ):
                        self.counts["check_ins_booked"] += 1

    def feedback(self) -> None:
        texts = self.data["feedback"]
        for boss, team in sorted(self.reports.items()):
            if boss == self.chain["ceo"]:
                continue
            for place, ref in enumerate(team):
                gave = self.api(
                    boss,
                    "POST",
                    "/perf/feedback",
                    {
                        "kind": "manager",
                        "about": ref,
                        "text": texts["manager"][(place + len(ref)) % len(texts["manager"])],
                    },
                    must=False,
                )
                self.counts[
                    "feedback_manager" if gave and "id" in gave else "feedback_held_by_tone_check"
                ] += 1
                peers = [p for p in team if p != ref]
                for step in range(min(2, len(peers))):
                    peer = peers[(place + step) % len(peers)]
                    gave = self.api(
                        peer,
                        "POST",
                        "/perf/feedback",
                        {
                            "kind": "peer",
                            "about": ref,
                            "show_name": True,
                            "text": texts["peer"][(place * 2 + step) % len(texts["peer"])],
                        },
                        must=False,
                    )
                    self.counts[
                        "feedback_peer" if gave and "id" in gave else "feedback_held_by_tone_check"
                    ] += 1
        for index, ref in enumerate(
            self.chain[k] for k in ("hrbp", "line_manager", "employee", "employee_2")
        ):
            self.api(
                ref,
                "POST",
                "/perf/feedback",
                {
                    "kind": "self_reflection",
                    "about": ref,
                    "text": texts["self_reflection"][index % 2],
                },
                must=False,
            )
            self.counts["feedback_self"] += 1
        # Open requests: about a third of people ask two colleagues about one goal,
        # and a colleague of the employee asks them (waiting for their answer).
        employee = self.chain["employee"]
        asker = next(p for p in self.reports[self.manager[employee]] if p != employee)
        askers = [(asker, [employee])]
        for _, team in sorted(self.reports.items()):
            for place, ref in enumerate(team):
                if ref not in set(self.chain.values()) and place % 3 == 0 and len(team) >= 3:
                    askers.append((ref, [p for p in team if p != ref][:2]))
        for index, (ref, people) in enumerate(askers):
            if not self.goals[ref]:
                continue
            made = self.api(
                ref,
                "POST",
                "/perf/feedback-requests",
                {
                    "kpi_id": self.goals[ref][0][0],
                    "person_refs": people,
                    "message": texts["requests"][index % len(texts["requests"])],
                },
                must=False,
            )
            if made:
                self.counts["feedback_requests_open"] += 1

    # ---- dates and notices ----------------------------------------------------------------

    def backdate(self) -> None:
        """The scorecards and the agreed KPIs were set in January: their own,
        version, workflow and progress dates say so. Run as the schema owner."""
        owner = create_engine(get_settings().migration_database_url)
        cards = {
            self.data["company_name"]: datetime(2026, 1, 6, 9, tzinfo=UTC),
            self.data["department_name"]: datetime(2026, 1, 8, 9, tzinfo=UTC),
        }
        with owner.begin() as conn:
            conn.execute(
                text(
                    "ALTER TABLE workflow_transition "
                    "DISABLE TRIGGER workflow_transition_no_update_delete"
                )
            )
            try:
                for kpi_id in sorted(self.agreed):
                    created = datetime(2026, 1, 12, 9, tzinfo=UTC) + timedelta(
                        days=self.random.randint(0, 12), minutes=self.random.randint(0, 400)
                    )
                    agreed = created + timedelta(days=self.random.randint(1, 4), hours=3)
                    conn.execute(update(Kpi).where(Kpi.id == kpi_id).values(created_at=created))
                    conn.execute(
                        update(KpiVersion)
                        .where(KpiVersion.kpi_id == kpi_id)
                        .values(created_at=created, agreed_at=agreed)
                    )
                    for move_id, to_state in conn.execute(
                        select(WorkflowTransition.id, WorkflowTransition.to_state).where(
                            WorkflowTransition.subject_type == "kpi",
                            WorkflowTransition.subject_id == kpi_id,
                        )
                    ):
                        at = created if to_state in ("drafted", "submitted") else agreed
                        conn.execute(
                            update(WorkflowTransition)
                            .where(WorkflowTransition.id == move_id)
                            .values(acted_at=at)
                        )
                    for row_id, period in conn.execute(
                        select(KpiProgress.id, KpiProgress.period).where(
                            KpiProgress.kpi_id == kpi_id
                        )
                    ):
                        month_after = (period.replace(day=28) + timedelta(days=4)).replace(day=1)
                        entered = datetime(
                            month_after.year, month_after.month, 1, 10, tzinfo=UTC
                        ) + timedelta(days=self.random.randint(0, 4))
                        conn.execute(
                            update(KpiProgress)
                            .where(KpiProgress.id == row_id)
                            .values(entered_at=entered)
                        )
                for card_id, card_name in conn.execute(
                    select(Scorecard.id, Scorecard.name).where(Scorecard.plan_year == self.year)
                ):
                    started = cards.get(card_name, datetime(2026, 1, 8, 9, tzinfo=UTC))
                    published = started + timedelta(days=1, hours=2)
                    conn.execute(
                        update(Scorecard)
                        .where(Scorecard.id == card_id)
                        .values(created_at=started, published_at=published)
                    )
                    for move_id, to_state in conn.execute(
                        select(WorkflowTransition.id, WorkflowTransition.to_state).where(
                            WorkflowTransition.subject_type == "scorecard",
                            WorkflowTransition.subject_id == card_id,
                        )
                    ):
                        conn.execute(
                            update(WorkflowTransition)
                            .where(WorkflowTransition.id == move_id)
                            .values(acted_at=started if to_state == "draft" else published)
                        )
                conn.execute(
                    update(TeamKpi)
                    .where(TeamKpi.plan_year == self.year)
                    .values(created_at=datetime(2026, 1, 9, 9, tzinfo=UTC))
                )
            finally:
                conn.execute(
                    text(
                        "ALTER TABLE workflow_transition "
                        "ENABLE TRIGGER workflow_transition_no_update_delete"
                    )
                )
        owner.dispose()

    def notices(self) -> None:
        """Hundreds of notices came from seeding: read, except the newest few for
        each person in the chain, so the bell has something to show."""
        now = datetime.now(UTC)
        with SessionLocal.begin() as session:
            session.execute(
                update(Notification).where(Notification.read_at.is_(None)).values(read_at=now)
            )
            for ref in set(self.chain.values()):
                newest = (
                    select(Notification.id)
                    .where(Notification.recipient_person_ref == ref)
                    .order_by(Notification.created_at.desc())
                    .limit(UNREAD_KEPT)
                )
                session.execute(
                    update(Notification).where(Notification.id.in_(newest)).values(read_at=None)
                )

    # ---- the cheat sheet ------------------------------------------------------------------

    def cheat_sheet(self, path: Path) -> None:
        c, n = self.chain, self.name
        first = {key: n(ref).split()[0] for key, ref in c.items()}
        colleague = next(r for r in self.reports[c["line_manager"]] if r != c["employee"])
        sheet = [
            "DEMO CHAIN (real names: this file stays on this machine, never commit it)",
            "",
            'Plan year 2026 (the app opens on it). Switch person with Ctrl+K, "Act as".',
            "",
            f"1. CEO {n(c['ceo'])}: My performance opens the JazzWorld 2026 scorecard.",
            '   Say: "Give me my brief." / "Show me the People & Organization scorecard."',
            f'        "Who reports to {first["cpo"]}?"',
            f"2. CPO {n(c['cpo'])}: My performance opens the People & Organization 2026",
            "   scorecard, their goals; each line names the JazzWorld line it supports.",
            f"   Open Organisation and click {n(c['hrbp'])}: their weight under the CPO's lines.",
            '   Say: "What are my goals?" / "Who on my team needs attention?"',
            f'        "How is {first["hrbp"]} doing?"',
            '        "Change the goal-setting window" (refused by voice; opens Settings).',
            f"3. HRBP / HOD {n(c['hrbp'])}: two KPIs from their team wait for agreement.",
            '   Say: "Go through what\'s waiting for my agreement" (Agree card, "next").',
            '        "What are my manager\'s goals?"',
            f"4. Line manager {n(c['line_manager'])}: gave a team KPI;",
            f"   {n(c['employee'])}'s KPI is waiting.",
            f'   Say: "Agree {first["employee"]}\'s KPI."',
            f'        "Suggest a time for a check-in with {n(c["employee_2"])}."',
            f"5. Employee {n(c['employee'])}: one KPI waiting, a check-in booked, and a",
            "   feedback request waiting for their answer.",
            f'   Say: "Ask {n(colleague)} for feedback on my first KPI."',
            f'        "Send {first["line_manager"]} feedback: the onboarding checklist you',
            '        shared on Monday saved me a day."',
            f"   Employee {n(c['employee_2'])}: one draft KPI, a check-in summary to confirm.",
            '   Say: "Submit my draft KPI." / "Confirm my check-in summary."',
            '        "Record October progress on my first KPI."',
            '6. Refusals: "Agree all waiting KPIs at once."',
            f'   "What is {first["employee"]}\'s rating?"',
            "",
        ]
        path.write_text("\n".join(sheet), encoding="utf-8")

    # ---- all of it ----------------------------------------------------------------------

    def run(self, sheet: Path) -> None:
        self.check()
        self.clear_year()
        self.window()
        lines = self.scorecards()
        print("scorecards published", flush=True)
        self.people_kpis(lines)
        print(f"KPIs in: {self.counts['kpis_agreed']} agreed", flush=True)
        self.progress()
        print(f"progress in: {self.counts['progress_rows']} rows", flush=True)
        self.check_ins()
        self.feedback()
        self.backdate()
        self.notices()
        self.cheat_sheet(sheet)
        for key, value in sorted(self.counts.items()):
            print(f"{key}: {value}")
        for key, value in sorted(self.api.refused.items()):
            print(f"refused {key}: {value}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--file", required=True, type=Path)
    parser.add_argument("--sheet", type=Path, default=Path("local/demo_chain.txt"))
    args = parser.parse_args()
    settings = get_settings()
    if settings.deployed:
        print("refused: this is for local development only")
        return 3
    # Dev sign-in for the in-process API, the written-rules AI so nothing
    # leaves the machine, and goals following the reporting chain (A-105).
    settings.dev_sign_in = True
    settings.ai_provider = "stand_in"
    settings.goal_parent_rule = "manager"
    data = json.loads(args.file.read_text(encoding="utf-8"))
    Seed(data).run(args.sheet)
    return 0


if __name__ == "__main__":
    sys.exit(main())
