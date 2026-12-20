"""The stand-in's written rules for the Increment Agent's comparison of the
merit matrix options (plan R3-4C; A-268): the same facts always give the same
sentences, and nothing leaves the backend. Every number is copied from the
request as the request writes it; whether an option is wider or narrower than
the first is decided here from those figures, and no new number is written.
No sentence chooses an option: the CPO decides (A-244).
"""

from decimal import Decimal
from typing import Any

from app.agents.increment_task import BriefingRequest, OptionFacts, OptionsRequest


def _d(value: str | None) -> Decimal | None:
    return None if value is None else Decimal(value)


def _facts(request: OptionsRequest, o: OptionFacts) -> list[str]:
    said = []
    if o.within_tolerance:
        said.append(
            f"Option {o.option} spends {o.spend} of its {o.budget} budget, within "
            f"{request.tolerance}%."
        )
    else:
        said.append(
            f"Option {o.option} spends {o.spend} against its {o.budget} budget, off by "
            f"{o.off_by}: outside {request.tolerance}%."
        )
    if o.lowest is not None:
        said.append(
            f"Its increases run from {o.lowest}% to {o.highest}%, {o.average}% on average, "
            f"for {o.people} people."
        )
    if o.lifted:
        said.append(f"It lifts {o.lifted} of them to a minimum increase.")
    else:
        said.append("Nobody needs lifting to a minimum increase.")
    if o.smallest_gap is not None:
        said.append(f"The smallest gap between neighbouring ratings is {o.smallest_gap} points.")
    said += [f"Problem: {p}." for p in o.problems]
    return said


def _ratio(top: str, bottom: str) -> Decimal:
    return Decimal(top) / Decimal(bottom)


def _differences(first: OptionFacts, o: OptionFacts) -> list[str]:
    said = []
    gap, base = _d(o.smallest_gap), _d(first.smallest_gap)
    if gap is not None and base is not None and gap != base:
        side = "further apart" if gap > base else "closer together"
        said.append(
            f"Option {o.option} keeps neighbouring ratings {side} than option {first.option}: "
            f"a smallest gap of {o.smallest_gap} points against {first.smallest_gap}."
        )
    ratings, ratings_base = (
        _ratio(o.top_rating_weight, o.bottom_rating_weight),
        _ratio(first.top_rating_weight, first.bottom_rating_weight),
    )
    if ratings != ratings_base:
        side = "widens" if ratings > ratings_base else "narrows"
        said.append(
            f"Option {o.option} {side} the difference between the highest and lowest rating: "
            f"weights {o.top_rating_weight} to {o.bottom_rating_weight} against option "
            f"{first.option}'s {first.top_rating_weight} to {first.bottom_rating_weight}."
        )
    crs, crs_base = (
        _ratio(o.low_cr_weight, o.high_cr_weight),
        _ratio(first.low_cr_weight, first.high_cr_weight),
    )
    if crs != crs_base:
        side = "widens" if crs > crs_base else "narrows"
        said.append(
            f"Option {o.option} {side} the difference between the lowest and highest "
            f"compa-ratio band: weights {o.low_cr_weight} to {o.high_cr_weight} against "
            f"option {first.option}'s {first.low_cr_weight} to {first.high_cr_weight}."
        )
    if o.lowest is not None and first.lowest is not None:
        span = Decimal(o.highest) - Decimal(o.lowest)  # type: ignore[arg-type]
        span_base = Decimal(first.highest) - Decimal(first.lowest)  # type: ignore[arg-type]
        if span != span_base:
            side = "wider" if span > span_base else "narrower"
            said.append(
                f"Its increases spread {side} than option {first.option}'s: {o.lowest}% to "
                f"{o.highest}% against {first.lowest}% to {first.highest}%."
            )
    if o.lifted != first.lifted:
        side = "more" if o.lifted > first.lifted else "fewer"
        said.append(
            f"It lifts {side} people to a minimum than option {first.option}: {o.lifted} "
            f"against {first.lifted}."
        )
    if not said:
        said.append(f"Option {o.option} gives the same figures as option {first.option}.")
    return said


