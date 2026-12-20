"""
Local blob storage in PostgreSQL — the stand-in for S3 during local development.

Everything the product uploads goes through here when STORAGE_BACKEND=postgres:
CVs, selfies, identity frames, synthesised question audio, interview recording
chunks and JSON artefacts.

WHY POSTGRES AND NOT THE FILESYSTEM. Bytes in a table are transactional, they
survive nothing-special (no volume to forget), and one connection string
replaces credentials + bucket + region. Large-object streaming is not a concern
at this size — a CV is tens of KB and a recording chunk a few hundred.

WHY NOT THE SQL SERVER WE ALREADY USE. AI_Hiring lives on-prem behind the VPN
and is HR's warehouse, not ours. Pushing candidate media across the tunnel to
sit in someone else's database would be slow and rude. Local Postgres is a
local-development detail that never touches it.

PRESIGNED URLS. S3 hands the browser a signed URL and gets out of the way.
There is no such thing here, so `presign_put`/`presign_get` mint a short-lived
HMAC token and return a URL on our own API (`/blob/...`). The contract the
frontend sees is unchanged: a URL it can PUT to or GET from, that expires.
"""
import base64
import hashlib
import hmac
import json
import logging
import threading
import time

import psycopg

from app.core import config

log = logging.getLogger("moxiv.blobstore")

_lock = threading.Lock()
_ready = False


def _dsn() -> str:
    return config.PG_DSN


def _conn():
    # autocommit: every operation here is a single statement, and holding a
    # transaction open across a request would pin a connection for no reason.
    return psycopg.connect(_dsn(), autocommit=True)


def ensure() -> None:
    """Create the blobs table on first use. Cheap after that."""
    global _ready
    if _ready:
        return
    with _lock:
        if _ready:
            return
        with _conn() as c:
            c.execute("""
                CREATE TABLE IF NOT EXISTS blobs (
                    key           TEXT PRIMARY KEY,
                    content_type  TEXT NOT NULL DEFAULT 'application/octet-stream',
                    data          BYTEA NOT NULL,
                    size_bytes    INTEGER NOT NULL,
                    created_utc   TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_utc   TIMESTAMPTZ NOT NULL DEFAULT now()
                )""")
            # Recording parts are listed by prefix when concatenating.
            c.execute("CREATE INDEX IF NOT EXISTS ix_blobs_key_prefix "
                      "ON blobs (key text_pattern_ops)")
        _ready = True
        log.info("blobstore ready (postgres)")


def status() -> dict:
    """Health probe. Never raises."""
    try:
        ensure()
        with _conn() as c:
            n, total = c.execute(
                "SELECT count(*), coalesce(sum(size_bytes), 0) FROM blobs").fetchone()
        return {"backend": "postgres", "reachable": True,
                "objects": n, "bytes": int(total)}
    except Exception as exc:  # noqa: BLE001
        return {"backend": "postgres", "reachable": False, "detail": str(exc)[:300]}


# ══ raw object access ══════════════════════════════════════════════════════
def put_bytes(key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
    ensure()
    with _conn() as c:
        c.execute("""
            INSERT INTO blobs (key, content_type, data, size_bytes)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (key) DO UPDATE
              SET content_type = EXCLUDED.content_type,
                  data         = EXCLUDED.data,
                  size_bytes   = EXCLUDED.size_bytes,
                  updated_utc  = now()""",
            (key, content_type, data, len(data)))
    return key


def get_bytes(key: str) -> bytes:
    ensure()
    with _conn() as c:
        row = c.execute("SELECT data FROM blobs WHERE key = %s", (key,)).fetchone()
    if not row:
        raise FileNotFoundError(f"blob not found: {key}")
    return bytes(row[0])


def get_meta(key: str) -> dict | None:
    ensure()
    with _conn() as c:
        row = c.execute(
            "SELECT content_type, size_bytes FROM blobs WHERE key = %s", (key,)).fetchone()
    return {"content_type": row[0], "size_bytes": row[1]} if row else None


def exists(key: str) -> bool:
    return get_meta(key) is not None


def delete(key: str) -> None:
    ensure()
    with _conn() as c:
        c.execute("DELETE FROM blobs WHERE key = %s", (key,))


def list_prefix(prefix: str) -> list[str]:
    ensure()
    with _conn() as c:
        rows = c.execute(
            "SELECT key FROM blobs WHERE key LIKE %s ORDER BY key",
            (prefix.replace("%", r"\%") + "%",)).fetchall()
    return [r[0] for r in rows]


def put_json(key: str, payload: dict) -> str:
    return put_bytes(key, json.dumps(payload).encode(), "application/json")


def get_text(key: str) -> str:
    return get_bytes(key).decode("utf-8", errors="replace")


# ══ signed URLs ════════════════════════════════════════════════════════════
# Same shape as an S3 presigned URL from the caller's point of view: a URL that
# grants one operation on one key until it expires.

def _sign(key: str, op: str, expires_at: int) -> str:
    # "blob|" keeps these signatures distinct from the approval-link ones,
    # which are made with the same secret.
    msg = f"blob|{op}|{key}|{expires_at}".encode()
    sig = hmac.new(config.JWT_SECRET_KEY.encode(), msg, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(sig).decode().rstrip("=")


def make_token(key: str, op: str, seconds: int = 3600) -> str:
    """Opaque token carrying key+op+expiry+signature."""
    exp = int(time.time()) + int(seconds)
    raw = json.dumps({"k": key, "o": op, "e": exp, "s": _sign(key, op, exp)})
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def verify_token(token: str, op: str) -> str:
    """Return the key a token authorises, or raise. Constant-time signature check."""
    try:
        pad = token + "=" * (-len(token) % 4)
        claims = json.loads(base64.urlsafe_b64decode(pad))
        key, o, exp, sig = claims["k"], claims["o"], int(claims["e"]), claims["s"]
    except Exception as exc:  # noqa: BLE001
        raise ValueError("malformed storage token") from exc

    if o != op:
        raise ValueError("token is not valid for this operation")
    if time.time() > exp:
        raise ValueError("storage token expired")
    if not hmac.compare_digest(sig, _sign(key, o, exp)):
        raise ValueError("bad storage token signature")
    return key


def _api_base() -> str:
    """Relative base path for blob URLs (e.g. "/api"), taken from PUBLIC_API_BASE_URL.

    Returning a path rather than an absolute URL lets the presigned link resolve
    against whatever origin the browser is actually on — the public WAF domain in
    production, or the internal cluster domain during testing — instead of being
    pinned to one host that the current page may not be able to reach.
    """
    from urllib.parse import urlparse
    return urlparse(config.PUBLIC_API_BASE_URL).path.rstrip("/")


def presign_put(key: str, content_type: str, seconds: int = 3600) -> str:
    tok = make_token(key, "put", seconds)
    return f"{_api_base()}/blob/put/{tok}"


def presign_get(key: str, seconds: int = 3600) -> str:
    tok = make_token(key, "get", seconds)
    return f"{_api_base()}/blob/get/{tok}"
