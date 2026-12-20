"""
Alumni App benefits & discounts.

Admins publish partner benefits in the Alumni App Admin console; the app lists
them, and members redeem them. Stored internally in snake_case; the app-facing
reads map to the mobile app's Benefit wire shape (camelCase).

Redemptions (who claimed what, when, through which channel) are written to a
separate table and are shared with card.py: both the in-app "redeem" action and
a partner's point-of-sale scan append an OfferRedemption row here.
"""
import logging

from app.core import config
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from app.db import facade as db

log = logging.getLogger("moxiv.alumni.benefits")

# Benefit categories the mobile app understands (BenefitCategory enum).
BENEFIT_CATEGORIES = {
    "telecom", "health", "dining", "travel", "education", "lifestyle", "finance",
}


def _s(v, n: int = 2000) -> str:
    return str(v or "").strip()[:n]


def _int_or_none(v):
    try:
        return int(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


# ── Benefits ─────────────────────────────────────────────────────────────────
def _normalize(payload: dict) -> dict:
    payload = payload or {}
    title = _s(payload.get("title"), 240)
    if not title:
        raise ValueError("A benefit title is required.")
    brand = _s(payload.get("brand"), 160)
    if not brand:
        raise ValueError("A brand is required.")
    category = _s(payload.get("category"), 40).lower() or "lifestyle"
    if category not in BENEFIT_CATEGORIES:
        category = "lifestyle"
    return {
        "brand": brand,
        "title": title,
        "description": _s(payload.get("description"), 6000),
        "discount_label": _s(payload.get("discount_label") or payload.get("discountLabel"), 80),
        "category": category,
        "expires_at": _s(payload.get("expires_at") or payload.get("expiresAt"), 40),
        "logo_url": _s(payload.get("logo_url") or payload.get("logoUrl"), 500),
        "brand_color_hex": _s(payload.get("brand_color_hex") or payload.get("brandColorHex"), 16),
        "coupon_code": _s(payload.get("coupon_code") or payload.get("couponCode"), 80),
        "terms": _s(payload.get("terms"), 6000),
        "redeem_url": _s(payload.get("redeem_url") or payload.get("redeemUrl"), 500),
        "is_featured": bool(payload.get("is_featured") if "is_featured" in payload else payload.get("isFeatured")),
        "redemptions_left": _int_or_none(payload.get("redemptions_left") if "redemptions_left" in payload
                                         else payload.get("redemptionsLeft")),
    }


def create_benefit(tenant_id: str, payload: dict, created_by: str = "") -> dict:
    fields = _normalize(payload)
    bid = new_id("ben")
    item = {
        "tenant_id": tenant_id, "benefit_id": bid, **fields,
        "created_by": (created_by or "").strip().lower() or None,
        "created_at": now_iso(), "updated_at": now_iso(),
    }
    db.put(config.T_ALUMNI_BENEFITS, to_dynamo(item))
    log.info("alumni benefit %s created by %s", bid, item["created_by"])
    return from_dynamo(item)


def update_benefit(tenant_id: str, benefit_id: str, payload: dict) -> dict:
    cur = get_benefit(tenant_id, benefit_id)
    if not cur:
        raise ValueError("That benefit no longer exists.")
    fields = _normalize({**cur, **(payload or {})})
    item = {**cur, **fields, "updated_at": now_iso()}
    db.put(config.T_ALUMNI_BENEFITS, to_dynamo(item))
    return from_dynamo(item)


def delete_benefit(tenant_id: str, benefit_id: str) -> None:
    db.delete(config.T_ALUMNI_BENEFITS, {"tenant_id": tenant_id, "benefit_id": benefit_id})


def get_benefit(tenant_id: str, benefit_id: str) -> dict | None:
    row = db.get(config.T_ALUMNI_BENEFITS, {"tenant_id": tenant_id, "benefit_id": benefit_id})
    return from_dynamo(row) if row else None


def list_benefits(tenant_id: str) -> list[dict]:
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_BENEFITS, tenant_id)]
    rows.sort(key=lambda r: r.get("created_at") or "", reverse=True)
    return rows


def to_app_wire(b: dict, is_redeemed: bool = False) -> dict:
    """Map a stored benefit to the app's Benefit JSON shape."""
    return {
        "id": b.get("benefit_id"),
        "brand": b.get("brand"),
        "title": b.get("title"),
        "description": b.get("description") or "",
        "discountLabel": b.get("discount_label") or "",
        "category": b.get("category") or "lifestyle",
        "expiresAt": b.get("expires_at") or None,
        "logoUrl": b.get("logo_url") or None,
        "brandColorHex": b.get("brand_color_hex") or None,
        "couponCode": b.get("coupon_code") or None,
        "terms": b.get("terms") or "",
        "redeemUrl": b.get("redeem_url") or None,
        "isRedeemed": bool(is_redeemed),
        "isFeatured": bool(b.get("is_featured")),
        "redemptionsLeft": b.get("redemptions_left") if b.get("redemptions_left") is not None else None,
    }


