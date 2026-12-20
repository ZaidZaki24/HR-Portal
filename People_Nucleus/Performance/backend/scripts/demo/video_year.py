"""Plays out plan year 2026 on the local video database (A-238), one stage at
a time, between the takes of the demo video.

Everything goes through the API in-process as each person (dev sign-in), so
the rules, notices and audit entries are the real ones; bulk text comes from
the written-rules stand-in, so nothing leaves this machine. Who plays which
part comes from the git-ignored cast file (person refs only). With --film the
stage also does, through the API, what the video shows on screen, for a dry
run of the whole year; without it those steps are left for the camera.

    python scripts/demo/video_year.py --stage rules [--film]

Stages, in order: rules, scorecards (film only), goals, backdate, year,
results, yearend, ratings, bonus, salary. Refused outside a developer's
machine and on any database but perf_video. Prints counts only.
"""

import argparse
import io
import json
import random
import sys
import uuid
from collections import Counter, defaultdict
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Any
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import openpyxl  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, select, text, update  # noqa: E402

import app.main  # noqa: E402  (every model must be known before any is used)
from app.config import get_settings  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.goals.models import Kpi, KpiProgress, KpiVersion, TeamKpi  # noqa: E402
from app.paydata import templates  # noqa: E402
from app.platform import runtime_settings, xlsx  # noqa: E402
from app.platform.access import Actor, Role  # noqa: E402
from app.platform.access_policy import AccessMapPolicy  # noqa: E402
from app.platform.models import AccessMapEntry, Notification, WorkflowTransition  # noqa: E402
from app.platform.stand_in import plan_year_rules  # noqa: E402
from app.reward import plan_years  # noqa: E402
from app.scorecards import template as results_template  # noqa: E402
from app.scorecards import veon as veon_module  # noqa: E402
from app.scorecards.models import Scorecard, ScorecardActual, ScorecardLine  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
import video_content as C  # noqa: E402, N812

API = "/api/v1"
YEAR = 2026
PKT = timedelta(hours=5)
LAST_PROGRESS_MONTH = 10
FILES = Path("local/video/files")
XLSX = xlsx.MEDIA_TYPE
VEON_FILE = "VEON Group scorecard 2026.xlsx"
BENCHMARK_FILE = "Market benchmark 2026.xlsx"


def november_file_name(card: dict) -> str:
    return f"{card['name']} results November.xlsx"


class Api:
    """The API in-process, as one person at a time (dev sign-in)."""

    def __init__(self) -> None:
        self.client = TestClient(app.main.app)
        self.refused: Counter[str] = Counter()

    def __call__(
        self,
        person: str,
        method: str,
        path: str,
        body: Any = None,
        *,
        must: bool = True,
        content: bytes | None = None,
        headers: dict[str, str] | None = None,
    ) -> Any:
        response = self.client.request(
            method,
            f"{API}{path}",
            json=body if content is None else None,
            content=content,
            headers={
                "X-Dev-Person": person,
                "Idempotency-Key": str(uuid.uuid4()),
                **(headers or {}),
            },
        )
        if response.status_code in (200, 201):
            return response.json() if response.content else {}
        if must:
            raise SystemExit(
                f"{method} {path} answered {response.status_code}: {response.text[:600]}"
            )
        code = response.json().get("code", "") if response.content else ""
        self.refused[f"{method} {path.split('/')[1]} {response.status_code} {code}"] += 1
        return None

    def raw(self, person: str, path: str) -> bytes:
        response = self.client.get(f"{API}{path}", headers={"X-Dev-Person": person})
        if response.status_code != 200:
            raise SystemExit(f"GET {path} answered {response.status_code}: {response.text[:300]}")
        return response.content


def number(value: float | int) -> str:
    if float(value).is_integer():
        return str(int(value))
    return str(Decimal(str(value)).quantize(Decimal("0.1"), ROUND_HALF_UP).normalize())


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
    kind = template["type"]
    if kind == "qualitative":
        return None
    if kind == "milestone":
        due = date.fromisoformat(template["due"])
        return "1" if pace >= 0.9 and (due.year, due.month) <= (YEAR, month) else "0"
    start, target = float(template["baseline"]), float(template["target"])
    value = start + (target - start) * (month / 12) * pace
    whole = all(float(template[f]).is_integer() for f in ("baseline", "target"))
    return number(round(value)) if whole else number(round(value, 1))


def working_day(start: date, offset: int) -> date:
    day = start
    while offset > 0 or day.weekday() >= 5:
        if day.weekday() < 5:
            offset -= 1
        day += timedelta(days=1)
        while day.weekday() >= 5:
            day += timedelta(days=1)
    return day


def slot(day: date, hour: int) -> dict[str, str]:
    start = datetime(day.year, day.month, day.day, hour, tzinfo=UTC) - PKT
    return {"starts_at": start.isoformat(), "ends_at": (start + timedelta(minutes=45)).isoformat()}


