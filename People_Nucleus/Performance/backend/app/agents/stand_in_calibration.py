"""The stand-in's written rules for the Calibration Agent's discussion
prompts (plan R3-2C): one question per flag, the same flags always giving
the same questions, and nothing leaves the backend. Every number is copied
from the request as the request writes it, and no prompt suggests a rating.
"""

from typing import Any

from app.agents.calibration_task import PromptRequest


def _question(request: PromptRequest, kind: str) -> str | None:
    rating = request.rating or "the rating"
    what = request.what_score
    if kind == "above_evidence":
        return f"The what score is {what}: what evidence beyond the KPIs supports {rating}?"
    if kind == "below_evidence":
        return f"The what score is {what}: what holds the rating at {rating}?"
    if kind == "repeat":
        return (
            f"{rating} for {request.years_running} years running: does this year's evidence "
            "read differently from the years before?"
        )
    if kind == "override":
        return (
            f"The rating moved from {request.requested} to {rating} after the proposal, away "
            "from the evidence: what is the reason beyond the KPIs?"
        )
    if kind == "thin_evidence":
        return (
            f"The pack holds {request.feedback} confirmed feedback items and "
            f"{request.check_ins} confirmed check-ins: what other evidence was looked at?"
        )
    return None


def prompts(request: PromptRequest) -> dict[str, Any]:
    found = []
    for flag in request.flags:
        text = _question(request, flag.kind)
        if text:
            found.append({"flag": flag.kind, "text": text})
    return {"prompts": found}
