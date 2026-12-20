"""
Security primitives: password hashing and request rate limiting.

Deliberately stdlib-only. The deploy box has restricted outbound access, so
every extra wheel is a thing that can fail to install at the worst moment —
and `hashlib.pbkdf2_hmac` is a perfectly good password KDF.

WHY PBKDF2 AND NOT BCRYPT/ARGON2. Those are better, but they are C extensions
that have to be installed. PBKDF2-HMAC-SHA256 at 600k iterations (the OWASP
2023 figure) is FIPS-approved and entirely adequate for a handful of staff
logins. If passlib/argon2 ever lands in the image, `verify_password` can grow a
second scheme without changing any caller.
"""
import hashlib
import hmac
import logging
import os
import secrets
import threading
import time
from collections import defaultdict, deque

log = logging.getLogger("moxiv.security")

# OWASP's 2023 recommendation for PBKDF2-HMAC-SHA256.
PBKDF2_ITERATIONS = 600_000
_SCHEME = "pbkdf2_sha256"


# ══ Passwords ══════════════════════════════════════════════════════════════
def hash_password(password: str, iterations: int = PBKDF2_ITERATIONS) -> str:
    """
    Hash a password into a self-describing string:

        pbkdf2_sha256$<iterations>$<salt_hex>$<hash_hex>

    Storing the scheme and cost inside the value means the iteration count can
    be raised later without invalidating existing hashes.
    """
    if not password:
        raise ValueError("password must not be empty")
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations)
    return f"{_SCHEME}${iterations}${salt.hex()}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    """
    Constant-time verification. False on any malformed input rather than
    raising, so a bad config line cannot turn into a 500 that leaks detail.
    """
    if not password or not stored:
        return False
    try:
        scheme, iters, salt_hex, hash_hex = stored.split("$", 3)
        if scheme != _SCHEME:
            log.warning("unknown password scheme: %s", scheme)
            return False
        dk = hashlib.pbkdf2_hmac(
            "sha256", password.encode(), bytes.fromhex(salt_hex), int(iters))
    except (ValueError, TypeError) as exc:
        log.warning("malformed password hash in config: %s", exc)
        return False
    return hmac.compare_digest(dk.hex(), hash_hex)


# ══ Rate limiting ══════════════════════════════════════════════════════════
#
# Production runs 2-6 API pods, so a counter kept inside one process lets a
# caller multiply every limit by the number of pods (and a restart resets it).
# The shared limiter below keeps the counters in Postgres, which every pod
# already uses, so a limit is one limit across the whole deployment. The
# in-process RateLimiter is what runs without Postgres (local SQLite) and what
# the shared one falls back to if the database can't be reached, so limiting
# never silently switches off.

class RateLimiter:
    """In-process sliding window: one process's view only (see above)."""
    def __init__(self):
        self._hits: dict[str, deque] = defaultdict(deque)
        self._blocked: dict[str, float] = {}
        self._lock = threading.Lock()

    def check(self, bucket: str, limit: int, window: int,
              block_seconds: int = 0) -> tuple[bool, int]:
        """
        Returns (allowed, retry_after_seconds).

        `block_seconds` adds a penalty box: once a bucket trips the limit it
        stays denied for that long even if it goes quiet. That is what stops a
        slow-and-steady brute force from simply pacing itself to the window.
        """
        now = time.time()
        with self._lock:
            until = self._blocked.get(bucket)
            if until:
                if now < until:
                    return False, int(until - now) + 1
                del self._blocked[bucket]

            q = self._hits[bucket]
            cutoff = now - window
            while q and q[0] < cutoff:
                q.popleft()

            if len(q) >= limit:
                if block_seconds:
                    self._blocked[bucket] = now + block_seconds
                    q.clear()
                    return False, block_seconds
                # An empty window here means a limit of 0 (endpoint switched
                # off): refuse for the whole window rather than index into it.
                return False, (int(window - (now - q[0])) + 1) if q else int(window)

            q.append(now)

            # Opportunistic cleanup so idle buckets do not accumulate forever
            # in a long-running process.
            if len(self._hits) > 4096:
                for k in [k for k, v in self._hits.items() if not v]:
                    del self._hits[k]
            return True, 0


