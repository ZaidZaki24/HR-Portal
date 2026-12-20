"""
Alumni App HR services — members request HR documents (tax certificate, salary
slip, employment / experience letters) and track them through a status timeline;
an app admin works the queue, moves each request along and attaches the issued
document when it is ready.

Stored internally in snake_case (T_ALUMNI_HR_REQUESTS); the app-facing reads map
to the mobile app's ServiceRequest wire shape (camelCase) so the Flutter client
(lib/models/service_request.dart) parses the rows directly. The status timeline
uses the shared StatusEntry wire ({status, at, actor, note?}).

All member functions are called server-to-server from the Alumni App backend with
the signed-in member's email (viewer) already resolved; admin functions additionally
assert the viewer is an Alumni App admin.
"""
import logging
from datetime import datetime, timedelta, timezone

from app.core import config
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.db import facade as db
from app.infra.storage import media
from app.modules.activity import service as activity
from app.modules.alumni import service as alumni

log = logging.getLogger("moxiv.alumni.hr_services")

# HrDocumentType wire value -> proposed SLA in working days
# (lib/models/enums.dart HrDocumentType).
DOC_TYPES = {
    "tax_certificate": 3,
    "salary_slip": 2,
    "employment_letter": 5,
    "experience_letter": 5,
}

# ServiceRequestStatus wire values (lib/models/enums.dart ServiceRequestStatus).
STATUSES = {
    "submitted", "in_review", "needs_info", "approved",
    "ready", "rejected", "cancelled",
}
# Statuses that count as "open" (ServiceRequestStatus.isOpen in the Dart model).
OPEN_STATUSES = {"submitted", "in_review", "needs_info", "approved"}
# Statuses a member may cancel from (ServiceRequest.canCancel).
CANCELLABLE = {"submitted", "needs_info"}

# How long a freshly-minted document download link stays valid.
DOWNLOAD_LINK_SECONDS = 900  # 15 minutes


class Conflict(Exception):
    """A duplicate open request of the same type (router -> 409)."""


def _s(v, n: int = 2000) -> str:
    return str(v or "").strip()[:n]


def _norm(email: str | None) -> str:
    return (email or "").strip().lower()


def _parse_iso(value: str) -> datetime:
    try:
        dt = datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        dt = datetime.now(timezone.utc)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _add_business_days(start: datetime, days: int) -> datetime:
    """start + `days` business days (weekends skipped). Public holidays are not
    modelled — the SLA is a proposed target pending HR sign-off."""
    d = start
    added = 0
    while added < max(0, int(days)):
        d = d + timedelta(days=1)
        if d.weekday() < 5:  # Mon–Fri
            added += 1
    return d


def _reference_number(tenant_id: str, created_at: str) -> str:
    """Human reference quoted to HR, e.g. "HR-2026-04182". The 5-digit sequence
    is derived from how many requests the tenant already holds; collisions are
    harmless (the request_id is the real key) but unlikely at this volume."""
    year = (created_at or now_iso())[:4]
    try:
        seq = len(db.tenant_query(config.T_ALUMNI_HR_REQUESTS, tenant_id)) + 1
    except Exception:  # noqa: BLE001
        seq = 1
    return f"HR-{year}-{seq:05d}"


def _clean_document(ref) -> dict | None:
    """A stored FileRef, trimmed to the wire fields the app reads."""
    if not isinstance(ref, dict):
        return None
    out = {
        "id": _s(ref.get("id"), 200),
        "fileName": _s(ref.get("fileName") or ref.get("file_name"), 300),
        "url": _s(ref.get("url"), 2000),
        "mimeType": _s(ref.get("mimeType") or ref.get("mime_type"), 200)
        or "application/octet-stream",
        "sizeBytes": int(ref.get("sizeBytes") or ref.get("size_bytes") or 0),
    }
    # The durable storage handle (presign on read) is kept on the stored row but
    # never sent to the app in the ServiceRequest wire shape.
    key = _s(ref.get("key"), 500)
    if key:
        out["key"] = key
    return out


def to_wire(r: dict) -> dict:
    """Map a stored request to the mobile app's ServiceRequest JSON shape."""
    doc = r.get("document")
    doc_wire = None
    if isinstance(doc, dict):
        doc_wire = {k: doc.get(k) for k in
                    ("id", "fileName", "url", "mimeType", "sizeBytes")}
    return {
        "id": r.get("request_id"),
        "referenceNumber": r.get("reference_number"),
        "type": r.get("type") or "employment_letter",
        "status": r.get("status") or "submitted",
        "createdAt": r.get("created_at"),
        "slaDueAt": r.get("sla_due_at"),
        "history": [
            {
                "status": h.get("status"),
                "at": h.get("at"),
                "actor": h.get("actor") or "JazzWorld",
                "note": h.get("note") or None,
            }
            for h in (r.get("history") or [])
        ],
        "taxYear": r.get("tax_year") or None,
        "month": r.get("month") or None,
        "purpose": r.get("purpose") or None,
        "addressedTo": r.get("addressed_to") or None,
        "document": doc_wire,
        "assignedTo": r.get("assigned_to") or None,
    }


