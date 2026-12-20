"""
Alumni App direct messaging (greenfield) — member↔member and member↔admin.

The mobile app's api_endpoints.dart declared /messages/conversations* but no
repository ever implemented them; this module makes them real. There is no
Flutter model to match, so the wire shapes below are the contract:

  Conversation: {id, participants:[AuthorRef+role], isAdminThread,
                 lastMessage:{id,body,senderId,createdAt,hasAttachments}|null,
                 unreadCount(int, per viewer), updatedAt, createdAt}
  Message:      {id, conversationId, sender:AuthorRef, body,
                 attachments:[{id,fileName,url,mimeType,sizeBytes}],
                 createdAt, readBy:[emails]}

Conversations: T_ALUMNI_CONVERSATIONS (tenant_id, conversation_id).
Messages:      T_ALUMNI_MESSAGES (tenant_id, message_id).
unreadCount is computed per viewer from the messages (a message counts as
unread if the viewer is neither its sender nor in its readBy).
"""
import logging

from app.core import config
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.db import facade as db

log = logging.getLogger("moxiv.alumni.messaging")


class Forbidden(Exception):
    """Viewer is not a participant of the conversation (router -> 403)."""


def _s(v, n: int = 8000) -> str:
    return str(v or "").strip()[:n]


def _norm(email: str | None) -> str:
    return (email or "").strip().lower()


def _participant(email: str, name: str = "", role: str = "member",
                 extra: dict | None = None) -> dict:
    extra = extra or {}
    e = _norm(email)
    return {
        "id": e,
        "fullName": _s(name or extra.get("fullName"), 200) or (e.split("@")[0] if e else "Member"),
        "avatarUrl": _s(extra.get("avatarUrl"), 500) or None,
        "headline": _s(extra.get("headline"), 200) or None,
        "isVerified": bool(extra.get("isVerified")),
        "role": role if role in ("member", "admin") else "member",
    }


# ── Messages index (one query, grouped by conversation) ─────────────────────
def _messages_index(tenant_id: str) -> dict:
    out: dict = {}
    for raw in db.tenant_query(config.T_ALUMNI_MESSAGES, tenant_id):
        m = from_dynamo(raw)
        cid = m.get("conversation_id")
        if cid:
            out.setdefault(cid, []).append(m)
    for cid in out:
        out[cid].sort(key=lambda m: m.get("created_at") or "")
    return out


def _unread_for(messages: list[dict], viewer: str) -> int:
    v = _norm(viewer)
    if not v:
        return 0
    n = 0
    for m in messages:
        if _norm(m.get("sender_id")) == v:
            continue
        if v in {_norm(x) for x in (m.get("read_by") or [])}:
            continue
        n += 1
    return n


# ── Wire shapes ──────────────────────────────────────────────────────────────
def _conversation_to_wire(c: dict, viewer: str, messages: list[dict] | None = None) -> dict:
    last = c.get("last_message") or None
    if last:
        last = {
            "id": last.get("id"),
            "body": last.get("body") or "",
            "senderId": last.get("senderId") or last.get("sender_id"),
            "createdAt": last.get("createdAt") or last.get("created_at"),
            "hasAttachments": bool(last.get("hasAttachments")),
        }
    return {
        "id": c.get("conversation_id"),
        "participants": c.get("participants") or [],
        "isAdminThread": bool(c.get("is_admin_thread")),
        "lastMessage": last,
        "unreadCount": _unread_for(messages or [], viewer),
        "updatedAt": c.get("updated_at"),
        "createdAt": c.get("created_at"),
    }


def _message_to_wire(m: dict) -> dict:
    return {
        "id": m.get("message_id"),
        "conversationId": m.get("conversation_id"),
        "sender": {
            "id": m.get("sender_id"),
            "fullName": m.get("sender_name") or (m.get("sender_id") or "").split("@")[0],
            "avatarUrl": m.get("sender_avatar") or None,
            "headline": m.get("sender_headline") or None,
            "isVerified": bool(m.get("sender_verified")),
        },
        "body": m.get("body") or "",
        "attachments": _clean_attachments(m.get("attachments") or []),
        "createdAt": m.get("created_at"),
        "readBy": [_norm(x) for x in (m.get("read_by") or [])],
    }


def _clean_attachments(atts) -> list[dict]:
    out = []
    for a in atts or []:
        if not isinstance(a, dict):
            continue
        out.append({
            "id": a.get("id") or "",
            "fileName": a.get("fileName") or a.get("file_name") or "",
            "url": a.get("url") or "",
            "mimeType": a.get("mimeType") or a.get("mime_type") or "application/octet-stream",
            "sizeBytes": int(a.get("sizeBytes") or a.get("size_bytes") or 0),
        })
    return out


