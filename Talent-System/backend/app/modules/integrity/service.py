"""
Interview integrity. Two layers:

- Browser (open source, free): MediaPipe/face-api + Silero VAD + tab/clipboard
  listeners stream typed signals to /interview/signal (handled here as events).
- AWS (authoritative): Amazon Rekognition on the enrollment selfie (liveness)
  and on sampled interview frames (face match vs the enrolled reference,
  multiple-face detection).

The system FLAGS risk and computes an integrity score + timeline. It never
auto-disqualifies — the recruiter decides.
"""
import logging

import boto3

from app.core import config
from app.db import facade as db
from app.core.utils import now_iso, to_dynamo, from_dynamo, normalize_score

log = logging.getLogger("moxiv.integrity")
_rek = None

# Weight of each signal type when it fires (higher = more suspicious).
SIGNAL_WEIGHTS = {
    "tab_switch": 4, "window_blur": 3, "fullscreen_exit": 3, "copy_paste": 6,
    "multiple_faces": 12, "face_absent": 8, "gaze_off_screen": 3,
    "multiple_voices": 10, "virtual_camera": 15, "face_mismatch": 20,
    "liveness_fail": 25,
    # the live person is not the person on the CNIC they applied with
    "cnic_face_mismatch": 25, "cnic_no_face": 10,
}


def rekognition():
    global _rek
    if _rek is None:
        _rek = boto3.client("rekognition", region_name=config.AWS_REGION)
    return _rek


# ── Enrollment (reference selfie + liveness) ───────────────────────────────
def enroll_reference(tenant_id: str, interview_id: str, selfie_key: str) -> dict:
    """Detect a face in the selfie; store it as the match reference."""
    resp = rekognition().detect_faces(
        Image={"S3Object": {"Bucket": config.ARTIFACTS_BUCKET, "Name": selfie_key}},
        Attributes=["DEFAULT"])
    faces = resp.get("FaceDetails", [])
    liveness = "PASS" if len(faces) == 1 and faces[0]["Confidence"] > 90 else "REVIEW"
    record = {
        "tenant_id": tenant_id, "interview_id": interview_id,
        "reference_selfie_key": selfie_key, "liveness": liveness,
        "events": [], "created_at": now_iso(),
    }
    db.put(config.T_INTEGRITY, to_dynamo(record))
    if liveness != "PASS":
        add_event(tenant_id, interview_id, "liveness_fail",
                  {"faces_detected": len(faces)})
    return {"liveness": liveness, "reference_face_id": interview_id, "status": "ENROLLED"}


# ── CNIC photo match (identity step) ───────────────────────────────────────
def match_cnic(tenant_id: str, interview_id: str, cnic_image_key: str,
               selfie_key: str, threshold: float = 85.0) -> dict:
    """
    Identity check against the CNIC — NOW HUMAN-REVIEWED, NOT AI.

    ISG Cybersecurity directive: a picture of a CNIC (or any government-issued
    ID) must NOT be put through any AI agent. Previously this ran AWS Rekognition
    compare_faces on the CNIC image vs the live selfie; that has been removed. The
    CNIC scan stays on file so a recruiter can verify it against the live capture
    by eye in the HR view, and we record that manual verification is required.
    No CNIC image is ever sent to Rekognition (or any other AI service).
    """
    if not cnic_image_key:
        return {"status": "no_cnic_on_file", "matched": None}
    db.update(
        config.T_INTEGRITY,
        {"tenant_id": tenant_id, "interview_id": interview_id},
        "SET cnic_match = :m",
        {":m": to_dynamo("MANUAL_REVIEW")},
    )
    return {"status": "manual_review_required", "matched": None,
            "note": "CNIC is verified by a recruiter (not AI), per ISG policy."}


# ── Sampled-frame face match (called ~every 30s from the client) ───────────
def check_frame(tenant_id: str, interview_id: str, frame_key: str) -> dict:
    rec = db.tenant_get(config.T_INTEGRITY, tenant_id, "interview_id", interview_id)
    if not rec:
        return {"status": "no_reference"}
    ref_key = rec.get("reference_selfie_key")
    try:
        cmp = rekognition().compare_faces(
            SourceImage={"S3Object": {"Bucket": config.ARTIFACTS_BUCKET, "Name": ref_key}},
            TargetImage={"S3Object": {"Bucket": config.ARTIFACTS_BUCKET, "Name": frame_key}},
            SimilarityThreshold=80)
    except Exception as exc:  # noqa: BLE001
        log.warning("compare_faces failed: %s", exc)
        return {"status": "error"}

    matches = cmp.get("FaceMatches", [])
    unmatched = cmp.get("UnmatchedFaces", [])
    total_faces = len(matches) + len(unmatched)
    similarity = matches[0]["Similarity"] if matches else 0

    if total_faces > 1:
        add_event(tenant_id, interview_id, "multiple_faces", {"count": total_faces})
    if not matches or similarity < 80:
        add_event(tenant_id, interview_id, "face_mismatch", {"similarity": similarity})
    return {"status": "ok", "similarity": similarity, "faces": total_faces}


# ── Client-streamed signals + scoring ──────────────────────────────────────
def add_event(tenant_id: str, interview_id: str, event_type: str, meta: dict | None = None):
    event = {"type": event_type, "ts": now_iso(),
             "weight": SIGNAL_WEIGHTS.get(event_type, 2), "meta": meta or {}}
    db.update(
        config.T_INTEGRITY,
        {"tenant_id": tenant_id, "interview_id": interview_id},
        "SET events = list_append(if_not_exists(events, :empty), :e)",
        {":e": to_dynamo([event]), ":empty": []},
    )
    return event


def finalize(tenant_id: str, interview_id: str) -> dict:
    """Compute the integrity score + summary once the interview ends."""
    rec = from_dynamo(db.tenant_get(config.T_INTEGRITY, tenant_id, "interview_id", interview_id)) or {}
    events = rec.get("events", [])
    penalty = sum(e.get("weight", 0) for e in events)
    score = normalize_score(max(0, 100 - penalty))

    by_type: dict[str, int] = {}
    for e in events:
        by_type[e["type"]] = by_type.get(e["type"], 0) + 1

    summary = {
        "integrity_score": score,
        "identity_outcome": rec.get("liveness", "UNKNOWN"),
        "event_counts": by_type,
        "flag_level": "HIGH" if score < 60 else "MEDIUM" if score < 85 else "LOW",
        "finalized_at": now_iso(),
    }
    db.update(
        config.T_INTEGRITY,
        {"tenant_id": tenant_id, "interview_id": interview_id},
        "SET integrity_score = :s, flag_level = :f, event_counts = :c, finalized_at = :t",
        {":s": to_dynamo(score), ":f": summary["flag_level"],
         ":c": to_dynamo(by_type), ":t": summary["finalized_at"]},
    )
    return summary
