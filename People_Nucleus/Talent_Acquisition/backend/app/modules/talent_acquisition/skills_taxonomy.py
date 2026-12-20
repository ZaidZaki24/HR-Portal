"""
The JazzWorld skills taxonomy, as Alex uses it while raising a requisition.

Source of truth is the database (skills_taxonomy_* tables loaded by
app.tools.load_skills_taxonomy). When those tables are not there (local
development on SQLite, tests, or before the loader has run) the same data is
read from app/data/skills_taxonomy.json, so the behaviour is identical.

Matching a requisition to a role is deliberately conservative: only an exact
title match (case, spacing and punctuation ignored) is used directly. Anything
fuzzier is offered to the user as a choice, because a wrong match would put the
wrong competencies into a job description.
"""
import json
import logging
import pathlib
import re
import threading
import time
from difflib import SequenceMatcher

from app.core import config

log = logging.getLogger("moxiv.ta.taxonomy")

DATA = pathlib.Path(__file__).resolve().parents[2] / "data" / "skills_taxonomy.json"
_CACHE_SECONDS = 600
_lock = threading.Lock()
_cache: dict = {"at": 0.0, "src": None}

# Requisition divisions (the chat's choices) -> taxonomy divisions they most
# likely mean. Only used to break a tie between identical role titles.
DIVISION_HINTS = {
    "technology": {"technology", "cyber security"},
    "finance": {"finance"},
    "people & culture": {"people & organization"},
    "software & data analytics": {"teknosys", "technology", "ai"},
    "commercial": {"jazz gsm", "jazzcash", "enterprise solutions"},
}
_STOP = {"of", "the", "and", "for", "a", "an", "to", "in"}


# ── data source ────────────────────────────────────────────────────────────
class _JsonSource:
    def __init__(self):
        d = json.loads(DATA.read_text(encoding="utf-8"))
        self.roles = [{"role_id": i, "division": r[0], "job_family": r[1], "title": r[2], "grade": r[3]}
                      for i, r in enumerate(d["roles"])]
        self._skills = d["skills"]
        self._links: dict[int, list] = {}
        for ri, si, definition, level, _sheet, _row in d["role_skills"]:
            self._links.setdefault(ri, []).append((si, definition, level))

    def role_skills(self, role_id: int) -> list[dict]:
        out = []
        for si, definition, level in self._links.get(role_id, []):
            s = self._skills[si]
            out.append({"skill": s["name"], "definition": definition, "level": level, "levels": s["levels"]})
        return out

    def skill(self, name: str) -> dict | None:
        key = _norm(name)
        for s in self._skills:
            if _norm(s["name"]) == key:
                return {"skill": s["name"], "levels": s["levels"]}
        return None


class _DbSource:
    def __init__(self, conn_factory):
        self._conn = conn_factory
        with self._conn() as c:
            rows = c.execute("SELECT role_id, division, job_family, role_title, grade FROM skills_taxonomy_role").fetchall()
        self.roles = [{"role_id": r[0], "division": r[1], "job_family": r[2], "title": r[3], "grade": r[4]} for r in rows]
        if not self.roles:
            raise LookupError("skills_taxonomy_role is empty")

    def role_skills(self, role_id: int) -> list[dict]:
        with self._conn() as c:
            rows = c.execute(
                """SELECT s.skill_name, rs.definition, rs.assigned_level,
                          s.level_1, s.level_2, s.level_3, s.level_4, s.level_5, s.level_6, s.level_7
                   FROM skills_taxonomy_role_skill rs JOIN skills_taxonomy_skill s USING (skill_id)
                   WHERE rs.role_id = %s""", (role_id,)).fetchall()
        return [{"skill": r[0], "definition": r[1], "level": r[2], "levels": list(r[3:10])} for r in rows]

    def skill(self, name: str) -> dict | None:
        with self._conn() as c:
            r = c.execute(
                """SELECT skill_name, level_1, level_2, level_3, level_4, level_5, level_6, level_7
                   FROM skills_taxonomy_skill WHERE lower(skill_name) = lower(%s) ORDER BY version LIMIT 1""",
                (name.strip(),)).fetchone()
        return {"skill": r[0], "levels": list(r[1:8])} if r else None


def _source():
    with _lock:
        if _cache["src"] is not None and time.time() - _cache["at"] < _CACHE_SECONDS:
            return _cache["src"]
        src = None
        if (config.DB_BACKEND or "").lower() in ("postgres", "postgresql", "pg"):
            try:
                import psycopg
                src = _DbSource(lambda: psycopg.connect(config.pg_dsn()))
            except Exception as exc:  # noqa: BLE001 — table missing / DB down: use the file
                log.warning("skills taxonomy: database unavailable (%s); using the bundled file", exc)
        if src is None:
            src = _JsonSource()
        _cache.update(at=time.time(), src=src)
        return src


