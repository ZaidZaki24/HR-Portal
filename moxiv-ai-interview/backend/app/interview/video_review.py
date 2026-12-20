"""
AI review of the interview video, from the server's OWN copy (VAPT re-test).

The page's signals (tab switches, copy/paste) are reported by the page, so a
candidate who edits the page can silence them. The recording is different:
it is evidence the server holds. After the interview the server decodes it,
takes one frame every VIDEO_REVIEW_EVERY_SECONDS (at most
VIDEO_REVIEW_MAX_FRAMES, spread over the whole interview), and asks a vision
model, for each frame, what it can see — compared with the identity photo
from the CNIC check:

    video_face_missing      the candidate is not in view in many frames
    video_multiple_people   someone else is in the room
    video_looking_away      looking away from the screen much of the time
    video_device            a phone or tablet in use
    video_face_mismatch     a different person from the identity photo
    recording_undecodable   what was uploaded is not real video at all

The model describes; this module decides, with thresholds so one odd frame is
not a finding. Like every integrity signal it flags; the reviewer decides,
with the frames in front of them.
"""
import io
import logging
import time
from concurrent.futures import ThreadPoolExecutor

from app import config, db, storage
from app.interview import integrity, liveness
from app.llm import provider as llm
from app.utils import extract_json_block, now_iso

log = logging.getLogger("interview.video_review")

PROMPT = """You check ONE frame from the webcam recording of a remote job interview, taken {when} into the interview.
{compare}
Report ONLY what you can actually see. Return ONLY JSON:
{{"candidate_visible": true, "people_count": 1, "looking_at_screen": true, "phone_or_tablet": false, {same}"notes": "one short sentence"}}

- candidate_visible: a person's face is clearly in view, close to the camera.
- people_count: real people in the frame (not pictures or posters).
- looking_at_screen: the person is facing the screen/camera rather than clearly turned away or looking down at something.
- phone_or_tablet: a phone or tablet is visible being held or used."""

COMPARE = """Two photos are joined side by side. LEFT: the candidate's verified identity photo (holding their CNIC).
RIGHT: the frame to check. Report on the RIGHT photo, and say whether it is the same person as on the LEFT."""
SAME = '"same_person": true, '


def _jpeg(image, width: int = 640) -> bytes:
    image = image.convert("RGB")
    image.thumbnail((width, width))
    buf = io.BytesIO()
    image.save(buf, "JPEG", quality=80)
    return buf.getvalue()


def sample_frames(keys: list[str]) -> tuple[list[dict], int]:
    """
    Frames every VIDEO_REVIEW_EVERY_SECONDS from the stitched recordings, and
    how many recordings could not be decoded at all.
    """
    import av
    every = max(5, config.VIDEO_REVIEW_EVERY_SECONDS)
    frames, undecodable, offset = [], 0, 0.0
    deadline = time.time() + config.VIDEO_REVIEW_MAX_DECODE_SECONDS
    for key in keys:
        path = storage.path_for(key)
        got, last_t = 0, 0.0
        try:
            with av.open(path, "r") as container:
                if not container.streams.video:
                    raise ValueError("no video track")
                stream = container.streams.video[0]
                stream.thread_type = "AUTO"
                next_mark = 1.0                      # skip the very first frames (camera warming up)
                for frame in container.decode(stream):
                    t = float(frame.time or 0.0)
                    last_t = t
                    if t >= next_mark:
                        frames.append({"recording": key.rsplit("/", 1)[-1], "t": round(offset + t, 1),
                                       "jpeg": _jpeg(frame.to_image())})
                        got += 1
                        next_mark = t + every
                    if time.time() > deadline:
                        log.warning("video review: decode time limit reached in %s", key)
                        break
        except Exception as exc:  # noqa: BLE001 — a forged or broken file is a finding, not a crash
            log.warning("video review: %s could not be decoded: %s", key, exc)
        if got == 0:
            undecodable += 1
        offset += last_t
        if time.time() > deadline:
            break
    cap = max(1, config.VIDEO_REVIEW_MAX_FRAMES)
    if len(frames) > cap:                            # spread evenly over the whole interview
        step = len(frames) / cap
        frames = [frames[int(i * step)] for i in range(cap)]
    return frames, undecodable


def _false(v) -> bool:
    return v is False or str(v).strip().lower() == "false"


