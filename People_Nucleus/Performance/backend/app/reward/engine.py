"""The engine harness (F72; plain BRD section 13: "any past number can be
replayed exactly, with the rule version it used"; Developer BRD 6 and NFR-09 *).

A calculator is a pure function `(inputs, rules) -> (steps, output)` under a
(kind, version). `run` stores every run as a `Calculation`: the inputs, the
rule versions, each step and the output, with the hashes of the canonical
inputs and output. `replay` loads the rule versions a record names, runs the
same calculator version on the stored inputs and compares the output hash.

- A calculator is never changed in place: a change is a new version, and the
  old one stays registered so its records still replay.
- Inputs go through their stored JSON form before the calculator sees them,
  so the first run and every replay read exactly the same values.
- A pay calculation in mode `final` runs only through the pay gate (F57,
  A-160); `what_if` and `check` runs skip it and are never released.
- No AI model is anywhere in here (CLAUDE.md section 3; tests/test_data_boundaries.py).
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.platform.problems import FieldError, ProblemError
from app.reward import canonical, gate, rules
from app.reward.calculators import (
    asr_increment,
    merit_matrix,
    scorecard_score,
    sti_accrual,
    sti_payout,
    sti_pool,
    total_compensation,
    what_score,
)
from app.reward.models import Calculation, PlanRuleVersion
from app.scorecards import scoring
from app.scorecards.models import PayoutCurve

Compute = Callable[[dict[str, Any], dict[str, Any]], tuple[list[dict], dict[str, Any]]]


@dataclass(frozen=True)
class Calculator:
    kind: str
    version: int
    compute: Compute
    # A pay calculation (a bonus, an increment) passes the pay gate (A-160).
    pay: bool


CALCULATORS: dict[tuple[str, int], Calculator] = {}


def register(calculator: Calculator) -> None:
    key = (calculator.kind, calculator.version)
    if key in CALCULATORS:
        raise ValueError(f"{key} is registered already: add a new version instead.")
    CALCULATORS[key] = calculator


def latest(kind: str) -> Calculator:
    versions = [c for (k, _), c in CALCULATORS.items() if k == kind]
    if not versions:
        raise LookupError(f"No calculator for {kind!r}.")
    return max(versions, key=lambda c: c.version)


register(
    Calculator(scorecard_score.KIND, scorecard_score.VERSION, scorecard_score.compute, pay=False)
)
# Plan R3-2A: evidence for the rating, never pay (A-190).
register(Calculator(what_score.KIND, what_score.VERSION, what_score.compute, pay=False))
# Plan R3-3A: the bonus, the first pay calculation; final runs pass the gate (A-211).
register(Calculator(sti_payout.KIND, sti_payout.VERSION, sti_payout.compute, pay=True))
# Plan R3-3B: the pool a run draws from is pay money, so a final one passes the
# gate; the accrual is Finance's estimate for the books, not pay, so it runs
# at any time (A-229).
register(Calculator(sti_pool.KIND, sti_pool.VERSION, sti_pool.compute, pay=True))
register(Calculator(sti_accrual.KIND, sti_accrual.VERSION, sti_accrual.compute, pay=False))
# Plan R3-4A: the merit matrix spends the salary-review budget, so a final
# build passes the gate; a what-if build runs at any time (A-241).
register(Calculator(merit_matrix.KIND, merit_matrix.VERSION, merit_matrix.compute, pay=True))
# Plan R3-4B: each person's increase, from the approved matrix (A-254, A-257).
register(Calculator(asr_increment.KIND, asr_increment.VERSION, asr_increment.compute, pay=True))
# Plan R3-5C: the total-compensation view of a committee pack reports pay
# already decided and sets none, so it runs at any time, a closed year too (A-304).
register(
    Calculator(
        total_compensation.KIND, total_compensation.VERSION, total_compensation.compute, pay=False
    )
)


# ---- rules by version -----------------------------------------------------------------


class RuleMissingError(LookupError):
    pass


def _curve(session: Session, version: int) -> scoring.Curve:
    row = session.get(PayoutCurve, version)
    if row is None:
        raise RuleMissingError(f"payout_curve version {version} is not there.")
    return scoring.Curve(
        row.version, row.below_threshold, row.at_threshold, row.at_target, row.at_stretch
    )


def load_rules(
    session: Session, plan_year: int | None, rule_versions: dict[str, int]
) -> dict[str, Any]:
    """The rules a calculation names: `payout_curve` is the curve table's
    version; every other kind is that plan year's rule version, read with its
    schema."""
    loaded: dict[str, Any] = {}
    for kind, version in rule_versions.items():
        if kind == "payout_curve":
            loaded[kind] = _curve(session, int(version))
            continue
        row = session.scalar(
            select(PlanRuleVersion).where(
                PlanRuleVersion.plan_year == plan_year,
                PlanRuleVersion.kind == kind,
                PlanRuleVersion.version_no == int(version),
            )
        )
        if row is None:
            raise RuleMissingError(f"{kind} version {version} of {plan_year} is not there.")
        loaded[kind] = rules.SCHEMAS[kind].model_validate(row.content)
    return loaded


# ---- running and replaying ------------------------------------------------------------


@dataclass(frozen=True)
class Outcome:
    steps: list[dict[str, Any]]
    output: dict[str, Any]
    output_hash: str


def compute(calculator: Calculator, inputs: dict[str, Any], loaded: dict[str, Any]) -> Outcome:
    """Run a calculator on inputs in their stored form; nothing is kept."""
    steps, output = calculator.compute(canonical.plain(inputs), loaded)
    return Outcome(canonical.plain(steps), canonical.plain(output), canonical.digest(output))


def run(
    session: Session,
    kind: str,
    inputs: dict[str, Any],
    *,
    rule_versions: dict[str, int],
    plan_year: int | None,
    mode: str = "final",
    subject_type: str | None = None,
    subject_id: str | None = None,
    by: str | None = None,
) -> Calculation:
    """Run the newest calculator of a kind and store the record (F72)."""
    calculator = latest(kind)
    if calculator.pay and mode == "final":
        found = gate.check(session, plan_year)
        if not found.ready:
            raise ProblemError(
                409,
                "pay_gate_closed",
                "Nothing about pay is calculated until ratings and scorecard results are locked.",
                [FieldError(field=c.name, code=c.reason, message=c.message) for c in found.closed],
            )
    stored_inputs = canonical.plain(inputs)
    outcome = compute(calculator, stored_inputs, load_rules(session, plan_year, rule_versions))
    record = Calculation(
        kind=kind,
        calculator_version=calculator.version,
        plan_year=plan_year,
        mode=mode,
        subject_type=subject_type,
        subject_id=subject_id,
        rule_versions=dict(rule_versions),
        inputs=stored_inputs,
        input_hash=canonical.digest(stored_inputs),
        steps=outcome.steps,
        output=outcome.output,
        output_hash=outcome.output_hash,
        created_by=by,
    )
    session.add(record)
    session.flush()
    return record


@dataclass(frozen=True)
class Replay:
    calculation_id: str
    matched: bool | None  # None: could not be replayed
    expected: str
    actual: str | None
    why: str | None = None


def replay(session: Session, record: Calculation) -> Replay:
    """Run a stored calculation again with the calculator version and rule
    versions it names; it matches when the output hash is the same."""
    calculator = CALCULATORS.get((record.kind, record.calculator_version))
    expected = record.output_hash
    if calculator is None:
        return Replay(str(record.id), None, expected, None, "calculator_version_missing")
    if canonical.digest(record.inputs) != record.input_hash:
        return Replay(str(record.id), False, expected, None, "inputs_changed")
    try:
        loaded = load_rules(session, record.plan_year, record.rule_versions)
    except RuleMissingError:
        return Replay(str(record.id), None, expected, None, "rule_version_missing")
    actual = compute(calculator, record.inputs, loaded).output_hash
    return Replay(str(record.id), actual == expected, expected, actual)
