"""
Random live checks DURING the interview (VAPT re-test: deepfakes and injected
streams).

The room scan's live check happens once, before the interview. A real-time
deepfake only has to survive that moment. So before a few randomly chosen
questions (INTERVIEW_LIVE_CHECKS, picked by the server when the interview
starts and never sent to the page) the answer is refused until the candidate
does a random action on camera, and the photo is compared with the identity
photo from the CNIC check: the action must be done, in a live view, by the
same person.

    the answer gate     routes/candidate.py refuses an answer with 428
                        "live_check_required" while one is due
    the page            asks for the challenge, shows it with a countdown,
                        sends one photo, then sends the answer again

A candidate is never stuck: after MAX_TRIES failed tries at one question the
interview goes on, flagged (live_check_failed). A different person is flagged
as face_mismatch, which makes the session non-compliant. Kept in the
interview's integrity record under "live_checks".
"""
import random
import secrets
import time

from app import config, db, storage
from app.interview import integrity, liveness
from app.utils import now_iso

MAX_TRIES = 3
OK = ("PASSED", "UNVERIFIED")


def _state(doc: dict) -> dict:
    return doc.setdefault("live_checks", {"at": None, "items": []})


def _choose(total: int) -> list[int]:
    """Question numbers that get a live check: never the first, at most INTERVIEW_LIVE_CHECKS."""
    pool = list(range(2, total + 1))
    want = max(0, min(config.INTERVIEW_LIVE_CHECKS, len(pool)))
    return sorted(random.SystemRandom().sample(pool, want)) if want else []


def _items_for(st: dict, question: int) -> list[dict]:
    return [i for i in st["items"] if i["question"] == question]


def _settled(st: dict, question: int) -> bool:
    items = _items_for(st, question)
    return (any(i["status"] in OK for i in items)
            or sum(1 for i in items if i["status"] == "FAILED") >= MAX_TRIES)


def due(interview_id: str, question: int, total: int) -> bool:
    """Is a live check owed before this question's answer is taken?"""
    if not config.LIVENESS_REQUIRED or config.INTERVIEW_LIVE_CHECKS <= 0:
        return False
    owed = False

    def apply(doc):
        nonlocal owed
        doc = doc or {"interview_id": interview_id, "events": [], "dropped_events": 0, "created_at": now_iso()}
        st = _state(doc)
        if st["at"] is None:
            st["at"] = _choose(total)
        owed = question in st["at"] and not _settled(st, question)
        return doc

    db.mutate("integrity", interview_id, apply)
    return owed


def issue(interview_id: str, question: int, total: int) -> dict:
    """A new random action for the check owed at this question."""
    if not due(interview_id, question, total):
        raise ValueError("No live check is due right now")
    entry: dict = {}

    def apply(doc):
        nonlocal entry
        st = _state(doc)
        tried = {i["challenge"] for i in _items_for(st, question)}
        choice = random.SystemRandom().choice([k for k in liveness.CHALLENGES if k not in tried])
        entry = {"id": secrets.token_hex(8), "question": question, "challenge": choice,
                 "instruction": liveness.CHALLENGES[choice][0], "issued_t": time.time(),
                 "issued_at": now_iso(), "status": "ISSUED"}
        st["items"].append(entry)
        return doc

    db.mutate("integrity", interview_id, apply)
    return {"challenge_ref": entry["id"], "instruction": entry["instruction"],
            "prepare_seconds": liveness.DEFAULT_PREPARE_SECONDS,
            "seconds": liveness.MAX_RESPONSE_SECONDS}


def _find(doc: dict, ref: str) -> dict | None:
    return next((i for i in _state(doc)["items"] if i["id"] == ref), None)


def respond(interview_id: str, ref: str, jpeg: bytes) -> dict:
    """The photo of the action: timed, judged against the identity photo, recorded."""
    arrived = time.time()
    entry = _find(db.get("integrity", interview_id) or {}, ref)
    if not entry or entry["status"] != "ISSUED":
        raise ValueError("Unknown or already answered live check — ask for a new one")
    key = f"interviews/{interview_id}/live-checks/q{entry['question']}-{entry['id']}.jpg"
    storage.put_bytes(key, jpeg)
    timing = liveness.timing_problem(entry, arrived)
    if timing:
        verdict = {"status": "FAILED", "reason": timing,
                   "notes": "Too quick to be a person reacting." if timing == "too_fast" else "Too late."}
    else:
        ref_key = liveness.reference_key(db.get("screening_logs", interview_id) or {})
        reference = storage.get_bytes(ref_key) if ref_key and storage.exists(ref_key) else None
        verdict = liveness.judge(entry["challenge"], jpeg, reference=reference)

    def apply(doc):
        e = _find(doc, ref)
        if not e or e["status"] != "ISSUED":
            raise ValueError("Unknown or already answered live check — ask for a new one")
        e.update({"status": verdict["status"], "reason": verdict.get("reason"),
                  "notes": verdict.get("notes", ""), "key": key, "answered_at": now_iso(),
                  "seconds": round(arrived - e["issued_t"], 1)})
        return doc

    doc = db.mutate("integrity", interview_id, apply)
    if verdict.get("reason") == "different_person":
        integrity.add_event_once(interview_id, "face_mismatch",
                                 {"when": f"live check before question {entry['question']}"})
    elif verdict["status"] == "FAILED":
        integrity.add_event_once(interview_id, "live_check_failed",
                                 {"question": entry["question"], "reason": verdict.get("reason", "")})
    if verdict["status"] == "UNVERIFIED":
        integrity.add_event_once(interview_id, "liveness_unverified", {"when": "during the interview"})
    st = _state(doc)
    return {"status": verdict["status"], "done": _settled(st, entry["question"]),
            "tries_left": max(0, MAX_TRIES - sum(1 for i in _items_for(st, entry["question"])
                                                  if i["status"] == "FAILED"))}


def for_admin(interview_id: str) -> list[dict]:
    st = ((db.get("integrity", interview_id) or {}).get("live_checks") or {})
    out = []
    for i in st.get("items", []):
        url = storage.signed_url(i["key"]) if i.get("key") and storage.exists(i["key"]) else None
        out.append({**{k: v for k, v in i.items() if k not in ("key", "issued_t")}, "url": url})
    return out
