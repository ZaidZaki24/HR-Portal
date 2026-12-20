"""What the Pay Explainer may say (plan R3-5B; plain BRD section 11: "answers
... with each factor traced"; AGT-06 *: "the person's own sti_calculation,
increment_recommendation, rules and letters"; owner's answer A-285).

The facts are read from the same objects the letters' "how this was
calculated" panels are drawn from (`bonus.routes.result_out`,
`salary_review.desk_routes.letter_out`), so the explainer can never say
anything the panel does not show. Each fact is a label and a value written
exactly as it will be shown; the explainer's answer may use no number that is
not written in one of them (`pay_explainer_task`).

Only letters that show to the person are read (`shown_to_them`: the CPO's pay
release date has passed, no hold keeps it back). Nothing here carries a name,
a person reference, anyone else's figure, a free-text reason a manager wrote,
or a protected characteristic: that is all the model is ever given (A-285).
"""

from dataclasses import dataclass
from decimal import Decimal

from sqlalchemy.orm import Session

from app.bonus import letters as bonus_letters
from app.bonus.routes import result_out
from app.platform.access_policy import AccessMapPolicy
from app.salary_review import letters as salary_letters
from app.salary_review.desk_routes import letter_out

BASIS_WORDS = {
    "mix": "the target salaries times the sum of each part's weight times its score",
    "ni_flat": "a flat number of monthly salaries, as the rating is NI",
    "u_nothing": "no bonus, as the rating is U",
}
TARGET_FROM_WORDS = {"tier": "set for the bonus tier", "person": "set for this person"}

# What the words mean, written once. They hold no figure of anyone's except the
# 100 in the compa-ratio's definition, and no rule value (those are versioned
# data, shown only as the letter shows them).
GLOSSARY = (
    (
        "about.compa_ratio",
        "What a compa-ratio is",
        "The monthly base salary divided by the market reference salary for the role, times 100.",
    ),
    (
        "about.matrix",
        "What the merit matrix is",
        "A table of increase percentages by rating and compa-ratio band, rebuilt every year "
        "to spend the year's budget.",
    ),
    (
        "about.minimum",
        "What a minimum increase is",
        "A floor under the matrix's percentage for people whose compa-ratio is low, so a low "
        "compa-ratio never gets less than the minimum.",
    ),
    (
        "about.bonus",
        "How a bonus is worked out",
        "Monthly salaries equal the target salaries times the sum of each part's weight times "
        "its score, pro-rated by days and full-time equivalent, then multiplied by the "
        "monthly base salary.",
    ),
)


@dataclass(frozen=True)
class Fact:
    key: str
    label: str
    value: str


@dataclass(frozen=True)
class Section:
    element: str  # "bonus" or "salary"
    title: str
    facts: tuple[Fact, ...]
    calculation_ids: tuple[str, ...]


@dataclass(frozen=True)
class Facts:
    plan_year: int
    own: bool  # the letters are the asker's own
    sections: tuple[Section, ...]

    def all(self) -> tuple[Fact, ...]:
        found = [f for s in self.sections for f in s.facts]
        found += [Fact(key, label, value) for key, label, value in GLOSSARY]
        return tuple(found)

    def by_key(self) -> dict[str, Fact]:
        return {f.key: f for f in self.all()}

    def calculation_ids(self) -> list[str]:
        return [c for s in self.sections for c in s.calculation_ids]


def _fixed(value: object, places: int) -> str:
    """A number to a fixed count of decimal places, as a letter shows it."""
    return f"{Decimal(str(value)).quantize(Decimal(1).scaleb(-places)):f}"


def _plain(value: object) -> str:
    return f"{Decimal(str(value)).normalize():f}"


def money(minor: int | None, currency: str | None) -> str:
    """Integer minor units written as the letter shows money (2 places)."""
    amount = Decimal(int(minor or 0)) / 100
    return f"{currency or ''} {amount:,.2f}".strip()


