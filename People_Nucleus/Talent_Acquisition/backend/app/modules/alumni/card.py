"""
Alumni App membership card & partner redemptions.

Every member carries a digital membership card (one row per member, keyed by
email). The app shows the card and rotates a short-lived QR token the member
presents at a partner outlet; the partner's point-of-sale app validates the
token and records the redemption. Admins can view cards and suspend/revoke them.

Stored internally in snake_case; app-facing reads map to the mobile app's
AlumniCard / OfferRedemption / CardValidationResult / PartnerStats wire shapes.
"""
import logging
import uuid
from datetime import datetime, timedelta, timezone

from app.core import config
from app.core.utils import now_iso, to_dynamo, from_dynamo
from app.db import facade as db
from app.modules.alumni import benefits as benefits_mod

log = logging.getLogger("moxiv.alumni.card")

CARD_STATUSES = {"active", "suspended", "revoked", "expired"}
TOKEN_TTL_SECONDS = 60


def _s(v, n: int = 2000) -> str:
    return str(v or "").strip()[:n]


def _iso_in(seconds: int) -> str:
    return (datetime.now(timezone.utc).replace(microsecond=0)
            + timedelta(seconds=seconds)).isoformat()


def _gen_card_number() -> str:
    h = uuid.uuid4().hex.upper()
    return f"JWC-{h[0:4]}-{h[4:8]}-{h[8:12]}"


def _gen_token() -> str:
    return uuid.uuid4().hex


# ── Card storage ─────────────────────────────────────────────────────────────
def _get(tenant_id: str, email: str) -> dict | None:
    e = (email or "").strip().lower()
    if not e:
        return None
    row = db.get(config.T_ALUMNI_CARD, {"tenant_id": tenant_id, "email": e})
    return from_dynamo(row) if row else None


def _effective_status(card: dict) -> str:
    status = (card.get("status") or "active").lower()
    if status not in CARD_STATUSES:
        status = "active"
    exp = card.get("expires_at") or ""
    if status == "active" and exp and exp < now_iso():
        return "expired"
    return status


def get_or_issue_card(tenant_id: str, email: str, name: str = "") -> dict:
    """Return the member's card, creating it on first access."""
    e = (email or "").strip().lower()
    if not e:
        raise ValueError("A member email is required.")
    card = _get(tenant_id, e)
    if not card:
        year = datetime.now(timezone.utc).year
        card = {
            "tenant_id": tenant_id, "email": e,
            "card_number": _gen_card_number(),
            "member_name": _s(name, 200) or e.split("@")[0],
            "member_since_year": year,
            "status": "active",
            "issued_at": now_iso(),
            "expires_at": _iso_in(365 * 24 * 3600 * 3),  # three years
            "qr_token": _gen_token(),
            "token_expires_at": _iso_in(TOKEN_TTL_SECONDS),
            "tier": "classic",
            "avatar_url": "",
            "last_designation": "",
            "created_at": now_iso(), "updated_at": now_iso(),
        }
        db.put(config.T_ALUMNI_CARD, to_dynamo(card))
        log.info("alumni card issued for %s", e)
        card = from_dynamo(card)
    elif name and not card.get("member_name"):
        card = {**card, "member_name": _s(name, 200), "updated_at": now_iso()}
        db.put(config.T_ALUMNI_CARD, to_dynamo(card))
    return card


def rotate_token(tenant_id: str, email: str) -> dict:
    """Issue a fresh QR token (valid for 60s) and return the updated card."""
    card = get_or_issue_card(tenant_id, email)
    card = {**card, "qr_token": _gen_token(),
            "token_expires_at": _iso_in(TOKEN_TTL_SECONDS), "updated_at": now_iso()}
    db.put(config.T_ALUMNI_CARD, to_dynamo(card))
    return to_app_wire(card)


def to_app_wire(c: dict) -> dict:
    """Map a stored card to the app's AlumniCard JSON shape."""
    return {
        "cardNumber": c.get("card_number"),
        "memberName": c.get("member_name") or "",
        "memberSinceYear": int(c.get("member_since_year") or datetime.now(timezone.utc).year),
        "status": _effective_status(c),
        "issuedAt": c.get("issued_at"),
        "expiresAt": c.get("expires_at") or None,
        "qrToken": c.get("qr_token"),
        "tokenExpiresAt": c.get("token_expires_at") or None,
        "tier": c.get("tier") or "classic",
        "avatarUrl": c.get("avatar_url") or None,
        "lastDesignation": c.get("last_designation") or None,
    }


def list_redemptions(tenant_id: str, email: str) -> list[dict]:
    """Bare JSON array of the member's OfferRedemptions, most recent first."""
    return [benefits_mod.redemption_to_wire(r)
            for r in benefits_mod.redemptions_for_viewer(tenant_id, email)]


# ── Partner side (still behind the shared-secret app guard) ───────────────────
def _find_by_token(tenant_id: str, token: str) -> dict | None:
    t = (token or "").strip()
    if not t:
        return None
    for raw in db.tenant_query(config.T_ALUMNI_CARD, tenant_id):
        row = from_dynamo(raw)
        if row.get("qr_token") == t:
            return row
    return None


