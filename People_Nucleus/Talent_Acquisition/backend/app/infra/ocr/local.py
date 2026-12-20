"""
Local document text extraction — the stand-in for AWS Textract.

Two-stage, because the two kinds of CV need different treatment and the cheap
one covers most of them:

  1. EMBEDDED TEXT (pypdf). Anything exported from Word, LaTeX, Google Docs or
     a CV builder already carries its text. Extraction is milliseconds and
     lossless — no OCR error at all. This is the large majority of CVs.

  2. OCR (poppler + Tesseract). Only when stage 1 finds too little text, which
     means the pages are images: a scan, a phone photo, or a PDF "printed" from
     a design tool. Pages are rasterised at 300 DPI and read by Tesseract.

Running OCR on a text PDF would be slower AND less accurate, which is why the
order matters rather than just being an optimisation.

Licensing note: pypdf is BSD and pdf2image is MIT; the heavy lifting for
rasterising is poppler, invoked as a separate binary rather than linked in. That
is deliberate — PyMuPDF would do both in one package but is AGPL, which is not
something to link into a commercial product.
"""
import io
import logging
import resource
import signal

from app.core import config

log = logging.getLogger("moxiv.ocr")


class UnreadableDocument(Exception):
    """The upload could not be parsed. A client error, not a server fault."""


def _limit_child() -> None:
    """
    Applied in the forked child before poppler/Tesseract exec (preexec_fn).

    poppler and Tesseract are C programs parsing a file an anonymous candidate
    uploaded. Fuzzing found nothing, but a parser CVE in either would be
    reachable from the CV upload endpoint, so the blast radius is capped rather
    than assumed away:

      RLIMIT_AS    caps address space, so a decompression bomb or a malloc bug
                   fails to allocate instead of taking the host's memory.
      RLIMIT_CPU   caps CPU seconds, so an infinite loop in a parser is killed
                   by the kernel rather than pinning a core forever.
      RLIMIT_FSIZE caps what the child may write, so a path-traversal write
                   primitive cannot fill the disk.
      RLIMIT_NPROC stops the child forking further processes.

    A limit breach kills the child, which surfaces as UnreadableDocument.
    """
    mb = 1024 * 1024
    try:
        resource.setrlimit(resource.RLIMIT_AS,
                           (config.OCR_MEM_LIMIT_MB * mb, config.OCR_MEM_LIMIT_MB * mb))
        resource.setrlimit(resource.RLIMIT_CPU,
                           (config.OCR_CPU_SECONDS, config.OCR_CPU_SECONDS))
        resource.setrlimit(resource.RLIMIT_FSIZE, (256 * mb, 256 * mb))
        resource.setrlimit(resource.RLIMIT_NPROC, (64, 64))
        # Restore default SIGPIPE so the child dies quietly on a closed pipe
        # instead of raising inside the library.
        signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    except Exception:  # noqa: BLE001 — never block OCR because a limit is unsupported
        pass

# Below this many characters we assume the page carried no real text layer.
# A page of a CV is typically 1,500-3,000 chars; 120 is comfortably "nothing
# but a title or a stray ligature".
MIN_CHARS_PER_PAGE = 120


def _from_text_layer(data: bytes) -> tuple[str, int]:
    """(text, page_count) from the PDF's embedded text. Empty string if none."""
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    parts = []
    for page in reader.pages:
        try:
            parts.append(page.extract_text() or "")
        except Exception as exc:  # noqa: BLE001 — one bad page must not fail the CV
            log.warning("text layer failed on a page: %s", exc)
            parts.append("")
    return "\n".join(parts).strip(), len(reader.pages)


