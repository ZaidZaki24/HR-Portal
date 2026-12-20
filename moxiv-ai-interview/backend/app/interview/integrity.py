"""
Interview integrity, from the signals the candidate's browser raises: leaving
the tab or window, exiting full screen, copy/paste and blocked shortcuts.

Each signal lowers a 0-100 integrity score by its weight. The score is kept
apart from the ability score and only GATES the recommendation (see
scoring.apply_integrity_gate). It flags; it never auto-rejects — the admin
decides, with the timeline in front of them.

Signals come from the browser, so the browser could also withhold them (VAPT
VULN-002: blocking /interview/signal silenced every flag). Three things stop a
silenced channel from looking like a clean interview:

    heartbeat       every ~15 s the page sends its running count of each signal
                    and the camera in use. Signals that never arrived on their
                    own are added from those counts (reconciliation).
    fail secure     no recent heartbeat, no next question (routes/candidate.py).
    gaps / absence  a long silence between heartbeats, or an interview with no
                    heartbeat or no recording at all, is itself a flag.
"""
import re
import time

from app import config, db
from app.utils import normalize_score, now_iso

SIGNAL_WEIGHTS = {
    "tab_switch": 4,
    "window_blur": 3,
    "fullscreen_exit": 3,
    "copy_paste": 6,
    "blocked_shortcut": 2,
    # Went into the interview without a completed room scan (environment.py).
    "environment_unverified": 15,
    # Found by the AI review of the room-scan photos (environment_review.py).
    "env_other_person": 25,
    "env_device": 15,
    "env_notes": 15,
    "env_earphones": 5,
    "env_unverifiable": 5,
    # The scan's photos are not a live view of a room: a still, a screen, a
    # press or stock picture (environment_review.py, VULN-003).
    "env_not_live": 30,
    # Four camera directions produced the same picture: a static or looped feed.
    "env_static_feed": 25,
    # The camera in use is a software ("virtual") camera (VULN-003).
    "virtual_camera": 30,
    # The live check at the end of the room scan was not passed at least once
    # (liveness.py, VULN-003), or could only be passed without an automatic check.
    "liveness_failed": 20,
    "liveness_unverified": 10,
    # Identity (CNIC held to the face) did not match, or a later face did not
    # match that photo (live checks during the interview, video review).
    "identity_failed": 40,
    "face_mismatch": 40,
    # A random live check during the interview was not passed.
    "live_check_failed": 20,
    # The interview video stopped reaching the server while answering, or what
    # arrived could not be decoded as video (a forged recording stream).
    "recording_gap": 10,
    "recording_undecodable": 30,
    # Found in frames of the server's own copy of the video (video_review.py).
    "video_face_missing": 15,
    "video_multiple_people": 25,
    "video_looking_away": 10,
    "video_device": 15,
    "video_face_mismatch": 40,
    # Monitoring went quiet for longer than MONITOR_GAP_SECONDS (VULN-002).
    "monitoring_gap": 10,
    # The interview was answered without the monitoring ever reaching the server.
    "monitoring_missing": 30,
    # Answered, but no recording of the session reached the server.
    "recording_missing": 15,
}

# What the browser itself may report. Every other type is raised by the server.
CLIENT_SIGNALS = ("tab_switch", "window_blur", "fullscreen_exit", "copy_paste", "blocked_shortcut")
# Server-side flags that are recomputed (replaced) at evaluation time.
_FINAL_FLAGS = ("monitoring_missing", "recording_missing", "recording_undecodable")
# Any of these means the session can't be treated as compliant, whatever the score.
_NON_COMPLIANT = _FINAL_FLAGS + ("identity_failed", "face_mismatch", "video_face_mismatch")

# A browser that fires thousands of events (or a client scripted to) must not
# grow the record without bound. Past this, events are counted but not stored.
MAX_EVENTS = 300
# Reported counts are capped, so a forged heartbeat can't inflate the record.
MAX_REPORTED_PER_TYPE = 200
MAX_PAGES = 20


def _empty(interview_id: str) -> dict:
    return {"interview_id": interview_id, "events": [], "dropped_events": 0,
            "created_at": now_iso()}


def _monitor(doc: dict) -> dict:
    return doc.setdefault("monitor", {"heartbeats": 0, "last_heartbeat_at": None,
                                      "last_heartbeat_ts": None, "gaps": 0,
                                      "blocked_answers": 0, "camera": None, "pages": {}})


def _push(doc: dict, event_type: str, meta: dict | None = None) -> None:
    event = {"type": event_type, "ts": now_iso(), "weight": SIGNAL_WEIGHTS[event_type],
             "meta": {str(k)[:32]: str(v)[:64] for k, v in list((meta or {}).items())[:5]}}
    if len(doc["events"]) < MAX_EVENTS:
        doc["events"].append(event)
    else:
        doc["dropped_events"] = doc.get("dropped_events", 0) + 1