def _mask(card_number: str) -> str:
    cn = card_number or ""
    tail = cn[-4:] if len(cn) >= 4 else cn
    return f"•••• {tail}" if tail else ""


def _eligible_offer_ids(tenant_id: str, email: str) -> list[str]:
    """Benefits the member can still redeem: in stock and not already claimed."""
    claimed = {r.get("benefit_id") for r in benefits_mod.redemptions_for_viewer(tenant_id, email)}
    out = []
    for b in benefits_mod.list_benefits(tenant_id):
        left = b.get("redemptions_left")
        if left is not None and int(left) <= 0:
            continue
        if b.get("benefit_id") in claimed:
            continue
        out.append(b.get("benefit_id"))
    return out


def validate(tenant_id: str, token: str) -> dict:
    """Validate a presented QR token. Returns a CardValidationResult."""
    card = _find_by_token(tenant_id, token)
    if not card:
        return {"isValid": False, "message": "Card not recognised.",
                "memberFirstName": None, "maskedCardNumber": None, "eligibleOfferIds": []}
    if (card.get("token_expires_at") or "") < now_iso():
        return {"isValid": False, "message": "This code has expired. Ask the member to refresh.",
                "memberFirstName": None, "maskedCardNumber": _mask(card.get("card_number")),
                "eligibleOfferIds": []}
    status = _effective_status(card)
    if status != "active":
        return {"isValid": False, "message": f"This membership is {status}.",
                "memberFirstName": None, "maskedCardNumber": _mask(card.get("card_number")),
                "eligibleOfferIds": []}
    first = (card.get("member_name") or card.get("email") or "").split(" ")[0].split("@")[0]
    return {
        "isValid": True,
        "message": "Valid membership.",
        "memberFirstName": first or None,
        "maskedCardNumber": _mask(card.get("card_number")),
        "eligibleOfferIds": _eligible_offer_ids(tenant_id, card.get("email")),
    }


def partner_redeem(tenant_id: str, token: str, benefit_id: str, outlet: str = "") -> dict:
    """A partner outlet redeems an offer against a presented token. Writes a
    redemption and returns the OfferRedemption."""
    card = _find_by_token(tenant_id, token)
    if not card:
        raise ValueError("Card not recognised.")
    if (card.get("token_expires_at") or "") < now_iso():
        raise ValueError("This code has expired. Ask the member to refresh.")
    if _effective_status(card) != "active":
        raise ValueError("This membership is not active.")
    b = benefits_mod.get_benefit(tenant_id, benefit_id)
    if not b:
        raise ValueError("That offer no longer exists.")
    if b.get("redemptions_left") is not None and int(b.get("redemptions_left")) <= 0:
        raise ValueError("This offer has no redemptions left.")
    row = benefits_mod.record_redemption(tenant_id, b, card.get("email"),
                                         channel="partner", outlet=outlet)
    return benefits_mod.redemption_to_wire(row)


def partner_stats(tenant_id: str, partner_name: str | None = None) -> dict:
    """Point-of-sale summary for a partner. Counts partner-channel redemptions,
    optionally narrowed to one brand."""
    brand = _s(partner_name, 160).lower()
    today = now_iso()[:10]
    month = now_iso()[:7]
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_REDEMPTIONS, tenant_id)]
    rows = [r for r in rows if (r.get("channel") or "") == "partner"]
    if brand:
        rows = [r for r in rows if (r.get("brand") or "").lower() == brand]
    rows.sort(key=lambda r: r.get("redeemed_at") or "", reverse=True)
    scans_today = sum(1 for r in rows if (r.get("redeemed_at") or "")[:10] == today)
    this_month = [r for r in rows if (r.get("redeemed_at") or "")[:7] == month]
    unique_members = len({r.get("member_email") for r in this_month if r.get("member_email")})
    return {
        "partnerName": _s(partner_name, 160) or None,
        "scansToday": scans_today,
        "redemptionsThisMonth": len(this_month),
        "uniqueMembersThisMonth": unique_members,
        "recent": [benefits_mod.redemption_to_wire(r) for r in rows[:20]],
    }


# ── Admin ────────────────────────────────────────────────────────────────────
def list_cards(tenant_id: str) -> list[dict]:
    """Read-only admin list of issued cards (stored snake_case shape)."""
    rows = [from_dynamo(r) for r in db.tenant_query(config.T_ALUMNI_CARD, tenant_id)]
    for r in rows:
        r["status"] = _effective_status(r)
    rows.sort(key=lambda r: r.get("issued_at") or "", reverse=True)
    return rows


def set_card_status(tenant_id: str, email: str, status: str) -> dict:
    """Suspend / revoke / reactivate a member's card."""
    card = _get(tenant_id, email)
    if not card:
        raise ValueError("No card for that member.")
    status = (status or "").strip().lower()
    if status not in CARD_STATUSES:
        raise ValueError(f"Status must be one of: {', '.join(sorted(CARD_STATUSES))}.")
    card = {**card, "status": status, "updated_at": now_iso()}
    db.put(config.T_ALUMNI_CARD, to_dynamo(card))
    return from_dynamo(card)
