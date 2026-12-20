"""
CV intake: pull the text out of an uploaded file, then have the model turn it
into the structured profile the interviewer builds its scenarios from.

PDF (text layer), DOCX and plain text are read locally with no system
binaries. A scanned, image-only PDF yields no text; the interview then runs
exactly as it would without a CV rather than failing.

The parsed profile is checked back against the source text before it is used
(guard.validate_profile): a CV that talks the model into inventing a PhD and
fifteen years at Google gets those claims dropped, because none of them appear
in the document.
"""
import io
import logging
import re
import zipfile

from app.llm import guard, prompts
from app.llm import provider as llm
from app.utils import extract_json_block

log = logging.getLogger("interview.cv")

MAX_PDF_PAGES = 10
MAX_TEXT_CHARS = 20_000
ALLOWED_EXTENSIONS = (".pdf", ".docx", ".txt")


class UnreadableCV(ValueError):
    """The upload could not be read. A client error, not a server fault."""


def kind(filename: str, data: bytes) -> str | None:
    """
    "pdf", "docx" or "txt": what the file is read as, or None. A stored CV is
    named by this, never by the uploaded name — otherwise "cv.html" would be
    served back as a web page from this site.
    """
    name = (filename or "").lower()
    if name.endswith(".pdf") or data[:5] == b"%PDF-":
        return "pdf"
    if name.endswith(".docx"):
        return "docx"
    if name.endswith(".txt"):
        return "txt"
    return None


def extract_text(filename: str, data: bytes) -> str:
    try:
        k = kind(filename, data)
        if k == "pdf":
            return _pdf(data)
        if k == "docx":
            return _docx(data)
        if k == "txt":
            return data.decode("utf-8", errors="replace")[:MAX_TEXT_CHARS]
    except UnreadableCV:
        raise
    except Exception as exc:  # noqa: BLE001 — any parser failure is "unreadable"
        log.warning("CV extraction failed for %s: %s", filename, exc)
        raise UnreadableCV("We couldn't read that file. Please upload a PDF, DOCX or TXT.")
    raise UnreadableCV("Please upload your CV as a PDF, DOCX or TXT file.")


def _pdf(data: bytes) -> str:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    if reader.is_encrypted:
        raise UnreadableCV("That PDF is password-protected. Please upload an unlocked copy.")
    parts = []
    for page in reader.pages[:MAX_PDF_PAGES]:
        parts.append(page.extract_text() or "")
        if sum(len(p) for p in parts) > MAX_TEXT_CHARS:
            break
    return "\n".join(parts)[:MAX_TEXT_CHARS]


def _docx(data: bytes) -> str:
    """A .docx is a zip; the body text lives in word/document.xml."""
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        info = z.getinfo("word/document.xml")
        if info.file_size > 10 * 1024 * 1024:        # zip-bomb guard
            raise UnreadableCV("That document is too large to read.")
        xml = z.read(info).decode("utf-8", errors="replace")
    xml = re.sub(r"</w:p>", "\n", xml)
    text = re.sub(r"<[^>]+>", "", xml)
    return re.sub(r"[ \t]+", " ", text)[:MAX_TEXT_CHARS]


_EMAIL_RX = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,24}")
_PHONE_RX = re.compile(r"\+?\d[\d\s\-()]{8,16}\d")
_HEADING = re.compile(r"^(curriculum vitae|resume|résumé|cv|profile)\b[:\s-]*", re.I)


def _in_text(value: str, text: str) -> bool:
    """Every word of `value` appears in the CV — so a name can't be invented."""
    words = [w for w in re.split(r"\W+", value.lower()) if len(w) > 1]
    low = text.lower()
    return bool(words) and all(w in low for w in words)


_NAME_RX = re.compile(r"(?:[^\W\d_]|[ .'\-])+")


def _clean_name(value: str) -> str:
    """
    Just the person's name. CVs often open with "Sara Ahmed - Backend Developer
    (2020-2025)", and a model asked for the name sometimes returns that whole
    line, so everything after a separator, bracket or digit is dropped.
    """
    v = _HEADING.sub("", value or "").strip()
    v = re.split(r"\s[-|–—•]\s|\s{2,}|[|(,]", v)[0].strip(" .-")
    words = v.split()
    # Letters only (no digits, no "@"), up to five words, each capitalised.
    if (1 <= len(words) <= 5 and len(v) <= 60 and _NAME_RX.fullmatch(v)
            and all(w[0].isupper() for w in words)):
        return v
    return ""


def _name_from_first_line(text: str) -> str:
    """Most CVs open with the person's name. Used when the model gives none."""
    for line in text.splitlines()[:6]:
        if line.strip():
            name = _clean_name(line)
            return name if len(name.split()) >= 2 else ""
    return ""


def identity(cv_text: str, profile: dict) -> dict:
    """
    Name, email and phone for the report, read from the CV.

    Email and phone come straight from the text by pattern. The name comes from
    the model, but only if every word of it is actually in the CV; otherwise
    the CV's first line is used when it looks like a name.
    """
    text = cv_text or ""
    m = _EMAIL_RX.search(text)
    email = m[0].lower() if m else ""
    # 9-15 digits: a phone number, not a date range like "2020 - 2025".
    phone = next((p[0].strip() for p in _PHONE_RX.finditer(text)
                  if 9 <= sum(c.isdigit() for c in p[0]) <= 15), "")
    name = _clean_name(str((profile or {}).get("name") or ""))
    if not (name and _in_text(name, text)):
        name = _name_from_first_line(text)
    if name.isupper():                   # "SARA AHMED" as written on many CVs
        name = name.title()
    return {"name": name[:120], "email": email[:254], "phone": phone[:30]}


def parse_profile(cv_text: str, candidate: str = "") -> dict:
    """
    Structured profile from CV text. Returns {} when there is nothing usable, so
    callers treat it exactly like "no CV".
    """
    text = (cv_text or "").strip()
    if len(text) < 80:
        return {}
    try:
        prefix, volatile = prompts.build_resume_prompt(text)
        parsed = extract_json_block(llm.parse_cv(prefix, volatile)) or {}
    except Exception as exc:  # noqa: BLE001
        log.error("CV parse failed: %s", exc)
        parsed = {}
    profile = guard.validate_profile(parsed, text, candidate=candidate) if parsed else {}
    # Keep an excerpt either way: if the model returned nothing useful, the
    # interviewer and evaluator can still read the CV itself.
    profile["cv_excerpt"] = guard.sanitize_untrusted(text, source="cv", max_chars=4000)
    return profile
