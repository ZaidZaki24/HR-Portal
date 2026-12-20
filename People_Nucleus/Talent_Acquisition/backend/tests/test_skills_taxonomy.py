"""
The skills-taxonomy loader against a real PostgreSQL.

Starts a throwaway PostgreSQL cluster in a temp folder (needs initdb/pg_ctl on
PATH; the test is skipped otherwise), loads app/data/skills_taxonomy.json and
checks it matches the workbook, that re-running changes nothing, that
--dry-run saves nothing, and that a changed file is mirrored exactly.

Run:  python tests/test_skills_taxonomy.py
"""
import copy
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import psycopg  # noqa: E402

from app.tools import load_skills_taxonomy as lst  # noqa: E402

DATA = json.loads(lst.DATA.read_text(encoding="utf-8"))


def _free_port() -> int:
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


def _start_pg():
    if not (shutil.which("initdb") and shutil.which("pg_ctl")):
        return None, None
    d = tempfile.mkdtemp(); port = _free_port()
    subprocess.run(["initdb", "-D", d, "-U", "postgres", "-A", "trust", "--no-sync"], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    subprocess.run(["pg_ctl", "-D", d, "-o", f"-p {port} -k {d} -c listen_addresses=127.0.0.1",
                    "-l", os.path.join(d, "log"), "-w", "start"], check=True, stdout=subprocess.DEVNULL)
    return d, f"postgresql://postgres@127.0.0.1:{port}/postgres"


def _counts(conn):
    return tuple(conn.execute(f"SELECT count(*) FROM {t}").fetchone()[0]
                 for t in ("skills_taxonomy_skill", "skills_taxonomy_role", "skills_taxonomy_role_skill"))


def run(dsn):
    with psycopg.connect(dsn) as conn:
        # 1. dry run first: nothing may be left behind
        with conn.transaction(force_rollback=True):
            r = lst.load(conn, DATA)
        assert r["counts"]["skills_taxonomy_role_skill"] == len(DATA["role_skills"])
        assert conn.execute("SELECT to_regclass('skills_taxonomy_skill')").fetchone()[0] is None, \
            "dry run left a table behind"
        print("  PASS  dry run saves nothing")

        # 2. full load matches the workbook
        with conn.transaction():
            r = lst.load(conn, DATA)
        assert _counts(conn) == (482, 1709, 9969), _counts(conn)
        assert len({s["name"] for s in DATA["skills"]}) == 481
        v = conn.execute("""SELECT count(*) FROM skills_taxonomy_skill
                            WHERE skill_name = 'Telecom BSS, Charging and CRM Practice'""").fetchone()[0]
        assert v == 2, "both versions of the BSS skill must be kept"
        divisions = conn.execute("SELECT count(DISTINCT division) FROM skills_taxonomy_role").fetchone()[0]
        assert divisions == 15
        row = conn.execute("""SELECT definition, assigned_level, assigned_level_description, level_3
                              FROM skills_taxonomy_flat
                              WHERE division='Teknosys' AND role='API Development Engineer' AND grade='L2'
                                AND skill='Requirements definition and management'""").fetchone()
        assert row and row[1] == 3 and row[2] == row[3] and row[0].startswith("Writing business requirement"), row
        print("  PASS  full load: 482 skill versions, 1709 roles, 9969 role-skill rows, 15 divisions")

        # 3. loading the same file again changes nothing
        ids_before = conn.execute("SELECT max(skill_id), max(role_id) FROM skills_taxonomy_role_skill").fetchone()
        with conn.transaction():
            r = lst.load(conn, DATA)
        assert _counts(conn) == (482, 1709, 9969) and r["removed"] == (0, 0, 0)
        assert conn.execute("SELECT max(skill_id), max(role_id) FROM skills_taxonomy_role_skill").fetchone() == ids_before
        print("  PASS  re-running is idempotent (same rows, same ids)")

        # 4. a changed workbook is mirrored: dropped row removed, edited level updated
        changed = copy.deepcopy(DATA)
        gone = changed["role_skills"].pop()
        changed["role_skills"][0][3] = 7
        with conn.transaction():
            r = lst.load(conn, changed)
        assert r["counts"]["skills_taxonomy_role_skill"] == 9968 and r["removed"][0] == 1
        lvl = conn.execute("""SELECT assigned_level FROM skills_taxonomy_flat
                              WHERE source_sheet=%s AND source_row=%s""",
                           (changed["role_skills"][0][4], changed["role_skills"][0][5])).fetchone()[0]
        assert lvl == 7
        assert conn.execute("SELECT count(*) FROM skills_taxonomy_flat WHERE source_sheet=%s AND source_row=%s",
                            (gone[4], gone[5])).fetchone()[0] == 0
        print("  PASS  changed file: removed row deleted, edited level updated")


if __name__ == "__main__":
    folder, dsn = _start_pg()
    if not dsn:
        print("  SKIP  no initdb/pg_ctl on PATH")
        sys.exit(0)
    try:
        run(dsn)
        print("\n  4/4 passed")
    finally:
        subprocess.run(["pg_ctl", "-D", folder, "-m", "immediate", "stop"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        shutil.rmtree(folder, ignore_errors=True)
