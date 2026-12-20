"""
Environment verification: before the interview starts, a short spoken camera
routine photographs the candidate's surroundings so a reviewer (and the AI
photo check) can look for notes, second screens or another person nearby:

    move the camera to your right → to your left → upward → downward

Each move must actually be performed before the next one begins, and a photo
is taken at the end of each.

The rotation itself is measured in the browser (see env-scan.ts) — a laptop
has no orientation sensor, so movement is estimated from how far the scene
pans across the camera. This module is the server side: it keeps the SCREENING
LOG, an append-only audit trail of every step (button click, start, movement,
each capture with its timestamp, no-movement failures, timeouts, final status),
and decides whether the interview may begin.

Timestamps are the server's clock; the browser's own time is kept alongside
as `client_ts` but is never trusted on its own.
"""
import time

from app import db, media_check, storage
from app.interview import integrity, liveness
from app.utils import now_iso

# The positions photographed, in order, with their label in the log.
POSITIONS = {"right": "camera right", "left": "camera left", "up": "camera up", "down": "camera down"}
# Labels for positions an earlier version of the routine used, so old logs still read.
_LEGACY = {"90": "90°", "180": "180°", "270": "270°", "360": "360°"}
LABELS = {**POSITIONS, **_LEGACY}

# After this many failed or incomplete attempts the candidate may continue
# anyway. The interview is then flagged, never silently passed — a candidate
# whose camera genuinely cannot do the scan must not be locked out, and the
# reviewer still sees every failed attempt and every image.
ATTEMPTS_BEFORE_CONTINUE = 3

# Server-side checks before a scan may pass (VAPT VULN-003 / VULN-004). The
# browser's own "passed" means nothing: the server decides from what it holds.
# A real scan of four directions takes several seconds; four photos uploaded
# back to back did not come from a camera being turned.
MIN_SCAN_SECONDS = 4.0
# Four directions that all give (nearly) the same picture: a static or looped
# feed, not a camera being turned. Distance between 64-bit frame hashes.
STATIC_FRAME_DISTANCE = 6
STATIC_PAIRS_NEEDED = 5          # of the 6 pairs between four photos

MAX_EVENTS = 500

# Canonical wording for each event, so the log reads the same whatever the
# browser sends. {n} is the attempt number.
MESSAGES = {
    "start_clicked": "Start Environment Verification button clicked",
    "verification_started": "Environment verification started (attempt {n})",
    "movement_detected": "Camera movement detected",
    "step_completed": "Required movement completed",
    "image_captured": "Image captured",
    "no_movement": "Environment verification failed – no camera movement detected.",
    "too_fast": "Camera moved too fast — candidate asked to slow down",
    "step_started": "Instruction given",
    "wrong_direction": "Camera moved in the wrong direction",
    "instruction_repeated": "Required movement not detected yet — instruction repeated",
    "direction_calibrated": "Direction calibrated — the candidate's first movement defines “right”",
    "attempt_incomplete": "Environment verification incomplete (attempt {n})",
    "verification_passed": "Environment verification passed — every required movement photographed",
    "continued_unverified": "Candidate continued without a completed environment verification",
    "camera_unavailable": "Camera unavailable during environment verification",
    "camera_info": "Camera in use reported",
    "virtual_camera_detected": "Virtual camera detected — the scan cannot pass with it",
    "verification_refused": "Environment verification refused by the server",
    "liveness_issued": "Live check given",
    "liveness_result": "Live check result",
}
CLIENT_EVENTS = {"start_clicked", "verification_started", "movement_detected",
                 "no_movement", "too_fast", "attempt_incomplete", "camera_unavailable",
                 "step_started", "wrong_direction", "instruction_repeated",
                 "direction_calibrated", "camera_info"}


class EnvironmentError(ValueError):
    """A request that doesn't fit the verification's current state (409)."""


def _empty(interview_id: str) -> dict:
    return {
        "interview_id": interview_id,
        "created_at": now_iso(),
        "environment": {"status": "NOT_STARTED", "attempts": 0, "failed_attempts": 0,
                        "started_at": None, "completed_at": None, "positions_completed": []},
        "events": [],
        "captures": [],
    }


def get(interview_id: str) -> dict:
    return db.get("screening_logs", interview_id) or _empty(interview_id)


def status(interview_id: str) -> str:
    return get(interview_id)["environment"]["status"]


def _append(doc: dict, kind: str, attempt: int | None, data: dict | None = None,
            client_ts: str | None = None, message: str | None = None) -> dict:
    event = {
        "ts": now_iso(),
        "type": kind,
        "message": message or MESSAGES.get(kind, kind).format(n=attempt),
        "attempt": attempt,
        "data": data or {},
    }
    if client_ts:
        event["client_ts"] = str(client_ts)[:40]
    if len(doc["events"]) < MAX_EVENTS:
        doc["events"].append(event)
    return event


