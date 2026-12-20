"""
Alumni App communities (a.k.a. circles) — topic groups alumni join.

Distinct from the open feed in community.py: a community has members, its own
posts (Post.communityId), moderators and rules. Stored snake_case; app reads map
to the mobile app's CommunityGroup / SpeakerInvite wire shapes (camelCase) so the
Flutter client (lib/models/community_group.dart) parses the rows directly.

Members live in T_ALUMNI_COMMUNITY_MEMBERS keyed id = f"{community_id}#{email}".
memberCount is computed from those rows, postCount from the posts table; myRole
is the viewer's own membership row (else "none").
"""
import logging

from app.core import config
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.db import facade as db
from app.modules.alumni import community as community_mod

log = logging.getLogger("moxiv.alumni.groups")

COMMUNITY_CATEGORIES = {"industry", "function", "location", "interests"}
MEMBER_ROLES = {"none", "pending", "member", "moderator", "owner"}
INVITE_STATUSES = {"sent", "accepted", "declined"}


def _s(v, n: int = 2000) -> str:
    return str(v or "").strip()[:n]


def _norm(email: str | None) -> str:
    return (email or "").strip().lower()


def _str_list(v, n: int = 200, limit: int = 20) -> list[str]:
    if isinstance(v, str):
        v = [t.strip() for t in v.split(",")]
    if not isinstance(v, list):
        return []
    return [_s(x, n) for x in v if _s(x, n)][:limit]


def _author_wire(a: dict) -> dict:
    return {
        "id": a.get("id") or a.get("author_id") or a.get("email") or "",
        "fullName": a.get("fullName") or a.get("name") or a.get("author_name") or "",
        "avatarUrl": a.get("avatarUrl") or a.get("avatar") or None,
        "headline": a.get("headline") or None,
        "isVerified": bool(a.get("isVerified") or a.get("verified")),
    }


# ── Indexes (one query each) ─────────────────────────────────────────────────
def _members_index(tenant_id: str) -> dict:
    """community_id -> list of member rows."""
    out: dict = {}
    for raw in db.tenant_query(config.T_ALUMNI_COMMUNITY_MEMBERS, tenant_id):
        m = from_dynamo(raw)
        cid = m.get("community_id")
        if cid:
            out.setdefault(cid, []).append(m)
    return out


def _post_counts(tenant_id: str) -> dict:
    out: dict = {}
    for raw in db.tenant_query(config.T_ALUMNI_POSTS, tenant_id):
        p = from_dynamo(raw)
        cid = p.get("community_id")
        if cid:
            out[cid] = out.get(cid, 0) + 1
    return out


# ── Normalisation / CRUD ─────────────────────────────────────────────────────
def _normalize(payload: dict) -> dict:
    payload = payload or {}
    name = _s(payload.get("name"), 160)
    if not name:
        raise ValueError("A community name is required.")
    cat = _s(payload.get("category"), 40).lower() or "interests"
    if cat not in COMMUNITY_CATEGORIES:
        cat = "interests"
    mods = payload.get("moderators") or []
    mod_rows = [_author_wire(m) for m in mods if isinstance(m, dict)][:12]
    return {
        "name": name,
        "tagline": _s(payload.get("tagline"), 240),
        "description": _s(payload.get("description"), 6000),
        "category": cat,
        "icon_key": _s(payload.get("iconKey") or payload.get("icon_key"), 40) or "groups",
        "color_hex": _s(payload.get("colorHex") or payload.get("color_hex"), 9) or "#D8123A",
        "is_featured": bool(payload.get("isFeatured") if "isFeatured" in payload
                            else payload.get("is_featured")),
        "requires_approval": bool(payload.get("requiresApproval") if "requiresApproval" in payload
                                  else payload.get("requires_approval")),
        "tags": _str_list(payload.get("tags")),
        "rules": _str_list(payload.get("rules"), 500, 20),
        "moderators": mod_rows,
    }


def create(tenant_id: str, payload: dict, created_by: str) -> dict:
    fields = _normalize(payload)
    cid = new_id("comm")
    item = {
        "tenant_id": tenant_id, "community_id": cid, **fields,
        "created_by": _norm(created_by) or None,
        "created_at": now_iso(), "updated_at": now_iso(),
    }
    db.put(config.T_ALUMNI_COMMUNITIES, to_dynamo(item))
    log.info("alumni community %s created by %s", cid, item["created_by"])
    return to_app_wire(from_dynamo(item), "", [], 0)


def update(tenant_id: str, community_id: str, payload: dict) -> dict:
    cur = get_raw(tenant_id, community_id)
    if not cur:
        raise ValueError("That community no longer exists.")
    fields = _normalize({**cur, **(payload or {})})
    item = {**cur, **fields, "updated_at": now_iso()}
    db.put(config.T_ALUMNI_COMMUNITIES, to_dynamo(item))
    idx = _members_index(tenant_id).get(community_id, [])
    return to_app_wire(from_dynamo(item), "", idx, _post_counts(tenant_id).get(community_id, 0))


