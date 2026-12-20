"""
Alumni App community — the open post feed (and the per-community circle feeds).

Posts, one-level threaded comments (via parentId), reactions, shares and
content reports. Stored internally in snake_case; the app-facing reads map to
the mobile app's Post / PostComment wire shapes (camelCase) so the Flutter
client (lib/models/post.dart) parses the rows directly.

Likes live in one table (T_ALUMNI_POST_LIKES) keyed id = f"{target_id}#{email}"
so the SAME storage backs post reactions and comment likes. likeCount,
reactionBreakdown and myReaction are computed per viewer from those rows;
commentCount is computed from the comments table; shareCount is a stored
counter on the post.
"""
import logging

from app.core import config
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.db import facade as db

log = logging.getLogger("moxiv.alumni.community")

# Wire enum values the mobile app understands (lib/models/enums.dart).
POST_CATEGORIES = {
    "general", "career", "technology", "business", "networking",
    "opportunities", "events", "alumni_stories",
}
REACTION_TYPES = {"like", "celebrate", "support", "insightful"}
REPORT_REASONS = {
    "spam", "harassment", "inappropriate", "misinformation",
    "impersonation", "other",
}


def _s(v, n: int = 4000) -> str:
    return str(v or "").strip()[:n]


def _norm(email: str | None) -> str:
    return (email or "").strip().lower()


def _str_list(v, n: int = 500, limit: int = 12) -> list[str]:
    if isinstance(v, str):
        v = [v]
    if not isinstance(v, list):
        return []
    return [_s(x, n) for x in v if _s(x, n)][:limit]


# ── Author reference (AuthorRef wire: id, fullName, avatarUrl, headline, isVerified)
def _author_fields(email: str, name: str, extra: dict | None = None) -> dict:
    """The author columns stored on a post/comment. The app passes the signed-in
    member's identity (email + display name); avatar/headline/verified ride
    along when the proxy forwards them, else default to null/false."""
    extra = extra or {}
    e = _norm(email)
    return {
        "author_id": e,
        "author_name": _s(name, 200) or (e.split("@")[0] if e else "Member"),
        "author_avatar": _s(extra.get("avatarUrl") or extra.get("author_avatar"), 500) or None,
        "author_headline": _s(extra.get("headline") or extra.get("author_headline"), 200) or None,
        "author_verified": bool(extra.get("isVerified") or extra.get("author_verified")),
    }


def _author_wire(row: dict) -> dict:
    return {
        "id": row.get("author_id") or "",
        "fullName": row.get("author_name") or "",
        "avatarUrl": row.get("author_avatar") or None,
        "headline": row.get("author_headline") or None,
        "isVerified": bool(row.get("author_verified")),
    }


# ── Likes index (one query, grouped by target) ─────────────────────────────
def _likes_for_tenant(tenant_id: str) -> dict:
    """target_id -> {"by_email": {email: reaction}, "counts": {reaction: n}}."""
    out: dict = {}
    for raw in db.tenant_query(config.T_ALUMNI_POST_LIKES, tenant_id):
        r = from_dynamo(raw)
        target = r.get("target_id")
        reaction = r.get("reaction") or "like"
        if not target:
            continue
        bucket = out.setdefault(target, {"by_email": {}, "counts": {}})
        bucket["by_email"][_norm(r.get("email"))] = reaction
        bucket["counts"][reaction] = bucket["counts"].get(reaction, 0) + 1
    return out


def _likes_for_target(tenant_id: str, target_id: str) -> dict:
    return _likes_for_tenant(tenant_id).get(target_id, {"by_email": {}, "counts": {}})


# ── Posts ───────────────────────────────────────────────────────────────────
def get_raw(tenant_id: str, post_id: str) -> dict | None:
    row = db.get(config.T_ALUMNI_POSTS, {"tenant_id": tenant_id, "post_id": post_id})
    return from_dynamo(row) if row else None


def _comment_counts(tenant_id: str) -> dict:
    counts: dict = {}
    for raw in db.tenant_query(config.T_ALUMNI_COMMENTS, tenant_id):
        c = from_dynamo(raw)
        pid = c.get("post_id")
        if pid:
            counts[pid] = counts.get(pid, 0) + 1
    return counts


