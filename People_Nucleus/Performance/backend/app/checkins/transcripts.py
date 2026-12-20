"""Check-in transcripts: stored encrypted, read only by the two people in the
meeting, every read by anyone but the employee logged, deleted with a log
entry (plain BRD sections 6, 12, 13; SEC-08 *; T-15, owner, 9 Oct 2026).

Each transcript has its own 256-bit key. The text is encrypted with it
(AES-GCM, the check-in's id as associated data, so a row copied onto another
check-in does not open); the key is encrypted with the master key from the
environment (`PERF_TRANSCRIPT_MASTER_KEY`). Deleting the row deletes the key.
A database backup alone cannot be read, since the master key is not in it.

Who writes: the Microsoft 365 connector (plan R2-1C) with `store`. Who
deletes: plan R2-2B, on confirmation or after `transcript_keep_days` (P-05).
The text never goes into the audit log.
"""

import base64
import binascii
import os
from datetime import UTC, datetime

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy.orm import Session

from app.checkins.models import CheckIn, Transcript
from app.config import get_settings
from app.platform import audit
from app.platform.access import Action, Actor, DataClass, Resource
from app.platform.access_policy import COMMIT_READS, KIND_TRANSCRIPT, AccessMapPolicy
from app.platform.problems import ProblemError

DELETE_REASONS = ("confirmed", "expired")
_NONCE_BYTES = 12


class TranscriptKeyError(RuntimeError):
    """No usable master key, or one that does not open this transcript."""


def _master() -> tuple[AESGCM, str]:
    settings = get_settings()
    secret = settings.transcript_master_key
    if secret is None:
        raise TranscriptKeyError("PERF_TRANSCRIPT_MASTER_KEY is not set")
    try:
        key = base64.b64decode(secret.get_secret_value(), validate=True)
    except binascii.Error:
        raise TranscriptKeyError("PERF_TRANSCRIPT_MASTER_KEY is not base64") from None
    if len(key) != 32:
        raise TranscriptKeyError("PERF_TRANSCRIPT_MASTER_KEY must be 32 bytes")
    return AESGCM(key), settings.transcript_key_id


def _key_aad(check_in_id: str) -> bytes:
    return f"transcript-key:{check_in_id}".encode()


def resource(check_in: CheckIn) -> Resource:
    return Resource(
        DataClass.TRANSCRIPTS,
        subject_person_ref=check_in.employee_person_ref,
        unit_ref=None,
        kind=KIND_TRANSCRIPT,
        author_person_ref=check_in.manager_person_ref,
    )


def store(
    session: Session, check_in: CheckIn, text: str, *, source: str, language: str | None = None
) -> Transcript:
    """Encrypt and keep a consented transcript (one per check-in). Written by
    the system; the caller has already checked both consents (section 6)."""
    master, key_id = _master()
    data_key = AESGCM.generate_key(bit_length=256)
    nonce, key_nonce = os.urandom(_NONCE_BYTES), os.urandom(_NONCE_BYTES)
    check_in_id = str(check_in.id)
    row = Transcript(
        check_in_id=check_in.id,
        ciphertext=AESGCM(data_key).encrypt(nonce, text.encode(), check_in_id.encode()),
        nonce=nonce,
        wrapped_key=master.encrypt(key_nonce, data_key, _key_aad(check_in_id)),
        key_nonce=key_nonce,
        key_id=key_id,
        language=language,
        source=source,
    )
    session.add(row)
    session.flush()
    audit.record(
        session,
        who=audit.SYSTEM,
        action="create",
        subject_type="transcript",
        subject_id=check_in_id,
        detail={"source": source, "key_id": key_id},
    )
    return row


def read(session: Session, policy: AccessMapPolicy, actor: Actor, check_in: CheckIn) -> str:
    """The transcript's text for one of the two people in the meeting; 404 for
    anyone else and once it is deleted. A read by anyone other than the
    employee is logged: who, whose, when (section 12), and committed with
    the request like a read under break-glass (app/db.py)."""
    if not policy.check(actor, Action.READ, resource(check_in)).allowed:
        raise ProblemError(404, "not_found")
    row = session.get(Transcript, check_in.id)
    if row is None:
        raise ProblemError(404, "not_found")
    master, _ = _master()
    check_in_id = str(check_in.id)
    try:
        data_key = master.decrypt(row.key_nonce, row.wrapped_key, _key_aad(check_in_id))
        text = AESGCM(data_key).decrypt(row.nonce, row.ciphertext, check_in_id.encode())
    except InvalidTag:
        # Changed, moved to another check-in, or wrapped by another master key.
        raise TranscriptKeyError(f"transcript {check_in_id} cannot be opened") from None
    if actor.person_ref != check_in.employee_person_ref:
        audit.record(
            session,
            who=audit.person(actor.person_ref),
            action="read",
            subject_type="transcript",
            subject_id=check_in_id,
            detail={"person": check_in.employee_person_ref, "path": policy.request_path},
        )
        session.info[COMMIT_READS] = True
    return text.decode()


def delete(session: Session, check_in: CheckIn, *, reason: str) -> bool:
    """Delete the transcript and its key, and log the deletion (SEC-08 *).
    `reason`: "confirmed" (the summary was confirmed) or "expired" (after
    transcript_keep_days). False if there was none."""
    if reason not in DELETE_REASONS:
        raise ValueError(f"reason must be one of {DELETE_REASONS}")
    row = session.get(Transcript, check_in.id)
    if row is None:
        return False
    received_at = row.received_at
    session.delete(row)
    session.flush()
    audit.record(
        session,
        who=audit.SYSTEM,
        action="change",
        subject_type="transcript",
        subject_id=str(check_in.id),
        reason=reason,
        detail={
            "deleted": True,
            "received_at": received_at,
            "deleted_at": datetime.now(UTC),
        },
    )
    return True