def _check(frame: dict, reference: bytes | None) -> dict:
    minutes = frame["t"] / 60
    when = f"{minutes:.0f} minute{'s' if round(minutes) != 1 else ''}" if minutes >= 1 else f"{frame['t']:.0f} seconds"
    prompt = PROMPT.format(when=when, compare=COMPARE if reference else "", same=SAME if reference else "")
    image = liveness.side_by_side(reference, frame["jpeg"]) if reference else frame["jpeg"]
    try:
        j = extract_json_block(llm.vision(prompt, image, max_tokens=250)) or {}
    except Exception as exc:  # noqa: BLE001
        log.warning("video review vision call failed: %s", exc)
        j = {}
    if not j:
        return {"checked": False}
    try:
        people = max(0, min(10, int(j.get("people_count") or 0)))
    except (TypeError, ValueError):
        people = 1
    return {
        "checked": True,
        "candidate_visible": not _false(j.get("candidate_visible")),
        "people_count": people,
        "looking_at_screen": not _false(j.get("looking_at_screen")),
        "phone_or_tablet": j.get("phone_or_tablet") is True or str(j.get("phone_or_tablet")).lower() == "true",
        "same_person": None if not reference else not _false(j.get("same_person")),
        "notes": str(j.get("notes") or "")[:200],
    }


def _findings(results: list[dict]) -> dict[str, dict]:
    """Flags from the per-frame results, with thresholds so one odd frame isn't a finding."""
    done = [r for r in results if r.get("checked")]
    n = len(done)
    if not n:
        return {}
    few = n <= 3
    count = lambda pred: sum(1 for r in done if pred(r))          # noqa: E731
    flags = {}
    missing = count(lambda r: not r["candidate_visible"])
    if missing >= max(2, round(n * 0.25)) or (few and missing >= 1 and missing == n):
        flags["video_face_missing"] = {"frames": missing, "of": n}
    others = count(lambda r: r["people_count"] >= 2)
    if others >= (1 if few else 2):
        flags["video_multiple_people"] = {"frames": others, "of": n}
    away = count(lambda r: r["candidate_visible"] and not r["looking_at_screen"])
    if away >= max(2, round(n * 0.4)):
        flags["video_looking_away"] = {"frames": away, "of": n}
    phone = count(lambda r: r["phone_or_tablet"])
    if phone >= (1 if few else 2):
        flags["video_device"] = {"frames": phone, "of": n}
    other_person = count(lambda r: r["same_person"] is False)
    if other_person >= (1 if few else max(2, round(n * 0.25))):
        flags["video_face_mismatch"] = {"frames": other_person, "of": n}
    return flags


def review(interview_id: str, recording_keys: list[str]) -> dict | None:
    """Run the review, store it in the integrity record, and set the flags."""
    if not config.VIDEO_REVIEW_ENABLED or not recording_keys:
        return None
    done = (db.get("integrity", interview_id) or {}).get("video_review") or {}
    if done.get("status") == "DONE" and done.get("recordings") == list(recording_keys):
        return done                                  # "score again" doesn't pay for it twice
    frames, undecodable = sample_frames(recording_keys)
    ref_key = liveness.reference_key(db.get("screening_logs", interview_id) or {})
    reference = storage.get_bytes(ref_key) if ref_key and storage.exists(ref_key) else None
    with ThreadPoolExecutor(max_workers=4, thread_name_prefix="video-review") as pool:
        results = list(pool.map(lambda f: _check(f, reference), frames))
    flags = _findings(results)
    if undecodable and not frames:
        flags["recording_undecodable"] = {"recordings": undecodable}
    saved = []
    for f, r in zip(frames, results):
        key = f"interviews/{interview_id}/video-review/frame-{int(f['t']):05d}.jpg"
        storage.put_bytes(key, f["jpeg"])
        saved.append({"t": f["t"], "recording": f["recording"], "key": key, **r})
    summary = {
        "status": "DONE", "reviewed_at": now_iso(), "frames": saved, "recordings": list(recording_keys),
        "frames_checked": sum(1 for r in results if r.get("checked")),
        "undecodable_recordings": undecodable, "compared_with_identity": bool(reference),
        "findings": sorted(flags),
    }
    integrity.set_video_flags(interview_id, flags)
    db.mutate("integrity", interview_id, lambda d: {**(d or {}), "video_review": summary})
    return summary


def for_admin(interview_id: str) -> dict | None:
    rv = (db.get("integrity", interview_id) or {}).get("video_review")
    if not rv:
        return None
    frames = [{**{k: v for k, v in f.items() if k != "key"},
               "url": storage.signed_url(f["key"]) if storage.exists(f["key"]) else None}
              for f in rv.get("frames", [])]
    return {**rv, "frames": frames}
