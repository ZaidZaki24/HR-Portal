"""
Shared rate limiting across pods (app/core/security.py: SharedRateLimiter).

Production runs several API pods. These tests start several separate
processes, each with its own limiter and connection pool (as separate pods
would have), against one Postgres, and check the limit holds for all of them
together. Needs a reachable Postgres in DATABASE_URL; skipped without one.

Run:  DATABASE_URL=postgresql://user@127.0.0.1:5432/db python tests/test_shared_rate_limit.py
"""
import multiprocessing as mp
import os
import sys
import time
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("APP_ENV", "development")
os.environ["DB_BACKEND"] = "postgres"
os.environ["RATE_LIMIT_BACKEND"] = "postgres"


def _reachable() -> bool:
    try:
        import psycopg
        with psycopg.connect(os.environ.get("DATABASE_URL", ""), connect_timeout=3):
            return True
    except Exception:  # noqa: BLE001
        return False


def _pod(bucket: str, tries: int, limit: int, out):
    """One 'pod': a fresh process with its own limiter and pool."""
    from app.core import security
    allowed = sum(security.limiter.check(bucket, limit, 60)[0] for _ in range(tries))
    out.put(allowed)


def test_one_limit_across_many_pods():
    bucket = "test:" + uuid.uuid4().hex
    out = mp.get_context("spawn").Queue()
    procs = [mp.get_context("spawn").Process(target=_pod, args=(bucket, 8, 10, out)) for _ in range(6)]
    for p in procs:
        p.start()
    for p in procs:
        p.join(60)
    total = sum(out.get(timeout=5) for _ in procs)
    assert total == 10, f"{total} requests allowed across 6 pods for a limit of 10"


def test_penalty_box_is_shared_and_ends():
    from app.core import security
    lim = security.limiter
    assert isinstance(lim, security.SharedRateLimiter)
    b = "test:" + uuid.uuid4().hex
    assert [lim.check(b, 3, 60, 2)[0] for _ in range(3)] == [True, True, True]
    ok, retry = lim.check(b, 3, 60, 2)
    assert not ok and 1 <= retry <= 3
    # A second "pod" (fresh limiter object, same database) sees the penalty too.
    other = security.SharedRateLimiter(security.RateLimiter())
    assert other.check(b, 3, 60, 2)[0] is False
    time.sleep(2.3)
    assert lim.check(b, 3, 60, 2)[0] is True


def test_window_resets():
    from app.core import security
    b = "test:" + uuid.uuid4().hex
    lim = security.limiter
    assert [lim.check(b, 2, 1)[0] for _ in range(3)] == [True, True, False]
    time.sleep(1.2)
    assert lim.check(b, 2, 1)[0] is True


def test_zero_limit_refuses():
    from app.core import security
    ok, retry = security.limiter.check("test:" + uuid.uuid4().hex, 0, 30)
    assert not ok and retry >= 1


def test_database_outage_falls_back_to_local_limits():
    from app.core import security
    from app.db import postgres_store
    real = postgres_store._get_pool
    postgres_store._get_pool = lambda: (_ for _ in ()).throw(RuntimeError("db down"))
    try:
        lim = security.SharedRateLimiter(security.RateLimiter())
        b = "test:" + uuid.uuid4().hex
        assert [lim.check(b, 2, 60)[0] for _ in range(3)] == [True, True, False]
    finally:
        postgres_store._get_pool = real


if __name__ == "__main__":
    if not _reachable():
        print("  SKIP  no Postgres at DATABASE_URL")
        sys.exit(0)
    tests = [(n, f) for n, f in globals().items() if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"  PASS  {name}")
        except Exception as exc:  # noqa: BLE001
            failed += 1
            print(f"  FAIL  {name}: {type(exc).__name__}: {exc}")
    print(f"\n  {len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