def _clean(data: dict | None) -> dict:
    """Small, flat, stringly-bounded metadata — the browser supplies it."""
    out = {}
    for k, v in list((data or {}).items())[:8]:
        if isinstance(v, (int, float, bool)) or v is None:
            out[str(k)[:32]] = v
        elif isinstance(v, list):
            out[str(k)[:32]] = [x for x in v[:8] if isinstance(x, (int, float))]
        else:
            out[str(k)[:32]] = str(v)[:120]
    return out


def record_event(interview_id: str, kind: str, attempt: int, data: dict | None = None,
                 client_ts: str | None = None) -> dict:
    if kind not in CLIENT_EVENTS:
        raise EnvironmentError(f"unknown event type: {kind}")
    data = _clean(data)
    newly_virtual = None

    def apply(doc):
        nonlocal newly_virtual
        doc = doc or _empty(interview_id)
        env = doc["environment"]
        if env["status"] in ("PASSED", "FAILED"):
            raise EnvironmentError("Environment verification is already finished")
        if kind == "verification_started":
            env.update({"status": "IN_PROGRESS", "attempts": max(env["attempts"], attempt),
                        "positions_completed": []})
            env["started_at"] = env["started_at"] or now_iso()
        if kind == "camera_info":
            # The camera the browser is using, checked here against known
            # virtual-camera software (VAPT VULN-003). With one in use the scan
            # cannot pass; switching to a real camera clears it.
            label = str(data.get("label") or "").strip()[:120]
            env["camera_label"] = label or "(no name reported)"
            if integrity.is_virtual_camera(label):
                env["virtual_camera"] = label
                newly_virtual = label
                _append(doc, "virtual_camera_detected", attempt, {"label": label},
                        message=f"Virtual camera detected: “{label}” — the scan cannot pass with it")
            else:
                env["virtual_camera"] = None
        if kind == "attempt_incomplete":
            # Only an attempt the server saw start counts, and each one once:
            # three made-up "incomplete" events are not three real attempts.
            started = _started(doc, attempt)
            counted = env.setdefault("failed_attempt_ids", [])
            if not started or attempt in counted:
                _append(doc, kind, attempt, data, client_ts,
                        message=f"Incomplete report for attempt {attempt} ignored — "
                                + ("that attempt never started" if not started else "already counted"))
                return doc
            counted.append(attempt)
        extra = {}
        instruction = str(data.get("instruction") or "").strip()
        if kind == "step_started" and instruction:
            extra["message"] = f"Instruction given: “{instruction}”"
        elif kind == "instruction_repeated" and instruction:
            extra["message"] = f"Required movement not detected yet — instruction repeated: “{instruction}”"
        elif kind == "wrong_direction":
            extra["message"] = ("Camera moved in the wrong direction"
                                + (f" — expected: {data['expected']}" if data.get("expected") else ""))
        elif kind == "attempt_incomplete":
            env["failed_attempts"] += 1
            done = [c.get("label") or LABELS.get(_pos(c), _pos(c)) for c in _ordered(doc["captures"], attempt)]
            reason = data.get("reason") or "not completed"
            extra["message"] = (f"Environment verification incomplete (attempt {attempt}) — "
                                f"{reason}; completed: {', '.join(done) or 'none'}")
        _append(doc, kind, attempt, data, client_ts, **extra)
        return doc

    doc = db.mutate("screening_logs", interview_id, apply)
    if newly_virtual:
        integrity.add_event(interview_id, "virtual_camera",
                            {"camera": newly_virtual, "when": "room scan"})
    return summary(doc)


def _started(doc: dict, attempt: int) -> bool:
    return any(e.get("type") == "verification_started" and e.get("attempt") == attempt
               for e in doc["events"])


def _pos(c: dict) -> str:
    return str(c.get("position") or c.get("angle") or "")


def _rank(position: str) -> int:
    order = list(POSITIONS) + list(_LEGACY)
    return order.index(position) if position in order else len(order)


def _ordered(captures: list[dict], attempt: int) -> list[dict]:
    return sorted((c for c in captures if c["attempt"] == attempt), key=lambda c: _rank(_pos(c)))


