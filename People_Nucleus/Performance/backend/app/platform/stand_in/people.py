"""The made-up JazzWorld organisation behind the PeopleDirectory interface."""

import json
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from functools import lru_cache
from pathlib import Path
from typing import Literal

from app.platform.people import Characteristics, PayRecord, PaySegment, Person, UnpaidLeave

ORG_FILE = Path(__file__).with_name("jazzworld_org.json")
# Made-up salaries, FTE and segments (plan R3-1B; A-175): for the made-up
# organisation only. With the demo's real organisation nobody has a pay
# record unless settings.stand_in_pay_file names a made-up pay file for it
# (A-238: the owner's local demo, never deployed).
PAY_FILE = Path(__file__).with_name("pay_records.json")
# Made-up hire dates, gender, birth dates and locations (plan R3-2C; A-252):
# for the made-up organisation only; nobody in another organisation has them.
CHARACTERISTICS_FILE = Path(__file__).with_name("characteristics.json")

# The made-up people have no real start dates; every one is active from this date.
ACTIVE_FROM = date(2020, 1, 1)


@dataclass(frozen=True)
class RoleMappingRow:
    position_ref: str
    role: str
    covers_unit_ref: str | None


@dataclass(frozen=True)
class StandInOrg:
    people: list[Person]
    role_mapping: list[RoleMappingRow]
    unit_names: dict[str, str]
    entity_names: dict[str, str]
    unit_kinds: dict[str, str]


def org_file() -> Path:
    """The organisation in use: the demo's real one (settings.stand_in_org_file,
    A-103) when that file is there, otherwise the made-up one."""
    from app.config import get_settings

    name = get_settings().stand_in_org_file
    if name and Path(name).is_file():
        return Path(name)
    return ORG_FILE


def pay_file() -> Path | None:
    """The pay records in use: the demo's made-up file for its organisation
    (settings.stand_in_pay_file, A-238) when that file is there, else the
    made-up organisation's own; none for any other organisation (A-175)."""
    from app.config import get_settings

    name = get_settings().stand_in_pay_file
    if name and Path(name).is_file():
        return Path(name)
    return PAY_FILE if org_file() == ORG_FILE else None


@dataclass(frozen=True)
class Background:
    hire_date: date | None
    characteristics: Characteristics


@lru_cache
def load_backgrounds() -> dict[str, Background]:
    """The made-up organisation's hire dates and characteristics (A-252)."""
    raw = json.loads(CHARACTERISTICS_FILE.read_text(encoding="utf-8"))
    return {
        row["person_ref"]: Background(
            hire_date=_day(row.get("hire_date")),
            characteristics=Characteristics(
                gender=row.get("gender"),
                birth_date=_day(row.get("birth_date")),
                location=row.get("location"),
            ),
        )
        for row in raw["people"]
    }


def load_org(path: Path | None = None) -> StandInOrg:
    return _load_org(path or org_file())


@lru_cache
def _load_org(path: Path) -> StandInOrg:
    raw = json.loads(path.read_text(encoding="utf-8"))
    people = [
        Person(
            ref=p["ref"],
            display_name=p["display_name"],
            position_ref=p["position_ref"],
            grade=p["grade"],
            manager_ref=p["manager_ref"],
            entity_ref=p["entity_ref"],
            unit_ref=p["unit_ref"],
            active_from=ACTIVE_FROM,
            active_to=None,
            hod_ref=p.get("hod_ref"),  # the demo's real organisation only (A-105)
        )
        for p in raw["people"]
    ]
    mapping = [RoleMappingRow(**row) for row in raw["role_mapping"]]
    units = {u["ref"]: u["name"] for u in raw["units"]}
    if path == ORG_FILE:
        units.update({ref: name for ref, name in _unit_name_overrides().items() if ref in units})
    entities = {e["ref"]: e["name"] for e in raw["entities"]}
    kinds = {u["ref"]: u["kind"] for u in raw["units"]}
    return StandInOrg(
        people=people,
        role_mapping=mapping,
        unit_names=units,
        entity_names=entities,
        unit_kinds=kinds,
    )