def post_to_wire(p: dict, viewer: str, likes: dict | None = None,
                 comment_count: int | None = None) -> dict:
    v = _norm(viewer)
    likes = likes if likes is not None else {"by_email": {}, "counts": {}}
    counts = likes.get("counts") or {}
    by_email = likes.get("by_email") or {}
    like_count = sum(int(n) for n in counts.values())
    if comment_count is None:
        comment_count = int(p.get("comment_count") or 0)
    return {
        "id": p.get("post_id"),
        "author": _author_wire(p),
        "category": p.get("category") or "general",
        "body": p.get("body") or "",
        "createdAt": p.get("created_at"),
        "imageUrls": p.get("image_urls") or [],
        "likeCount": like_count,
        "commentCount": int(comment_count),
        "shareCount": int(p.get("share_count") or 0),
        "myReaction": by_email.get(v) or None,
        "reactionBreakdown": {k: int(n) for k, n in counts.items()},
        "isPinned": bool(p.get("is_pinned")),
        "isEdited": bool(p.get("is_edited")),
        "linkedJobId": p.get("linked_job_id") or None,
        "linkedEventId": p.get("linked_event_id") or None,
        "communityId": p.get("community_id") or None,
    }


def create(tenant_id: str, author_email: str, author_name: str, payload: dict,
           community_id: str | None = None) -> dict:
    payload = payload or {}
    body = _s(payload.get("body"), 8000)
    if not body and not (payload.get("imageUrls") or payload.get("image_urls")):
        raise ValueError("Write something to post.")
    cat = _s(payload.get("category"), 40).lower() or "general"
    if cat not in POST_CATEGORIES:
        cat = "general"
    pid = new_id("post")
    item = {
        "tenant_id": tenant_id, "post_id": pid,
        **_author_fields(author_email, author_name, payload),
        "category": cat,
        "body": body,
        "image_urls": _str_list(payload.get("imageUrls") or payload.get("image_urls"), limit=8),
        "community_id": _s(community_id or payload.get("communityId"), 80) or None,
        "linked_job_id": _s(payload.get("linkedJobId"), 80) or None,
        "linked_event_id": _s(payload.get("linkedEventId"), 80) or None,
        "share_count": 0,
        "comment_count": 0,
        "is_pinned": False,
        "is_edited": False,
        "created_at": now_iso(), "updated_at": now_iso(),
    }
    db.put(config.T_ALUMNI_POSTS, to_dynamo(item))
    log.info("alumni post %s created by %s", pid, item["author_id"])
    return post_to_wire(from_dynamo(item), author_email,
                        _likes_for_target(tenant_id, pid), 0)


def get(tenant_id: str, post_id: str, viewer: str | None = None) -> dict | None:
    p = get_raw(tenant_id, post_id)
    if not p:
        return None
    cc = _comment_counts(tenant_id).get(post_id, 0)
    return post_to_wire(p, viewer or "", _likes_for_target(tenant_id, post_id), cc)


def feed(tenant_id: str, viewer: str | None = None, category: str | None = None,
         page: int = 1, page_size: int = 20, author: str | None = None,
         community_id: str | None = None, only_open: bool = True) -> dict:
    """Paginated envelope {items, page, pageSize, total, hasMore} — matches the
    app's Paginated.fromJson (items/page/hasMore/total)."""
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_POSTS, tenant_id)]
    cat = _s(category, 40).lower()
    if cat and cat in POST_CATEGORIES:
        rows = [r for r in rows if (r.get("category") or "") == cat]
    if community_id:
        rows = [r for r in rows if (r.get("community_id") or "") == community_id]
    elif only_open:
        # The open alumni feed: posts not tied to any community.
        rows = [r for r in rows if not r.get("community_id")]
    if author:
        a = _norm(author)
        rows = [r for r in rows if _norm(r.get("author_id")) == a]
    # Pinned first, then newest.
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    rows.sort(key=lambda r: 0 if r.get("is_pinned") else 1)

    page = max(1, int(page or 1))
    page_size = max(1, min(int(page_size or 20), 100))
    total = len(rows)
    start = (page - 1) * page_size
    window = rows[start:start + page_size]

    likes = _likes_for_tenant(tenant_id)
    counts = _comment_counts(tenant_id)
    items = [post_to_wire(r, viewer or "", likes.get(r.get("post_id")),
                          counts.get(r.get("post_id"), 0)) for r in window]
    return {
        "items": items, "page": page, "pageSize": page_size,
        "total": total, "hasMore": start + page_size < total,
    }


