"""
Checks on files a candidate's browser uploads (VAPT VULN-001, VULN-003).

Two kinds of upload reach the server from the interview page:

    recording chunks  pieces of the MediaRecorder stream (WebM)
    room photos       the four frames of the room scan (JPEG or PNG)

Neither is ever executed or served as a page (files are stored under fixed
names with a fixed extension, and served with a sandbox CSP), but the content is
still checked so that only what the page legitimately sends is kept: the
declared type, the magic bytes, and known script / executable markers.
"""
import io
import statistics

from app import config

EBML_MAGIC = b"\x1a\x45\xdf\xa3"          # every WebM/Matroska file starts with this
JPEG_MAGIC = b"\xff\xd8\xff"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"

# Starts of files that are never part of a WebM stream. Only signatures of 4+
# bytes: a 2-byte one ("MZ", "<?") is the start of real stream data by chance
# too often. Short scripts are caught by the text check instead.
_FOREIGN_STARTS = (
    b"\x7fELF",               # Linux executable
    b"\xca\xfe\xba\xbe", b"\xcf\xfa\xed\xfe", b"\xfe\xed\xfa\xcf",   # Mach-O
    b"PK\x03\x04",            # zip / jar / docx
    b"%PDF",
)
# Script / markup / executable markers searched for anywhere in the first 4 KB
# (any case). Only markers of 5+ bytes, for the same reason.
_SCRIPT_MARKERS = (b"<?php", b"<script", b"<html", b"<!doctype", b"<svg ", b"<svg>",
                   b"<iframe", b"<body", b"<?xml", b"javascript:",
                   b"this program cannot be run")      # Windows .exe stub


class RejectedFile(ValueError):
    """The upload is not what this endpoint accepts."""


def _looks_textual(sample: bytes) -> bool:
    """
    Mostly printable ASCII: a script or markup, never compressed video. A very
    short body must be entirely printable to count (a tiny final chunk of real
    video is binary).
    """
    if not sample:
        return False
    printable = sum(1 for b in sample if 32 <= b < 127 or b in (9, 10, 13))
    if len(sample) < 32:
        return printable == len(sample)
    return printable / len(sample) > 0.95


def _check_not_script(body: bytes) -> None:
    head = body[:4096]
    stripped = head.lstrip(b" \t\r\n\x00\xef\xbb\xbf")   # whitespace, NULs, UTF-8 BOM
    if any(stripped.startswith(sig) for sig in _FOREIGN_STARTS):
        raise RejectedFile("executable or archive content")
    low = head.lower()
    if any(m in low for m in _SCRIPT_MARKERS):
        raise RejectedFile("script or markup content")
    if _looks_textual(head[:1024]):
        raise RejectedFile("text content")


def recording_chunk(content_type: str, body: bytes, first: bool) -> None:
    """
    Accept one MediaRecorder chunk, or raise RejectedFile.

    `first`: the segment's first chunk, which carries the WebM header (EBML
    magic and DocType "webm"). Later chunks are raw stream data with no header
    of their own, so they are checked for foreign content instead.
    """
    base = (content_type or "").split(";", 1)[0].strip().lower()
    if base not in config.RECORDING_CONTENT_TYPES:
        raise RejectedFile(f"content type {base or 'missing'!r} is not WebM")
    if not body:
        raise RejectedFile("empty chunk")
    if first:
        if not body.startswith(EBML_MAGIC) or b"webm" not in body[:64]:
            raise RejectedFile("first chunk is not a WebM header")
    _check_not_script(body)


def first_video_frame(data: bytes):
    """
    Decode the first picture of a recording's opening chunk, or raise
    RejectedFile. A WebM header followed by junk (a forged "recording" that
    only keeps the upload channel alive) has no picture in it. Returns a PIL
    image of that frame.
    """
    import av
    try:
        with av.open(io.BytesIO(data), "r") as container:
            if not container.streams.video:
                raise RejectedFile("the recording has no video track")
            for frame in container.decode(container.streams.video[0]):
                return frame.to_image()
    except RejectedFile:
        raise
    except Exception as exc:  # noqa: BLE001 — any decoder error means "not real video"
        raise RejectedFile(f"the recording could not be decoded ({type(exc).__name__})")
    raise RejectedFile("the recording's first chunk holds no picture")


def is_webm(data_start: bytes) -> bool:
    return data_start.startswith(EBML_MAGIC)


def room_photo(data: bytes) -> tuple[int, int]:
    """
    Accept one room-scan frame, or raise RejectedFile. Returns (width, height).

    The image is decoded on the server: magic bytes alone would let any file
    with the right first bytes through. A frame smaller than a real camera
    frame, or one that is a single flat colour (camera covered, or a blank
    image injected in place of the camera), is refused.
    """
    if not (data[:3] == JPEG_MAGIC or data[:8] == PNG_MAGIC):
        raise RejectedFile("The capture must be a JPEG or PNG image")
    from PIL import Image, UnidentifiedImageError
    try:
        with Image.open(io.BytesIO(data)) as im:
            im.verify()
        with Image.open(io.BytesIO(data)) as im:
            w, h = im.size
            gray = im.convert("L").resize((64, 48))
            pixels = list(gray.tobytes())          # one byte per pixel in mode L
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError) as exc:
        raise RejectedFile("The capture is not a readable image") from exc
    if w < config.ENV_MIN_IMAGE_WIDTH or h < config.ENV_MIN_IMAGE_HEIGHT:
        raise RejectedFile("The capture is too small to be a camera frame")
    # Only a truly flat frame (covered lens, solid-colour image): a dim room
    # still has texture and sensor noise well above this.
    if statistics.pstdev(pixels) < 1.5:
        raise RejectedFile("The capture is blank — check that the camera is not covered")
    return w, h


def frame_hash(data: bytes) -> int:
    """
    64-bit difference hash of an image: near-identical frames give hashes a few
    bits apart. Used to spot a static or looped feed in the room scan, where
    four different camera directions produced the same picture.
    """
    from PIL import Image
    with Image.open(io.BytesIO(data)) as im:
        small = im.convert("L").resize((9, 8))
        px = list(small.tobytes())
    bits = 0
    for row in range(8):
        for col in range(8):
            left, right = px[row * 9 + col], px[row * 9 + col + 1]
            bits = (bits << 1) | (1 if left > right else 0)
    return bits


def hash_distance(a: int, b: int) -> int:
    return bin(a ^ b).count("1")