def reset_cache() -> None:
    with _lock:
        _cache.update(at=0.0, src=None)


# ── matching ───────────────────────────────────────────────────────────────
def _norm(s: str) -> str:
    s = (s or "").lower().replace("&", " and ")
    return " ".join(re.sub(r"[^a-z0-9]+", " ", s).split())


def _tokens(s: str) -> set[str]:
    return {t for t in _norm(s).split() if t not in _STOP}


def _similarity(query: str, title: str) -> float:
    q, t = _tokens(query), _tokens(title)
    if not q or not t:
        return 0.0
    dice = 2 * len(q & t) / (len(q) + len(t))
    seq = SequenceMatcher(None, _norm(query), _norm(title)).ratio()
    score = max(dice, 0.95 * seq)
    if q <= t:  # every word of the query is in the title ("product manager" ⊂ "product manager - consumer")
        score = max(score, 0.75 + 0.2 * len(q) / len(t))
    return score


def _grade_numbers(grade: str) -> list[int]:
    return [int(n) for n in re.findall(r"[lL]\s*([1-7])", grade or "")]


def find_role(title: str, grade: str = "", division: str = "") -> dict:
    """
    Look a requisition up in the taxonomy. Returns one of:
      {"status": "matched", "role": {...}, "grade_note": str}
      {"status": "choose_division", "title": str, "options": [division, ...]}
      {"status": "choose_role", "options": [title, ...]}       (close titles)
      {"status": "not_found"}
    """
    roles = _source().roles
    want = _norm(title)
    exact = [r for r in roles if _norm(r["title"]) == want]
    if exact:
        return _pick_exact(exact, grade, division)
    scored = sorted(((round(_similarity(title, r["title"]), 3), r["title"]) for r in roles), reverse=True)
    options: list[str] = []
    for score, t in scored:
        if score < 0.55 or len(options) == 4:
            break
        if t not in options:
            options.append(t)
    return {"status": "choose_role", "options": options} if options else {"status": "not_found"}


def _pick_exact(rows: list[dict], grade: str, division: str) -> dict:
    wanted = _grade_numbers(grade)
    note = ""
    if wanted:
        same = [r for r in rows if _grade_numbers(r["grade"])[:1] and _grade_numbers(r["grade"])[0] in wanted]
        if same:
            rows = same
        else:
            best = min(abs(_grade_numbers(r["grade"])[0] - wanted[0]) for r in rows if _grade_numbers(r["grade"]))
            rows = [r for r in rows if _grade_numbers(r["grade"]) and abs(_grade_numbers(r["grade"])[0] - wanted[0]) == best]
            note = (f"The skills framework has this role at {rows[0]['grade']}, the closest grade to {grade}.")
    divisions = sorted({r["division"] for r in rows})
    if len(divisions) > 1:
        hint = DIVISION_HINTS.get((division or "").strip().lower(), set())
        hinted = [r for r in rows if r["division"].lower() in hint]
        if len({r["division"] for r in hinted}) == 1:
            rows = hinted
        else:
            return {"status": "choose_division", "title": rows[0]["title"], "options": divisions, "grade": grade}
    return {"status": "matched", "role": rows[0], "grade_note": note}


def pick_division(title: str, division: str, grade: str = "") -> dict:
    """After the user chose which division's version of a role they mean."""
    rows = [r for r in _source().roles
            if _norm(r["title"]) == _norm(title) and r["division"].lower() == (division or "").strip().lower()]
    return _pick_exact(rows, grade, division) if rows else {"status": "not_found"}


# ── competencies ───────────────────────────────────────────────────────────
def _level_text(levels: list[str], level) -> str:
    try:
        return levels[int(level) - 1]
    except (TypeError, ValueError, IndexError):
        return ""


def role_competencies(role: dict) -> list[dict]:
    """The role's skills: name, the role-specific definition, the required level
    and that level's description. Highest required level first."""
    items = []
    for s in _source().role_skills(role["role_id"]):
        items.append({"skill": s["skill"], "level": s["level"], "definition": s["definition"],
                      "level_description": _level_text(s["levels"], s["level"]), "source": "taxonomy"})
    items.sort(key=lambda c: (-(c["level"] or 0), c["skill"].lower()))
    return items


def describe_skill(name: str, level) -> dict:
    """A competency the user added or changed: fill in the level description
    from the taxonomy when the skill exists there."""
    found = _source().skill(name)
    item = {"skill": (found or {}).get("skill") or name.strip(), "level": level,
            "definition": "", "level_description": "",
            "source": "taxonomy" if found else "manual"}
    if found and level:
        item["level_description"] = _level_text(found["levels"], level)
    return item
