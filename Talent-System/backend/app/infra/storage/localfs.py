"""
Local filesystem blob storage — the zero-dependency stand-in for S3.

Used when STORAGE_BACKEND=local. Same public interface as the Postgres
`blobstore` (put/get/meta/exists/delete/list_prefix/put_json/get_text + the
signed-token presign helpers), but bytes live under a local directory instead of
a database — so local development needs no AWS credentials AND no Postgres.

Each object is a file at `<root>/<key>` with a sibling `<file>.ct` holding its
content type. Signed URLs point at our own /blob routes, identical in contract to
an S3 presigned URL: one operation, one key, expiring.
"""
import base64
import hashlib
import hmac
import json
import logging
import os
import time

from app.core import config

log = logging.getLogger("moxiv.localfs")

_ROOT = os.environ.get("LOCAL_BLOB_DIR") or os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(
        os.path.abspath(__file__))))), ".localblobs")


def _path(key: str) -> str:
    # Keep keys within the root; reject traversal.
    safe = os.path.normpath(key).lstrip("/")
    if safe.startswith(".."):
        raise ValueError("invalid blob key")
    return os.path.join(_ROOT, safe)


def ensure() -> None:
    os.makedirs(_ROOT, exist_ok=True)


# ══ raw object access ══════════════════════════════════════════════════════
def put_bytes(key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
    p = _path(key)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "wb") as f:
        f.write(data)
    with open(p + ".ct", "w") as f:
        f.write(content_type or "application/octet-stream")
    return key


def get_bytes(key: str) -> bytes:
    p = _path(key)
    if not os.path.exists(p):
        raise FileNotFoundError(f"blob not found: {key}")
    with open(p, "rb") as f:
        return f.read()


def get_meta(key: str) -> dict | None:
    p = _path(key)
    if not os.path.exists(p):
        return None
    ct = "application/octet-stream"
    if os.path.exists(p + ".ct"):
        with open(p + ".ct") as f:
            ct = f.read().strip() or ct
    return {"content_type": ct, "size_bytes": os.path.getsize(p)}


def exists(key: str) -> bool:
    return os.path.exists(_path(key))


def delete(key: str) -> None:
    for f in (_path(key), _path(key) + ".ct"):
        try:
            os.remove(f)
        except FileNotFoundError:
            pass


def list_prefix(prefix: str) -> list[str]:
    ensure()
    out = []
    base = _ROOT
    for root, _dirs, files in os.walk(base):
        for name in files:
            if name.endswith(".ct"):
                continue
            rel = os.path.relpath(os.path.join(root, name), base)
            if rel.replace(os.sep, "/").startswith(prefix):
                out.append(rel.replace(os.sep, "/"))
    return sorted(out)


def put_json(key: str, payload: dict) -> str:
    return put_bytes(key, json.dumps(payload, ensure_ascii=False, indent=2).encode(),
                     "application/json")


def get_text(key: str) -> str:
    return get_bytes(key).decode("utf-8", errors="replace")


def status() -> dict:
    try:
        ensure()
        n = len(list_prefix(""))
        return {"backend": "local", "reachable": True, "objects": n, "root": _ROOT}
    except Exception as exc:  # noqa: BLE001
        return {"backend": "local", "reachable": False, "detail": str(exc)[:300]}


# ══ signed URLs (same scheme as blobstore, so /blob routes are identical) ═══
def _sign(key: str, op: str, expires_at: int) -> str:
    # "blob|" keeps these signatures distinct from the approval-link ones,
    # which are made with the same secret.
    msg = f"blob|{op}|{key}|{expires_at}".encode()
    sig = hmac.new(config.JWT_SECRET_KEY.encode(), msg, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(sig).decode().rstrip("=")


def make_token(key: str, op: str, seconds: int = 3600) -> str:
    exp = int(time.time()) + int(seconds)
    raw = json.dumps({"k": key, "o": op, "e": exp, "s": _sign(key, op, exp)})
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def verify_token(token: str, op: str) -> str:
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


def presign_put(key: str, content_type: str, seconds: int = 3600) -> str:
    return f"{config.PUBLIC_API_BASE_URL.rstrip('/')}/blob/put/{make_token(key, 'put', seconds)}"


def presign_get(key: str, seconds: int = 3600) -> str:
    return f"{config.PUBLIC_API_BASE_URL.rstrip('/')}/blob/get/{make_token(key, 'get', seconds)}"