def add_event(interview_id: str, event_type: str, meta: dict | None = None) -> None:
    """Server-raised flag (any known type)."""
    if event_type not in SIGNAL_WEIGHTS:
        return

    def apply(doc):
        doc = doc or _empty(interview_id)
        _push(doc, event_type, meta)
        return doc

    db.mutate("integrity", interview_id, apply)


def _page(meta: dict | None) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "", str((meta or {}).get("page") or ""))[:40]


def _page_state(mon: dict, page: str) -> dict:
    pages = mon["pages"]
    if page not in pages and len(pages) >= MAX_PAGES:
        oldest = min(pages, key=lambda p: pages[p].get("first_seen", 0))
        del pages[oldest]
    return pages.setdefault(page, {"first_seen": time.time(), "received": {}, "reconciled": {}})


def add_client_event(interview_id: str, event_type: str, meta: dict | None = None) -> None:
    """A signal sent by the browser. Only the browser's own types are accepted."""
    if event_type not in CLIENT_SIGNALS:
        return
    page = _page(meta)

    def apply(doc):
        doc = doc or _empty(interview_id)
        _push(doc, event_type, meta)
        if page:
            st = _page_state(_monitor(doc), page)
            st["received"][event_type] = st["received"].get(event_type, 0) + 1
        return doc

    db.mutate("integrity", interview_id, apply)


def is_virtual_camera(label: str | None) -> bool:
    """Whether a camera name belongs to known virtual-camera software."""
    name = str(label or "").lower()
    return any(re.search(rf"(?<![a-z0-9]){re.escape(p)}(?![a-z0-9])", name)
               for p in config.VIRTUAL_CAMERA_PATTERNS)


def heartbeat(interview_id: str, meta: dict | None) -> None:
    """
    The page is alive and monitoring. `meta`: {page, counts: {type: n}, camera}.
    Records the time, flags a long silence, adds any signal the page counted
    that never arrived, and flags a virtual camera.
    """
    meta = meta if isinstance(meta, dict) else {}
    page = _page(meta)
    counts = meta.get("counts") if isinstance(meta.get("counts"), dict) else {}
    camera = str(meta.get("camera") or "")[:120]
    now = time.time()

    def apply(doc):
        doc = doc or _empty(interview_id)
        mon = _monitor(doc)
        prev = mon.get("last_heartbeat_ts")
        if (prev and now - prev > config.MONITOR_GAP_SECONDS
                and mon.get("gap_flagged_for", "unset") != prev):     # not already flagged
            mon["gaps"] = mon.get("gaps", 0) + 1
            _push(doc, "monitoring_gap", {"seconds": int(now - prev)})
            mon["gap_flagged_for"] = prev
        mon.update({"last_heartbeat_ts": now, "last_heartbeat_at": now_iso(),
                    "heartbeats": mon.get("heartbeats", 0) + 1})

        if page:
            st = _page_state(mon, page)
            for t in CLIENT_SIGNALS:
                try:
                    reported = max(0, min(MAX_REPORTED_PER_TYPE, int(counts.get(t) or 0)))
                except (TypeError, ValueError):
                    continue
                have = st["received"].get(t, 0) + st["reconciled"].get(t, 0)
                for _ in range(reported - have):
                    _push(doc, t, {"source": "heartbeat (signal never arrived)"})
                if reported > have:
                    st["reconciled"][t] = st["reconciled"].get(t, 0) + (reported - have)

        if camera:
            if is_virtual_camera(camera) and mon.get("virtual_camera_flagged") != camera:
                _push(doc, "virtual_camera", {"camera": camera, "when": "during interview"})
                mon["virtual_camera_flagged"] = camera
            mon["camera"] = camera
        return doc

    db.mutate("integrity", interview_id, apply)


def monitoring_fresh(interview_id: str) -> bool:
    """A heartbeat arrived within MONITOR_STALE_SECONDS."""
    mon = (db.get("integrity", interview_id) or {}).get("monitor") or {}
    last = mon.get("last_heartbeat_ts")
    return bool(last) and time.time() - last <= config.MONITOR_STALE_SECONDS


def note_recording(interview_id: str) -> None:
    """A chunk of the interview video reached the server."""
    now = time.time()

    def apply(doc):
        doc = doc or _empty(interview_id)
        mon = _monitor(doc)
        mon["last_recording_ts"] = now
        mon["recording_chunks"] = mon.get("recording_chunks", 0) + 1
        return doc

    db.mutate("integrity", interview_id, apply)


def recording_fresh(interview_id: str) -> bool:
    """A recording chunk arrived within RECORDING_STALE_SECONDS."""
    mon = (db.get("integrity", interview_id) or {}).get("monitor") or {}
    last = mon.get("last_recording_ts")
    return bool(last) and time.time() - last <= config.RECORDING_STALE_SECONDS