def record_capture(interview_id: str, attempt: int, position: str, image: bytes,
                   estimated_degrees: float | None, client_ts: str | None = None,
                   camera_label: str | None = None) -> dict:
    cam = str(camera_label or "").strip()[:120]
    newly_virtual = None
    if position not in POSITIONS:
        raise EnvironmentError(f"position must be one of: {', '.join(POSITIONS)}")
    if status(interview_id) in ("PASSED", "FAILED"):
        raise EnvironmentError("Environment verification is already finished")
    if not _started(get(interview_id), attempt):
        raise EnvironmentError("Start the environment verification before taking photos")
    label = POSITIONS[position]
    key = f"interviews/{interview_id}/environment/attempt-{attempt}-{position}.jpg"
    # Fingerprint of the frame, kept with the capture, so the server can tell a
    # static feed (the same picture in every direction) without the browser.
    try:
        fingerprint = media_check.frame_hash(image)
    except Exception:  # noqa: BLE001 — the route already decoded it; never fail on this
        fingerprint = None
    storage.put_bytes(key, image)

    def apply(doc):
        nonlocal newly_virtual
        doc = doc or _empty(interview_id)
        env = doc["environment"]
        if env["status"] in ("PASSED", "FAILED"):
            raise EnvironmentError("Environment verification is already finished")
        ts = now_iso()
        # One image per position per attempt; a retry of the same capture replaces it.
        doc["captures"] = [c for c in doc["captures"]
                           if not (c["attempt"] == attempt and _pos(c) == position)]
        doc["captures"].append({
            "attempt": attempt, "position": position, "label": label, "key": key, "ts": ts,
            "t": time.time(), "hash": fingerprint,
            "estimated_degrees": estimated_degrees, "status": "CAPTURED",
            **({"client_ts": str(client_ts)[:40]} if client_ts else {}),
            **({"camera": cam} if cam else {}),
        })
        if cam:
            # The camera that took this photo: same check as camera_info, so a
            # lost camera_info report never fails an honest scan.
            env["camera_label"] = cam
            if integrity.is_virtual_camera(cam):
                if env.get("virtual_camera") != cam:
                    newly_virtual = cam
                    _append(doc, "virtual_camera_detected", attempt, {"label": cam},
                            message=f"Virtual camera detected: “{cam}” — the scan cannot pass with it")
                env["virtual_camera"] = cam
            else:
                env["virtual_camera"] = None
        env["positions_completed"] = [_pos(c) for c in _ordered(doc["captures"], attempt)]
        _append(doc, "step_completed", attempt, {"position": position},
                client_ts, message=f"Required movement completed: {label}")
        _append(doc, "image_captured", attempt,
                {"position": position, "measured": estimated_degrees},
                client_ts, message=f"Image captured at {label} — saved for review")
        return doc

    doc = db.mutate("screening_logs", interview_id, apply)
    if newly_virtual:
        integrity.add_event(interview_id, "virtual_camera",
                            {"camera": newly_virtual, "when": "room scan"})
    return summary(doc)


def _static_feed(captures: list[dict]) -> bool:
    """Four directions, (nearly) one picture: the camera never really turned."""
    hashes = [c.get("hash") for c in captures if isinstance(c.get("hash"), int)]
    if len(hashes) < len(POSITIONS):
        return False
    pairs = [(a, b) for i, a in enumerate(hashes) for b in hashes[i + 1:]]
    same = sum(1 for a, b in pairs if media_check.hash_distance(a, b) <= STATIC_FRAME_DISTANCE)
    return same >= STATIC_PAIRS_NEEDED


def _refusal(doc: dict, attempt: int) -> str | None:
    """Why this attempt may not pass, judged only from what the server holds."""
    env = doc["environment"]
    if not _started(doc, attempt):
        return "This verification attempt was never started"
    if env.get("virtual_camera"):
        return (f"A virtual camera (“{env['virtual_camera']}”) is in use. Use your laptop's "
                "built-in camera or a USB webcam, then try again")
    if not env.get("camera_label"):
        return "The camera in use was not reported — reload the page and try again"
    captures = _ordered(doc["captures"], attempt)
    have = {_pos(c) for c in captures}
    missing = [POSITIONS[p] for p in POSITIONS if p not in have]
    if missing:
        return f"Not every required movement was completed yet (missing {', '.join(missing)})"
    times = [c["t"] for c in captures if isinstance(c.get("t"), (int, float))]
    if len(times) == len(POSITIONS) and max(times) - min(times) < MIN_SCAN_SECONDS:
        return "The photos arrived too quickly to come from turning the camera — please try again"
    if _static_feed(captures):
        return "Every direction shows the same picture — the camera must actually turn. Please try again"
    if liveness.required():
        if not liveness.identity_ok(doc):
            return "The identity check wasn't completed — hold your CNIC next to your face when asked"
        need = liveness.needed(doc)
        if liveness.passed_count(doc, attempt) < need:
            return ("The live check wasn't completed — follow the on-screen action when asked"
                    + (" (two actions are needed this time)" if need > 1 else ""))
    return None


