"""
Load the JazzWorld skills taxonomy (app/data/skills_taxonomy.json, made from
the HR workbook by scripts/convert_skills_taxonomy.py) into PostgreSQL.

Run inside a nucleus-api pod (OpenShift → Pods → nucleus-api-… → Terminal):

    python -m app.tools.load_skills_taxonomy --dry-run   # does everything, then rolls back
    python -m app.tools.load_skills_taxonomy

Creates (if missing) three ordinary SQL tables and one view in the app's
database (people_nucleus on hrpgdb):

    skills_taxonomy_skill       one row per skill version, with its L1..L7
                                level descriptions
    skills_taxonomy_role        one row per (division, job family, role, grade)
    skills_taxonomy_role_skill  which skills a role needs: the role-specific
                                definition and the assigned level 1..7
    skills_taxonomy_flat        view in the workbook's own shape, for queries

The whole load is ONE transaction (safe through PgBouncer in transaction
mode, and all-or-nothing). Re-running is safe: rows are upserted on their
natural keys, and the tables are made to match the file exactly. Role-skill
rows, roles and skill versions that are no longer in the file are removed.
"""
import hashlib
import json
import pathlib
import sys
from collections import Counter

import psycopg

from app.core import config

DATA = pathlib.Path(__file__).resolve().parent.parent / "data" / "skills_taxonomy.json"

DDL = """
CREATE TABLE IF NOT EXISTS skills_taxonomy_skill (
    skill_id    serial PRIMARY KEY,
    skill_name  text NOT NULL,
    version     smallint NOT NULL DEFAULT 1,
    levels_hash text NOT NULL,
    level_1     text NOT NULL,
    level_2     text NOT NULL,
    level_3     text NOT NULL,
    level_4     text NOT NULL,
    level_5     text NOT NULL,
    level_6     text NOT NULL,
    level_7     text NOT NULL,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (skill_name, levels_hash)
);
CREATE TABLE IF NOT EXISTS skills_taxonomy_role (
    role_id     serial PRIMARY KEY,
    division    text NOT NULL,
    job_family  text NOT NULL,
    role_title  text NOT NULL,
    grade       text NOT NULL,
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (division, job_family, role_title, grade)
);
CREATE TABLE IF NOT EXISTS skills_taxonomy_role_skill (
    role_id        integer NOT NULL REFERENCES skills_taxonomy_role (role_id) ON DELETE CASCADE,
    skill_id       integer NOT NULL REFERENCES skills_taxonomy_skill (skill_id) ON DELETE CASCADE,
    definition     text NOT NULL,
    assigned_level smallint NOT NULL CHECK (assigned_level BETWEEN 1 AND 7),
    source_sheet   text,
    source_row     integer,
    updated_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (role_id, skill_id)
);
CREATE INDEX IF NOT EXISTS ix_skills_taxonomy_role_skill_skill ON skills_taxonomy_role_skill (skill_id);
CREATE INDEX IF NOT EXISTS ix_skills_taxonomy_role_division ON skills_taxonomy_role (division, job_family);
CREATE INDEX IF NOT EXISTS ix_skills_taxonomy_skill_name ON skills_taxonomy_skill (skill_name);
CREATE OR REPLACE VIEW skills_taxonomy_flat AS
SELECT r.division, r.job_family, r.role_title AS role, r.grade,
       s.skill_name AS skill, s.version AS skill_version, rs.definition,
       s.level_1, s.level_2, s.level_3, s.level_4, s.level_5, s.level_6, s.level_7,
       rs.assigned_level,
       (ARRAY[s.level_1, s.level_2, s.level_3, s.level_4, s.level_5, s.level_6, s.level_7])[rs.assigned_level]
           AS assigned_level_description,
       rs.source_sheet, rs.source_row
FROM skills_taxonomy_role_skill rs
JOIN skills_taxonomy_role r USING (role_id)
JOIN skills_taxonomy_skill s USING (skill_id);
"""


def levels_hash(levels: list[str]) -> str:
    return hashlib.md5("\x1f".join(levels).encode("utf-8")).hexdigest()