def note_blocked_recording(interview_id: str) -> None:
    """An answer was refused because the video had stopped; flagged once per silence."""
    def apply(doc):
        doc = doc or _empty(interview_id)
        mon = _monitor(doc)
        prev = mon.get("last_recording_ts")
        if mon.get("recording_gap_for", "unset") != prev:
            _push(doc, "recording_gap", {"reason": "answer refused: video not arriving",
                                         "seconds": int(time.time() - prev) if prev else "never started"})
            mon["recording_gap_for"] = prev
        return doc

    db.mutate("integrity", interview_id, apply)


def add_event_once(interview_id: str, event_type: str, meta: dict | None = None) -> None:
    """A server flag raised at most once per interview."""
    if event_type not in SIGNAL_WEIGHTS:
        return

    def apply(doc):
        doc = doc or _empty(interview_id)
        if not any(e.get("type") == event_type for e in doc["events"]):
            _push(doc, event_type, meta)
        return doc

    db.mutate("integrity", interview_id, apply)


def set_video_flags(interview_id: str, flags: dict[str, dict]) -> None:
    """Replace the flags from the video review (re-running never doubles them)."""
    def apply(doc):
        doc = doc or _empty(interview_id)
        doc["events"] = [e for e in doc["events"]
                         if not (str(e.get("type", "")).startswith("video_") or e.get("type") == "recording_undecodable")]
        for f, meta in flags.items():
            if f in SIGNAL_WEIGHTS:
                _push(doc, f, {"source": "AI review of the interview video", **(meta or {})})
        return doc

    db.mutate("integrity", interview_id, apply)


def note_blocked_answer(interview_id: str) -> None:
    """
    An answer was refused because monitoring had gone silent. That silence is
    itself flagged right away (once per silence): however long it then lasts,
    it no longer depends on the next heartbeat crossing MONITOR_GAP_SECONDS.
    """
    now = time.time()

    def apply(doc):
        doc = doc or _empty(interview_id)
        mon = _monitor(doc)
        mon["blocked_answers"] = mon.get("blocked_answers", 0) + 1
        prev = mon.get("last_heartbeat_ts")
        if mon.get("gap_flagged_for", "unset") != prev:
            mon["gaps"] = mon.get("gaps", 0) + 1
            _push(doc, "monitoring_gap", {"reason": "answer refused: monitoring silent",
                                          "seconds": int(now - prev) if prev else "never connected"})
            mon["gap_flagged_for"] = prev
        return doc

    db.mutate("integrity", interview_id, apply)


def finalize_monitoring(interview_id: str, answered: int, has_recording: bool) -> None:
    """
    At evaluation: an interview that was answered but never monitored, or never
    recorded, is flagged. Replaced each time, so re-scoring doesn't double it.
    """
    def apply(doc):
        doc = doc or _empty(interview_id)
        doc["events"] = [e for e in doc["events"] if e.get("type") not in _FINAL_FLAGS]
        if answered > 0:
            if config.MONITOR_REQUIRED and not (doc.get("monitor") or {}).get("heartbeats"):
                _push(doc, "monitoring_missing", {"answered": answered})
            if not has_recording:
                _push(doc, "recording_missing", {"answered": answered})
        return doc

    db.mutate("integrity", interview_id, apply)


def set_environment_flags(interview_id: str, flags: list[str], summary: str = "") -> None:
    """
    Replace the flags raised by the AI photo review. Replaced, not appended, so
    re-running the review never counts the same finding twice.
    """
    def apply(doc):
        doc = doc or _empty(interview_id)
        doc["events"] = [e for e in doc["events"] if not str(e.get("type", "")).startswith("env_")]
        for f in flags:
            if f in SIGNAL_WEIGHTS:
                doc["events"].append({"type": f, "ts": now_iso(), "weight": SIGNAL_WEIGHTS[f],
                                      "meta": {"source": "AI room-photo review", "summary": summary[:200]}})
        return doc

    db.mutate("integrity", interview_id, apply)


def finalize(interview_id: str) -> dict:
    """Compute the integrity score and flag level once the interview ends."""
    def apply(doc):
        doc = doc or _empty(interview_id)
        events = doc.get("events", [])
        penalty = sum(e.get("weight", 0) for e in events)
        score = normalize_score(max(0, 100 - penalty))
        counts: dict[str, int] = {}
        for e in events:
            counts[e["type"]] = counts.get(e["type"], 0) + 1
        # A session whose mandatory monitoring or recording never reached the
        # server is not compliant, whatever its score (VAPT VULN-002, session
        # state): it is HIGH risk and can't be recommended past REVIEW.
        missing = [t for t in _NON_COMPLIANT if counts.get(t)]
        level = "HIGH" if score < 60 else "MEDIUM" if score < 85 else "LOW"
        doc.update({
            "integrity_score": score,
            "flag_level": "HIGH" if missing else level,
            "monitoring_complete": not missing,
            "monitoring_missing": missing,
            "event_counts": counts,
            "finalized_at": now_iso(),
        })
        return doc

    return db.mutate("integrity", interview_id, apply)


def flags_so_far(interview_id: str) -> int:
    doc = db.get("integrity", interview_id) or {}
    return len(doc.get("events", [])) + int(doc.get("dropped_events", 0))