def _bonus_section(policy: AccessMapPolicy, letter: bonus_letters.Letter, whose: str) -> Section:
    result = result_out(policy, letter.run, letter.result)
    year = letter.run.plan_year
    facts = [
        Fact("bonus.rating", f"{whose} rating", result.rating or "none"),
        Fact("bonus.amount", f"{whose} bonus", money(result.payout_minor, result.currency)),
        Fact(
            "bonus.salaries",
            f"{whose} bonus in monthly salaries",
            f"{_fixed(result.salaries, 2)} salaries" if result.salaries is not None else "none",
        ),
        Fact(
            "bonus.base",
            "Monthly base salary used",
            money(result.monthly_base_minor, result.currency),
        ),
    ]
    if letter.restated:
        facts.append(
            Fact(
                "bonus.before",
                "The bonus before the restatement",
                money(result.previous_minor, result.currency),
            )
        )
        facts.append(
            Fact(
                "bonus.difference",
                "The difference the restatement made",
                money(result.difference_minor, result.currency),
            )
        )
    for i, step in enumerate(result.steps, start=1):
        period = f"Period {i}"
        facts.append(
            Fact(
                f"bonus.period{i}.period",
                period,
                f"{step.starts_on} to {step.ends_on}, {step.days} of {step.days_in_year} days "
                f"at {_plain(step.fte)} full-time equivalent",
            )
        )
        facts.append(Fact(f"bonus.period{i}.tier", f"{period} bonus tier", step.tier_code))
        facts.append(
            Fact(f"bonus.period{i}.basis", f"{period} was worked out as", BASIS_WORDS[step.basis])
        )
        if step.target_salaries is not None:
            source = TARGET_FROM_WORDS.get(step.target_from or "", "")
            facts.append(
                Fact(
                    f"bonus.period{i}.target",
                    f"{period} target",
                    f"{_fixed(step.target_salaries, 2)} monthly salaries"
                    + (f", {source}" if source else ""),
                )
            )
        for j, part in enumerate(step.parts, start=1):
            facts.append(
                Fact(
                    f"bonus.period{i}.part{j}",
                    f"{period}, {part.component} part",
                    f"weight {_plain(part.weight)}%, score {_fixed(part.score, 2)}%",
                )
            )
        if step.achievement is not None:
            facts.append(
                Fact(
                    f"bonus.period{i}.achievement",
                    f"{period} achievement",
                    f"{_fixed(step.achievement, 2)}%",
                )
            )
        if step.ni_salaries is not None:
            facts.append(
                Fact(
                    f"bonus.period{i}.ni",
                    f"{period} flat amount",
                    f"{_fixed(step.ni_salaries, 2)} salaries",
                )
            )
        facts.append(
            Fact(
                f"bonus.period{i}.salaries",
                f"{period} in monthly salaries",
                f"{_fixed(step.salaries, 2)} salaries",
            )
        )
    calc = str(result.calculation_id) if result.calculation_id else None
    return Section("bonus", f"The {year} bonus letter", tuple(facts), (calc,) if calc else ())


def _salary_section(
    session: Session, year: int, letter: salary_letters.Letter, whose: str
) -> Section:
    out = letter_out(session, year, letter)
    panel = out.panel
    facts = [
        Fact("salary.rating", f"{whose} rating", panel.rating),
        Fact("salary.cr", f"{whose} compa-ratio", _fixed(panel.cr, 1)),
        Fact("salary.band", "The compa-ratio band", panel.cr_band),
        Fact(
            "salary.cell",
            "The merit matrix's increase for this rating and band",
            f"{_fixed(panel.cell_percent, 1)}%" if panel.cell_percent is not None else "none",
        ),
        Fact(
            "salary.minimum",
            "The minimum increase that applies",
            f"{_fixed(panel.floor_percent, 1)}%"
            if panel.floor_percent is not None
            else "none applies",
        ),
        Fact(
            "salary.recommended",
            "The recommended increase",
            f"{_fixed(panel.recommended_percent, 1)}%",
        ),
        # The manager's written reason is not given to a model (A-285): the
        # person reads it on the letter's panel.
        Fact(
            "salary.changed",
            "Changed by the line manager within the limit",
            "yes, with a reason on the letter" if panel.changed else "no",
        ),
        Fact("salary.merit_percent", f"{whose} merit increase", f"{_fixed(out.merit_percent, 1)}%"),
        Fact(
            "salary.merit_amount",
            "The merit increase per month",
            money(out.merit_minor, out.currency),
        ),
        Fact(
            "salary.base", "Monthly base salary before", money(out.monthly_base_minor, out.currency)
        ),
        Fact(
            "salary.new_base",
            "Monthly base salary after",
            money(out.new_monthly_base_minor, out.currency),
        ),
    ]
    if out.promotion_percent is not None:
        facts.append(
            Fact(
                "salary.promotion",
                f"The promotion to grade {out.promotion_grade}",
                f"{_fixed(out.promotion_percent, 1)}%, "
                f"{money(out.promotion_minor, out.currency)} per month",
            )
        )
    if out.effective_on is not None:
        facts.append(Fact("salary.effective", "Effective from", str(out.effective_on)))
    return Section(
        "salary", f"The {year} salary letter", tuple(facts), (str(panel.calculation_id),)
    )


def for_person(policy: AccessMapPolicy, year: int, person_ref: str, *, own: bool) -> Facts | None:
    """The facts of every letter that shows to the person; None when none does."""
    session = policy.session
    whose = "Your" if own else "Their"
    sections: list[Section] = []
    bonus = bonus_letters.shown_to_them(session, year, person_ref)
    if bonus is not None:
        sections.append(_bonus_section(policy, bonus, whose))
    salary = salary_letters.shown_to_them(session, year, person_ref)
    if salary is not None:
        sections.append(_salary_section(session, year, salary, whose))
    return Facts(year, own, tuple(sections)) if sections else None