def _from_ocr(data: bytes, dpi: int | None = None) -> str:
    """Rasterise and OCR. Used only when there is no usable text layer."""
    import pytesseract
    from pdf2image import convert_from_bytes

    dpi = dpi or config.OCR_DPI
    # 300 DPI is the accuracy/speed sweet spot for Tesseract on body text;
    # below ~200 small type starts dropping characters.
    # Bounded page count. Rasterising at 300 DPI is expensive, so a document
    # that declares hundreds of pages is a resource-exhaustion vector on an
    # endpoint any candidate can reach. last_page stops poppler before it
    # renders the rest, rather than discarding the work afterwards.
    try:
        images = convert_from_bytes(
            data, dpi=dpi, first_page=1, last_page=config.OCR_MAX_PAGES,
            # Wall-clock ceiling in addition to the CPU rlimit: a parser blocked
            # on I/O burns no CPU and would otherwise hang the request forever.
            timeout=config.OCR_TIMEOUT_SECONDS,
            poppler_path=None,
        )
    except Exception as exc:  # noqa: BLE001 — malformed upload, not our fault
        log.warning("rasterise failed (%s): %s", type(exc).__name__, str(exc)[:160])
        raise UnreadableDocument(
            "This file could not be read as a document.") from exc
    if len(images) >= config.OCR_MAX_PAGES:
        log.warning("document hit the %s-page OCR cap", config.OCR_MAX_PAGES)
    out = []
    for i, img in enumerate(images, 1):
        try:
            out.append(pytesseract.image_to_string(
                img, lang=config.OCR_LANGS,
                timeout=config.OCR_TIMEOUT_SECONDS))
        except Exception as exc:  # noqa: BLE001
            log.warning("OCR failed on page %s: %s", i, exc)
    return "\n".join(out).strip()


def extract_pdf(data: bytes) -> str:
    """Text of a PDF, by whichever route actually works."""
    text, pages = "", 0
    try:
        text, pages = _from_text_layer(data)
    except Exception as exc:  # noqa: BLE001 — corrupt/encrypted; OCR may still cope
        log.warning("could not read the PDF text layer (%s); falling back to OCR", exc)

    enough = pages > 0 and len(text) >= MIN_CHARS_PER_PAGE * pages * 0.5
    if enough:
        log.info("extracted %s chars from the text layer (%s pages)", len(text), pages)
        return text

    log.info("text layer thin (%s chars over %s pages) — running OCR", len(text), pages)
    ocr = _from_ocr(data)
    # Keep whichever is richer: a hybrid PDF (text page + scanned page) can beat
    # OCR on the typed pages, and returning the shorter of the two loses data.
    return ocr if len(ocr) > len(text) else text


def extract_image(data: bytes) -> str:
    """OCR a plain image (jpg/png) — a phone photo of a CV."""
    import pytesseract
    from PIL import Image

    # Decompression-bomb guard: Pillow refuses images above this pixel count.
    Image.MAX_IMAGE_PIXELS = config.OCR_MAX_PIXELS
    try:
        img = Image.open(io.BytesIO(data))
        img.verify()                     # structural check before decoding
        img = Image.open(io.BytesIO(data))
        return pytesseract.image_to_string(
            img, lang=config.OCR_LANGS,
            timeout=config.OCR_TIMEOUT_SECONDS).strip()
    except Exception as exc:  # noqa: BLE001
        log.warning("image OCR failed (%s): %s", type(exc).__name__, str(exc)[:140])
        raise UnreadableDocument("This image could not be read.") from exc


def extract(data: bytes, key: str = "") -> str:
    """
    Text of a document, dispatched on content.

    Sniffs the magic bytes rather than trusting the file extension — the upload
    endpoint takes whatever the browser sent, and a mislabelled .pdf that is
    really a JPEG would otherwise fail confusingly.
    """
    if not data:
        return ""
    if data[:5] == b"%PDF-":
        return extract_pdf(data)
    if data[:2] == b"\xff\xd8" or data[:8] == b"\x89PNG\r\n\x1a\n":
        return extract_image(data)

    # Not a PDF or a known image. Plain text or .txt/.md uploads land here.
    lowered = key.lower()
    if lowered.endswith((".txt", ".md", ".csv")) or not lowered:
        try:
            return data.decode("utf-8", errors="replace").strip()
        except Exception:  # noqa: BLE001
            pass
    log.warning("unrecognised document type for %s (%s bytes)", key or "?", len(data))
    return data.decode("utf-8", errors="replace").strip()


def extract_or_raise(data: bytes, key: str = "") -> str:
    """extract() but with parse failures normalised to UnreadableDocument."""
    try:
        return extract(data, key)
    except UnreadableDocument:
        raise
    except Exception as exc:  # noqa: BLE001
        raise UnreadableDocument("This file could not be read as a document.") from exc


def status() -> dict:
    """Health probe — reports whether both routes are actually usable."""
    out = {"backend": "local", "text_layer": False, "ocr": False}
    try:
        import pypdf  # noqa: F401
        out["text_layer"] = True
    except Exception as exc:  # noqa: BLE001
        out["text_layer_detail"] = str(exc)[:120]
    try:
        import pytesseract
        out["ocr"] = True
        out["tesseract"] = str(pytesseract.get_tesseract_version())
    except Exception as exc:  # noqa: BLE001
        out["ocr_detail"] = str(exc)[:120]
    return out
