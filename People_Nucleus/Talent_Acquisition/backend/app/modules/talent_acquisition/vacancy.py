"""
A requisition's vacancy, as three separate facts (review: "1 Headcount",
"Replacement" and "Resignation" were shown as unexplained tags):

  people to hire           how many people (one job can have several openings)
  type of vacancy          a new position, a replacement, or intern / contractual
  reason for replacement   why an existing position became empty; only for a
                           replacement (resignation, termination, transfer...)

New requisitions store `vacancy_type` and `replacement_reason`. Older ones only
have the mixed fields `hiring_type` (new_headcount | backfill | resignation)
and `reason_for_hiring` ("New headcount" | "Replacement" | "Backfill" |
"Intern/Contractual"), so `describe()` reads those too and never guesses a
reason that wasn't recorded. The frontend mirror is src/lib/vacancy.ts.
"""
import re

NEW, REPLACEMENT, INTERN = "new_position", "replacement", "intern_contract"
VACANCY_TYPES = {NEW: "New position", REPLACEMENT: "Replacement", INTERN: "Intern / contractual"}

RESIGNATION, TERMINATION, TRANSFER, OTHER = "resignation", "termination", "transfer", "other"
REPLACEMENT_REASONS = {RESIGNATION: "Resignation", TERMINATION: "Termination",
                       TRANSFER: "Transfer or promotion", OTHER: "Other"}


def _key(v) -> str:
    return re.sub(r"[^a-z]+", "_", str(v or "").strip().lower()).strip("_")


def vacancy_type(value) -> str | None:
    """A type key from a key, a label or an older value; None if unknown."""
    k = _key(value)
    if not k:
        return None
    if k in VACANCY_TYPES:
        return k
    if k in ("new", "new_headcount", "new_position", "new_role", "headcount", "growth"):
        return NEW
    if k in ("replacement", "backfill", "resignation", "resignation_replacement", "replace"):
        return REPLACEMENT
    if k.startswith("intern") or "contract" in k:
        return INTERN
    return None


def replacement_reason(value) -> str | None:
    k = _key(value)
    if not k:
        return None
    if k in REPLACEMENT_REASONS:
        return k
    if k.startswith("resign") or k in ("left", "quit"):
        return RESIGNATION
    if k.startswith("terminat") or k in ("fired", "dismissed", "dismissal"):
        return TERMINATION
    if "transfer" in k or "promot" in k or k in ("moved", "internal_move"):
        return TRANSFER
    return OTHER


def describe(req: dict) -> dict:
    """The three facts for any requisition, old or new."""
    r = req or {}
    try:
        people = max(1, int(float(r.get("headcount") or 1)))
    except (TypeError, ValueError):
        people = 1
    vt = vacancy_type(r.get("vacancy_type"))
    if not vt:
        reason_old, type_old = _key(r.get("reason_for_hiring")), _key(r.get("hiring_type"))
        if reason_old.startswith("intern") or "contract" in reason_old:
            vt = INTERN
        elif (type_old in ("backfill", "resignation") or reason_old in ("replacement", "backfill")
              or r.get("resignation_id")):
            vt = REPLACEMENT
        else:
            vt = NEW
    reason = None
    if vt == REPLACEMENT:
        reason = replacement_reason(r.get("replacement_reason"))
        if not reason and (_key(r.get("hiring_type")) == "resignation" or r.get("resignation_id")):
            reason = RESIGNATION
    return {
        "people_to_hire": people,
        "vacancy_type": vt, "vacancy_type_label": VACANCY_TYPES[vt],
        "replacement_reason": reason,
        # A replacement with no recorded reason says so; it is never guessed.
        "replacement_reason_label": (REPLACEMENT_REASONS[reason] if reason
                                     else "Not recorded" if vt == REPLACEMENT else None),
        "replacing": (r.get("replacement_details") or "").strip() or None if vt == REPLACEMENT else None,
    }


def normalize(payload: dict) -> dict:
    """The vacancy fields to store for a new or edited requisition. Accepts the
    new fields or the older ones (the chat and older clients still send
    those), and keeps the older fields consistent for code that reads them."""
    d = describe({
        "headcount": payload.get("headcount"),
        "vacancy_type": payload.get("vacancy_type"),
        "replacement_reason": payload.get("replacement_reason"),
        "reason_for_hiring": payload.get("reason_for_hiring"),
        "hiring_type": payload.get("hiring_type"),
        "resignation_id": payload.get("resignation_id"),
        "replacement_details": payload.get("replacement_details"),
    })
    vt, reason = d["vacancy_type"], d["replacement_reason"]
    return {
        "headcount": d["people_to_hire"],
        "vacancy_type": vt,
        "replacement_reason": reason,
        # Older fields, derived, so nothing that reads them changes meaning.
        "hiring_type": ("resignation" if reason == RESIGNATION and payload.get("resignation_id")
                        else "backfill" if vt == REPLACEMENT else "new_headcount"),
        "reason_for_hiring": {NEW: "New headcount", REPLACEMENT: "Replacement", INTERN: "Intern/Contractual"}[vt],
    }


def summary(req: dict) -> str:
    """One line for emails and prompts: 'People to hire: 1 · Type of vacancy:
    Replacement · Reason for replacement: Resignation'."""
    d = describe(req)
    parts = [f"People to hire: {d['people_to_hire']}", f"Type of vacancy: {d['vacancy_type_label']}"]
    if d["replacement_reason_label"]:
        parts.append(f"Reason for replacement: {d['replacement_reason_label']}")
    return " · ".join(parts)