# ── Storage helpers ──────────────────────────────────────────────────────────
def _get_raw(tenant_id: str, request_id: str) -> dict | None:
    row = db.get(config.T_ALUMNI_HR_REQUESTS,
                 {"tenant_id": tenant_id, "request_id": request_id})
    return from_dynamo(row) if row else None


def _owned(r: dict | None, viewer: str) -> bool:
    return bool(r) and _norm(r.get("requester_email")) == _norm(viewer)


# ── Member functions (viewer = member email) ─────────────────────────────────
def list_requests(tenant_id: str, viewer: str) -> list[dict]:
    """The viewer's own requests, newest first."""
    v = _norm(viewer)
    if not v:
        return []
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_HR_REQUESTS, tenant_id)]
    rows = [r for r in rows if _norm(r.get("requester_email")) == v]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return [to_wire(r) for r in rows]


def get_request(tenant_id: str, viewer: str, request_id: str) -> dict | None:
    """One request — owner only."""
    r = _get_raw(tenant_id, request_id)
    if not r or not _owned(r, viewer):
        return None
    return to_wire(r)


def submit(tenant_id: str, viewer: str, viewer_name: str, draft: dict) -> dict:
    """Create a new request from a ServiceRequestDraft. Rejects a duplicate OPEN
    request of the same type (-> Conflict -> 409)."""
    v = _norm(viewer)
    if not v:
        raise ValueError("Who's submitting the request?")
    draft = draft or {}
    dtype = _s(draft.get("type"), 40).lower()
    if dtype not in DOC_TYPES:
        raise ValueError("Choose a valid document type.")

    # One open request per document type.
    for raw in db.tenant_query(config.T_ALUMNI_HR_REQUESTS, tenant_id):
        existing = from_dynamo(raw)
        if (_norm(existing.get("requester_email")) == v
                and (existing.get("type") or "") == dtype
                and (existing.get("status") or "") in OPEN_STATUSES):
            raise Conflict("You already have an open request for this document.")

    created = now_iso()
    sla_due = _add_business_days(_parse_iso(created), DOC_TYPES[dtype])
    rid = new_id("hrr")
    item = {
        "tenant_id": tenant_id, "request_id": rid,
        "reference_number": _reference_number(tenant_id, created),
        "requester_email": v,
        "requester_name": _s(viewer_name, 200) or (v.split("@")[0] if v else "Member"),
        "type": dtype,
        "status": "submitted",
        "created_at": created,
        "updated_at": created,
        "sla_due_at": sla_due.replace(microsecond=0).isoformat(),
        "history": [{"status": "submitted", "at": created, "actor": "You", "note": None}],
        "tax_year": _s(draft.get("taxYear") or draft.get("tax_year"), 20) or None,
        "month": _s(draft.get("month"), 40) or None,
        "purpose": _s(draft.get("purpose"), 500) or None,
        "addressed_to": _s(draft.get("addressedTo") or draft.get("addressed_to"), 300) or None,
        "document": None,
        "assigned_to": None,
    }
    db.put(config.T_ALUMNI_HR_REQUESTS, to_dynamo(item))
    log.info("alumni HR request %s (%s) submitted by %s", rid, dtype, v)
    return to_wire(from_dynamo(item))


def cancel(tenant_id: str, viewer: str, request_id: str) -> dict:
    """Member cancels their own request — only while it is cancellable."""
    r = _get_raw(tenant_id, request_id)
    if not r or not _owned(r, viewer):
        raise ValueError("That request no longer exists.")
    if (r.get("status") or "") not in CANCELLABLE:
        raise ValueError("This request can no longer be cancelled.")
    now = now_iso()
    r["status"] = "cancelled"
    r["updated_at"] = now
    history = list(r.get("history") or [])
    history.append({"status": "cancelled", "at": now, "actor": "You", "note": None})
    r["history"] = history
    db.put(config.T_ALUMNI_HR_REQUESTS, to_dynamo(r))
    return to_wire(from_dynamo(r))


