"""
Storage routes.
"""
import json
import logging
import uuid
import threading
import time
import boto3
from fastapi import FastAPI, Depends, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.core import config
from app.db import facade as db
from app.db import sqlserver
from app.infra.llm import provider as llm_mod
from app.core import security
from app.modules.agents import approvals
from app.core import access
from app.core import schemas
from app.infra.ocr import local as ocr_local
from app.core import preflight
from app.core import auth
from app.modules.jobs import service as jobs_mod
from app.modules.candidates import resume as resume_mod
from app.modules.interviews import service as interview_mod
from app.modules.integrity import service as integrity_mod
from app.modules.evaluation import ranking as ranking_mod
from app.modules.tenants import platform_admin
from app.infra.storage import media
from app.modules.candidates import service as crm_mod
from app.modules.candidates import applications
from app.infra.email import notifications
from app.modules.jobs import pipeline as pipeline_mod
from app.modules.analytics import service as analytics_mod
from app.modules.copilot import service as copilot_mod
from app.modules.workable import admin as wk_admin
from app.modules.tenants import service as tenants_mod
from app.modules.integrations import service as integrations_mod
from app.modules.agents import store as agents_store
from app.modules.agents import requisition as agent_requisition
from app.modules.agents import runtime as agent_runtime
from app.modules.interviews import pipeline as interview_pipeline
from app.modules.integrations import teams as teams
from app.core.utils import now_iso, new_id, to_dynamo, from_dynamo
from fastapi import APIRouter
from app.core.deps import (
    audit, rate_limit, is_staff, current_tenant, own_key, own_interview,
    norm_cnic, log, DEV_TENANT, DEV_CNICS, _sqs,
)

router = APIRouter()


# ══ Local blob storage ═════════════════════════════════════════════════════
# The replacement for S3 presigned URLs when STORAGE_BACKEND=postgres. The
# token itself is the authorisation — it names one key, one operation and an
# expiry, signed with the app secret — so these two routes are deliberately
# unauthenticated, exactly like the S3 URLs they stand in for.

# Every key the API hands out ends in one of these. The stored type comes from
# the key the server chose, not the uploader's Content-Type header, so nobody
# can store an HTML or SVG page and have it served back as one (OWASP A03).
_TYPES = {
    "pdf": "application/pdf", "doc": "application/msword",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp",
    "webm": "video/webm", "mp4": "video/mp4", "wav": "audio/wav", "mp3": "audio/mpeg",
    "ogg": "audio/ogg", "m4a": "audio/mp4", "txt": "text/plain", "vtt": "text/vtt",
    "json": "application/json",
}
# Shown in the browser; anything else downloads instead of rendering.
_INLINE = ("image/", "audio/", "video/", "application/pdf")


def _type_for(key: str) -> str:
    ext = key.rsplit(".", 1)[-1].lower() if "." in key.rsplit("/", 1)[-1] else ""
    return _TYPES.get(ext, "application/octet-stream")


# VAPT-012: an uploaded file must really be a clean document/image of the type
# the server assigned to its key — not just at the first byte. The checks below
# are (1) a file-signature (magic-byte) match, then a DEEP content scan for
# (2) the EICAR test string, (3) HTML/script/web-shell markers, (4) active
# content inside a PDF, and (5) a macro project inside a .docx. A magic-byte
# header alone is trivially spoofed ("%PDF" + an arbitrary payload), so the
# deep scan is what actually stops a malicious file that carries a valid header.
# (A full antivirus engine — e.g. ClamAV — is the complete control; this is the
# in-application defence when no external scanner is wired in.)
_MAGIC = {
    "application/pdf": (b"%PDF",),
    "application/msword": (b"\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1",),
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": (b"PK\x03\x04",),
    "image/jpeg": (b"\xFF\xD8\xFF",),
    "image/png": (b"\x89PNG\r\n\x1a\n",),
    "image/webp": (b"RIFF",),
}

# The anti-malware test string every scanner (and every pentester) uses. Present
# in any part of any upload → reject. (Kept split so this source file itself is
# not flagged by a scanner.)
_EICAR = b"EICAR-STANDARD-ANTIVIRUS-" + b"TEST-FILE"
# HTML / script / web-shell markers. All are long, distinctive ASCII sequences,
# so a genuine document won't contain them but a planted payload will. (Short
# 2–3 byte markers are deliberately avoided — they collide with binary content.)
_SCRIPT_MARKERS = (b"<script", b"<!doctype", b"<html", b"<?php", b"<svg",
                   b"javascript:", b"vbscript:", b"#!/bin/", b"#!/usr/bin/")