# ── Access ───────────────────────────────────────────────────────────────────
def _get_raw(tenant_id: str, conversation_id: str) -> dict | None:
    row = db.get(config.T_ALUMNI_CONVERSATIONS, {"tenant_id": tenant_id, "conversation_id": conversation_id})
    return from_dynamo(row) if row else None


def _is_participant(c: dict, viewer: str) -> bool:
    v = _norm(viewer)
    return bool(v) and v in {_norm(e) for e in (c.get("participant_emails") or [])}


def _assert_access(c: dict, viewer: str, is_admin: bool = False) -> None:
    if _is_participant(c, viewer):
        return
    if is_admin and c.get("is_admin_thread"):
        return
    raise Forbidden("You're not a participant in this conversation.")


# ── App API ──────────────────────────────────────────────────────────────────
def list_conversations(tenant_id: str, viewer: str) -> list[dict]:
    """Conversations the viewer participates in, newest first."""
    v = _norm(viewer)
    if not v:
        return []
    idx = _messages_index(tenant_id)
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_CONVERSATIONS, tenant_id)]
    rows = [c for c in rows if _is_participant(c, v)]
    rows.sort(key=lambda c: c.get("updated_at") or c.get("created_at") or "", reverse=True)
    return [_conversation_to_wire(c, v, idx.get(c.get("conversation_id"), [])) for c in rows]


def open_conversation(tenant_id: str, viewer: str, recipient_id: str | None = None,
                      to_admin: bool = False, viewer_name: str = "",
                      recipient_name: str = "", extra: dict | None = None) -> dict:
    """Find-or-create. to_admin -> the member's admin thread (any app-admin can
    read/reply). Otherwise a 1:1 member↔member thread, deduped by the pair."""
    v = _norm(viewer)
    if not v:
        raise ValueError("Who's opening the conversation?")
    extra = extra or {}
    if to_admin:
        dedup = f"admin:{v}"
    else:
        r = _norm(recipient_id)
        if not r:
            raise ValueError("Who do you want to message?")
        if r == v:
            raise ValueError("You can't message yourself.")
        dedup = "dm:" + "#".join(sorted([v, r]))

    for raw in db.tenant_query(config.T_ALUMNI_CONVERSATIONS, tenant_id):
        c = from_dynamo(raw)
        if c.get("dedup_key") == dedup:
            idx = _messages_index(tenant_id).get(c.get("conversation_id"), [])
            return _conversation_to_wire(c, v, idx)

    cid = new_id("conv")
    participants = [_participant(v, viewer_name, "member", extra)]
    emails = [v]
    if to_admin:
        is_admin_thread = True
    else:
        r = _norm(recipient_id)
        participants.append(_participant(r, recipient_name, "member",
                                         extra.get("recipient") if isinstance(extra.get("recipient"), dict) else None))
        emails.append(r)
        is_admin_thread = False
    item = {
        "tenant_id": tenant_id, "conversation_id": cid,
        "dedup_key": dedup,
        "participants": participants,
        "participant_emails": emails,
        "is_admin_thread": is_admin_thread,
        "last_message": None,
        "updated_at": now_iso(), "created_at": now_iso(),
    }
    db.put(config.T_ALUMNI_CONVERSATIONS, to_dynamo(item))
    log.info("alumni conversation %s opened (%s)", cid, "admin" if is_admin_thread else "dm")
    return _conversation_to_wire(from_dynamo(item), v, [])


def list_messages(tenant_id: str, viewer: str, conversation_id: str,
                  page: int = 1, page_size: int = 50, is_admin: bool = False) -> dict:
    """Paginated {items, page, pageSize, total, hasMore}, oldest first.
    Raises Forbidden if the viewer may not read this conversation."""
    c = _get_raw(tenant_id, conversation_id)
    if not c:
        raise ValueError("That conversation no longer exists.")
    _assert_access(c, viewer, is_admin)
    msgs = _messages_index(tenant_id).get(conversation_id, [])
    page = max(1, int(page or 1))
    page_size = max(1, min(int(page_size or 50), 100))
    total = len(msgs)
    start = (page - 1) * page_size
    window = msgs[start:start + page_size]
    return {
        "items": [_message_to_wire(m) for m in window],
        "page": page, "pageSize": page_size, "total": total,
        "hasMore": start + page_size < total,
    }


