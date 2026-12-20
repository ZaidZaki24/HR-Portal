"""
Live check at the end of the room scan (VAPT VULN-003: virtual camera and
stream injection).

Turning the camera four ways proves something moved in front of it, but a
prerecorded or injected video of a room moves too. What a recording cannot do
is follow an instruction it has never heard. So after the four photos the
SERVER picks a random action ("give a thumbs up", "put your hand on your
head"), the candidate does it, and the photo of it must come back within a
short window. A vision model then checks, on the server, that a real person is
doing that action in an ordinary live webcam view (not a screen, a printed
photo, a broadcast or a well-known public figure).

    issued      the challenge, chosen and timed by the server
    PASSED      the action was seen in a live view
    FAILED      it was not (or the photo came back too fast / too late)
    UNVERIFIED  the vision model could not give an answer (outage, bad output).
                The scan may pass, but the interview is flagged so a reviewer
                looks at the photo: an outage must not lock every candidate out.

Risk-based validation: when the interview has already shown a warning sign
(a virtual camera, a static or too-fast scan, a failed live check), two
different actions must be seen instead of one.

Identity: the first live check is the candidate holding their CNIC next to
their face. The model compares the face on the card with the live face and
reads the card's last four digits, which must match the CNIC the interview
was booked with. That photo becomes the reference every later check (random
actions during the interview, the video review) compares the face against,
so the person can't be swapped, or deepfaked into someone else, later on.
"""
import io
import logging
import random
import secrets
import time

from app import config, storage
from app.llm import provider as llm
from app.utils import extract_json_block, now_iso

log = logging.getLogger("interview.liveness")

# Actions a person can do in a few seconds that a still frame can show clearly.
# Left/right are avoided: the preview is mirrored, so they confuse people.
CHALLENGES = {
    "thumbs_up": ("Give a thumbs up to the camera", "a thumbs-up gesture with one hand, visible to the camera"),
    "hand_on_head": ("Put one hand on top of your head", "one hand resting on top of their own head"),
    "two_fingers": ("Hold up two fingers next to your face", "one hand held up showing exactly two fingers, near the face"),
    "three_fingers": ("Hold up three fingers next to your face", "one hand held up showing exactly three fingers, near the face"),
    "open_palm": ("Show your open palm to the camera", "an open palm with spread fingers facing the camera"),
    "cover_eye": ("Cover one eye with your hand", "one hand covering one of their own eyes"),
    "touch_nose": ("Touch your nose with one finger", "one finger touching their own nose"),
}

IDENTITY = "cnic"
IDENTITY_INSTRUCTION = "Hold your CNIC card next to your face, with the photo side facing the camera"
# Seconds the page gives the candidate to get ready before the photo.
PREPARE_SECONDS = {IDENTITY: 8}
DEFAULT_PREPARE_SECONDS = 4

# The photo of the action must arrive in this window after the challenge is
# issued: sooner is no human reaction, later leaves time to fake one.
MIN_RESPONSE_SECONDS = 1.5
MAX_RESPONSE_SECONDS = 30.0
# Challenges per scan attempt (identity + actions + retries) before that attempt is refused.
MAX_CHALLENGES_PER_ATTEMPT = 6

PROMPT = """You check ONE webcam photo taken during a liveness check for a remote job interview.
The candidate was asked, a few seconds before this photo, to do this: {action}.

Report ONLY what you can actually see. Return ONLY JSON:
{{"person_visible": true, "action_performed": true, "live_camera_view": true, "notes": "one short sentence"}}

- person_visible: a real person's face is clearly in the photo, close to the camera.
- action_performed: that person is clearly doing exactly the requested action ({expected}).
  If the action is different, unclear, or only partly visible, answer false.
- live_camera_view: FALSE if this is not an ordinary live webcam frame of a private room: a well-known public figure or
  celebrity, a news, press, stock or official photo, a TV or broadcast frame, a video player, a screenshot, a cartoon or
  rendered image, a photo of a screen or of a printed photo, or a frame with captions, logos or watermarks."""


IDENTITY_PROMPT = """You check ONE webcam photo for the identity check of a remote job interview.
The candidate was asked to hold their Pakistani CNIC (national identity card) next to their face, photo side to the camera.

Report ONLY what you can actually see. Return ONLY JSON:
{{"person_visible": true, "card_visible": true, "card_face_matches": true, "card_number_last4": "1234", "live_camera_view": true, "notes": "one short sentence"}}

- person_visible: a real person's face is clearly in the photo, close to the camera.
- card_visible: an identity card with a face photo is clearly held up in the frame.
- card_face_matches: the face printed on the card is plausibly the SAME person as the live face (allow for age, glasses,
  lighting). false if clearly a different person; false if the card's face can't be seen.
- card_number_last4: the last four digits of the 13-digit number on the card if you can read them, else "".
- live_camera_view: FALSE if this is not an ordinary live webcam frame (a screen, a broadcast, a printed photo of a
  person, a well-known public figure, captions, logos or watermarks)."""