def delete(tenant_id: str, post_id: str, requester: str) -> None:
    """Author-only delete (app). Admins use delete_admin()."""
    p = get_raw(tenant_id, post_id)
    if not p:
        raise ValueError("That post no longer exists.")
    if _norm(p.get("author_id")) != _norm(requester):
        raise ValueError("You can only delete your own posts.")
    _delete_post_rows(tenant_id, post_id)


def _delete_post_rows(tenant_id: str, post_id: str) -> None:
    db.delete(config.T_ALUMNI_POSTS, {"tenant_id": tenant_id, "post_id": post_id})
    # Cascade: comments on the post, and likes on the post + its comments.
    comment_ids = []
    for raw in db.tenant_query(config.T_ALUMNI_COMMENTS, tenant_id):
        c = from_dynamo(raw)
        if c.get("post_id") == post_id:
            comment_ids.append(c.get("comment_id"))
            db.delete(config.T_ALUMNI_COMMENTS, {"tenant_id": tenant_id, "comment_id": c.get("comment_id")})
    targets = {post_id, *comment_ids}
    for raw in db.tenant_query(config.T_ALUMNI_POST_LIKES, tenant_id):
        lk = from_dynamo(raw)
        if lk.get("target_id") in targets:
            db.delete(config.T_ALUMNI_POST_LIKES, {"tenant_id": tenant_id, "id": lk.get("id")})


# ── Reactions ────────────────────────────────────────────────────────────────
def react(tenant_id: str, post_id: str, viewer: str, reaction: str) -> dict:
    p = get_raw(tenant_id, post_id)
    if not p:
        raise ValueError("That post no longer exists.")
    v = _norm(viewer)
    if not v:
        raise ValueError("Who's reacting?")
    reaction = _s(reaction, 40).lower() or "like"
    if reaction not in REACTION_TYPES:
        reaction = "like"
    _set_like(tenant_id, post_id, v, reaction)
    return get(tenant_id, post_id, viewer)


def unreact(tenant_id: str, post_id: str, viewer: str) -> dict:
    p = get_raw(tenant_id, post_id)
    if not p:
        raise ValueError("That post no longer exists.")
    _clear_like(tenant_id, post_id, _norm(viewer))
    return get(tenant_id, post_id, viewer)


def _set_like(tenant_id: str, target_id: str, email: str, reaction: str) -> None:
    lid = f"{target_id}#{email}"
    db.put(config.T_ALUMNI_POST_LIKES, to_dynamo({
        "tenant_id": tenant_id, "id": lid, "target_id": target_id,
        "email": email, "reaction": reaction, "created_at": now_iso(),
    }))


def _clear_like(tenant_id: str, target_id: str, email: str) -> None:
    db.delete(config.T_ALUMNI_POST_LIKES, {"tenant_id": tenant_id, "id": f"{target_id}#{email}"})


def share(tenant_id: str, post_id: str, viewer: str | None = None) -> dict:
    p = get_raw(tenant_id, post_id)
    if not p:
        raise ValueError("That post no longer exists.")
    p["share_count"] = int(p.get("share_count") or 0) + 1
    p["updated_at"] = now_iso()
    db.put(config.T_ALUMNI_POSTS, to_dynamo(p))
    return get(tenant_id, post_id, viewer)


# ── Comments ─────────────────────────────────────────────────────────────────
def _comment_to_wire(c: dict, viewer: str, likes: dict | None = None) -> dict:
    likes = likes if likes is not None else {"by_email": {}, "counts": {}}
    by_email = likes.get("by_email") or {}
    like_count = sum(int(n) for n in (likes.get("counts") or {}).values())
    return {
        "id": c.get("comment_id"),
        "postId": c.get("post_id"),
        "author": _author_wire(c),
        "body": c.get("body") or "",
        "createdAt": c.get("created_at"),
        "likeCount": like_count,
        "isLiked": _norm(viewer) in by_email,
        "parentId": c.get("parent_id") or None,
    }


