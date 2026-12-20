"""
Skills-taxonomy resolver for the Internal Marketplace.

Jazz's HR skills taxonomy lives in three ordinary SQL tables (loaded by
app.tools.load_skills_taxonomy):

    skills_taxonomy_role        role_id, division, job_family, role_title, grade
    skills_taxonomy_role_skill  role_id, skill_id, assigned_level (1..7)
    skills_taxonomy_skill       skill_id, skill_name, level_1..level_7

A real employee synced from HR carries a Job title, Division and Grade but NO
skills of their own — their competencies are whatever their current ROLE is
assigned in the taxonomy. This module turns a (title, division, grade) into that
set of skills-with-levels, so the matcher can score real people. The SAME
resolver is used for the posted job, so both sides speak the one ~482-skill
vocabulary and their overlap is exact rather than fuzzy text.

The whole taxonomy is tiny (~1.7k roles, ~10k role-skill rows), so it is loaded
once into memory and cached; resolution is then dict lookups (and memoised per
title), so matching thousands of employees stays instant. If the tables are
absent — SQLite tests, or an install where the taxonomy hasn't been loaded — the
resolver returns nothing and the matcher falls back to declared / JD-derived
skills exactly as before.
"""
import logging
import re
import threading
import time

from app.core import config
from app.db import raw

log = logging.getLogger("moxiv.marketplace.taxonomy")

CACHE_TTL = int(getattr(config, "TAXONOMY_CACHE_TTL", 600))

_lock = threading.Lock()
_cache: dict = {"at": 0.0, "index": None}

# Seniority words stripped from a title when matching role_title: the GRADE carries
# the level, so "Senior Backend Engineer" should match the "Backend Engineer" role
# rows and the grade then picks the right level.
_SENIORITY_WORDS = {
    "senior", "sr", "jr", "junior", "lead", "principal", "staff", "associate",
    "assistant", "trainee", "intern", "graduate", "deputy", "acting",
}
_STOP = {"of", "the", "and", "for", "a", "an", "to", "in", "at", "on"}


def _words(s) -> list[str]:
    return [w for w in re.split(r"[^a-z0-9+#]+", (s or "").lower()) if w]


def _canon(title) -> str:
    """A role title reduced to its core, for matching: lower-cased, punctuation and
    seniority words removed."""
    return " ".join(w for w in _words(title) if w not in _SENIORITY_WORDS and w not in _STOP)


def _token_set(title) -> frozenset:
    return frozenset(w for w in _words(title) if w not in _STOP)


def _band(*labels) -> int:
    """Map a grade/title to the matcher's 1..6 seniority ladder, so grades compare
    on one scale. Imported lazily to avoid an import cycle with service."""
    from app.modules.marketplace.service import _seniority
    return _seniority(*labels)


class _Index:
    __slots__ = ("by_canon", "all_titles", "memo")

    def __init__(self):
        self.by_canon: dict[str, list[dict]] = {}
        self.all_titles: list[tuple[frozenset, str]] = []  # (title tokens, canon key)
        self.memo: dict[tuple, dict | None] = {}           # (title, division, grade) -> result


def _build() -> _Index:
    idx = _Index()
    skills: dict[int, str] = {}
    role_skills: dict[int, list[tuple[str, int]]] = {}
    with raw.cursor() as cur:
        cur.execute("SELECT skill_id, skill_name FROM skills_taxonomy_skill")
        for sid, name in cur.fetchall():
            skills[sid] = name
        cur.execute("SELECT role_id, skill_id, assigned_level FROM skills_taxonomy_role_skill")
        for rid, sid, lvl in cur.fetchall():
            name = skills.get(sid)
            if name:
                role_skills.setdefault(rid, []).append((name, int(lvl or 0)))
        cur.execute("SELECT role_id, division, job_family, role_title, grade FROM skills_taxonomy_role")
        rows = cur.fetchall()
    for rid, division, job_family, role_title, grade in rows:
        canon = _canon(role_title)
        if not canon:
            continue
        entry = {
            "role_id": rid, "division": division or "", "job_family": job_family or "",
            "role_title": role_title or "", "grade": grade or "",
            "band": _band(grade, role_title),
            "skills": [{"skill": n, "level": lv} for n, lv in role_skills.get(rid, [])],
        }
        idx.by_canon.setdefault(canon, []).append(entry)
        idx.all_titles.append((_token_set(role_title), canon))
    log.info("skills taxonomy loaded: %d roles, %d skills", len(rows), len(skills))
    return idx


def _index() -> _Index:
    now = time.time()
    with _lock:
        if _cache["index"] is not None and now - _cache["at"] < CACHE_TTL:
            return _cache["index"]
    try:
        idx = _build()
    except Exception as exc:  # noqa: BLE001 — tables absent / backend without them
        log.info("skills taxonomy unavailable (%s); matching falls back to declared skills", exc)
        idx = _Index()
    with _lock:
        _cache["index"] = idx
        _cache["at"] = time.time()
    return idx


def reload() -> int:
    """Drop the cache and rebuild now. Returns the number of distinct role titles."""
    with _lock:
        _cache["index"] = None
        _cache["at"] = 0.0
    return len(_index().by_canon)


def available() -> bool:
    return bool(_index().by_canon)


def _candidates(idx: _Index, title: str) -> list[dict]:
    canon = _canon(title)
    if canon in idx.by_canon:
        return idx.by_canon[canon]
    # Fallback: the taxonomy title that shares the most words with this one.
    want = _token_set(title)
    if not want:
        return []
    best, best_score = None, 0.0
    for toks, c in idx.all_titles:
        if not toks:
            continue
        j = len(want & toks) / len(want | toks)
        if j > best_score:
            best, best_score = c, j
    return idx.by_canon.get(best, []) if (best and best_score >= 0.5) else []


def resolve(title, division=None, grade=None) -> dict | None:
    """The taxonomy role that best fits (title, division, grade), as
    {role_id, role_title, division, grade, skills:[{skill, level}]}, or None.

    Strategy (confirmed design): match the title to a role (exact core, else best
    word overlap); prefer the same division when both name one; then pick the grade
    row closest to the person's grade band. No confident role → None (never a wrong
    guess), and the caller falls back to declared / JD-derived skills.
    """
    idx = _index()
    if not idx.by_canon or not title:
        return None
    key = (str(title).strip().lower(), str(division or "").strip().lower(),
           str(grade or "").strip().lower())
    if key in idx.memo:
        return idx.memo[key]

    cands = _candidates(idx, title)
    if division and cands:
        dnorm = (_canon(division) or str(division).strip().lower())
        same = [e for e in cands if (_canon(e["division"]) or e["division"].lower()) == dnorm]
        if same:
            cands = same
    result = None
    if cands:
        target = _band(grade, title)
        best = min(cands, key=lambda e: (abs(e["band"] - target), -len(e["skills"])))
        if not best["skills"]:
            richest = max(cands, key=lambda e: len(e["skills"]))
            best = richest if richest["skills"] else best
        if best["skills"]:
            result = {"role_id": best["role_id"], "role_title": best["role_title"],
                      "division": best["division"], "grade": best["grade"],
                      "skills": best["skills"]}
    idx.memo[key] = result
    return result
