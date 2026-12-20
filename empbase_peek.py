"""
Look at the HR employee table in the Nucleus database (read-only).

Runs inside the nucleus-api pod using the app's own database connection, so no
password is needed on your machine.

  Latest 20 leavers (by termination date):
    oc exec -i -n people-org deploy/nucleus-api -- sh -c 'cd /app && python -' < empbase_peek.py

  Latest 50:
    oc exec -i -n people-org deploy/nucleus-api -- sh -c 'cd /app && python - 50' < empbase_peek.py

  Leavers in the last 30 days:
    oc exec -i -n people-org deploy/nucleus-api -- sh -c 'cd /app && python - 500 30' < empbase_peek.py
"""
import sys

from app.db import postgres_store as pg

limit = int(sys.argv[1]) if len(sys.argv) > 1 else 20
days = int(sys.argv[2]) if len(sys.argv) > 2 else None

sql = """
SELECT data->>'Emp #', data->>'Employee Name', data->>'HR Status',
       data->>'Department', LEFT(data->>'TerminationDate', 10)
FROM hrsrc_ihrms__dbo__empbase
WHERE removed_at IS NULL
  AND COALESCE(data->>'TerminationDate', '') NOT IN ('', 'None')
  AND data->>'TerminationDate' NOT LIKE '1900%%'
"""
params = []
if days:
    sql += " AND (data->>'TerminationDate')::date >= CURRENT_DATE - %s"
    params.append(days)
sql += " ORDER BY data->>'TerminationDate' DESC LIMIT %s"
params.append(limit)

with pg._get_pool().connection() as conn, conn.cursor() as cur:
    cur.execute(sql, params)
    rows = cur.fetchall()
    print(f"{'Emp #':<10} {'Name':<32} {'Status':<14} {'Department':<28} Left on")
    print("-" * 100)
    for emp, name, status, dept, left in rows:
        print(f"{str(emp or ''):<10} {str(name or '')[:31]:<32} {str(status or '')[:13]:<14} "
              f"{str(dept or '')[:27]:<28} {left}")
    print(f"\n{len(rows)} rows")
