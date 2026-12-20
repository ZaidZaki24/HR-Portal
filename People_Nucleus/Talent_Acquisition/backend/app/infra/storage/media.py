"""
Media helpers: Amazon Polly (avatar voice), Amazon Transcribe (STT config),
Kinesis Video Streams WebRTC (signaling), and S3 artifact storage.

Transcribe streaming happens client<->service over WebSocket during the live
interview; the browser posts the finished transcript back to /interview/answer.
This module provides the session bootstrap (KVS channel) and the TTS the avatar
speaks, plus S3 upload/presign for CVs, audio, transcripts, and reports.
"""
import json
import logging

import boto3

from app.core import config

log = logging.getLogger("moxiv.media")

_polly = _s3 = _kvs = None


def polly():
    global _polly
    if _polly is None:
        _polly = boto3.client("polly", region_name=config.AWS_REGION)
    return _polly


def s3():
    global _s3
    if _s3 is None:
        _s3 = boto3.client("s3", region_name=config.AWS_REGION)
    return _s3


def kvs():
    global _kvs
    if _kvs is None:
        _kvs = boto3.client("kinesisvideo", region_name=config.AWS_REGION)
    return _kvs


# ── Polly (avatar voice) ───────────────────────────────────────────────────
def synth_question(text: str, tenant_id: str, interview_id: str, qno: int,
                   voice_id: str | None = None, language_code: str | None = None) -> dict:
    """
    Synthesize question audio (neural). Also request speech marks so the browser
    can drive avatar lip-sync with zero extra cost. Returns S3 URLs.
    """
    voice_id = voice_id or config.POLLY_VOICE_ID
    language_code = language_code or config.POLLY_LANGUAGE_CODE

    audio = polly().synthesize_speech(
        Text=text, VoiceId=voice_id, Engine="neural",
        OutputFormat="mp3", LanguageCode=language_code,
    )
    audio_key = f"tenants/{tenant_id}/interviews/{interview_id}/audio/q{qno}.mp3"
    s3().put_object(Bucket=config.ARTIFACTS_BUCKET, Key=audio_key,
                    Body=audio["AudioStream"].read(), ContentType="audio/mpeg")

    marks = polly().synthesize_speech(
        Text=text, VoiceId=voice_id, Engine="neural",
        OutputFormat="json", SpeechMarkTypes=["viseme", "word"],
        LanguageCode=language_code,
    )

    marks_key = f"tenants/{tenant_id}/interviews/{interview_id}/audio/q{qno}.marks.json"
    s3().put_object(Bucket=config.ARTIFACTS_BUCKET, Key=marks_key,
                    Body=marks["AudioStream"].read(), ContentType="application/json")

    return {
        "audio_url": presign_get(audio_key),
        "speech_marks_url": presign_get(marks_key),
    }


# ── Transcribe (client config for streaming STT) ───────────────────────────
def transcribe_stream_config(language_code: str | None = None) -> dict:
    """
    Config the browser uses to open an Amazon Transcribe streaming WebSocket.
    (VAD-gated on the client so we only stream while the candidate speaks — the
    main Transcribe cost lever.) Region + language; short-lived creds are minted
    by a dedicated endpoint via STS in production.
    """
    return {
        "region": config.AWS_REGION,
        "language_code": language_code or config.INTERVIEW_LANGUAGE,
        "sample_rate": 16000,
        "media_encoding": "pcm",
    }


# ── KVS WebRTC signaling channel (live avatar/candidate media) ─────────────
def create_webrtc_channel(interview_id: str) -> dict:
    name = f"moxiv-{interview_id}"
    try:
        kvs().create_signaling_channel(ChannelName=name, ChannelType="SINGLE_MASTER")
    except kvs().exceptions.AccountChannelLimitExceededException:
        raise
    except Exception as exc:  # channel may already exist
        log.info("KVS channel create note: %s", exc)
    desc = kvs().describe_signaling_channel(ChannelName=name)
    arn = desc["ChannelInfo"]["ChannelARN"]
    endpoints = kvs().get_signaling_channel_endpoint(
        ChannelARN=arn,
        SingleMasterChannelEndpointConfiguration={
            "Protocols": ["WSS", "HTTPS"], "Role": "VIEWER"},
    )["ResourceEndpointList"]
    return {"channel_arn": arn, "channel_name": name,
            "endpoints": {e["Protocol"]: e["ResourceEndpoint"] for e in endpoints}}


