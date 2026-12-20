"""
End-to-end proof that the app can reach and use HR's AI_Hiring database.

    python sqlserver_smoketest.py            # connect, inspect, create + read a test table
    python sqlserver_smoketest.py --cleanup  # same, then drop the test table
    python sqlserver_smoketest.py --readonly # never writes anything

Runs in stages and reports each one, so a failure tells you WHERE it broke
rather than just "could not connect":

    1. config loaded        — credentials present
    2. TCP reachable        — the tunnel + firewall allow port 1433
    3. login accepted       — ai.user authenticates against AI_Hiring
    4. read                 — SELECT works, lists existing tables
    5. write                — CREATE/INSERT/SELECT on a test table

Stage 5 needs CREATE TABLE permission. If ai.user is read-only that stage is
reported as skipped, not failed — a read-only login is still a working
connection.
"""
import socket
import sys
import time
from datetime import datetime, timezone

from dotenv import load_dotenv

load_dotenv()

from app.core import config  # noqa: E402  (must follow load_dotenv)
from app.db import sqlserver  # noqa: E402

TEST_TABLE = "moxiv_connectivity_test"


def _ok(msg):   print(f"  \033[32mOK\033[0m    {msg}")
def _bad(msg):  print(f"  \033[31mFAIL\033[0m  {msg}")
def _skip(msg): print(f"  \033[33mSKIP\033[0m  {msg}")


def main() -> int:
    cleanup = "--cleanup" in sys.argv
    readonly = "--readonly" in sys.argv

    print(f"\nMoxiv -> AI_Hiring smoke test   {datetime.now(timezone.utc):%Y-%m-%d %H:%M:%S} UTC")
    print("=" * 62)

    # ── 1. config ──────────────────────────────────────────────────────────
    print("\n1. configuration")
    if not config.SQL_ENABLED:
        _bad("SQL_HOST / SQL_USER / SQL_PASSWORD not set in backend/.env")
        return 1
    target = f"{config.SQL_HOST}:{config.SQL_PORT}/{config.SQL_DATABASE}"
    _ok(f"{target} as {config.SQL_USER}")

    # ── 2. TCP ─────────────────────────────────────────────────────────────
    print("\n2. TCP reachability")
    t = time.time()
    try:
        with socket.create_connection((config.SQL_HOST, config.SQL_PORT),
                                      timeout=config.SQL_TIMEOUT):
            _ok(f"port {config.SQL_PORT} open ({(time.time()-t)*1000:.0f}ms)")
    except socket.timeout:
        _bad(f"port {config.SQL_PORT} timed out after {config.SQL_TIMEOUT}s — "
             "silently dropped, which means a FIREWALL is blocking it "
             "(a stopped SQL Server would refuse instantly instead)")
        return 1
    except OSError as exc:
        _bad(f"port {config.SQL_PORT} refused: {exc} — "
             "the host answered but nothing is listening on that port")
        return 1

    # ── 3. login ───────────────────────────────────────────────────────────
    print("\n3. authentication")
    try:
        with sqlserver.connect() as conn:
            cur = conn.cursor()
            cur.execute("SELECT @@VERSION, DB_NAME(), SUSER_NAME()")
            version, dbname, login = cur.fetchone()
            _ok(f"logged in as {login} on database {dbname}")
            print(f"        {version.splitlines()[0][:70]}")
    except Exception as exc:  # noqa: BLE001
        _bad(f"login rejected: {str(exc)[:200]}")
        return 1

    # ── 4. read ────────────────────────────────────────────────────────────
    print("\n4. read")
    try:
        tables = sqlserver.tables()
        _ok(f"{len(tables)} table(s) visible in {config.SQL_DATABASE}")
        for t_ in tables[:10]:
            print(f"        {t_}")
        if len(tables) > 10:
            print(f"        ... and {len(tables)-10} more")
    except Exception as exc:  # noqa: BLE001
        _bad(f"read failed: {str(exc)[:200]}")
        return 1

    # ── 5. write ───────────────────────────────────────────────────────────
    print("\n5. write")
    if readonly:
        _skip("--readonly given, not writing")
        print("\nConnection is WORKING.\n")
        return 0

    stamp = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    try:
        with sqlserver.connect() as conn:
            cur = conn.cursor()
            cur.execute(f"""
                IF OBJECT_ID('dbo.{TEST_TABLE}', 'U') IS NULL
                CREATE TABLE dbo.{TEST_TABLE} (
                    id        INT IDENTITY(1,1) PRIMARY KEY,
                    note      NVARCHAR(200),
                    source    NVARCHAR(100),
                    created   DATETIME DEFAULT GETDATE()
                )
            """)
            conn.commit()
            cur.execute(
                f"INSERT INTO dbo.{TEST_TABLE} (note, source) VALUES (%s, %s)",
                (f"Moxiv connectivity test {stamp}", "moxiv-ec2 via 192.168.212.68"),
            )
            conn.commit()
            cur2 = conn.cursor(as_dict=True)
            cur2.execute(
                f"SELECT TOP 5 id, note, source, created FROM dbo.{TEST_TABLE} ORDER BY id DESC")
            rows = cur2.fetchall()
            _ok(f"created + inserted into dbo.{TEST_TABLE}, read back {len(rows)} row(s)")
            for r in rows:
                print(f"        #{r['id']}  {r['created']}  {r['note']}")

            if cleanup:
                cur.execute(f"DROP TABLE dbo.{TEST_TABLE}")
                conn.commit()
                _ok(f"dropped dbo.{TEST_TABLE}")
            else:
                print(f"\n        Left in place. Remove with:")
                print(f"          DROP TABLE dbo.{TEST_TABLE};")
    except Exception as exc:  # noqa: BLE001
        msg = str(exc)
        if "permission" in msg.lower() or "denied" in msg.lower():
            _skip(f"{config.SQL_USER} has no CREATE TABLE permission — "
                  "read access works, which is enough for the app")
        else:
            _bad(f"write failed: {msg[:200]}")
            return 1

    print("\nConnection is WORKING end to end.\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
