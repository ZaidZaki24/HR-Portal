"""
Quick command-line browser for the AI_Hiring database.

    python sqlcli.py tables              # every table + row count
    python sqlcli.py cols wk_candidates  # columns and types
    python sqlcli.py head wk_candidates      # first 10 rows
    python sqlcli.py head wk_candidates 25   # first 25 rows
    python sqlcli.py count wk_candidates
    python sqlcli.py sql "SELECT TOP 5 name, email FROM dbo.wk_candidates"

Output is a plain aligned table, widened to the terminal and truncated per
cell, because raw_json columns are megabytes wide and would otherwise make the
output unreadable. Use `sql` with an explicit column list to see full values.
"""
import sys
import textwrap

from dotenv import load_dotenv

load_dotenv()

from app.db import sqlserver  # noqa: E402

MAXCELL = 40


def render(rows, maxcell=MAXCELL):
    if not rows:
        print("  (no rows)")
        return
    cols = list(rows[0].keys())
    widths = {c: len(c) for c in cols}
    cells = []
    for r in rows:
        row = {}
        for c in cols:
            v = "" if r[c] is None else str(r[c]).replace("\n", " ").replace("\r", "")
            if len(v) > maxcell:
                v = v[:maxcell - 1] + "…"
            row[c] = v
            widths[c] = max(widths[c], len(v))
        cells.append(row)
    line = "  ".join(c.upper().ljust(widths[c]) for c in cols)
    print("  " + line)
    print("  " + "-" * len(line))
    for row in cells:
        print("  " + "  ".join(row[c].ljust(widths[c]) for c in cols))
    print(f"\n  {len(rows)} row(s)")


def tables():
    rows = sqlserver.query("""
        SELECT t.name AS table_name, SUM(p.rows) AS row_count
        FROM sys.tables t
        JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0,1)
        GROUP BY t.name ORDER BY t.name""")
    total = sum(r["row_count"] or 0 for r in rows)
    print(f"\n  {'TABLE':<40} {'ROWS':>14}")
    print("  " + "-" * 56)
    for r in rows:
        print(f"  {r['table_name']:<40} {r['row_count'] or 0:>14,}")
    print("  " + "-" * 56)
    print(f"  {'TOTAL':<40} {total:>14,}   ({len(rows)} tables)\n")


def cols(table):
    rows = sqlserver.query("""
        SELECT c.name AS column_name, ty.name AS data_type,
               c.max_length, c.is_nullable
        FROM sys.columns c
        JOIN sys.types ty ON ty.user_type_id = c.user_type_id
        WHERE c.object_id = OBJECT_ID(%s) ORDER BY c.column_id""", (f"dbo.{table}",))
    if not rows:
        print(f"  no such table: {table}")
        return
    print(f"\n  {table}")
    for r in rows:
        ln = "max" if r["max_length"] == -1 else r["max_length"]
        print(f"    {r['column_name']:<30} {r['data_type']}({ln})"
              f"{'' if r['is_nullable'] else '  NOT NULL'}")
    print()


def main():
    if len(sys.argv) < 2:
        print(textwrap.dedent(__doc__))
        return 0
    cmd = sys.argv[1]
    try:
        if cmd == "tables":
            tables()
        elif cmd == "cols" and len(sys.argv) > 2:
            cols(sys.argv[2])
        elif cmd == "count" and len(sys.argv) > 2:
            n = sqlserver.query(f"SELECT COUNT(*) AS n FROM dbo.[{sys.argv[2]}]")[0]["n"]
            print(f"  {sys.argv[2]}: {n:,} rows")
        elif cmd == "head" and len(sys.argv) > 2:
            n = int(sys.argv[3]) if len(sys.argv) > 3 else 10
            render(sqlserver.query(f"SELECT TOP {n} * FROM dbo.[{sys.argv[2]}]"))
        elif cmd == "sql" and len(sys.argv) > 2:
            render(sqlserver.query(" ".join(sys.argv[2:])), maxcell=60)
        else:
            print(textwrap.dedent(__doc__))
    except Exception as exc:  # noqa: BLE001 — this is an interactive tool
        print(f"  ERROR: {str(exc)[:400]}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
