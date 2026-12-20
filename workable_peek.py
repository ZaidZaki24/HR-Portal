"""
Look inside the Workable tables in the Nucleus database (read-only).

Runs inside the nucleus-api pod, using the app's own database connection, so
no password is needed on your machine.

  One table, first 5 rows:
    oc exec -i -n people-org deploy/nucleus-api -- sh -c 'cd /app && python - workable_candidates' < workable_peek.py

  One table, first 20 rows:
    oc exec -i -n people-org deploy/nucleus-api -- sh -c 'cd /app && python - workable_jobs 20' < workable_peek.py

  Every Workable table (row count, columns and 2 sample rows each):
    oc exec -i -n people-org deploy/nucleus-api -- sh -c 'cd /app && python - all' < workable_peek.py
"""
import re
import sys

from app.db import postgres_store as pg

target = sys.argv[1] if len(sys.argv) > 1 else "all"
limit = int(sys.argv[2]) if len(sys.argv) > 2 else (2 if target == "all" else 5)


def show(cur, table, n):
    if not re.fullmatch(r"workable_[a-z0-9_]+", table):
        print(f"Not a Workable table name: {table}")
        return
    cur.execute(f'SELECT COUNT(*) FROM "{table}"')
    total = cur.fetchone()[0]
    cur.execute(f'SELECT * FROM "{table}" LIMIT %s', (n,))
    cols = [d[0] for d in cur.description]
    rows = cur.fetchall()
    print("=" * 70)
    print(f"{table}  -  {total:,} rows  -  {len(cols)} columns")
    print("columns:", ", ".join(cols))
    for i, r in enumerate(rows, 1):
        print(f"--- row {i}")
        for k, v in zip(cols, r):
            text = str(v)
            print(f"  {k}: {text[:200] + '...' if len(text) > 200 else text}")
    if not rows:
        print("  (empty)")


with pg._get_pool().connection() as conn, conn.cursor() as cur:
    if target == "all":
        cur.execute("SELECT table_name FROM information_schema.tables "
                    "WHERE table_schema='public' AND table_name LIKE 'workable\\_%' ORDER BY 1")
        for (t,) in cur.fetchall():
            show(cur, t, limit)
    else:
        show(cur, target if target.startswith("workable_") else "workable_" + target, limit)