def list_comments(tenant_id: str, post_id: str, viewer: str | None = None) -> list[dict]:
    """Bare list, oldest first; top-level comments then their replies."""
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_COMMENTS, tenant_id)
            if from_dynamo(r).get("post_id") == post_id]
    rows.sort(key=lambda r: r.get("created_at") or "")
    likes = _likes_for_tenant(tenant_id)
    # Order: each top-level comment immediately followed by its replies.
    tops = [r for r in rows if not r.get("parent_id")]
    replies: dict = {}
    for r in rows:
        if r.get("parent_id"):
            replies.setdefault(r.get("parent_id"), []).append(r)
    ordered: list[dict] = []
    for t in tops:
        ordered.append(t)
        ordered.extend(replies.get(t.get("comment_id"), []))
    # Orphan replies (parent removed) still surface at the end.
    placed = {c.get("comment_id") for c in ordered}
    ordered.extend(r for r in rows if r.get("comment_id") not in placed)
    return [_comment_to_wire(c, viewer or "", likes.get(c.get("comment_id"))) for c in ordered]


def add_comment(tenant_id: str, post_id: str, author_email: str, author_name: str,
                payload: dict) -> dict:
    payload = payload or {}
    body = _s(payload.get("body"), 6000)
    if not body:
        raise ValueError("Write a comment first.")
    p = get_raw(tenant_id, post_id)
    if not p:
        raise ValueError("That post no longer exists.")
    parent_id = _s(payload.get("parentId") or payload.get("parent_id"), 80) or None
    # One level of nesting: a reply to a reply attaches to the top-level parent.
    if parent_id:
        parent = db.get(config.T_ALUMNI_COMMENTS, {"tenant_id": tenant_id, "comment_id": parent_id})
        parent = from_dynamo(parent) if parent else None
        if parent and parent.get("parent_id"):
            parent_id = parent.get("parent_id")
    cid = new_id("cmt")
    item = {
        "tenant_id": tenant_id, "comment_id": cid, "post_id": post_id,
        **_author_fields(author_email, author_name, payload),
        "body": body, "parent_id": parent_id,
        "created_at": now_iso(), "updated_at": now_iso(),
    }
    db.put(config.T_ALUMNI_COMMENTS, to_dynamo(item))
    _bump_comment_count(tenant_id, post_id)

    # Notify the post author of the new comment (not for self-comments).
    # Defensive import — a notification failure must never break commenting.
    author = _norm(p.get("author_id"))
    if author and author != _norm(author_email):
        try:
            from app.modules.alumni import notifications as notifications_mod
            commenter = _s(author_name, 200) or (author_email.split("@")[0] if author_email else "Someone")
            notifications_mod.notify(
                tenant_id, author,
                ntype="comment",
                title="New comment on your post",
                body=f"{commenter} commented: {body[:120]}",
                route=f"/community/posts/{post_id}",
                actor_name=commenter,
                avatar_url=item.get("author_avatar"))
        except Exception as exc:  # noqa: BLE001
            log.warning("comment notify failed for post %s: %s", post_id, exc)

    return _comment_to_wire(from_dynamo(item), author_email, None)


def _bump_comment_count(tenant_id: str, post_id: str, delta: int = 1) -> None:
    p = get_raw(tenant_id, post_id)
    if not p:
        return
    p["comment_count"] = max(0, int(p.get("comment_count") or 0) + delta)
    p["updated_at"] = now_iso()
    db.put(config.T_ALUMNI_POSTS, to_dynamo(p))


def like_comment(tenant_id: str, comment_id: str, viewer: str, liked: bool) -> dict:
    row = db.get(config.T_ALUMNI_COMMENTS, {"tenant_id": tenant_id, "comment_id": comment_id})
    if not row:
        raise ValueError("That comment no longer exists.")
    v = _norm(viewer)
    if not v:
        raise ValueError("Who's liking?")
    if liked:
        _set_like(tenant_id, comment_id, v, "like")
    else:
        _clear_like(tenant_id, comment_id, v)
    c = from_dynamo(row)
    return _comment_to_wire(c, viewer, _likes_for_target(tenant_id, comment_id))


