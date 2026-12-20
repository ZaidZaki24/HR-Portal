"""The Calibration Agent's flags kept as records (plan R3-2D slice 2; the
Calibration Authority Matrix, A-312; A-251).

The ratings' guardrails (`app/ratings/guardrails.py`) keep each person's
flags in `rating_flag` and close no stage while one is open. They import
nothing from the agent: this module registers the refresher they call after
every change, before every stage closes and when a pack is opened.

- The flags are the year's `calibration_flags` rules (never a model), worked
  out on the person's whole record: everyone who reads them has a step in
  the rating and reads the past years under the same ratings rules.
- With the agent off for the person's entity, or no rules set, the rules
  raise nothing, so any open flag is cleared and nothing waits for one (R-07).
- A rating signed off at the leadership table, or locked, is left as it is.
"""

from collections import Counter

from app.agents import calibration_evidence as evidence
from app.agents import runtime
from app.platform.access_policy import AccessMapPolicy
from app.ratings import cycle, guardrails


def refresh(policy: AccessMapPolicy, year: int, states: list[cycle.PersonState]) -> None:
    session = policy.session
    board = cycle.Board(policy, year, states={s.person_ref: s for s in states})
    active = [
        s
        for s in states
        if s.rating is not None and s.current is not None and board.sits(s) in guardrails.ACTIVE
    ]
    if not active:
        return
    found_rules, _ = evidence.flag_rules(session, year)
    refs = {s.person_ref for s in active}
    counts = evidence.feedback_counts(session, year, refs) if found_rules else Counter()
    history = evidence.past_codes(session, year, refs) if found_rules else {}
    for state in active:
        raised: list[guardrails.RaisedFlag] = []
        entity = state.entry.entity_ref if state.entry else None
        if found_rules is not None and runtime.enabled(session, evidence.AGENT, entity):
            score, _ = evidence.score_now(session, year, state)
            raised = [
                guardrails.RaisedFlag(f.kind, f.words, f.sources)
                for f in evidence.person_flags(
                    found_rules,
                    year=year,
                    code=state.current.code,  # type: ignore[union-attr]
                    proposed=evidence.proposed_code(state),
                    score=score,
                    feedback=counts[state.person_ref],
                    history=history.get(state.person_ref, {}),
                )
            ]
        guardrails.sync_flags(session, state.rating, board.sits(state), raised)  # type: ignore[arg-type]


guardrails.register_flag_refresher(refresh)