COMPARE_NOTE = """
Two photos are joined side by side. LEFT: the candidate's verified identity photo from the start of the interview.
RIGHT: the photo to check, taken now. Judge the action on the RIGHT photo only, and also report:
"same_person": true if the RIGHT person is plausibly the same person as the LEFT person (allow for lighting, angle,
expression); false if clearly a different person."""


def side_by_side(reference: bytes, current: bytes, height: int = 360) -> bytes:
    """The reference (left) and the current photo (right) as one JPEG."""
    from PIL import Image
    a = Image.open(io.BytesIO(reference)).convert("RGB")
    b = Image.open(io.BytesIO(current)).convert("RGB")
    a = a.resize((max(1, int(a.width * height / a.height)), height))
    b = b.resize((max(1, int(b.width * height / b.height)), height))
    out = Image.new("RGB", (a.width + b.width + 8, height), (255, 255, 255))
    out.paste(a, (0, 0))
    out.paste(b, (a.width + 8, 0))
    buf = io.BytesIO()
    out.save(buf, "JPEG", quality=85)
    return buf.getvalue()


def _shrink(jpeg: bytes, width: int = 640) -> bytes:
    from PIL import Image
    im = Image.open(io.BytesIO(jpeg)).convert("RGB")
    im.thumbnail((width, width))
    out = io.BytesIO()
    im.save(out, "JPEG", quality=85)
    return out.getvalue()


def _false(v) -> bool:
    return v is False or str(v).strip().lower() == "false"


def _true(v) -> bool:
    return v is True or str(v).strip().lower() == "true"


def judge_identity(jpeg: bytes, booked_cnic: str = "") -> dict:
    """The CNIC-to-face check. Returns {status, reason?, notes}."""
    try:
        raw = llm.vision(IDENTITY_PROMPT, _shrink(jpeg, 960), max_tokens=300)
        j = extract_json_block(raw) or {}
    except Exception as exc:  # noqa: BLE001
        log.warning("identity vision call failed: %s", exc)
        return {"status": "UNVERIFIED", "notes": "The automatic check was unavailable."}
    if not j or "card_visible" not in j:
        return {"status": "UNVERIFIED", "notes": "The automatic check gave no usable answer."}
    notes = str(j.get("notes") or "")[:200]
    if _false(j.get("live_camera_view")):
        return {"status": "FAILED", "reason": "not_live", "notes": notes or "Not a live camera view."}
    if not _true(j.get("person_visible")):
        return {"status": "FAILED", "reason": "no_person", "notes": notes or "No person clearly visible."}
    if not _true(j.get("card_visible")):
        return {"status": "FAILED", "reason": "no_card", "notes": notes or "The CNIC wasn't clearly visible."}
    digits = "".join(ch for ch in str(j.get("card_number_last4") or "") if ch.isdigit())[-4:]
    booked = "".join(ch for ch in str(booked_cnic or "") if ch.isdigit())
    if booked and len(digits) == 4 and not booked.endswith(digits):
        return {"status": "FAILED", "reason": "card_number_mismatch",
                "notes": "The number on the card is not the CNIC this interview was booked with."}
    if _false(j.get("card_face_matches")):
        return {"status": "FAILED", "reason": "face_mismatch",
                "notes": notes or "The face on the card doesn't match the person."}
    return {"status": "PASSED", "notes": notes, "card_digits_read": bool(digits)}


def judge(challenge_id: str, jpeg: bytes, reference: bytes | None = None) -> dict:
    """
    Ask the vision model; decide here. Returns {status, reason?, notes}.
    With `reference` (the identity photo), the person must also be the same.
    """
    instruction, expected = CHALLENGES[challenge_id]
    prompt = PROMPT.format(action=instruction, expected=expected)
    image = _shrink(jpeg)
    if reference:
        prompt += COMPARE_NOTE
        image = side_by_side(reference, jpeg)
    try:
        raw = llm.vision(prompt, image, max_tokens=300)
        j = extract_json_block(raw) or {}
    except Exception as exc:  # noqa: BLE001 — an outage is UNVERIFIED, never a pass or a fail
        log.warning("liveness vision call failed: %s", exc)
        return {"status": "UNVERIFIED", "notes": "The automatic check was unavailable."}
    if not j or "action_performed" not in j:
        return {"status": "UNVERIFIED", "notes": "The automatic check gave no usable answer."}
    notes = str(j.get("notes") or "")[:200]
    if _false(j.get("live_camera_view")):
        return {"status": "FAILED", "notes": notes or "Not a live camera view.", "reason": "not_live"}
    if not _true(j.get("person_visible")):
        return {"status": "FAILED", "notes": notes or "No person clearly visible.", "reason": "no_person"}
    if reference and _false(j.get("same_person")):
        return {"status": "FAILED", "notes": notes or "Not the same person as the identity photo.",
                "reason": "different_person"}
    if not _true(j.get("action_performed")):
        return {"status": "FAILED", "notes": notes or "The requested action was not seen.", "reason": "no_action"}
    return {"status": "PASSED", "notes": notes}