def document_link(tenant_id: str, viewer: str, request_id: str) -> dict:
    """A fresh, short-lived presigned download link for the issued document.
    Owner only, and only once the request is ready with a document attached.
    Returns {url, expiresAt} (SecureDownload wire)."""
    r = _get_raw(tenant_id, request_id)
    if not r or not _owned(r, viewer):
        raise ValueError("That request no longer exists.")
    if (r.get("status") or "") != "ready" or not isinstance(r.get("document"), dict):
        raise ValueError("The document isn't ready to download yet.")
    doc = r["document"]
    key = _s(doc.get("key"), 500)
    if key:
        url = media.presign_get(key, seconds=DOWNLOAD_LINK_SECONDS)
    else:
        # Older refs without a durable key fall back to the stored URL.
        url = _s(doc.get("url"), 2000)
    expires = (datetime.now(timezone.utc) + timedelta(seconds=DOWNLOAD_LINK_SECONDS))
    return {"url": url, "expiresAt": expires.replace(microsecond=0).isoformat()}


# ── Admin functions (viewer must be an Alumni App admin) ──────────────────────
def _assert_admin(viewer: str, tenant_id: str) -> str:
    v = _norm(viewer)
    if not alumni.is_app_admin(v, tenant_id):
        raise ValueError("Alumni App admin access required.")
    return v


def queue(tenant_id: str, viewer: str) -> list[dict]:
    """Every request in the tenant, for the admin HR queue. Open requests first
    (by SLA due date), then the rest newest first."""
    _assert_admin(viewer, tenant_id)
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_HR_REQUESTS, tenant_id)]

    def _sort_key(r: dict):
        is_open = (r.get("status") or "") in OPEN_STATUSES
        # Open: ascending SLA (most urgent first). Closed: newest first.
        return (
            0 if is_open else 1,
            (r.get("sla_due_at") or "") if is_open else "",
            "" if is_open else _invert(r.get("created_at") or ""),
        )

    rows.sort(key=_sort_key)
    return [to_wire(r) for r in rows]


def _invert(s: str) -> str:
    """Sort helper: makes a descending sort of ISO strings expressible as an
    ascending one, so closed rows come back newest-first."""
    return "".join(chr(0x10FFFF - ord(c)) if ord(c) < 0x10FFFF else c for c in s)


def update_status(tenant_id: str, viewer: str, request_id: str, status: str,
                  note: str | None = None, document_ref: dict | None = None,
                  actor_name: str = "") -> dict:
    """Admin moves a request along the timeline. Appends a history entry, records
    the admin as assignee, attaches the issued document when moving to 'ready',
    writes an activity-log line, and notifies the requester."""
    v = _assert_admin(viewer, tenant_id)
    r = _get_raw(tenant_id, request_id)
    if not r:
        raise ValueError("That request no longer exists.")
    status = _s(status, 40).lower()
    if status not in STATUSES:
        raise ValueError("That isn't a valid status.")

    now = now_iso()
    prev = r.get("status") or ""
    actor = _s(actor_name, 200) or "HR Services"

    if status == "ready":
        doc = _clean_document(document_ref) or _clean_document(r.get("document"))
        if not doc:
            raise ValueError("Attach the issued document before marking it ready.")
        r["document"] = doc
    elif document_ref is not None:
        # Allow attaching/replacing a document on any status change too.
        doc = _clean_document(document_ref)
        if doc:
            r["document"] = doc

    r["status"] = status
    r["assigned_to"] = v
    r["updated_at"] = now
    history = list(r.get("history") or [])
    history.append({"status": status, "at": now, "actor": actor,
                    "note": _s(note, 2000) or None})
    r["history"] = history
    db.put(config.T_ALUMNI_HR_REQUESTS, to_dynamo(r))
    log.info("alumni HR request %s moved %s -> %s by %s", request_id, prev, status, v)

    # Activity log (shows on the admin Logs page via the alumni_hr area).
    activity.record_for(
        {"email": v, "name": actor, "role": "automation"}, tenant_id,
        "alumni_hr_status",
        f"HR request {r.get('reference_number') or request_id} → {status}",
        meta={"area": "alumni_hr", "label": "Updated HR request status",
              "request_id": request_id, "status": status})

    # Notify the requester of the status change (defensive — never break here).
    if prev != status:
        try:
            from app.modules.alumni import notifications as notifications_mod
            notifications_mod.notify(
                tenant_id, r.get("requester_email"),
                ntype="hr_request",
                title="HR request update",
                body=f"{r.get('reference_number') or 'Your request'} is now "
                     f"{status.replace('_', ' ')}.",
                route=f"/hr/requests/{request_id}",
                actor_name=actor,
                is_important=status in ("ready", "rejected"))
        except Exception as exc:  # noqa: BLE001
            log.warning("HR status notify failed for %s: %s", request_id, exc)

    return to_wire(from_dynamo(r))