# ── Redemptions (shared with card.py) ────────────────────────────────────────
def redemptions_for_viewer(tenant_id: str, viewer_email: str) -> list[dict]:
    """Raw redemption rows claimed by one member, most recent first."""
    v = (viewer_email or "").strip().lower()
    if not v:
        return []
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_REDEMPTIONS, tenant_id)
            if (from_dynamo(r).get("member_email") or "") == v]
    rows.sort(key=lambda r: r.get("redeemed_at") or "", reverse=True)
    return rows


def _redeemed_benefit_ids(tenant_id: str, viewer_email: str) -> set:
    return {r.get("benefit_id") for r in redemptions_for_viewer(tenant_id, viewer_email)}


def redemption_to_wire(r: dict) -> dict:
    """Map a stored redemption to the app's OfferRedemption JSON shape."""
    return {
        "id": r.get("redemption_id"),
        "benefitId": r.get("benefit_id"),
        "brand": r.get("brand") or "",
        "offerTitle": r.get("offer_title") or "",
        "redeemedAt": r.get("redeemed_at"),
        "channel": r.get("channel") or "app",
        "couponCode": r.get("coupon_code") or None,
        "outlet": r.get("outlet") or None,
    }


def record_redemption(tenant_id: str, benefit: dict, viewer_email: str,
                      channel: str = "app", outlet: str = "") -> dict:
    """Append a redemption row for a benefit and decrement its stock. Returns
    the stored redemption row (not the wire shape)."""
    v = (viewer_email or "").strip().lower()
    if not v:
        raise ValueError("Who's redeeming?")
    rid = new_id("rdm")
    row = {
        "tenant_id": tenant_id, "redemption_id": rid,
        "benefit_id": benefit.get("benefit_id"),
        "member_email": v,
        "brand": benefit.get("brand") or "",
        "offer_title": benefit.get("title") or "",
        "coupon_code": benefit.get("coupon_code") or "",
        "channel": (channel or "app").strip().lower() or "app",
        "outlet": _s(outlet, 160),
        "redeemed_at": now_iso(),
    }
    db.put(config.T_ALUMNI_REDEMPTIONS, to_dynamo(row))
    # Decrement remaining stock when the benefit tracks it.
    left = benefit.get("redemptions_left")
    if left is not None:
        benefit = {**benefit, "redemptions_left": max(0, int(left) - 1), "updated_at": now_iso()}
        db.put(config.T_ALUMNI_BENEFITS, to_dynamo(benefit))
    return from_dynamo(row)


# ── App-facing ───────────────────────────────────────────────────────────────
def list_app_benefits(tenant_id: str, category: str | None = None,
                      featured: bool | None = None, limit: int | None = None,
                      redeemed: bool | None = None, viewer_email: str | None = None) -> list[dict]:
    """Bare JSON array of benefits. `isRedeemed` is set per-viewer from their
    redemptions; `redeemed` (when given) filters by that flag."""
    rows = list_benefits(tenant_id)
    cat = _s(category, 40).lower()
    if cat and cat in BENEFIT_CATEGORIES:
        rows = [r for r in rows if (r.get("category") or "") == cat]
    if featured is not None:
        rows = [r for r in rows if bool(r.get("is_featured")) == bool(featured)]
    mine = _redeemed_benefit_ids(tenant_id, viewer_email or "")
    out = [to_app_wire(r, r.get("benefit_id") in mine) for r in rows]
    if redeemed is not None:
        out = [w for w in out if w["isRedeemed"] == bool(redeemed)]
    if limit:
        out = out[: max(1, min(int(limit), 200))]
    return out


def get_app_benefit(tenant_id: str, benefit_id: str, viewer_email: str | None = None) -> dict | None:
    b = get_benefit(tenant_id, benefit_id)
    if not b:
        return None
    mine = _redeemed_benefit_ids(tenant_id, viewer_email or "")
    return to_app_wire(b, b.get("benefit_id") in mine)


def redeem(tenant_id: str, benefit_id: str, viewer_email: str) -> dict:
    """Member claims a benefit in-app. Writes a redemption and returns the
    updated benefit (now marked isRedeemed)."""
    b = get_benefit(tenant_id, benefit_id)
    if not b:
        raise ValueError("That benefit no longer exists.")
    if b.get("redemptions_left") is not None and int(b.get("redemptions_left")) <= 0:
        raise ValueError("This benefit has no redemptions left.")
    record_redemption(tenant_id, b, viewer_email, channel="app")
    b = get_benefit(tenant_id, benefit_id)  # re-read: stock may have changed
    return to_app_wire(b, True)