# Active content inside a PDF: JavaScript, auto-run actions, launching programs,
# embedded files, dynamic forms. A plain CV PDF has none of these. Only long,
# distinctive names are listed (the 2–3 byte /JS and /AA forms are skipped to
# avoid matching compressed stream bytes in a benign PDF).
_PDF_BAD = (b"/javascript", b"/openaction", b"/launch", b"/embeddedfile",
            b"/richmedia", b"/xfa")
# A macro-enabled Office package carries this part inside its zip.
_OOXML_MACRO = b"vbaproject.bin"
# Document types where an HTML/script payload actually matters. Images are left
# to the magic-byte + EICAR checks (they are served as their type with
# Content-Disposition + nosniff and are never executed).
_DOC_TYPES = {
    "application/pdf", "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}


def _reject_bad_content(key: str, body: bytes) -> None:
    ct = _type_for(key)
    sigs = _MAGIC.get(ct)
    head = body[:16]
    # 1) Signature must match the type the server assigned to this key.
    if sigs and not any(head.startswith(s) for s in sigs):
        raise HTTPException(status_code=415,
                            detail="File content doesn't match its type — upload a valid file.")

    # Deep scan. Bodies here are small (résumés, selfies); cap the window so a
    # pathological upload can't blow up memory, while still covering a zip's
    # trailing central directory (where a macro part is indexed).
    if len(body) <= 8_000_000:
        scan = body
    else:
        scan = body[:4_000_000] + body[-4_000_000:]
    low = scan.lower()

    # 2) EICAR anywhere → reject (applies to every upload type).
    if _EICAR in scan:
        raise HTTPException(status_code=415, detail="This file was rejected by content scanning.")
    # 3) No HTML / script / web-shell content inside a document upload.
    if ct in _DOC_TYPES and any(m in low for m in _SCRIPT_MARKERS):
        raise HTTPException(status_code=415, detail="Active or script content is not allowed.")
    # 4) PDFs must not carry JavaScript, auto-actions, launches or embedded files.
    if ct == "application/pdf" and any(m in low for m in _PDF_BAD):
        raise HTTPException(status_code=415,
                            detail="This PDF contains active content and was rejected.")
    # 5) Word .docx is a zip — reject macro-enabled packages.
    if ct.endswith("wordprocessingml.document") and _OOXML_MACRO in low:
        raise HTTPException(status_code=415, detail="Macro-enabled documents are not allowed.")


@router.put("/blob/put/{token}")
async def blob_put(token: str, request: Request):
    """Receive an upload the frontend was handed a presigned PUT URL for."""
    blobstore = media.blob_backend()
    try:
        key = blobstore.verify_token(token, "put")
    except ValueError:
        raise HTTPException(status_code=403, detail="Invalid or expired upload link")
    from starlette.concurrency import run_in_threadpool
    await run_in_threadpool(rate_limit, request, "blob-put", config.RL_BLOB_PUT)  # may query the store
    # Read in chunks and stop at the ceiling. The size middleware only sees a
    # declared Content-Length; a chunked upload declares none and would
    # otherwise be read whole into memory first.
    chunks, size = [], 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > config.BLOB_MAX_BYTES:
            raise HTTPException(status_code=413, detail="File too large")
        chunks.append(chunk)
    body = b"".join(chunks)
    _reject_bad_content(key, body)   # VAPT-012: validate file signature
    blobstore.put_bytes(key, body, _type_for(key))
    log.info("blob stored %s (%s bytes)", key, len(body))
    return {"ok": True, "key": key, "bytes": len(body)}


@router.get("/blob/get/{token}")
def blob_get(token: str):
    """Serve a blob the frontend was handed a presigned GET URL for."""
    blobstore = media.blob_backend()
    from fastapi.responses import Response
    try:
        key = blobstore.verify_token(token, "get")
    except ValueError:
        raise HTTPException(status_code=403, detail="Invalid or expired link")
    meta = blobstore.get_meta(key)
    if not meta:
        raise HTTPException(status_code=404, detail="Not found")
    ctype = _type_for(key)
    name = key.rsplit("/", 1)[-1]
    disposition = "inline" if ctype.startswith(_INLINE) else "attachment"
    return Response(content=blobstore.get_bytes(key), media_type=ctype, headers={
        "Content-Disposition": f'{disposition}; filename="{name}"',
        "Cache-Control": "private, no-store",
    })
