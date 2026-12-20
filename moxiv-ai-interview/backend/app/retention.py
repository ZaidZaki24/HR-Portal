"""
Data retention: an interview's stored files are deleted RETENTION_DAYS after
its last activity (completion, or the last thing a candidate who never
finished did). That covers the recording, the CV file, the room-scan photos
and the interviewer's audio — the bulk of the personal data. The scores and
the written report stay, so a hiring decision remains explained; Nucleus can
delete an interview outright through the admin API.

Off while RETENTION_DAYS is 0 (the default): how long to keep candidate data
is a policy decision for HR and ISG, not a code default. Runs at startup and
then once a day.
"""
import logging
import threading
from datetime import datetime, timedelta, timezone

from app import config, db, storage
from app.utils import now_iso

log = logging.getLogger("interview.retention")

# Still being scored: its files are needed until the report exists.
_BUSY = ("EVALUATING",)


def _last_touched(intv: dict) -> datetime | None:
    for key in ("evaluated_at", "completed_at", "last_activity_at", "created_at"):
        value = intv.get(key)
        if value:
            try:
                ts = datetime.fromisoformat(value)
                return ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)
            except ValueError:
                continue
    return None


def purge(now: datetime | None = None) -> int:
    """Delete the files of every interview past the retention period. Returns how many."""
    if config.RETENTION_DAYS <= 0:
        return 0
    cutoff = (now or datetime.now(timezone.utc)) - timedelta(days=config.RETENTION_DAYS)
    purged = 0
    for intv in db.list_all("interviews"):
        if intv.get("media_purged_at") or intv.get("status") in _BUSY:
            continue
        touched = _last_touched(intv)
        if not touched or touched > cutoff:
            continue
        iid = intv["interview_id"]
        storage.delete_tree(f"interviews/{iid}")
        db.mutate("interviews", iid, lambda d: d and {
            **d, "media_purged_at": now_iso(), "recording_keys": [], "cv_key": None})
        purged += 1
    if purged:
        log.info("retention: deleted the stored files of %d interview(s) older than %d days",
                 purged, config.RETENTION_DAYS)
    return purged


def start() -> None:
    """Purge now, then daily, on a background thread."""
    if config.RETENTION_DAYS <= 0:
        log.info("retention: off (RETENTION_DAYS=0) — interview files are kept")
        return

    def loop():
        while True:
            try:
                purge()
            except Exception as exc:  # noqa: BLE001 — a failed run must not stop the next
                log.error("retention run failed: %s", exc)
            threading.Event().wait(24 * 3600)

    threading.Thread(target=loop, name="retention", daemon=True).start()
