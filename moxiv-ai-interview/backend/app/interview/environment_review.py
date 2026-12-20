"""
AI review of the environment-verification photos.

Each photo from the room scan is shown to a vision model, which reports what
it can actually see: other people, phones or tablets, extra screens, written
notes, earphones. The model describes; this module decides. Risk is computed
here from those observations — not taken from the model's own "risk" opinion,
which in testing called a merely blurry photo "HIGH risk":

    SUSPICIOUS  another person, a phone/tablet, an extra screen, or written notes
    REVIEW      earphones, or a photo too dark/blurred to check
    CLEAR       nothing of concern in any photo

A SUSPICIOUS or REVIEW verdict adds integrity flags, so the interview's
integrity score — and therefore how far the candidate can be recommended —
reflects it. Like every other signal, it flags; the admin decides, with the
photos and the model's notes in front of them.

Runs in the background as soon as the scan finishes, so it is ready long
before the interview is evaluated; evaluation waits for it if not.
"""
import io
import logging
import threading
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

from app import config, db, storage
from app.interview import environment, integrity
from app.llm import provider as llm
from app.utils import extract_json_block, now_iso

log = logging.getLogger("interview.environment_review")

_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="photo-review")
_locks: dict[str, threading.Lock] = defaultdict(threading.Lock)

PROMPT = """You review ONE photo of a job candidate's surroundings, taken automatically just before a remote interview, to spot possible cheating.
This photo was taken with the camera pointed: {where}.

Report ONLY what you can actually see — never guess.
- The candidate themselves may appear (one person close to the camera, facing it). Do NOT count them as another person.
- The candidate's own laptop keyboard may show at the bottom when the camera looks down. That is expected, not an extra device.
- Bookshelves, pictures, furniture and decorations are normal.
- Flag notes only if you see papers or boards with WRITING that a candidate could read from their seat.
- live_camera_view: true if this looks like an ordinary webcam frame of a real, private room. Set it FALSE if the
  picture is not a live view: a well-known public figure or celebrity, a news, press, stock or official photo,
  a TV or broadcast frame, a screenshot, a cartoon or rendered image, a photo of a screen or of a printed photo,
  or a frame with overlays, captions, logos or watermarks.

Return ONLY JSON:
{{"other_people": 0, "phones_or_tablets": false, "extra_screens_or_computers": false, "written_notes": false, "earphones_or_headset": false, "image_usable": true, "live_camera_view": true, "findings": ["short and specific: what you see and where"], "description": "one sentence describing the scene"}}"""

WHERE = {
    "right": "to the candidate's right", "left": "to the candidate's left",
    "up": "upwards (ceiling and upper walls)", "down": "downwards (the desk)",
}

# Integrity flags raised per kind of finding (weights in integrity.py).
FLAGS = {
    "other_people": "env_other_person",
    "phones_or_tablets": "env_device",
    "extra_screens_or_computers": "env_device",
    "written_notes": "env_notes",
    "earphones_or_headset": "env_earphones",
}


def _shrink(jpeg: bytes, width: int = 640) -> bytes:
    """640 px is plenty to see a phone or a person, and ~4x cheaper in tokens than 1280."""
    from PIL import Image
    im = Image.open(io.BytesIO(jpeg)).convert("RGB")
    im.thumbnail((width, width))
    out = io.BytesIO()
    im.save(out, "JPEG", quality=80)
    return out.getvalue()


def _truthy(v) -> bool:
    return v is True or (isinstance(v, str) and v.strip().lower() in ("true", "yes"))


def _photo_risk(p: dict) -> str:
    if (p["other_people"] > 0 or p["phones_or_tablets"] or p["extra_screens_or_computers"]
            or p["written_notes"] or not p.get("live_camera_view", True)):
        return "HIGH"
    if p["earphones_or_headset"] or not p["image_usable"]:
        return "MEDIUM"
    return "LOW"


def review_photo(position: str, jpeg: bytes) -> dict:
    raw = llm.vision(PROMPT.format(where=WHERE.get(position, position)), _shrink(jpeg))
    j = extract_json_block(raw) or {}
    try:
        people = max(0, min(20, int(j.get("other_people") or 0)))
    except (TypeError, ValueError):
        people = 0
    p = {
        "other_people": people,
        "phones_or_tablets": _truthy(j.get("phones_or_tablets")),
        "extra_screens_or_computers": _truthy(j.get("extra_screens_or_computers")),
        "written_notes": _truthy(j.get("written_notes")),
        "earphones_or_headset": _truthy(j.get("earphones_or_headset")),
        "image_usable": j.get("image_usable") is not False and str(j.get("image_usable")).lower() != "false",
        # Only an explicit "false" counts: a model that leaves it out doesn't
        # turn every photo suspicious.
        "live_camera_view": not (j.get("live_camera_view") is False
                                 or str(j.get("live_camera_view")).strip().lower() == "false"),
        "findings": [str(f)[:200] for f in (j.get("findings") or []) if str(f).strip()][:5],
        "description": str(j.get("description") or "")[:300],
    }
    if not j:
        p.update(image_usable=False, findings=["The AI could not read this photo."])
    p["risk"] = _photo_risk(p)
    return p


