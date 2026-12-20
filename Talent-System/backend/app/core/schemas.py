"""
Request schemas for the trust boundaries (OWASP A05:2025 — Injection).

Most handlers here take `body: dict`, which means FastAPI validates nothing:
a missing key becomes a KeyError 500, a wrong type propagates until something
downstream breaks, and there is no bound on how much you can send.

These models cover the endpoints where the caller is either unauthenticated or
is a candidate — the places where input genuinely cannot be trusted. Each one
declares types, length bounds and `extra="forbid"`, so unexpected fields are
rejected rather than quietly carried along.

The remaining staff-authenticated endpoints still take dicts. That is a real
gap, listed as such rather than pretended away; they sit behind a password and
a role check, so they are a lower priority than these.
"""
import re

from pydantic import BaseModel, ConfigDict, Field, field_validator


class Strict(BaseModel):
    """Reject unknown fields everywhere rather than ignoring them."""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


# ── Authentication ─────────────────────────────────────────────────────────
class StaffLogin(Strict):
    # A CNIC is 13 digits; accept punctuation and normalise it away.
    cnic: str = Field(min_length=5, max_length=20)
    password: str = Field(min_length=8, max_length=256)

    @field_validator("cnic")
    @classmethod
    def digits_only(cls, v: str) -> str:
        d = re.sub(r"\D", "", v or "")
        if not 5 <= len(d) <= 15:
            raise ValueError("CNIC must be 5-15 digits")
        return d


class ManagerLogin(Strict):
    """Step one is {email}; step two adds the emailed one-time code."""
    email: str = Field(min_length=3, max_length=254)
    code: str | None = Field(default=None, max_length=12)

    @field_validator("email")
    @classmethod
    def lower(cls, v: str) -> str:
        return v.strip().lower()

    @field_validator("code")
    @classmethod
    def digits(cls, v: str | None) -> str | None:
        return re.sub(r"\D", "", v) if v else None


class CandidateLogin(Strict):
    cnic: str = Field(min_length=5, max_length=20)
    tenant_id: str | None = Field(default=None, max_length=64)

    @field_validator("cnic")
    @classmethod
    def digits_only(cls, v: str) -> str:
        d = re.sub(r"\D", "", v or "")
        if not 5 <= len(d) <= 15:
            raise ValueError("CNIC must be 5-15 digits")
        return d


# ── Interview (candidate-facing) ───────────────────────────────────────────
_ID = r"^[A-Za-z0-9_\-]{1,64}$"


class InterviewStart(Strict):
    interview_id: str | None = Field(default=None, pattern=_ID)
    job_id: str | None = Field(default=None, pattern=_ID)
    language: str | None = Field(default=None, max_length=16)


class InterviewAnswer(Strict):
    interview_id: str = Field(pattern=_ID)
    question_id: str = Field(pattern=_ID)
    # Bounded here as well as in the handler: a spoken answer is not a novel,
    # and every submission costs an inference call (OWASP LLM06).
    transcript: str = Field(default="", max_length=8000)


class InterviewComplete(Strict):
    interview_id: str = Field(pattern=_ID)


# ── External webhook ───────────────────────────────────────────────────────
class RequisitionEvent(BaseModel):
    """
    Deliberately permissive about EXTRA fields — an external system will add
    its own over time and rejecting them would break the integration. Types and
    sizes are still enforced on the fields we read.
    """
    model_config = ConfigDict(extra="allow", str_strip_whitespace=True)

    title: str | None = Field(default=None, max_length=300)
    department: str | None = Field(default=None, max_length=200)
    location: str | None = Field(default=None, max_length=200)
    requisition_id: str | None = Field(default=None, max_length=128)