def delete(tenant_id: str, community_id: str) -> None:
    db.delete(config.T_ALUMNI_COMMUNITIES, {"tenant_id": tenant_id, "community_id": community_id})
    for m in _members_index(tenant_id).get(community_id, []):
        db.delete(config.T_ALUMNI_COMMUNITY_MEMBERS, {"tenant_id": tenant_id, "id": m.get("id")})


def get_raw(tenant_id: str, community_id: str) -> dict | None:
    row = db.get(config.T_ALUMNI_COMMUNITIES, {"tenant_id": tenant_id, "community_id": community_id})
    return from_dynamo(row) if row else None


def list_admin(tenant_id: str) -> list[dict]:
    members = _members_index(tenant_id)
    posts = _post_counts(tenant_id)
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_COMMUNITIES, tenant_id)]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return [to_app_wire(r, "", members.get(r.get("community_id"), []),
                        posts.get(r.get("community_id"), 0)) for r in rows]


# ── App-facing reads ─────────────────────────────────────────────────────────
def to_app_wire(c: dict, viewer: str, member_rows: list[dict],
                post_count: int) -> dict:
    v = _norm(viewer)
    my_role = "none"
    for m in member_rows:
        if _norm(m.get("email")) == v and v:
            my_role = m.get("role") or "member"
            break
    return {
        "id": c.get("community_id"),
        "name": c.get("name") or "",
        "tagline": c.get("tagline") or "",
        "description": c.get("description") or "",
        "category": c.get("category") or "interests",
        "memberCount": len([m for m in member_rows if (m.get("role") or "member") != "pending"]),
        "createdAt": c.get("created_at"),
        "iconKey": c.get("icon_key") or "groups",
        "colorHex": c.get("color_hex") or "#D8123A",
        "isFeatured": bool(c.get("is_featured")),
        "requiresApproval": bool(c.get("requires_approval")),
        "myRole": my_role,
        "postCount": int(post_count),
        "newPostCount": 0,
        "tags": c.get("tags") or [],
        "moderators": [_author_wire(m) for m in (c.get("moderators") or [])],
        "rules": c.get("rules") or [],
    }


def list_app(tenant_id: str, viewer: str | None = None, term: str = "",
             category: str | None = None) -> list[dict]:
    members = _members_index(tenant_id)
    posts = _post_counts(tenant_id)
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_COMMUNITIES, tenant_id)]
    term = _s(term, 120).lower()
    if term:
        rows = [r for r in rows if term in (r.get("name") or "").lower()
                or term in (r.get("tagline") or "").lower()
                or term in (r.get("description") or "").lower()
                or any(term in t.lower() for t in (r.get("tags") or []))]
    cat = _s(category, 40).lower()
    if cat and cat in COMMUNITY_CATEGORIES:
        rows = [r for r in rows if (r.get("category") or "") == cat]
    rows.sort(key=lambda r: (r.get("name") or "").lower())
    return [to_app_wire(r, viewer or "", members.get(r.get("community_id"), []),
                        posts.get(r.get("community_id"), 0)) for r in rows]


def featured(tenant_id: str, viewer: str | None = None, limit: int = 4) -> list[dict]:
    rows = [c for c in list_app(tenant_id, viewer) if c["isFeatured"]]
    lim = max(1, min(int(limit or 4), 50))
    return rows[:lim]


def mine(tenant_id: str, viewer: str | None = None) -> list[dict]:
    v = _norm(viewer)
    if not v:
        return []
    mine_ids = set()
    for raw in db.tenant_query(config.T_ALUMNI_COMMUNITY_MEMBERS, tenant_id):
        m = from_dynamo(raw)
        if _norm(m.get("email")) == v and (m.get("role") or "member") != "pending":
            mine_ids.add(m.get("community_id"))
    return [c for c in list_app(tenant_id, viewer) if c["id"] in mine_ids]


def get_app(tenant_id: str, community_id: str, viewer: str | None = None) -> dict | None:
    c = get_raw(tenant_id, community_id)
    if not c:
        return None
    idx = _members_index(tenant_id).get(community_id, [])
    return to_app_wire(c, viewer or "", idx, _post_counts(tenant_id).get(community_id, 0))