class Year:
    def __init__(self, cast: dict[str, str], film: bool) -> None:
        self.cast = cast
        self.film = film
        self.api = Api()
        self.random = random.Random(YEAR)  # noqa: S311 (made-up data, repeatable)
        self.counts: Counter[str] = Counter()
        with SessionLocal() as session:
            entries = list(session.scalars(select(AccessMapEntry)))
        self.entry = {e.person_ref: e for e in entries}
        self.manager = {e.person_ref: e.manager_ref for e in entries}
        self.reports: dict[str, list[str]] = defaultdict(list)
        for entry in sorted(entries, key=lambda e: e.person_ref):
            if entry.manager_ref:
                self.reports[entry.manager_ref].append(entry.person_ref)

    # ---- safety -------------------------------------------------------------------------

    def check(self) -> None:
        settings = get_settings()
        if settings.deployed or not settings.dev_sign_in_allowed:
            raise SystemExit("refused: a developer's machine with dev sign-in only")
        if not settings.database_url.endswith("/perf_video"):
            raise SystemExit("refused: this writes only to the perf_video database")
        if self.manager.get(self.cast["cpo"]) != self.cast["ceo"]:
            raise SystemExit("refused: the access map is not the video organisation")

    # ---- helpers ------------------------------------------------------------------------

    def setting(self, key: str, value: Any, reason: str) -> None:
        with SessionLocal.begin() as session:
            runtime_settings.change(
                session,
                key=key,
                value=value,
                scope_ref=None,
                reason=reason,
                changed_by=self.cast["cpo"],
            )

    def scorecards(self) -> dict[str, dict]:
        """This year's scorecards by type or unit, with their lines."""
        found = self.api(self.cast["ceo"], "GET", f"/scorecards?plan_year={YEAR}")
        cards: dict[str, dict] = {}
        for card in found["scorecards"]:
            detail = self.api(self.cast["ceo"], "GET", f"/scorecards/{card['id']}", must=False)
            if detail is None:
                detail = self.api(self.cast["cfo"], "GET", f"/scorecards/{card['id']}")
            key = card.get("owner_unit_ref") or card["type"]
            cards[key] = detail
        return cards

    def line_id(self, card: dict, name: str) -> str:
        return next(line["id"] for line in card["lines"] if line["kpi_name"] == name)

    # ---- stage: rules ---------------------------------------------------------------------

    def stage_rules(self) -> None:
        """The goal-setting window for 2026 and last year's rules (2025) as a
        draft, for Rewards to copy on camera."""
        self.setting(
            "goal_setting_window",
            {"opens": "2026-01-05", "closes": "2026-12-31"},
            "2026 goal setting for the demo video",
        )
        rules = json.loads(json.dumps(plan_year_rules.RULES_2025))
        for row in rules["sti_tiers"]["rows"]:
            if row["tier_code"] == "ELT":
                row["grades"] = ["ELT", "L6"]
        with SessionLocal.begin() as session:
            policy = AccessMapPolicy(session)
            rewards = self.cast["rewards_1"]
            actor = Actor(rewards, policy.roles_of(rewards))
            py = plan_years.create(policy, actor, YEAR - 1)
            for kind, content in rules.items():
                plan_years.change_rule(
                    policy,
                    actor,
                    py,
                    kind,
                    content,
                    plan_year_rules.WHY.get(kind, "The BRD's confirmed 2025 rules (A-159)."),
                    plan_years.etag(None),
                )
        self.counts["plan_year_2025_rule_kinds"] = len(rules)
        if self.film:
            self.film_rules()

    def film_rules(self) -> None:
        """Chapter 2 on camera: Rewards starts 2026 from 2025's rules, fills
        the two gaps, records the approvals; the CPO approves the year."""
        r1, cpo = self.cast["rewards_1"], self.cast["cpo"]
        self.api(r1, "POST", "/reward/plan-years", {"plan_year": YEAR, "copy_from": YEAR - 1})
        year = self.api(r1, "GET", f"/reward/plan-years/{YEAR}")
        rules = {r["kind"]: r for r in year["rules"]}
        matrix = {**rules["matrix_design"]["content"], "cr_reference": "market_median"}
        self.api(
            r1,
            "POST",
            f"/reward/plan-years/{YEAR}/rules/matrix_design",
            {"content": matrix, "reason": "Compa-ratio against the market median, as agreed."},
            headers={"If-Match": rules["matrix_design"]["etag"]},
        )
        budgets = rules["budgets"]["content"]
        budgets = {
            "rows": [
                *budgets["rows"],
                {
                    "entity_ref": "JAZZWORLD",
                    "type": "ASR",
                    "currency": "PKR",
                    "amount_minor": 61_000_000_000,
                },
            ]
        }
        self.api(
            r1,
            "POST",
            f"/reward/plan-years/{YEAR}/rules/budgets",
            {"content": budgets, "reason": "2026 salary-review budget (made up for the demo)."},
            headers={"If-Match": rules["budgets"]["etag"]},
        )
        # Plan R3-4A (A-243): who is in the salary review, with the day the
        # increases start (IN-05; made up for the demo).
        eligibility = rules["asr_eligibility"]["content"] or dict(
            plan_year_rules.RULES_2025["asr_eligibility"]
        )
        self.api(
            r1,
            "POST",
            f"/reward/plan-years/{YEAR}/rules/asr_eligibility",
            {
                "content": {**eligibility, "effective_month": 1, "effective_day": 1},
                "reason": "Increases start on 1 January (made up for the demo).",
            },
            headers={"If-Match": rules["asr_eligibility"]["etag"]},
        )
        for item, body in (
            ("bonus_framework", "people_committee"),
            ("scorecards", "cfo"),
            ("salary_review_budget", "cpo"),
        ):
            self.api(
                r1,
                "POST",
                f"/reward/plan-years/{YEAR}/approvals",
                {
                    "item": item,
                    "body": body,
                    "reference": f"PC-2026-{item[:3].upper()}",
                    "approved_on": "2026-01-20",
                },
            )
        self.api(cpo, "POST", f"/reward/plan-years/{YEAR}/approve")
        self.counts["plan_year_2026_approved"] = 1

    # ---- stage: scorecards (on camera) ----------------------------------------------------

    def scorecard(self, person: str, body: dict, lines: list[dict]) -> dict:
        card = self.api(person, "POST", "/scorecards", {"plan_year": YEAR, **body})
        for line in lines:
            self.api(person, "POST", f"/scorecards/{card['id']}/lines", line)
        self.api(person, "POST", f"/scorecards/{card['id']}/publish")
        return self.api(person, "GET", f"/scorecards/{card['id']}")

    @staticmethod
    def line_body(line: dict) -> dict:
        keys = ("category", "kpi_name", "unit", "weight_percent", "target_value", "year_counted")
        return {**{k: line[k] for k in keys}, **C.LEVELS}

    def stage_scorecards(self) -> None:
        """Chapters 3 and 4: the CEO's and the CPO's scorecards. Only with
        --film; the Finance scorecard (not shown) is always made here."""
        cards = self.scorecards()
        if self.film and "JW" not in cards:
            cards["JW"] = self.scorecard(
                self.cast["ceo"],
                {"type": "JW", "name": C.COMPANY_NAME},
                [self.line_body(line) for line in C.COMPANY_LINES],
            )
        jw = cards.get("JW")
        if jw is None:
            raise SystemExit("film the JazzWorld scorecard first (or use --film)")
        jw_line = {line["key"]: self.line_id(jw, line["kpi_name"]) for line in C.COMPANY_LINES}
        if self.film and "FN-HR" not in cards:
            self.scorecard(
                self.cast["cpo"],
                {"type": "FUNCTION", "owner_unit_ref": "FN-HR", "name": C.DEPARTMENT_NAME},
                [
                    {**self.line_body(line), "supports_line_id": jw_line[line["supports"]]}
                    for line in C.DEPARTMENT_LINES
                ],
            )
        if "FN-FINANCE" not in cards:
            self.scorecard(
                self.cast["cfo"],
                {"type": "FUNCTION", "owner_unit_ref": "FN-FINANCE", "name": C.FINANCE_NAME},
                [
                    {**self.line_body(line), "supports_line_id": jw_line[line["supports"]]}
                    for line in C.FINANCE_LINES
                ],
            )
        self.counts["scorecards"] = len(self.scorecards())

    # ---- stage: goals ---------------------------------------------------------------------

    def level(self, ref: str) -> str:
        if self.manager[ref] in (self.cast["cpo"], self.cast["cfo"]):
            return "head"
        return "manager" if self.reports.get(ref) else "individual"

    def stage_goals(self) -> None:
        """Everyone's KPIs, top down, each linked to the direct manager's goals;
        a team KPI from each manager with three or more reports. The filmed
        ones are left: the HOD's team KPI and the employee's last KPI."""
        cards = self.scorecards()
        po, fin, jw = cards["FN-HR"], cards["FN-FINANCE"], cards["JW"]
        themes = {line["kpi_name"]: line["theme"] for line in C.DEPARTMENT_LINES}
        fin_themes = {line["kpi_name"]: line["theme"] for line in C.FINANCE_LINES}
        self.goals: dict[str, list[tuple[str, str]]] = defaultdict(list)
        self.team_given: dict[str, tuple[str, str]] = {}
        po_parents = [
            ({"type": "scorecard_line", "id": line["id"]}, themes[line["kpi_name"]])
            for line in po["lines"]
        ]
        fin_parents = [
            ({"type": "scorecard_line", "id": line["id"]}, fin_themes[line["kpi_name"]])
            for line in fin["lines"]
        ]
        ceo_parents = [
            ({"type": "scorecard_line", "id": line["id"]}, "cost") for line in jw["lines"]
        ]
        queue = [r for r in self.reports[self.cast["cpo"]]]
        queue += [r for r in self.reports[self.cast["cfo"]]]
        queue += [
            r
            for r in self.reports[self.cast["ceo"]]
            if r not in (self.cast["cpo"], self.cast["cfo"])
        ]
        while queue:
            ref = queue.pop(0)
            queue += self.reports.get(ref, [])
            boss = self.manager[ref]
            finance = self.entry[ref].unit_ref == "FN-FINANCE"
            if boss == self.cast["cpo"]:
                parents = po_parents
            elif boss == self.cast["cfo"]:
                parents = fin_parents
            elif boss == self.cast["ceo"]:
                parents = ceo_parents
            else:
                parents = [({"type": "kpi", "id": kid}, theme) for kid, theme in self.goals[boss]]
                if not parents:
                    self.counts["people_skipped_no_manager_goals"] += 1
                    continue
            place = self.reports[boss].index(ref)
            parents = [parents[(place + i) % len(parents)] for i in range(len(parents))]
            # The HOD's team KPI (20%) is given on camera: their reports keep room for it.
            given = ref in self.team_given or (boss == self.cast["hod"] and not self.film)
            if ref == self.cast["employee"]:
                # The last 30% is drafted with Alex on camera.
                weights = [30, 20] if given else [40, 30]
            elif given:
                weights = [30, 30, 20]
            elif self.level(ref) == "head" or self.random.random() < 0.5:
                weights = [30, 30, 20, 20]
            else:
                weights = [40, 30, 30]
            used: set[str] = set()
            for index, weight in enumerate(weights):
                parent, theme = parents[index % len(parents)]
                if finance:
                    bank = C.FINANCE_BANK[theme if theme in C.FINANCE_BANK else "close"]
                else:
                    bank = C.KPI_BANK[theme if theme in C.KPI_BANK else "cost"][self.level(ref)]
                start = (place * 3 + index * 5 + len(ref)) % len(bank)
                template = next(
                    (
                        bank[(start + s) % len(bank)]
                        for s in range(len(bank))
                        if bank[(start + s) % len(bank)]["name"] not in used
                    ),
                    bank[start],
                )
                used.add(template["name"])
                self.kpi(ref, template, weight, parent, theme)
            if ref in self.team_given:
                self.goals[ref].append(self.team_given[ref])
            self.counts["people_with_kpis"] += 1
            if len(self.reports.get(ref, [])) >= 3 and (ref != self.cast["hod"] or self.film):
                self.team_kpi(ref, po if not finance else fin, themes)
        if self.film:
            self.film_goals()

    def kpi(self, ref: str, template: dict, weight: int, parent: dict, theme: str) -> str:
        made = self.api(
            ref,
            "POST",
            "/perf/kpis",
            {
                "plan_year": YEAR,
                "submit": True,
                "content": content_of(template, weight, parent),
            },
        )
        self.api(self.manager[ref], "POST", f"/perf/kpis/{made['id']}/agree", {})
        self.goals[ref].append((made["id"], theme))
        self.counts["kpis_agreed"] += 1
        return made["id"]

    def team_kpi(self, ref: str, card: dict, themes: dict[str, str]) -> None:
        theme = self.goals[ref][0][1] if self.goals[ref] else "cost"
        line = next(
            (x for x in card["lines"] if themes.get(x["kpi_name"]) == theme), card["lines"][0]
        )
        template = C.TEAM_KPIS.get(theme, C.TEAM_KPIS["cost"])
        team = self.api(
            ref,
            "POST",
            "/perf/team-kpis",
            {
                "plan_year": YEAR,
                "assign_scope": "line",
                "parent_line_id": line["id"],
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
            self.counts["kpis_from_team_kpis"] += 1

    def film_goals(self) -> None:
        """Chapter 5 on camera: the employee's third KPI, drafted with the Goal
        Agent and submitted; the line manager agrees it."""
        employee = self.cast["employee"]
        parent_id, theme = self.goals[self.manager[employee]][0]
        template = C.KPI_BANK["hiring"]["individual"][0]
        kid = self.kpi(employee, template, 30, {"type": "kpi", "id": parent_id}, theme)
        self.counts["filmed_kpi"] = 1 if kid else 0

    # ---- stage: backdate ------------------------------------------------------------------

    def stage_backdate(self) -> None:
        """The scorecards and the agreed KPIs were set in January; read every
        notice from goal setting. Run as the schema owner."""
        owner = create_engine(get_settings().migration_database_url)
        with owner.begin() as conn:
            conn.execute(
                text(
                    "ALTER TABLE workflow_transition DISABLE TRIGGER "
                    "workflow_transition_no_update_delete"
                )
            )
            try:
                kpis = list(conn.execute(select(Kpi.id).where(Kpi.plan_year == YEAR)).scalars())
                for kpi_id in kpis:
                    created = datetime(2026, 1, 12, 9, tzinfo=UTC) + timedelta(
                        days=self.random.randint(0, 12), minutes=self.random.randint(0, 400)
                    )
                    agreed = created + timedelta(days=self.random.randint(1, 4), hours=3)
                    conn.execute(update(Kpi).where(Kpi.id == kpi_id).values(created_at=created))
                    conn.execute(
                        update(KpiVersion)
                        .where(KpiVersion.kpi_id == kpi_id, KpiVersion.agreed_at.is_not(None))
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
                self.counts["kpis_backdated"] = len(kpis)
                for card_id, card_type in conn.execute(
                    select(Scorecard.id, Scorecard.type).where(Scorecard.plan_year == YEAR)
                ):
                    started = datetime(2026, 1, 6 if card_type == "JW" else 8, 9, tzinfo=UTC)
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
                    .where(TeamKpi.plan_year == YEAR)
                    .values(created_at=datetime(2026, 1, 9, 9, tzinfo=UTC))
                )
            finally:
                conn.execute(
                    text(
                        "ALTER TABLE workflow_transition ENABLE TRIGGER "
                        "workflow_transition_no_update_delete"
                    )
                )
        owner.dispose()
        self.read_notices()

    def read_notices(self) -> None:
        with SessionLocal.begin() as session:
            done = session.execute(
                update(Notification)
                .where(Notification.read_at.is_(None))
                .values(read_at=datetime.now(UTC))
            ).rowcount
        self.counts["notices_marked_read"] = done

    # ---- stage: year ----------------------------------------------------------------------

    def agreed_kpis(self) -> dict[str, list[tuple[str, dict]]]:
        """Each owner's agreed 2026 KPIs, in the order they were made, as
        templates read from the newest agreed version."""
        out: dict[str, list[tuple[str, dict]]] = defaultdict(list)
        with SessionLocal() as session:
            rows = session.execute(
                select(Kpi.id, Kpi.owner_person_ref, KpiVersion)
                .join(KpiVersion, KpiVersion.kpi_id == Kpi.id)
                .where(Kpi.plan_year == YEAR, KpiVersion.agreed_at.is_not(None))
                .order_by(
                    Kpi.owner_person_ref, Kpi.created_at, Kpi.id, KpiVersion.version_no.desc()
                )
            ).all()
        seen: set[str] = set()
        for kpi_id, owner, version in rows:
            if str(kpi_id) in seen:
                continue
            seen.add(str(kpi_id))
            out[owner].append((str(kpi_id), self.template_of(version)))
        return out

    @staticmethod
    def template_of(version: KpiVersion) -> dict:
        kind = version.kpi_type
        t: dict[str, Any] = {"type": kind, "name": version.name}
        if kind in ("quant_up", "quant_down"):
            for f in ("baseline", "threshold", "target", "stretch"):
                t[f] = float(
                    getattr(version, f) if getattr(version, f) is not None else version.target
                )
        elif kind == "milestone":
            t["due"] = (version.due_date or date(YEAR, 6, 30)).isoformat()
        return t

    def stage_year(self) -> None:
        """January to October: progress, feedback and check-ins. The filmed
        moments are left for chapter 6 (the peer's feedback to the employee,
        the line manager's check-in with them, the mid-year change)."""
        pace_of: dict[str, float] = {}
        for owner, kpis in sorted(self.agreed_kpis().items()):
            behind = owner not in self.cast.values() and self.random.random() < 0.12
            for index, (kpi_id, template) in enumerate(kpis):
                slow = behind and index == 0
                pace = self.random.uniform(0.55, 0.75) if slow else self.random.uniform(0.95, 1.12)
                pace_of[kpi_id] = pace
                for month in range(1, LAST_PROGRESS_MONTH + 1):
                    if (
                        owner == self.cast["employee"]
                        and month == LAST_PROGRESS_MONTH
                        and not self.film
                    ):
                        continue  # October's progress is recorded on camera
                    confidence = "on_track"
                    if slow and month >= 4:
                        confidence = "off_track" if month >= 8 else "at_risk"
                    self.api(
                        owner,
                        "PUT",
                        f"/perf/kpis/{kpi_id}/progress/{YEAR}-{month:02d}-01",
                        {"actual": actual_for(template, month, pace), "confidence": confidence},
                        must=False,
                    )
                    self.counts["progress_rows"] += 1
        self.feedback()
        self.check_ins()
        self.backdate_progress()
        self.read_notices()

    def feedback(self) -> None:
        texts = C.FEEDBACK
        filmed = {(self.cast["peer"], self.cast["employee"])}
        for boss, team in sorted(self.reports.items()):
            if boss == self.cast["ceo"]:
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
                self.counts["feedback_manager" if gave and "id" in gave else "feedback_held"] += 1
                peers = [p for p in team if p != ref]
                for step in range(min(2, len(peers))):
                    peer = peers[(place + step) % len(peers)]
                    if (peer, ref) in filmed and not self.film:
                        continue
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
                    self.counts["feedback_peer" if gave and "id" in gave else "feedback_held"] += 1
        for index, ref in enumerate(sorted(self.reports[self.cast["line_manager"]])):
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

    def check_ins(self) -> None:
        notes = C.CHECK_IN
        goals = self.agreed_kpis()
        filmed = (self.cast["line_manager"], self.cast["employee"])
        for boss, team in sorted(self.reports.items()):
            if boss == self.cast["ceo"]:
                continue
            for place, report in enumerate(team):
                if (boss, report) == filmed and not self.film:
                    continue
                pick = (place + len(report)) % len(notes["went_well"])
                past = working_day(date(2026, 7, 6), place * 2 + len(boss) % 5)
                booked = self.api(
                    boss,
                    "POST",
                    "/perf/check-ins",
                    {"employee_ref": report, **slot(past, 10 + place % 6)},
                    must=False,
                )
                if booked is None:
                    continue
                cid = booked["id"]
                self.api(boss, "POST", f"/perf/check-ins/{cid}/schedule", must=False)
                self.api(boss, "POST", f"/perf/check-ins/{cid}/held", must=False)
                due = working_day(date(2026, 11, 16), place).isoformat()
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
                    "kpi_ids": [k for k, _ in goals.get(report, [])[:2]],
                }
                if (
                    self.api(boss, "PUT", f"/perf/check-ins/{cid}/summary", summary, must=False)
                    is None
                ):
                    continue
                self.counts["check_ins_held"] += 1
                if self.api(
                    report,
                    "POST",
                    f"/perf/check-ins/{cid}/confirm",
                    {"comment": "Agreed, thank you."},
                    must=False,
                ):
                    self.counts["check_ins_confirmed"] += 1

    def backdate_progress(self) -> None:
        owner = create_engine(get_settings().migration_database_url)
        with owner.begin() as conn:
            for row_id, period in conn.execute(select(KpiProgress.id, KpiProgress.period)):
                month_after = (period.replace(day=28) + timedelta(days=4)).replace(day=1)
                entered = datetime(
                    month_after.year, month_after.month, 1, 10, tzinfo=UTC
                ) + timedelta(days=self.random.randint(0, 4))
                if entered < datetime.now(UTC):
                    conn.execute(
                        update(KpiProgress)
                        .where(KpiProgress.id == row_id)
                        .values(entered_at=entered)
                    )
        owner.dispose()

    # ---- stage: results -------------------------------------------------------------------

    def all_lines(self) -> list[tuple[dict, dict, dict]]:
        """(card, line, content line) for every published 2026 scorecard but VEON's."""
        by_name = {
            line["kpi_name"]: line
            for line in [*C.COMPANY_LINES, *C.DEPARTMENT_LINES, *C.FINANCE_LINES]
        }
        out = []
        for card in self.scorecards().values():
            for line in card["lines"]:
                if line["kpi_name"] in by_name:
                    out.append((card, line, by_name[line["kpi_name"]]))
        return out

    def month_value(self, spec: dict, month: int) -> str:
        noise = 1 + self.random.uniform(-0.03, 0.03)
        base = float(spec["monthly"]) * float(spec["pace"]) * noise
        return number(round(base, 1))

    def enter(self, card: dict, line: dict, start: date, end: date, value: str) -> str | None:
        made = self.api(
            self.cast["finance_1"],
            "POST",
            f"/scorecards/{card['id']}/lines/{line['id']}/results",
            {
                "period_start": start.isoformat(),
                "period_end": end.isoformat(),
                "basis": "period",
                "value": value,
                "tier": "closed",
            },
            must=False,
        )
        return None if made is None else made.get("id")

    def approve(self, card_id: str, ids: list[str]) -> None:
        for chunk in range(0, len(ids), 200):
            self.api(
                self.cast["finance_2"],
                "POST",
                f"/scorecards/{card_id}/results/approve",
                {"result_ids": ids[chunk : chunk + 200]},
            )

    def stage_results(self) -> None:
        """January to October closed by Finance, each checked by a second
        Finance person. With --film also what chapter 7 shows: November
        loaded from the template file and checked, and VEON's file."""
        waiting: dict[str, list[str]] = defaultdict(list)
        for card, line, spec in self.all_lines():
            for month in range(1, 11):
                start = date(YEAR, month, 1)
                end = (start.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
                rid = self.enter(card, line, start, end, self.month_value(spec, month))
                if rid:
                    waiting[card["id"]].append(rid)
                    self.counts["results_entered"] += 1
        for card_id, ids in waiting.items():
            self.approve(card_id, ids)
        self.counts["results_approved"] = sum(len(v) for v in waiting.values())
        if self.film:
            self.film_results()
        self.read_notices()

    def upload(self, person: str, path: str, file: Path) -> Any:
        return self.api(
            person,
            "POST",
            path,
            content=file.read_bytes(),
            headers={"Content-Type": XLSX, "X-File-Name": quote(file.name)},
        )

    def film_results(self) -> None:
        """Chapter 7 on camera: Finance loads November and VEON's file; a
        second Finance person checks them."""
        for card in self.scorecards().values():
            if card["type"] == "VEON_HQ":
                continue
            loaded = self.upload(
                self.cast["finance_1"],
                f"/scorecards/{card['id']}/results/upload",
                FILES / november_file_name(card),
            )
            self.approve(card["id"], [r["id"] for r in loaded["results"]])
            self.counts["november_rows"] += len(loaded["results"])
        veon = self.upload(
            self.cast["finance_1"], f"/scorecards/veon/upload?plan_year={YEAR}", FILES / VEON_FILE
        )
        with SessionLocal() as session:
            ids = [
                str(i)
                for i in session.scalars(
                    select(ScorecardActual.id)
                    .join(ScorecardLine, ScorecardLine.id == ScorecardActual.line_id)
                    .where(
                        ScorecardLine.scorecard_id == veon["scorecard_id"],
                        ScorecardActual.check_state == "waiting",
                    )
                )
            ]
        if ids:
            self.approve(veon["scorecard_id"], ids)
        self.counts["veon_results_checked"] = len(ids)

    def stage_files(self) -> None:
        """The files Finance and Rewards load on camera, written to
        local/video/files: November's results for each scorecard, VEON's
        scorecard and the market benchmark."""
        FILES.mkdir(parents=True, exist_ok=True)
        by_name = {
            line["kpi_name"]: line
            for line in [*C.COMPANY_LINES, *C.DEPARTMENT_LINES, *C.FINANCE_LINES]
        }
        for card in self.scorecards().values():
            if card["type"] == "VEON_HQ":
                continue
            book = openpyxl.load_workbook(
                io.BytesIO(
                    self.api.raw(
                        self.cast["finance_1"], f"/scorecards/{card['id']}/results/template"
                    )
                )
            )
            sheet = book[results_template.SHEET]
            for row in sheet.iter_rows(min_row=2):
                name = row[1].value
                if name in by_name:
                    row[3].value, row[4].value = date(YEAR, 11, 1), date(YEAR, 11, 30)
                    row[5].value, row[7].value = "period", "closed"
                    row[6].value = float(self.month_value(by_name[name], 11))
            book.save(FILES / november_file_name(card))
            self.counts["november_files"] += 1
        columns = veon_module.COLUMNS
        book, sheet = xlsx.new_sheet(veon_module.SHEET, columns, [12] * len(columns))
        for row in C.VEON_LINES:
            sheet.append(row)
        (FILES / VEON_FILE).write_bytes(xlsx.save(book))
        book, sheet = xlsx.new_sheet(
            templates.BENCHMARK_SHEET, templates.BENCHMARK_COLUMNS, [16] * 10
        )
        for grade, (code, title, p50) in C.BENCHMARK_RATES.items():
            sheet.append(
                [
                    code,
                    title,
                    grade,
                    "PKR",
                    round(p50 * 0.85),
                    p50,
                    round(p50 * 1.2),
                    round(p50 * 0.8),
                    p50,
                    round(p50 * 1.2),
                ]
            )
        (FILES / BENCHMARK_FILE).write_bytes(xlsx.save(book))
        self.counts["files_written"] = len(list(FILES.glob("*.xlsx")))

    def stage_yearend(self) -> None:
        """December and each line's full-year result, checked; every scorecard
        but JazzWorld locked by the Group CFO (with --film JazzWorld too, and
        a restatement the Group CFO approves)."""
        waiting: dict[str, list[str]] = defaultdict(list)
        for card, line, spec in self.all_lines():
            rid = self.enter(
                card, line, date(YEAR, 12, 1), date(YEAR, 12, 31), self.month_value(spec, 12)
            )
            if rid:
                waiting[card["id"]].append(rid)
            months = 12 if spec["year_counted"] == "sum" else 1
            value = float(spec["monthly"]) * float(spec["pace"]) * months
            rid = self.enter(
                card, line, date(YEAR, 1, 1), date(YEAR, 12, 31), number(round(value, 1))
            )
            if rid:
                waiting[card["id"]].append(rid)
                self.counts["year_results"] += 1
        for card_id, ids in waiting.items():
            self.approve(card_id, ids)
        for card in self.scorecards().values():
            if card["type"] == "JW" and not self.film:
                continue  # the Group CFO locks it on camera
            if card.get("locked_at"):
                continue
            self.api(self.cast["cfo"], "POST", f"/scorecards/{card['id']}/lock")
            self.counts["scorecards_locked"] += 1
        if self.film:
            self.film_restatement()
        self.read_notices()

    def film_restatement(self) -> None:
        """Chapter 8 on camera: Finance restates one locked line, the Group
        CFO approves it."""
        jw = self.scorecards()["JW"]
        name = C.COMPANY_LINES[2]["kpi_name"]
        line = next(item for item in jw["lines"] if item["kpi_name"] == name)
        made = self.api(
            self.cast["finance_1"],
            "POST",
            f"/scorecards/{jw['id']}/lines/{line['id']}/restatements",
            {"value": "47.1", "reason": "The survey vendor corrected December's sample."},
        )
        self.api(self.cast["cfo"], "POST", f"/scorecards/results/{made['id']}/approve")
        self.counts["restated"] = 1

    # ---- stage: ratings -------------------------------------------------------------------

    def stage_ratings(self) -> None:
        """Every rated person's "how", the managers' "how" and levels, and a
        proposal: real P&O people EE or ME, the made-up NI person NI. The
        employee's proposal, the skip-level's change, the person left out,
        the marks, the lock and release are on camera (or done with --film)."""
        if self.film:
            self.setting(
                "rating_window",
                {"opens": "2026-11-02", "closes": "2026-12-18"},
                "2026 ratings for the demo video",
            )
        crit = ["C1", "C2", "C3"]
        rated = [r for r in self.manager if self.manager[r]]
        for ref in sorted(rated):
            if ref == self.cast["left_out"]:
                continue
            boss = self.manager[ref]
            if ref == self.cast["employee"] and not self.film:
                continue  # the employee's "how" and the line manager's rating are on camera
            if self.random.random() < 0.6 or ref == self.cast["ni_dispute"]:
                self.api(
                    ref,
                    "PUT",
                    f"/ratings/{YEAR}/mine/self-assessment",
                    {
                        "answers": [
                            {"criterion": c, "level": "meets", "comment": C.SELF_HOW_COMMENT}
                            for c in crit
                        ]
                    },
                    must=False,
                )
                self.counts["self_how"] += 1
            detail = self.api(boss, "GET", f"/ratings/{YEAR}/people/{ref}", must=False) or {}
            for kpi in (detail.get("what") or {}).get("kpis", []):
                if kpi.get("can_level") and kpi.get("status") in ("level_missing", "no_actual"):
                    level = "threshold" if ref == self.cast["ni_dispute"] else "target"
                    self.api(
                        boss,
                        "PUT",
                        f"/ratings/{YEAR}/people/{ref}/kpi-levels/{kpi['kpi_id']}",
                        {"level": level, "reason": "Levelled from the evidence in the check-ins."},
                        must=False,
                    )
                    self.counts["kpi_levels"] += 1
            if ref == self.cast["ni_dispute"]:
                code, how = "NI", "below"
            elif ref == self.cast["employee"]:
                code, how = "ME", "meets"  # the skip-level raises it to EE on camera
            else:
                code = "EE" if self.random.random() < 0.25 else "ME"
                how = "above" if code == "EE" else "meets"
            self.api(
                boss,
                "PUT",
                f"/ratings/{YEAR}/people/{ref}/manager-assessment",
                {
                    "answers": [
                        {"criterion": c, "level": how, "comment": C.HOW_COMMENTS[how]} for c in crit
                    ]
                },
                must=False,
            )
            reasons = C.RATING_REASONS[code]
            # Evidence before opinion (plan R3-2D slice 2): the pack first.
            self.api(boss, "POST", f"/ratings/{YEAR}/people/{ref}/evidence/opened", must=False)
            given = self.api(
                boss,
                "POST",
                f"/ratings/{YEAR}/people/{ref}/versions",
                {
                    "code": code,
                    "reason_code": "EVID-KPI",
                    "reason": reasons[len(ref) % len(reasons)],
                },
                must=False,
            )
            self.counts[f"proposed_{code}" if given else "proposal_refused"] += 1
        if self.film:
            self.film_ratings()
        self.read_notices()

    def clear_guardrails(self, by: str) -> None:
        """Plan R3-2D slice 2: no stage closes while a change waits for the
        HRBP's acknowledgement (the CPO's where no HRBP covers the unit) or a
        flag is open. Each is acknowledged, and each flag `by` holds dismissed
        with one line, before `by` marks the stage."""
        with SessionLocal() as session:
            policy = AccessMapPolicy(session)
            hrbps = sorted(set(policy.people_with_role(Role.HRBP)) | {self.cast["cpo"]})
        for hrbp in hrbps:
            waiting = self.api(hrbp, "GET", f"/ratings/{YEAR}/guardrails/waiting", must=False)
            for row in (waiting or {}).get("acknowledgements", []):
                if self.api(
                    hrbp,
                    "POST",
                    f"/ratings/{YEAR}/scrutiny/{row['id']}/acknowledge",
                    {},
                    must=False,
                ):
                    self.counts["changes_acknowledged"] += 1
        waiting = self.api(by, "GET", f"/ratings/{YEAR}/guardrails/waiting", must=False)
        for flag in (waiting or {}).get("flags", []):
            if self.api(
                by,
                "POST",
                f"/ratings/{YEAR}/flags/{flag['id']}/close",
                {"outcome": "dismissed", "note": "Seen at calibration; the evidence stands."},
                must=False,
            ):
                self.counts["flags_closed"] += 1

    def film_ratings(self) -> None:
        cpo = self.cast["cpo"]
        self.api(
            cpo,
            "POST",
            f"/ratings/{YEAR}/people/{self.cast['left_out']}/exclusion",
            {"excluded": True, "reason": "Joined in April; rated from next year."},
            must=False,
        )
        self.api(
            self.cast["hod"],
            "POST",
            f"/ratings/{YEAR}/people/{self.cast['employee']}/versions",
            {
                "code": "EE",
                "reason_code": "EVID-NEW",
                "reason": "Raised after review: the hiring results were well above target.",
            },
            must=False,
        )
        # A-316: the manager is asked about the HOD's change before the
        # department is approved; each HOD then approves their own (A-313).
        self.api(
            self.cast["line_manager"],
            "POST",
            f"/ratings/{YEAR}/people/{self.cast['employee']}/consultation",
            {"agree": True},
            must=False,
        )
        with SessionLocal() as session:
            hods = sorted({h for h in AccessMapPolicy(session).hod_map().values() if h})
        for hod in hods:
            self.clear_guardrails(hod)
            if self.api(hod, "POST", f"/ratings/{YEAR}/department/calibrate", must=False):
                self.counts["departments_marked"] += 1
        cycle = self.api(cpo, "GET", f"/ratings/{YEAR}/cycle")
        for unit in cycle["units"]:
            marker = self.cast["cfo"] if unit["unit_ref"] == "FN-FINANCE" else cpo
            self.clear_guardrails(marker)
            self.api(
                marker, "POST", f"/ratings/{YEAR}/units/{unit['unit_ref']}/calibrate", must=False
            )
            self.counts["units_marked"] += 1
        # A-314: the Group CEO signs off the leadership table; the CPO locks.
        self.clear_guardrails(self.cast["ceo"])
        self.api(self.cast["ceo"], "POST", f"/ratings/{YEAR}/elt-calibrate", must=False)
        self.api(cpo, "POST", f"/ratings/{YEAR}/lock", must=False)
        self.api(
            cpo,
            "POST",
            f"/pay/release-dates/{YEAR}",
            {
                "kind": "ratings",
                "release_on": date.today().isoformat(),
                "reason": "2026 ratings released for the demo video.",
            },
            must=False,
        )
        self.api(
            self.cast["employee"],
            "POST",
            f"/ratings/{YEAR}/mine/acknowledge",
            {"response": "Thank you, a fair summary of my year."},
            must=False,
        )
        self.api(
            self.cast["ni_dispute"],
            "POST",
            f"/ratings/{YEAR}/mine/dispute",
            {"reason": "My second-half results were not counted."},
        )
        # Finance has no HRBP, so the CPO stands in (A-197).
        self.api(
            cpo,
            "POST",
            f"/ratings/{YEAR}/people/{self.cast['ni_dispute']}/dispute/decide",
            {
                "outcome": "stands",
                "reason": "Reviewed with the skip-level: the results were counted.",
            },
        )
        self.counts["filmed_rating_steps"] = 1

    # ---- stage: bonus ---------------------------------------------------------------------

    def stage_bonus(self) -> None:
        """Only with --film: everything here is on camera in chapter 11."""
        if not self.film:
            return
        r1, cpo = self.cast["rewards_1"], self.cast["cpo"]
        self.api(r1, "POST", f"/pay/bonus/{YEAR}/snapshots")
        # Finance has no HRBP, so the CPO stands in (A-206).
        self.api(
            cpo,
            "POST",
            f"/pay/bonus/{YEAR}/people/{self.cast['leaver']}/leaver",
            {"kind": "good_leaver", "reason": "Left on good terms on 30 September."},
        )
        self.api(
            cpo,
            "POST",
            f"/pay/bonus/{YEAR}/people/{self.cast['left_out']}/exception",
            {"effect": "exclude", "reason": "Joined in April and not rated this year."},
        )
        self.api(
            r1,
            "POST",
            f"/pay/bonus/{YEAR}/people/{self.cast['finance_1']}/target",
            {"target_percent": "35", "reason": "Agreed on promotion in March (made up)."},
        )
        self.api(r1, "POST", f"/pay/bonus/{YEAR}/snapshots")
        self.api(r1, "POST", f"/pay/bonus/{YEAR}/runs", {"mode": "what_if"})
        self.api(
            self.cast["compliance"],
            "POST",
            "/pay/holds",
            {
                "person_ref": self.cast["hold"],
                "hold_type": "compliance",
                "applies_to": "bonus",
                "case_reference": "CMP-2026-014",
                "reason": "Open exit review.",
            },
        )
        self.api(r1, "POST", f"/pay/bonus/{YEAR}/runs", {"mode": "final"})
        self.api(
            cpo,
            "POST",
            f"/pay/release-dates/{YEAR}",
            {
                "kind": "pay",
                "release_on": date.today().isoformat(),
                "reason": "2026 pay released for the demo video.",
            },
        )
        bonus = self.api(r1, "GET", f"/pay/bonus/{YEAR}")
        self.counts["bonus_runs"] = len(bonus["runs"])
        for row in bonus["people"]:
            self.counts[f"bonus_{row['status']}"] += 1

    # ---- stage: salary --------------------------------------------------------------------

    def stage_salary(self) -> None:
        """Only with --film: the market benchmark (one Rewards person loads,
        the other approves) and the salary-review window (chapter 12)."""
        if not self.film:
            return
        file = FILES / BENCHMARK_FILE
        loaded = self.api(
            self.cast["rewards_1"],
            "POST",
            "/pay-data/benchmarks/upload",
            content=file.read_bytes(),
            headers={
                "Content-Type": XLSX,
                "X-File-Name": quote(file.name),
                "X-Survey-Name": quote("Market pay survey 2026 (made up)"),
                "X-Survey-Date": "2026-07-01",
            },
        )
        self.api(self.cast["rewards_2"], "POST", f"/pay-data/uploads/{loaded['id']}/approve")
        self.setting(
            "salary_review_window",
            {"opens": "2026-11-02", "closes": "2026-12-31"},
            "2026 salary review for the demo video",
        )
        self.counts["benchmark_rows"] = loaded.get("row_count", 0)

    # ---- run ------------------------------------------------------------------------------

    def run(self, stage: str) -> None:
        self.check()
        getattr(self, f"stage_{stage}")()
        for key, value in sorted(self.counts.items()):
            print(f"{key}: {value}")
        for key, value in sorted(self.api.refused.items()):
            print(f"refused {key}: {value}")


STAGES = (
    "rules",
    "scorecards",
    "goals",
    "backdate",
    "year",
    "results",
    "files",
    "yearend",
    "ratings",
    "bonus",
    "salary",
)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--stage", required=True, choices=STAGES)
    parser.add_argument("--film", action="store_true", help="also do the on-camera steps")
    parser.add_argument("--cast", type=Path, default=Path("local/video/cast.json"))
    args = parser.parse_args()
    settings = get_settings()
    if settings.deployed:
        print("refused: local development only")
        return 3
    settings.dev_sign_in = True
    settings.ai_provider = "stand_in"
    settings.goal_parent_rule = "manager"
    cast = {
        k: v
        for k, v in json.loads(args.cast.read_text(encoding="utf-8")).items()
        if not k.startswith("_")
    }
    Year(cast, args.film).run(args.stage)
    return 0


if __name__ == "__main__":
    sys.exit(main())
