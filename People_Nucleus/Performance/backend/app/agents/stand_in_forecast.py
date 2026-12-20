"""The stand-in's written rules for the Forecast Agent's ELT note (plan
R2-3C; A-144): the same figures always give the same note, and nothing
leaves the backend. Every number it writes is copied from the request, as
the request writes it.

The note: a heading line with the scorecard and the month; the projected
score and its range, or that it is not available yet; how many measures are
on track, at risk and off track; then each measure off track, then at risk,
then on track, with its likely value, its range and what each month left
must bring for target; and the reminder that this is a forecast, never used
for pay, beside Finance's official forecast.
"""

from typing import Any

from app.agents.forecast_task import NoteLine, NoteRequest

ORDER = ("off track", "at risk", "on track", "no levels")


def _line(line: NoteLine) -> str:
    unit = f" {line.unit}" if line.unit else ""
    text = (
        f"{line.name}: likely {line.likely}{unit} for the year "
        f"(range {line.low} to {line.high}{unit})"
    )
    if line.needed_target is not None:
        needs = "needs at most" if line.lower_is_better else "needs"
        text += f"; target {needs} {line.needed_target}{unit} a month from here"
    return text + "."


def note(request: NoteRequest) -> dict[str, Any]:
    paragraphs = [f"{request.scorecard}: the forecast after the {request.month} close."]
    if request.score_likely is not None:
        paragraphs.append(
            f"Projected score: {request.score_likely}% "
            f"(range {request.score_low}% to {request.score_high}%)."
        )
    else:
        paragraphs.append(
            "There is no projected score yet: a measure has no threshold, target or stretch."
        )
    paragraphs.append(
        f"Of {request.line_count} measures, {request.on_track} on track, "
        f"{request.at_risk} at risk and {request.off_track} off track."
    )
    for band in ORDER:
        lines = [_line(line) for line in request.lines if line.band == band]
        if lines:
            paragraphs.append(f"{band.capitalize()}:\n" + "\n".join(lines))
    paragraphs.append(
        "This is a forecast from closed months, never used for pay. "
        "Finance's official forecast remains the reference number."
    )
    return {"text": "\n\n".join(paragraphs)}