# ── Live check (VAPT VULN-003: injected or prerecorded video) ─────────────
def liveness_challenge(interview_id: str, attempt: int) -> dict:
    """A random action for the candidate to do now, chosen by the server."""
    issued: dict = {}

    def apply(doc):
        nonlocal issued
        doc = doc or _empty(interview_id)
        if doc["environment"]["status"] in ("PASSED", "FAILED"):
            raise EnvironmentError("Environment verification is already finished")
        if not _started(doc, attempt):
            raise EnvironmentError("Start the environment verification first")
        have = {_pos(c) for c in _ordered(doc["captures"], attempt)}
        if any(p not in have for p in POSITIONS):
            raise EnvironmentError("Finish the four camera moves before the live check")
        try:
            issued = liveness.issue(doc, attempt)
        except ValueError as exc:
            raise EnvironmentError(str(exc))
        _append(doc, "liveness_issued", attempt, {"challenge": issued["challenge"]},
                message=f"Live check given (attempt {attempt}): “{issued['instruction']}”")
        return doc

    doc = db.mutate("screening_logs", interview_id, apply)
    return {"challenge_ref": issued["id"], "instruction": issued["instruction"],
            "kind": "identity" if issued["challenge"] == liveness.IDENTITY else "action",
            "prepare_seconds": liveness.prepare_seconds(issued["challenge"]),
            "seconds": liveness.MAX_RESPONSE_SECONDS,
            "needed": liveness.needed(doc), "passed": liveness.passed_count(doc, attempt)}


def liveness_response(interview_id: str, attempt: int, challenge_ref: str, image: bytes) -> dict:
    """The photo of the action: timed and judged on the server."""
    arrived = time.time()
    entry = liveness.find(get(interview_id), attempt, challenge_ref)
    if not entry:
        raise EnvironmentError("Unknown live check — ask for a new one")
    if entry["status"] != "ISSUED":
        raise EnvironmentError("This live check was already answered — ask for a new one")
    timing = liveness.timing_problem(entry, arrived)
    key = liveness.store_photo(interview_id, entry, image)
    is_identity = entry["challenge"] == liveness.IDENTITY
    if timing:
        verdict = {"status": "FAILED", "reason": timing,
                   "notes": "The photo came back too quickly to be a person reacting."
                   if timing == "too_fast" else "The photo came back too late."}
    elif is_identity:
        booked = ((db.get("interviews", interview_id) or {}).get("candidate") or {}).get("cnic", "")
        verdict = liveness.judge_identity(image, booked)
    else:
        verdict = liveness.judge(entry["challenge"], image)
    first_failure = False

    def apply(doc):
        nonlocal first_failure
        e = liveness.find(doc, attempt, challenge_ref)
        if not e or e["status"] != "ISSUED":
            raise EnvironmentError("This live check was already answered — ask for a new one")
        first_failure = (verdict["status"] == "FAILED" and not is_identity
                         and not any(c.get("status") == "FAILED" and c["challenge"] != liveness.IDENTITY
                                     for c in doc.get("liveness", [])))
        e.update({"status": verdict["status"], "reason": verdict.get("reason"),
                  "notes": verdict.get("notes", ""), "key": key, "answered_at": now_iso(),
                  "seconds": round(arrived - e["issued_t"], 1)})
        word = {"PASSED": "PASSED", "FAILED": "FAILED",
                "UNVERIFIED": "could not be checked automatically (flagged for review)"}[verdict["status"]]
        what = "Identity check (CNIC)" if is_identity else "Live check"
        _append(doc, "liveness_result", attempt,
                {"challenge": e["challenge"], "status": verdict["status"], "seconds": e["seconds"],
                 "reason": verdict.get("reason") or ""},
                message=f"{what} {word} — “{e['instruction']}” "
                        f"({e['seconds']} s){': ' + e['notes'] if e['notes'] else ''}")
        return doc

    doc = db.mutate("screening_logs", interview_id, apply)
    if first_failure:
        integrity.add_event(interview_id, "liveness_failed",
                            {"challenge": entry["challenge"], "reason": verdict.get("reason", "")})
    if is_identity and verdict.get("reason") in ("face_mismatch", "card_number_mismatch"):
        # The person, or the card, is not who the interview was booked for.
        integrity.add_event_once(interview_id, "identity_failed", {"reason": verdict["reason"]})
    if verdict["status"] == "UNVERIFIED":
        integrity.add_event(interview_id, "liveness_unverified", {"challenge": entry["challenge"]})
    return {"status": verdict["status"], "kind": "identity" if is_identity else "action",
            "needed": liveness.needed(doc), "passed": liveness.passed_count(doc, attempt),
            "more_needed": liveness.more_needed(doc, attempt)}