def risky(doc: dict) -> list[str]:
    """Warning signs already seen in this interview's room scan."""
    reasons = []
    events = doc.get("events", [])
    if any(e.get("type") == "virtual_camera_detected" for e in events):
        reasons.append("a virtual camera was detected")
    refusals = " ".join(str((e.get("data") or {}).get("reason", "")) for e in events
                        if e.get("type") == "verification_refused")
    if "same picture" in refusals or "too quickly" in refusals:
        reasons.append("an earlier scan looked static or automated")
    if any(c.get("status") == "FAILED" and c["challenge"] != IDENTITY for c in doc.get("liveness", [])):
        reasons.append("an earlier live check failed")
    if any(c.get("reason") in ("face_mismatch", "card_number_mismatch", "not_live")
           for c in doc.get("liveness", []) if c["challenge"] == IDENTITY):
        reasons.append("the identity check found a problem")
    return reasons


def needed(doc: dict) -> int:
    """Random actions needed (the identity check comes on top)."""
    return 2 if risky(doc) else 1


def identity_ok(doc: dict) -> bool:
    """The CNIC check passed (or couldn't be checked automatically) in any attempt."""
    if not config.IDENTITY_CHECK_REQUIRED:
        return True
    return any(c["challenge"] == IDENTITY and c["status"] in ("PASSED", "UNVERIFIED")
               for c in doc.get("liveness", []))


def reference_key(doc: dict) -> str | None:
    """The identity photo later checks compare faces against (a PASSED one only)."""
    for c in reversed(doc.get("liveness", [])):
        if c["challenge"] == IDENTITY and c["status"] == "PASSED" and c.get("key"):
            return c["key"]
    return None


def more_needed(doc: dict, attempt: int) -> int:
    return (0 if identity_ok(doc) else 1) + max(0, needed(doc) - passed_count(doc, attempt))


def issue(doc: dict, attempt: int) -> dict:
    """The CNIC check first (until it passes), then random actions not yet used."""
    mine = [c for c in doc.setdefault("liveness", []) if c["attempt"] == attempt]
    if len(mine) >= MAX_CHALLENGES_PER_ATTEMPT:
        raise ValueError("Too many live-check tries on this attempt — start the verification again")
    if not identity_ok(doc):
        choice, instruction = IDENTITY, IDENTITY_INSTRUCTION
    else:
        used = {c["challenge"] for c in mine}
        choice = random.SystemRandom().choice([k for k in CHALLENGES if k not in used])
        instruction = CHALLENGES[choice][0]
    entry = {"id": secrets.token_hex(8), "attempt": attempt, "challenge": choice,
             "instruction": instruction, "issued_t": time.time(),
             "issued_at": now_iso(), "status": "ISSUED"}
    doc["liveness"].append(entry)
    return entry


def prepare_seconds(challenge_id: str) -> int:
    return PREPARE_SECONDS.get(challenge_id, DEFAULT_PREPARE_SECONDS)


def find(doc: dict, attempt: int, challenge_ref: str) -> dict | None:
    return next((c for c in doc.get("liveness", [])
                 if c["attempt"] == attempt and c["id"] == challenge_ref), None)


def timing_problem(entry: dict, now: float) -> str | None:
    waited = now - entry["issued_t"]
    if waited < MIN_RESPONSE_SECONDS:
        return "too_fast"
    if waited > MAX_RESPONSE_SECONDS:
        return "too_late"
    return None


def passed_count(doc: dict, attempt: int) -> int:
    """Random actions passed in this attempt (the identity check isn't counted here)."""
    return sum(1 for c in doc.get("liveness", [])
               if c["attempt"] == attempt and c["challenge"] != IDENTITY
               and c["status"] in ("PASSED", "UNVERIFIED"))


def store_photo(interview_id: str, entry: dict, jpeg: bytes) -> str:
    key = f"interviews/{interview_id}/environment/liveness-{entry['attempt']}-{entry['id']}.jpg"
    storage.put_bytes(key, jpeg)
    return key


def required() -> bool:
    return config.LIVENESS_REQUIRED