def load(conn: psycopg.Connection, data: dict) -> dict:
    """Make the three tables match `data`. Runs inside the caller's transaction."""
    skills, roles, links = data["skills"], data["roles"], data["role_skills"]
    with conn.cursor() as cur:
        cur.execute(DDL)

        # Skills: version numbers per name, in order of first appearance.
        seen = Counter()
        skill_rows = []
        for s in skills:
            seen[s["name"]] += 1
            skill_rows.append((s["name"], seen[s["name"]], levels_hash(s["levels"]), *s["levels"]))
        cur.executemany(
            """INSERT INTO skills_taxonomy_skill
                 (skill_name, version, levels_hash, level_1, level_2, level_3, level_4, level_5, level_6, level_7)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (skill_name, levels_hash) DO UPDATE SET
                 version = EXCLUDED.version, updated_at = now()""",
            skill_rows)
        cur.execute("SELECT skill_name, levels_hash, skill_id FROM skills_taxonomy_skill")
        skill_id = {(n, h): i for n, h, i in cur.fetchall()}
        skill_ids = [skill_id[(r[0], r[2])] for r in skill_rows]

        cur.executemany(
            """INSERT INTO skills_taxonomy_role (division, job_family, role_title, grade)
               VALUES (%s, %s, %s, %s)
               ON CONFLICT (division, job_family, role_title, grade) DO UPDATE SET updated_at = now()""",
            [tuple(r) for r in roles])
        cur.execute("SELECT division, job_family, role_title, grade, role_id FROM skills_taxonomy_role")
        role_id = {(d, f, t, g): i for d, f, t, g, i in cur.fetchall()}
        role_ids = [role_id[tuple(r)] for r in roles]

        link_rows = [(role_ids[ri], skill_ids[si], definition, lvl, sheet, row)
                     for ri, si, definition, lvl, sheet, row in links]
        cur.executemany(
            """INSERT INTO skills_taxonomy_role_skill
                 (role_id, skill_id, definition, assigned_level, source_sheet, source_row)
               VALUES (%s, %s, %s, %s, %s, %s)
               ON CONFLICT (role_id, skill_id) DO UPDATE SET
                 definition = EXCLUDED.definition, assigned_level = EXCLUDED.assigned_level,
                 source_sheet = EXCLUDED.source_sheet, source_row = EXCLUDED.source_row,
                 updated_at = now()""",
            link_rows)

        # Make the tables match the file: drop what the workbook no longer has.
        cur.execute(
            """DELETE FROM skills_taxonomy_role_skill rs
               WHERE NOT EXISTS (SELECT 1 FROM unnest(%s::int[], %s::int[]) AS k(role_id, skill_id)
                                 WHERE k.role_id = rs.role_id AND k.skill_id = rs.skill_id)""",
            ([r[0] for r in link_rows], [r[1] for r in link_rows]))
        removed_links = cur.rowcount
        cur.execute("DELETE FROM skills_taxonomy_role WHERE NOT (role_id = ANY(%s::int[]))", (role_ids,))
        removed_roles = cur.rowcount
        cur.execute("DELETE FROM skills_taxonomy_skill WHERE NOT (skill_id = ANY(%s::int[]))", (skill_ids,))
        removed_skills = cur.rowcount

        counts = {}
        for t in ("skills_taxonomy_skill", "skills_taxonomy_role", "skills_taxonomy_role_skill"):
            cur.execute(f"SELECT count(*) FROM {t}")
            counts[t] = cur.fetchone()[0]
        cur.execute("SELECT division, count(*) FROM skills_taxonomy_flat GROUP BY 1 ORDER BY 2 DESC")
        by_division = cur.fetchall()
    return {"counts": counts, "removed": (removed_links, removed_roles, removed_skills),
            "by_division": by_division}


def main(argv: list[str]) -> int:
    dry = "--dry-run" in argv
    if (config.DB_BACKEND or "").lower() not in ("postgres", "postgresql", "pg"):
        print(f"DB_BACKEND is {config.DB_BACKEND!r}; this loader needs PostgreSQL.")
        return 1
    data = json.loads(DATA.read_text(encoding="utf-8"))
    print(f"file: {data.get('source')}  ({len(data['skills'])} skill versions, "
          f"{len(data['roles'])} roles, {len(data['role_skills'])} role-skill rows)")
    with psycopg.connect(config.pg_dsn()) as conn:
        with conn.transaction(force_rollback=dry):
            result = load(conn, data)
        target = conn.execute("SELECT inet_server_addr(), current_database()").fetchone()
    c = result["counts"]
    print(f"database: {target[1]} on {target[0]}")
    print(f"  skills_taxonomy_skill       {c['skills_taxonomy_skill']:6d}")
    print(f"  skills_taxonomy_role        {c['skills_taxonomy_role']:6d}")
    print(f"  skills_taxonomy_role_skill  {c['skills_taxonomy_role_skill']:6d}")
    rl, rr, rs = result["removed"]
    print(f"  removed (no longer in file): {rl} role-skill rows, {rr} roles, {rs} skill versions")
    for division, n in result["by_division"]:
        print(f"    {division:32s} {n:5d}")
    print("DRY RUN: everything above was rolled back, nothing saved." if dry
          else "Saved. Query it with: SELECT * FROM skills_taxonomy_flat LIMIT 20;")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