class SharedRateLimiter:
    """
    Fixed-window counters in Postgres, shared by every pod.

    One atomic upsert per check counts the request and reports the window, so
    two pods checking the same bucket at the same instant can't both slip
    under the limit. Time is the database's clock, so pods with drifting
    clocks still agree on when a window or a penalty ends.
    """

    _TABLE = "rate_limits"
    _UPSERT = f"""
        WITH clock AS (SELECT extract(epoch FROM clock_timestamp())::float8 AS t)
        INSERT INTO {_TABLE} AS r (key, window_start, hits, blocked_until)
        VALUES (%(k)s, (SELECT t FROM clock), 1, 0)
        ON CONFLICT (key) DO UPDATE SET
          hits = CASE WHEN r.window_start <= (SELECT t FROM clock) - %(w)s THEN 1 ELSE r.hits + 1 END,
          window_start = CASE WHEN r.window_start <= (SELECT t FROM clock) - %(w)s
                              THEN (SELECT t FROM clock) ELSE r.window_start END
        RETURNING hits, window_start, blocked_until, (SELECT t FROM clock)"""

    def __init__(self, fallback: RateLimiter):
        self._fallback = fallback
        self._ready = False
        self._warned_at = 0.0

    def _pool(self):
        from app.db import postgres_store
        pool = postgres_store._get_pool()
        if not self._ready:
            # Pods starting together would race CREATE TABLE IF NOT EXISTS (it
            # is not safe concurrently in Postgres); a transaction-scoped
            # advisory lock lets one create it and the rest find it there.
            with pool.connection() as conn, conn.transaction(), conn.cursor() as cur:
                cur.execute("SELECT pg_advisory_xact_lock(hashtext('nucleus.rate_limits'))")
                cur.execute(f"CREATE TABLE IF NOT EXISTS {self._TABLE} ("
                            "key text PRIMARY KEY, window_start float8 NOT NULL, "
                            "hits integer NOT NULL, blocked_until float8 NOT NULL DEFAULT 0)")
            self._ready = True
        return pool

    def check(self, bucket: str, limit: int, window: int,
              block_seconds: int = 0) -> tuple[bool, int]:
        try:
            with self._pool().connection() as conn, conn.cursor() as cur:
                cur.execute(self._UPSERT, {"k": bucket[:400], "w": float(window)})
                hits, start, blocked_until, now = cur.fetchone()
                if blocked_until > now:
                    return False, int(blocked_until - now) + 1
                if hits > limit:
                    if block_seconds:
                        cur.execute(f"UPDATE {self._TABLE} SET blocked_until = %s, hits = 0, "
                                    "window_start = %s WHERE key = %s",
                                    (now + block_seconds, now, bucket[:400]))
                        return False, int(block_seconds)
                    return False, max(1, int(start + window - now) + 1)
                if secrets.randbelow(500) == 0:   # now and then, forget idle buckets
                    cur.execute(f"DELETE FROM {self._TABLE} WHERE window_start < %s "
                                "AND blocked_until < %s", (now - 86400, now))
                return True, 0
        except Exception as exc:  # noqa: BLE001 — never let limiting break a request
            if time.time() - self._warned_at > 60:
                self._warned_at = time.time()
                log.warning("shared rate limiter unavailable, using in-process limits: %s", exc)
            return self._fallback.check(bucket, limit, window, block_seconds)


def _make_limiter():
    """Shared counters whenever the app runs on Postgres (production)."""
    from app.core import config
    mode = (getattr(config, "RATE_LIMIT_BACKEND", "auto") or "auto").lower()
    local = RateLimiter()
    if mode == "postgres" or (mode == "auto" and config.DB_BACKEND in ("postgres", "postgresql", "pg")):
        return SharedRateLimiter(local)
    return local


limiter = _make_limiter()


def client_ip(request) -> str:
    """
    Caller IP for rate limiting — the real TCP connection, NOT a client header.

    X-Forwarded-For is set by the caller and can be rotated freely, so trusting
    it lets an attacker bypass every per-IP limit (the spray in VAPT-002). We key
    on the socket peer instead. Only when RATE_LIMIT_TRUSTED_PROXY_HOPS is set do
    we read X-Forwarded-For, and then only the entry that many hops in from the
    right — the one a proxy we fully trust appended — never the leftmost value the
    client supplied.
    """
    from app.core import config
    hops = config.RATE_LIMIT_TRUSTED_PROXY_HOPS
    if hops > 0:
        parts = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
        if len(parts) >= hops:
            return parts[-hops]
    return getattr(getattr(request, "client", None), "host", "") or "unknown"