def _captures_to_review(doc: dict) -> list[dict]:
    """The attempt that passed, or else the most recent attempt that has photos."""
    env = doc["environment"]
    attempt = env.get("passed_attempt") or max((c["attempt"] for c in doc["captures"]), default=None)
    return environment._ordered(doc["captures"], attempt) if attempt else []


def _summarise(photos: list[dict], static_feed: bool = False) -> tuple[str, str, list[str], set[str]]:
    people = sum(1 for p in photos if p["other_people"])
    devices = sum(1 for p in photos if p["phones_or_tablets"] or p["extra_screens_or_computers"])
    notes = sum(1 for p in photos if p["written_notes"])
    ears = sum(1 for p in photos if p["earphones_or_headset"])
    unusable = sum(1 for p in photos if not p["image_usable"])
    not_live = sum(1 for p in photos if not p.get("live_camera_view", True))
    findings, flags = [], set()
    for p in photos:
        for key, flag in FLAGS.items():
            if (p[key] > 0 if key == "other_people" else p[key]):
                flags.add(flag)
        if p["risk"] != "LOW":
            findings += [f"{p['label']}: {f}" for f in p["findings"]] or [f"{p['label']}: {p['description']}"]
    if unusable >= 2:
        flags.add("env_unverifiable")
    # Not a live view of a room (VAPT VULN-003): an injected or prerecorded feed.
    if not_live:
        flags.add("env_not_live")
    if static_feed:
        flags.add("env_static_feed")
        findings.insert(0, "All four directions show the same picture — a static or looped feed")

    if not_live or static_feed or any(p["risk"] == "HIGH" for p in photos):
        verdict = "SUSPICIOUS"
    elif any(p["risk"] == "MEDIUM" for p in photos):
        verdict = "REVIEW"
    else:
        verdict = "CLEAR"
    parts = []
    if people: parts.append(f"another person in {people} photo{'s' * (people > 1)}")
    if devices: parts.append(f"a phone, tablet or extra screen in {devices}")
    if notes: parts.append(f"written notes in {notes}")
    if ears: parts.append(f"earphones in {ears}")
    if not_live: parts.append(f"{not_live} photo{'s' * (not_live > 1)} that look{'s' * (not_live == 1)} "
                              "injected or not a live camera view")
    if static_feed: parts.append("the same picture in every direction")
    if unusable: parts.append(f"{unusable} photo{'s' * (unusable > 1)} too unclear to check")
    summary = (f"No other people, phones, extra screens or notes seen in {len(photos)} photos."
               if verdict == "CLEAR" else "Found " + "; ".join(parts) + ".")
    return verdict, summary, findings[:12], flags


def run(interview_id: str) -> dict | None:
    """Review the photos now (idempotent unless `force`). Returns the review."""
    return _run(interview_id, force=False)


def _run(interview_id: str, force: bool) -> dict | None:
    if not config.ENV_PHOTO_REVIEW_ENABLED:
        return None
    with _locks[interview_id]:
        doc = environment.get(interview_id)
        existing = doc.get("review") or {}
        if existing.get("status") == "DONE" and not force:
            return existing
        captures = _captures_to_review(doc)
        if not captures:
            return None
        db.mutate("screening_logs", interview_id,
                  lambda d: d and {**d, "review": {"status": "RUNNING", "started_at": now_iso()}})
        photos = []
        try:
            for c in captures:
                pos = environment._pos(c)
                p = review_photo(pos, storage.get_bytes(c["key"]))
                photos.append({"position": pos, "label": c.get("label") or environment.LABELS.get(pos, pos),
                               "attempt": c["attempt"], **p})
        except Exception as exc:  # noqa: BLE001
            log.exception("photo review failed for %s", interview_id)
            review = {"status": "FAILED", "error": str(exc)[:300], "reviewed_at": now_iso(),
                      "photos": photos}
            db.mutate("screening_logs", interview_id, lambda d: d and {**d, "review": review})
            return review

        verdict, summary, findings, flags = _summarise(photos, environment._static_feed(captures))
        review = {
            "status": "DONE", "verdict": verdict, "summary": summary, "findings": findings,
            "photos": photos, "reviewed_at": now_iso(),
            "model": {"bedrock": config.MODEL_FOR_VISION, "anthropic": config.ANTHROPIC_MODEL_VISION}
                     .get(config.LLM_PROVIDER, config.GROQ_MODEL_VISION),
        }

        def apply(d):
            if d is None:
                return None
            d["review"] = review
            d["events"].append({
                "ts": now_iso(), "type": "photo_review", "attempt": photos[0]["attempt"],
                "message": f"AI photo review: {verdict} — {summary}", "data": {"verdict": verdict},
            })
            return d
        db.mutate("screening_logs", interview_id, apply)
        integrity.set_environment_flags(interview_id, sorted(flags), summary)
        log.info("photo review for %s: %s", interview_id, verdict)
        return review


def rerun_in_background(interview_id: str) -> None:
    """Admin asked for a fresh review (e.g. after the model or prompt changed)."""
    _pool.submit(_run, interview_id, True)


def submit(interview_id: str) -> None:
    """Review in the background — called the moment the scan finishes."""
    if config.ENV_PHOTO_REVIEW_ENABLED:
        _pool.submit(_safe_run, interview_id)


def _safe_run(interview_id: str) -> None:
    try:
        run(interview_id)
    except Exception:  # noqa: BLE001 — a background review must never crash the pool
        log.exception("background photo review failed for %s", interview_id)