def options(request: OptionsRequest) -> dict[str, Any]:
    found: list[dict[str, str]] = []
    for o in request.options:
        found += [{"option": o.option, "kind": "facts", "text": t} for t in _facts(request, o)]
    first = request.options[0] if request.options else None
    for o in request.options[1:]:
        found += [
            {"option": o.option, "kind": "difference", "text": t}
            for t in _differences(first, o)  # type: ignore[arg-type]
        ]
    if request.approved_option:
        where = (
            "this build"
            if request.approved_build == request.build_no
            else f"build {request.approved_build}"
        )
        found.append(
            {
                "option": request.approved_option,
                "kind": "approved",
                "text": f"The CPO approved option {request.approved_option} of {where} for "
                f"{request.budget}.",
            }
        )
    return {"sentences": found}


# ---- slice 2: the briefing of a pay review sheet (A-307 to A-310) ---------------------------


def _plural(count: int, one: str, many: str) -> str:
    return one if count == 1 else many


def _sheet_facts(request: BriefingRequest) -> list[str]:
    said = [
        f"This sheet has {request.people} {_plural(request.people, 'person', 'people')}"
        + (
            "."
            if not request.not_covered
            else f", and {request.not_covered} more whose pay you "
            "may not read, so they are left out of everything below."
        )
    ]
    for bar in request.bars:
        line = (
            f"In {bar.currency} the recommendations cost {bar.recommended_cost} and the finals "
            f"{bar.final_cost}"
        )
        line += f", {bar.used_percent}% of the recommendations." if bar.used_percent else "."
        said.append(line)
        if bar.over:
            said.append(f"The {bar.currency} finals are over what the recommendations cost.")
    if request.lowest is not None:
        said.append(f"Final increases run from {request.lowest}% to {request.highest}%.")
    if request.lifted:
        said.append(
            f"{request.lifted} {_plural(request.lifted, 'is', 'are')} lifted to a minimum increase."
        )
    else:
        said.append("Nobody is lifted to a minimum increase.")
    if request.changed:
        said.append(
            f"The manager has changed {request.changed} of the recommendations."
            if request.changed != request.people
            else "The manager has changed every recommendation."
        )
    else:
        said.append("No recommendation has been changed.")
    if request.promoted:
        said.append(
            f"{request.promoted} {_plural(request.promoted, 'is', 'are')} promoted this year; a "
            "promotion is its own line outside the merit budget."
        )
    said.append(f"Where it stands: {request.where}.")
    return said


def _sheet_flags(request: BriefingRequest) -> list[str]:
    said = []
    if not request.flags_set:
        said.append(
            "No increment flags are set for this plan year, so only odd awards are checked."
        )
    if request.far_apart:
        said.append(
            f"{request.far_apart} {_plural(request.far_apart, 'person is', 'people are')} far from "
            f"their peers: others with the same job, grade and rating are more than "
            f"{request.gap_points} points away in compa-ratio."
        )
    if request.under_the_line:
        who = _plural(request.under_the_line, "person is", "people are")
        said.append(
            f"{request.under_the_line} {who} rated {' or '.join(request.low_ratings)} with a "
            f"compa-ratio under {request.line}."
        )
    if request.odd_awards:
        said.append(
            f"{request.odd_awards} {_plural(request.odd_awards, 'person is', 'people are')} in an "
            "out-of-order pair: a higher rating, or a lower compa-ratio, was given less."
        )
    if not (request.far_apart or request.under_the_line or request.odd_awards):
        said.append("Nobody on this sheet is flagged.")
    return said


def briefing(request: BriefingRequest) -> dict[str, Any]:
    found = [{"kind": "facts", "text": t} for t in _sheet_facts(request)]
    found += [{"kind": "flags", "text": t} for t in _sheet_flags(request)]
    return {"sentences": found}
