"""
File storage: CVs, interview recordings and synthesised question audio, kept
under DATA_DIR/files.

Browsers cannot attach an Authorization header to <video src> or <audio src>,
so files are served through signed links instead: `/api/media/<token>`, where
the token names one file and an expiry and is signed with the app secret. The
link is the permission, exactly like an S3 presigned URL.
"""
import base64
import hashlib
import hmac
import json
import mimetypes
import os
import shutil
import time

from app import config

mimetypes.add_type("video/webm", ".webm")
mimetypes.add_type("audio/mpeg", ".mp3")


def path_for(key: str) -> str:
    """Absolute path for a storage key, refusing anything outside FILES_DIR."""
    safe = os.path.normpath(key).lstrip("/\\")
    if safe.startswith("..") or os.path.isabs(safe):
        raise ValueError("invalid storage key")
    full = os.path.join(config.FILES_DIR, safe)
    if not os.path.abspath(full).startswith(os.path.abspath(config.FILES_DIR) + os.sep):
        raise ValueError("invalid storage key")
    return full


def put_bytes(key: str, data: bytes) -> str:
    p = path_for(key)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = p + ".part"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, p)
    return key


def get_bytes(key: str) -> bytes:
    with open(path_for(key), "rb") as f:
        return f.read()


def exists(key: str) -> bool:
    return os.path.isfile(path_for(key))


def list_dir(prefix: str) -> list[str]:
    """Keys of the files directly inside a folder, sorted."""
    d = path_for(prefix)
    if not os.path.isdir(d):
        return []
    return sorted(f"{prefix.rstrip('/')}/{n}" for n in os.listdir(d)
                  if os.path.isfile(os.path.join(d, n)) and not n.endswith(".part"))


def tree_size(prefix: str) -> int:
    """Total bytes stored under a folder, so one interview can be capped."""
    total = 0
    for root, _dirs, files in os.walk(path_for(prefix)):
        for n in files:
            try:
                total += os.path.getsize(os.path.join(root, n))
            except OSError:
                pass        # removed while we were counting
    return total


def subdirs(prefix: str) -> list[str]:
    d = path_for(prefix)
    return sorted(n for n in os.listdir(d) if os.path.isdir(os.path.join(d, n))) if os.path.isdir(d) else []


def delete_tree(prefix: str) -> None:
    d = path_for(prefix)
    if os.path.isdir(d):
        shutil.rmtree(d, ignore_errors=True)


def content_type(key: str) -> str:
    return mimetypes.guess_type(key)[0] or "application/octet-stream"


# ── Signed links ───────────────────────────────────────────────────────────
def _sig(key: str, exp: int) -> str:
    mac = hmac.new(config.SECRET_KEY.encode(), f"media|{key}|{exp}".encode(), hashlib.sha256)
    return base64.urlsafe_b64encode(mac.digest()).decode().rstrip("=")


def signed_url(key: str, seconds: int = 7200) -> str:
    """A path (relative to the API origin) that serves one file until it expires."""
    exp = int(time.time()) + int(seconds)
    raw = json.dumps({"k": key, "e": exp, "s": _sig(key, exp)}, separators=(",", ":"))
    token = base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")
    return f"/api/media/{token}"


def verify(token: str) -> str:
    """The key a token grants, or ValueError."""
    try:
        claims = json.loads(base64.urlsafe_b64decode(token + "=" * (-len(token) % 4)))
        key, exp, sig = claims["k"], int(claims["e"]), claims["s"]
        if not (isinstance(key, str) and isinstance(sig, str)):
            raise TypeError("key and signature must be strings")
    except Exception as exc:  # noqa: BLE001
        raise ValueError("malformed media link") from exc
    if time.time() > exp or not hmac.compare_digest(sig, _sig(key, exp)):
        raise ValueError("expired or forged media link")
    return key
