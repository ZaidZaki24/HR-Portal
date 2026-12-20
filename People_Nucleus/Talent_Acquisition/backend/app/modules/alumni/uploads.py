"""
Alumni App file sharing — validate and store an uploaded file, return a
shareable reference the app can attach to a DM or render in a post.

Reuses the storage router's content validation (_reject_bad_content: magic-byte
match + deep malware/script scan) and the shared object storage (media.put_bytes
/ media.presign_get), so nothing new is introduced.

NOTE ON EXPIRY: the returned `url` is a presigned GET valid for 7 days
(604800s). That is the ceiling for an S3 presigned URL (and our local /blob
tokens follow the same contract), so a link stored on a months-old message WILL
eventually stop resolving. A durable fix is to store the object `key` on the
attachment/post and presign on read; that is a follow-up (see report).
"""
import logging
import re
import uuid

from app.infra.storage import media

log = logging.getLogger("moxiv.alumni.uploads")

PRESIGN_SECONDS = 604800  # 7 days — the S3 presigned-GET ceiling.

# Extensions the shared storage validator knows how to type + screen. Anything
# else is stored as octet-stream (no magic-byte rule) but still deep-scanned.
_ALLOWED_EXT = {
    "pdf", "doc", "docx", "jpg", "jpeg", "png", "webp",
    "webm", "mp4", "wav", "mp3", "ogg", "m4a", "txt", "vtt",
}


def _safe_filename(filename: str) -> str:
    name = (filename or "").strip().replace("\\", "/").rsplit("/", 1)[-1]
    name = re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("._") or "file"
    return name[:120]


def _reject_bad_content(key: str, body: bytes) -> None:
    # Imported lazily so this module stays cheap to import and avoids any
    # import-order coupling with the storage router.
    from app.modules.storage.router import _reject_bad_content as _reject
    _reject(key, body)


def store_upload(tenant_id: str, file_bytes: bytes, filename: str,
                 content_type: str | None = None) -> dict:
    """Validate the bytes, store them, and return an attachment reference:
    {id, fileName, url, mimeType, sizeBytes}."""
    if not file_bytes:
        raise ValueError("The upload was empty.")
    safe = _safe_filename(filename)
    ext = safe.rsplit(".", 1)[-1].lower() if "." in safe else ""
    if ext and ext not in _ALLOWED_EXT:
        raise ValueError("That file type isn't allowed.")
    fid = uuid.uuid4().hex
    key = f"alumni/{tenant_id}/{fid}/{safe}"

    # The stored type comes from the key's extension (what the server assigned),
    # not the uploader's header — same rule as /blob. Validate against it.
    _reject_bad_content(key, file_bytes)

    from app.modules.storage.router import _type_for
    stored_type = _type_for(key)
    media.put_bytes(key, file_bytes, stored_type)
    url = media.presign_get(key, seconds=PRESIGN_SECONDS)
    log.info("alumni upload stored %s (%d bytes)", key, len(file_bytes))
    return {
        "id": fid,
        "fileName": safe,
        "url": url,
        "mimeType": stored_type,
        "sizeBytes": len(file_bytes),
        # The durable handle (presign on read for a non-expiring reference).
        "key": key,
    }


def store_image(tenant_id: str, file_bytes: bytes, filename: str,
                content_type: str | None = None) -> dict:
    """The post-image path: same validation + storage, but the app's
    ApiCommunityRepository.create only reads `url` from the response."""
    ref = store_upload(tenant_id, file_bytes, filename, content_type)
    return {"url": ref["url"]}