def complete(interview_id: str, attempt: int) -> dict:
    """
    Pass the verification — only if the SERVER is satisfied with this attempt
    (VAPT VULN-004): it started, a real (non-virtual) camera was reported, every
    position was photographed with a decodable frame, the photos came in over
    a plausible time, and they are not one static picture. A refused attempt is
    logged and counts as a failed attempt; the browser's view of the outcome is
    never trusted, and the interview itself checks this status before it starts.
    """
    refused: str | None = None

    def apply(doc):
        nonlocal refused
        doc = doc or _empty(interview_id)
        env = doc["environment"]
        if env["status"] == "PASSED":
            return doc
        if env["status"] == "FAILED":
            raise EnvironmentError("Environment verification is already finished")
        refused = _refusal(doc, attempt)
        if refused:
            counted = env.setdefault("failed_attempt_ids", [])
            if _started(doc, attempt) and attempt not in counted:
                counted.append(attempt)
                env["failed_attempts"] += 1
            _append(doc, "verification_refused", attempt, {"reason": refused[:120]},
                    message=f"Environment verification refused (attempt {attempt}) — {refused}")
            return doc
        env.update({"status": "PASSED", "completed_at": now_iso(),
                    "positions_completed": list(POSITIONS), "passed_attempt": attempt})
        _append(doc, "verification_passed", attempt, {},
                message=f"Environment verification PASSED on attempt {attempt} — every required "
                        f"movement completed and photographed ({', '.join(POSITIONS.values())})")
        return doc

    doc = db.mutate("screening_logs", interview_id, apply)
    if refused:
        raise EnvironmentError(refused)
    return summary(doc)


def continue_unverified(interview_id: str) -> dict:
    """Let a candidate through after repeated failures — recorded as FAILED."""
    def apply(doc):
        doc = doc or _empty(interview_id)
        env = doc["environment"]
        if env["status"] in ("PASSED", "FAILED"):
            return doc
        if env["failed_attempts"] < ATTEMPTS_BEFORE_CONTINUE:
            raise EnvironmentError(
                f"Please try the verification at least {ATTEMPTS_BEFORE_CONTINUE} times first")
        env.update({"status": "FAILED", "completed_at": now_iso()})
        _append(doc, "continued_unverified", env["attempts"],
                {"failed_attempts": env["failed_attempts"]},
                message=f"Final status: FAILED — candidate continued to the interview after "
                        f"{env['failed_attempts']} failed/incomplete verification attempts")
        return doc

    return summary(db.mutate("screening_logs", interview_id, apply))


def summary(doc: dict) -> dict:
    env = doc["environment"]
    return {
        "status": env["status"],
        "attempts": env["attempts"],
        "failed_attempts": env["failed_attempts"],
        "positions_completed": env.get("positions_completed", []),
        "can_continue_unverified": env["failed_attempts"] >= ATTEMPTS_BEFORE_CONTINUE,
        "required_positions": list(POSITIONS),
    }


def for_admin(interview_id: str) -> dict:
    """The full log with signed links to every captured image."""
    doc = get(interview_id)
    captures = []
    for c in sorted(doc["captures"], key=lambda c: (c["attempt"], _rank(_pos(c)))):
        url = storage.signed_url(c["key"]) if storage.exists(c["key"]) else None
        captures.append({**{k: v for k, v in c.items() if k != "key"}, "url": url,
                         "position": _pos(c), "label": c.get("label") or LABELS.get(_pos(c), _pos(c))})
    # The live-check photos sit with the room photos, so a reviewer sees them too.
    for c in doc.get("liveness", []):
        if not c.get("key"):
            continue
        url = storage.signed_url(c["key"]) if storage.exists(c["key"]) else None
        captures.append({"attempt": c["attempt"], "position": "liveness", "ts": c.get("answered_at"),
                         "label": (f"Identity check (CNIC) — {c['status'].lower()}"
                                   if c["challenge"] == liveness.IDENTITY
                                   else f"Live check: {c['instruction']} — {c['status'].lower()}"),
                         "status": c["status"], "notes": c.get("notes", ""), "url": url})
    return {"environment": doc["environment"], "events": doc["events"], "captures": captures,
            "liveness": [{k: v for k, v in c.items() if k not in ("key", "issued_t")}
                         for c in doc.get("liveness", [])],
            "review": doc.get("review")}