# ── Membership ───────────────────────────────────────────────────────────────
def join(tenant_id: str, community_id: str, viewer: str, name: str = "",
         extra: dict | None = None) -> dict:
    c = get_raw(tenant_id, community_id)
    if not c:
        raise ValueError("That community no longer exists.")
    v = _norm(viewer)
    if not v:
        raise ValueError("Who's joining?")
    extra = extra or {}
    role = "pending" if c.get("requires_approval") else "member"
    item = {
        "tenant_id": tenant_id, "id": f"{community_id}#{v}",
        "community_id": community_id, "email": v,
        "name": _s(name or extra.get("viewerName"), 200) or v.split("@")[0],
        "avatar": _s(extra.get("avatarUrl"), 500) or None,
        "headline": _s(extra.get("headline"), 200) or None,
        "verified": bool(extra.get("isVerified")),
        "role": role, "joined_at": now_iso(),
    }
    db.put(config.T_ALUMNI_COMMUNITY_MEMBERS, to_dynamo(item))
    return get_app(tenant_id, community_id, viewer)


def leave(tenant_id: str, community_id: str, viewer: str) -> dict:
    v = _norm(viewer)
    db.delete(config.T_ALUMNI_COMMUNITY_MEMBERS, {"tenant_id": tenant_id, "id": f"{community_id}#{v}"})
    return get_app(tenant_id, community_id, viewer)


def members(tenant_id: str, community_id: str, limit: int = 50) -> list[dict]:
    """Bare list of AuthorRef for the community's members (not pending)."""
    rows = [m for m in _members_index(tenant_id).get(community_id, [])
            if (m.get("role") or "member") != "pending"]
    rows.sort(key=lambda m: m.get("joined_at") or "")
    lim = max(1, min(int(limit or 50), 200))
    return [{
        "id": m.get("email"),
        "fullName": m.get("name") or (m.get("email") or "").split("@")[0],
        "avatarUrl": m.get("avatar") or None,
        "headline": m.get("headline") or None,
        "isVerified": bool(m.get("verified")),
    } for m in rows[:lim]]


# ── Group posts (reuse the open-feed engine, filtered by communityId) ────────
def group_feed(tenant_id: str, community_id: str, viewer: str | None = None,
               page: int = 1) -> dict:
    return community_mod.feed(tenant_id, viewer=viewer, page=page,
                              community_id=community_id, only_open=False)


def create_post(tenant_id: str, community_id: str, author_email: str,
                author_name: str, payload: dict) -> dict:
    if not get_raw(tenant_id, community_id):
        raise ValueError("That community no longer exists.")
    return community_mod.create(tenant_id, author_email, author_name,
                                payload or {}, community_id=community_id)


# ── Speaker invites ──────────────────────────────────────────────────────────
def _invite_to_wire(i: dict) -> dict:
    return {
        "id": i.get("invite_id"),
        "communityId": i.get("community_id"),
        "communityName": i.get("community_name") or "",
        "speaker": _author_wire({
            "id": i.get("speaker_id"), "fullName": i.get("speaker_name"),
            "avatarUrl": i.get("speaker_avatar"), "headline": i.get("speaker_headline"),
            "isVerified": i.get("speaker_verified"),
        }),
        "topic": i.get("topic") or "",
        "proposedAt": i.get("proposed_at"),
        "status": i.get("status") or "sent",
        "message": i.get("message") or None,
    }


def create_invite(tenant_id: str, community_id: str, payload: dict,
                  created_by: str = "") -> dict:
    payload = payload or {}
    c = get_raw(tenant_id, community_id)
    if not c:
        raise ValueError("That community no longer exists.")
    topic = _s(payload.get("topic"), 240)
    if not topic:
        raise ValueError("A talk topic is required.")
    alumni_id = _s(payload.get("alumniId") or payload.get("alumni_id"), 200)
    if not alumni_id:
        raise ValueError("Pick who to invite.")
    iid = new_id("inv")
    item = {
        "tenant_id": tenant_id, "invite_id": iid,
        "community_id": community_id, "community_name": c.get("name") or "",
        "speaker_id": alumni_id,
        "speaker_name": _s(payload.get("speakerName") or payload.get("speaker_name"), 200)
                        or alumni_id,
        "speaker_avatar": _s(payload.get("speakerAvatar"), 500) or None,
        "speaker_headline": _s(payload.get("speakerHeadline"), 200) or None,
        "speaker_verified": bool(payload.get("speakerVerified")),
        "topic": topic,
        "proposed_at": _s(payload.get("proposedAt") or payload.get("proposed_at"), 40),
        "status": "sent",
        "message": _s(payload.get("message"), 2000) or None,
        "created_by": _norm(created_by) or None,
        "created_at": now_iso(),
    }
    db.put(config.T_ALUMNI_SPEAKER_INVITES, to_dynamo(item))
    return _invite_to_wire(from_dynamo(item))


def list_invites(tenant_id: str, community_id: str) -> list[dict]:
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_SPEAKER_INVITES, tenant_id)
            if from_dynamo(r).get("community_id") == community_id]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return [_invite_to_wire(r) for r in rows]