# ── Interview recording (browser MediaRecorder -> S3) ──────────────────────
# The browser records camera+mic and PUTs a chunk every few seconds, so a tab
# crash still leaves us everything up to that point. All chunks come from one
# MediaRecorder stream, so byte-concatenating them in order reproduces the
# original file (chunk 0 carries the WebM header). No new AWS services.
def recording_part_key(tenant_id: str, interview_id: str, part: int) -> str:
    return (f"tenants/{tenant_id}/interviews/{interview_id}"
            f"/recording/part-{part:05d}.webm")


def recording_full_key(tenant_id: str, interview_id: str) -> str:
    return f"tenants/{tenant_id}/interviews/{interview_id}/recording/full.webm"


def presign_recording_part(tenant_id: str, interview_id: str, part: int) -> dict:
    key = recording_part_key(tenant_id, interview_id, part)
    return {"key": key, "url": presign_put(key, "video/webm", seconds=900), "part": part}


def concat_recording(tenant_id: str, interview_id: str) -> str | None:
    """Stitch the uploaded chunks into one playable file. Returns its S3 key."""
    prefix = f"tenants/{tenant_id}/interviews/{interview_id}/recording/"
    parts = []
    paginator = s3().get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=config.ARTIFACTS_BUCKET, Prefix=prefix):
        for obj in page.get("Contents", []):
            name = obj["Key"].rsplit("/", 1)[-1]
            if name.startswith("part-") and name.endswith(".webm"):
                parts.append(obj["Key"])
    if not parts:
        log.info("no recording chunks for %s", interview_id)
        return None

    parts.sort()  # zero-padded names sort chronologically
    buf = bytearray()
    for key in parts:
        buf += s3().get_object(Bucket=config.ARTIFACTS_BUCKET, Key=key)["Body"].read()

    full = recording_full_key(tenant_id, interview_id)
    s3().put_object(Bucket=config.ARTIFACTS_BUCKET, Key=full,
                    Body=bytes(buf), ContentType="video/webm")
    log.info("recording stitched: %s (%d chunks, %.1f MB)",
             full, len(parts), len(buf) / 1e6)
    return full


# ── S3 artifacts ───────────────────────────────────────────────────────────
# ══ Object storage ════════════════════════════════════════════════════════
# Routed through STORAGE_BACKEND so local development needs no AWS credentials.
# Callers are unchanged: they still get a URL that grants one operation and
# expires, whether that is an S3 presigned URL or one of our own /blob routes.

def _local() -> bool:
    return config.STORAGE_BACKEND in ("postgres", "local")


def blob_backend():
    """The local blob module for the configured backend: filesystem or Postgres."""
    if config.STORAGE_BACKEND == "local":
        from app.infra.storage import localfs
        return localfs
    from app.infra.storage import blobstore
    return blobstore


def presign_get(key: str, seconds: int = 3600) -> str:
    if _local():
        return blob_backend().presign_get(key, seconds)
    return s3().generate_presigned_url(
        "get_object", Params={"Bucket": config.ARTIFACTS_BUCKET, "Key": key},
        ExpiresIn=seconds)


def presign_put(key: str, content_type: str, seconds: int = 3600) -> str:
    if _local():
        return blob_backend().presign_put(key, content_type, seconds)
    return s3().generate_presigned_url(
        "put_object",
        Params={"Bucket": config.ARTIFACTS_BUCKET, "Key": key, "ContentType": content_type},
        ExpiresIn=seconds)


def put_json(key: str, payload: dict) -> str:
    if _local():
        blob_backend().put_json(key, payload)
        return f"blob://{key}"
    s3().put_object(Bucket=config.ARTIFACTS_BUCKET, Key=key,
                    Body=json.dumps(payload, ensure_ascii=False, indent=2).encode(),
                    ContentType="application/json")
    return f"s3://{config.ARTIFACTS_BUCKET}/{key}"


def get_text(key: str) -> str:
    if _local():
        return blob_backend().get_text(key)
    obj = s3().get_object(Bucket=config.ARTIFACTS_BUCKET, Key=key)
    return obj["Body"].read().decode("utf-8", errors="ignore")


def put_bytes(key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
    """Server-side upload — used by the /blob PUT route and the recording concat."""
    if _local():
        blob_backend().put_bytes(key, data, content_type)
        return f"blob://{key}"
    s3().put_object(Bucket=config.ARTIFACTS_BUCKET, Key=key, Body=data,
                    ContentType=content_type)
    return f"s3://{config.ARTIFACTS_BUCKET}/{key}"


def get_bytes(key: str) -> bytes:
    if _local():
        return blob_backend().get_bytes(key)
    return s3().get_object(Bucket=config.ARTIFACTS_BUCKET, Key=key)["Body"].read()


def storage_status() -> dict:
    if _local():
        return blob_backend().status()
    return {"backend": "s3", "bucket": config.ARTIFACTS_BUCKET}