def _unit_name_overrides() -> dict[str, str]:
    """Real division names for the made-up units, if the demo file is there
    (settings.org_unit_names_file). Only names change: refs, people and roles
    stay as they are, so every access rule works the same."""
    from app.config import get_settings

    name = get_settings().org_unit_names_file
    if not name:
        return {}
    file = Path(name)
    if not file.is_file():
        return {}
    raw = json.loads(file.read_text(encoding="utf-8"))
    return {
        str(ref): str(value).strip()[:120]
        for ref, value in raw.items()
        if isinstance(value, str) and value.strip()
    }


def _day(value: str | None) -> date | None:
    return date.fromisoformat(value) if value else None


@lru_cache
def load_pay_records(path: Path = PAY_FILE) -> dict[str, PayRecord]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    return {
        r["person_ref"]: PayRecord(
            person_ref=r["person_ref"],
            currency=r["currency"],
            monthly_base=int(r["monthly_base"]),
            fte=Decimal(r["fte"]),
            segments=tuple(
                PaySegment(
                    starts_on=date.fromisoformat(s["starts_on"]),
                    ends_on=_day(s["ends_on"]),
                    entity_ref=s["entity_ref"],
                    unit_ref=s["unit_ref"],
                    grade=s["grade"],
                )
                for s in r["segments"]
            ),
            unpaid_leave=tuple(
                UnpaidLeave(date.fromisoformat(u["starts_on"]), date.fromisoformat(u["ends_on"]))
                for u in r["unpaid_leave"]
            ),
            job_code=r.get("job_code"),
        )
        for r in raw["records"]
    }


class StandInPeopleDirectory:
    """PeopleDirectory over the made-up organisation (or any list of people,
    which tests use to simulate a changed source)."""

    def __init__(
        self,
        people: list[Person] | None = None,
        pay: dict[str, PayRecord] | None = None,
        backgrounds: dict[str, Background] | None = None,
    ) -> None:
        self._people = list(people) if people is not None else load_org().people
        self._by_ref = {p.ref: p for p in self._people}
        self._pay = pay
        self._backgrounds = backgrounds

    def _background(self, ref: str) -> Background | None:
        if ref not in self._by_ref:
            return None
        if self._backgrounds is not None:
            return self._backgrounds.get(ref)
        return load_backgrounds().get(ref) if org_file() == ORG_FILE else None

    def _pay_records(self) -> dict[str, PayRecord]:
        if self._pay is not None:
            return self._pay
        return load_pay_records(pay_file()) if pay_file() else {}

    def all(self) -> list[Person]:
        return list(self._people)

    def get(self, ref: str) -> Person | None:
        return self._by_ref.get(ref)

    def direct_reports(self, manager_ref: str) -> list[Person]:
        return [p for p in self._people if p.manager_ref == manager_ref]

    def line(self, manager_ref: str) -> list[Person]:
        found: list[Person] = []
        queue = [manager_ref]
        while queue:
            reports = self.direct_reports(queue.pop())
            found.extend(reports)
            queue.extend(p.ref for p in reports)
        return found

    def unit_members(self, unit_ref: str) -> list[Person]:
        return [p for p in self._people if p.unit_ref == unit_ref]

    def search(self, text: str, limit: int = 20) -> list[Person]:
        needle = text.casefold()
        hits = [
            p
            for p in self._people
            if needle in p.display_name.casefold() or needle == p.ref.casefold()
        ]
        return hits[:limit]

    def unit_name(self, unit_ref: str) -> str | None:
        return load_org().unit_names.get(unit_ref)

    def entity_name(self, entity_ref: str) -> str | None:
        return load_org().entity_names.get(entity_ref)

    def unit_kind(self, unit_ref: str) -> Literal["sbu", "function"] | None:
        kind = load_org().unit_kinds.get(unit_ref)
        return kind if kind in ("sbu", "function") else None  # type: ignore[return-value]

    def pay_record(self, ref: str) -> PayRecord | None:
        if ref not in self._by_ref:
            return None
        return self._pay_records().get(ref)

    def hire_date(self, ref: str) -> date | None:
        found = self._background(ref)
        return found.hire_date if found else None

    def characteristics(self, ref: str) -> Characteristics | None:
        found = self._background(ref)
        return found.characteristics if found else None