# ── Reports ──────────────────────────────────────────────────────────────────
def report(tenant_id: str, post_id: str, reporter: str, payload: dict) -> dict:
    payload = payload or {}
    reason = _s(payload.get("reason"), 40).lower() or "other"
    if reason not in REPORT_REASONS:
        reason = "other"
    p = get_raw(tenant_id, post_id)
    rid = new_id("rpt")
    snippet = (p.get("body") if p else "") or ""
    item = {
        "tenant_id": tenant_id, "report_id": rid,
        "target_type": "post", "target_id": post_id,
        "post_id": post_id,
        "reason": reason,
        "details": _s(payload.get("details"), 2000) or None,
        "reporter": _norm(reporter) or None,
        "author_id": p.get("author_id") if p else None,
        "author_name": p.get("author_name") if p else None,
        "snippet": snippet[:280],
        "status": "open",
        "created_at": now_iso(),
    }
    db.put(config.T_ALUMNI_REPORTS, to_dynamo(item))
    log.info("alumni report %s on post %s (%s)", rid, post_id, reason)
    return from_dynamo(item)


# ── Admin / moderation ───────────────────────────────────────────────────────
def list_reports(tenant_id: str, status: str | None = None) -> list[dict]:
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_REPORTS, tenant_id)]
    if status:
        rows = [r for r in rows if (r.get("status") or "open") == status]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return rows


def delete_admin(tenant_id: str, post_id: str) -> None:
    """Moderation delete — no author check. Marks related reports actioned."""
    _delete_post_rows(tenant_id, post_id)
    _resolve_reports_for(tenant_id, post_id)


def delete_comment_admin(tenant_id: str, comment_id: str) -> None:
    row = db.get(config.T_ALUMNI_COMMENTS, {"tenant_id": tenant_id, "comment_id": comment_id})
    c = from_dynamo(row) if row else None
    db.delete(config.T_ALUMNI_COMMENTS, {"tenant_id": tenant_id, "comment_id": comment_id})
    # Drop its likes too.
    for raw in db.tenant_query(config.T_ALUMNI_POST_LIKES, tenant_id):
        lk = from_dynamo(raw)
        if lk.get("target_id") == comment_id:
            db.delete(config.T_ALUMNI_POST_LIKES, {"tenant_id": tenant_id, "id": lk.get("id")})
    if c and c.get("post_id"):
        _bump_comment_count(tenant_id, c.get("post_id"), -1)
    _resolve_reports_for(tenant_id, comment_id)


def _resolve_reports_for(tenant_id: str, target_id: str) -> None:
    for raw in db.tenant_query(config.T_ALUMNI_REPORTS, tenant_id):
        r = from_dynamo(raw)
        if r.get("target_id") == target_id and (r.get("status") or "open") == "open":
            r["status"] = "actioned"
            r["resolved_at"] = now_iso()
            db.put(config.T_ALUMNI_REPORTS, to_dynamo(r))


def resolve_report(tenant_id: str, report_id: str, resolution: str = "dismissed") -> dict:
    row = db.get(config.T_ALUMNI_REPORTS, {"tenant_id": tenant_id, "report_id": report_id})
    if not row:
        raise ValueError("That report no longer exists.")
    r = from_dynamo(row)
    r["status"] = resolution if resolution in ("open", "actioned", "dismissed") else "dismissed"
    r["resolved_at"] = now_iso()
    db.put(config.T_ALUMNI_REPORTS, to_dynamo(r))
    return r


def pin(tenant_id: str, post_id: str, pinned: bool) -> dict:
    p = get_raw(tenant_id, post_id)
    if not p:
        raise ValueError("That post no longer exists.")
    p["is_pinned"] = bool(pinned)
    p["updated_at"] = now_iso()
    db.put(config.T_ALUMNI_POSTS, to_dynamo(p))
    return get(tenant_id, post_id)


def categories() -> list[dict]:
    """The feed filter chips — {value,label} per PostCategory."""
    labels = {
        "general": "General", "career": "Career", "technology": "Technology",
        "business": "Business", "networking": "Networking",
        "opportunities": "Opportunities", "events": "Events",
        "alumni_stories": "Alumni Stories",
    }
    return [{"value": v, "label": labels[v]} for v in
            ["general", "career", "technology", "business", "networking",
             "opportunities", "events", "alumni_stories"]]