def send_message(tenant_id: str, sender: str, conversation_id: str, body: str,
                 attachments: list | None = None, sender_name: str = "",
                 is_admin: bool = False, extra: dict | None = None) -> dict:
    c = _get_raw(tenant_id, conversation_id)
    if not c:
        raise ValueError("That conversation no longer exists.")
    _assert_access(c, sender, is_admin)
    body = _s(body, 8000)
    atts = _clean_attachments(attachments or [])
    if not body and not atts:
        raise ValueError("Write a message first.")
    s = _norm(sender)
    extra = extra or {}
    mid = new_id("msg")
    item = {
        "tenant_id": tenant_id, "message_id": mid, "conversation_id": conversation_id,
        "sender_id": s,
        "sender_name": _s(sender_name or extra.get("fullName"), 200) or (s.split("@")[0] if s else ""),
        "sender_avatar": _s(extra.get("avatarUrl"), 500) or None,
        "sender_headline": _s(extra.get("headline"), 200) or None,
        "sender_verified": bool(extra.get("isVerified")),
        "body": body, "attachments": atts,
        "read_by": [s], "created_at": now_iso(),
    }
    db.put(config.T_ALUMNI_MESSAGES, to_dynamo(item))

    # An admin replying is a participant of the admin thread for display.
    if is_admin and not _is_participant(c, s):
        parts = c.get("participants") or []
        parts.append(_participant(s, sender_name, "admin", extra))
        c["participants"] = parts
        c["participant_emails"] = list((c.get("participant_emails") or [])) + [s]
    c["last_message"] = {
        "id": mid, "body": body, "senderId": s,
        "createdAt": item["created_at"], "hasAttachments": bool(atts),
    }
    c["updated_at"] = now_iso()
    db.put(config.T_ALUMNI_CONVERSATIONS, to_dynamo(c))

    # Notify the other participant(s) of the new message. Defensive import — a
    # notification failure must never break sending.
    try:
        from app.modules.alumni import notifications as notifications_mod
        sender_label = item.get("sender_name") or (s.split("@")[0] if s else "Someone")
        preview = body[:120] if body else "Sent an attachment"
        for recipient in {_norm(e) for e in (c.get("participant_emails") or [])}:
            if not recipient or recipient == s:
                continue
            notifications_mod.notify(
                tenant_id, recipient,
                ntype="message",
                title=f"New message from {sender_label}",
                body=preview,
                route=f"/messages/{conversation_id}",
                actor_name=sender_label,
                avatar_url=item.get("sender_avatar"))
    except Exception as exc:  # noqa: BLE001
        log.warning("message notify failed for conversation %s: %s", conversation_id, exc)

    return _message_to_wire(from_dynamo(item))


def mark_read(tenant_id: str, viewer: str, conversation_id: str,
              is_admin: bool = False) -> dict:
    c = _get_raw(tenant_id, conversation_id)
    if not c:
        raise ValueError("That conversation no longer exists.")
    _assert_access(c, viewer, is_admin)
    v = _norm(viewer)
    for raw in db.tenant_query(config.T_ALUMNI_MESSAGES, tenant_id):
        m = from_dynamo(raw)
        if m.get("conversation_id") != conversation_id:
            continue
        read_by = {_norm(x) for x in (m.get("read_by") or [])}
        if v not in read_by:
            m["read_by"] = sorted(read_by | {v})
            db.put(config.T_ALUMNI_MESSAGES, to_dynamo(m))
    idx = _messages_index(tenant_id).get(conversation_id, [])
    return _conversation_to_wire(c, v, idx)


# ── Admin console ────────────────────────────────────────────────────────────
def list_admin_threads(tenant_id: str) -> list[dict]:
    """Every member↔admin thread, newest first (for the admin Messages tab)."""
    idx = _messages_index(tenant_id)
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_CONVERSATIONS, tenant_id)
            if from_dynamo(r).get("is_admin_thread")]
    rows.sort(key=lambda c: c.get("updated_at") or c.get("created_at") or "", reverse=True)
    # Viewer "" — admin sees the thread's unread from the member side is not
    # meaningful; report the count of messages the member hasn't read instead is
    # overkill, so unreadCount here is 0 unless a specific admin is passed.
    return [_conversation_to_wire(c, "", idx.get(c.get("conversation_id"), [])) for c in rows]


def get_admin_thread(tenant_id: str, conversation_id: str, me: str = "") -> dict:
    c = _get_raw(tenant_id, conversation_id)
    if not c:
        raise ValueError("That conversation no longer exists.")
    msgs = _messages_index(tenant_id).get(conversation_id, [])
    wire = _conversation_to_wire(c, me, msgs)
    wire["messages"] = [_message_to_wire(m) for m in msgs]
    return wire


def admin_reply(tenant_id: str, me: str, conversation_id: str, body: str,
                attachments: list | None = None, me_name: str = "",
                extra: dict | None = None) -> dict:
    c = _get_raw(tenant_id, conversation_id)
    if not c:
        raise ValueError("That conversation no longer exists.")
    if not c.get("is_admin_thread"):
        raise ValueError("Admins can only reply to member→admin threads.")
    return send_message(tenant_id, me, conversation_id, body, attachments,
                        sender_name=me_name, is_admin=True, extra=extra)
