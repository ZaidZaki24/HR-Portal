"""Money (Developer BRD 4 and 6.1 *; A-157).

Pure. Money is integer minor units with a currency code, never floats: paisa
for PKR, cents for USD. Work is done at full decimal precision and rounded
only at the end, half up (A-157), to the places the plan year's `rounding`
rule gives: payouts to whole PKR or USD cents, increments to one decimal
place of a percent (6.1 *).
"""

from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

Currency = Literal["PKR", "USD"]
# Minor units in one major unit.
MINOR_PER_MAJOR: dict[str, int] = {"PKR": 100, "USD": 100}
ROUNDING_MODES = {"half_up": ROUND_HALF_UP}


@dataclass(frozen=True)
class Money:
    minor: int
    currency: Currency

    def __post_init__(self) -> None:
        if not isinstance(self.minor, int) or isinstance(self.minor, bool):
            raise TypeError("Money is a whole number of minor units.")
        if self.currency not in MINOR_PER_MAJOR:
            raise ValueError(f"Unknown currency {self.currency!r}.")

    @property
    def major(self) -> Decimal:
        """The amount in rupees or dollars, exactly."""
        return Decimal(self.minor) / MINOR_PER_MAJOR[self.currency]

    def __add__(self, other: "Money") -> "Money":
        if other.currency != self.currency:
            raise ValueError("PKR and USD are kept apart (plain BRD section 9).")
        return Money(self.minor + other.minor, self.currency)


def from_major(amount: Decimal, currency: Currency) -> Money:
    """An exact amount in rupees or dollars; refuses one finer than a minor unit."""
    minor = Decimal(amount) * MINOR_PER_MAJOR[currency]
    if minor != minor.to_integral_value():
        raise ValueError("Finer than a minor unit: round it with `to_money` instead.")
    return Money(int(minor), currency)


def round_to(value: Decimal, places: int, mode: str = "half_up") -> Decimal:
    """Round a full-precision value to `places` decimal places (only at the end)."""
    return Decimal(value).quantize(Decimal(1).scaleb(-places), rounding=ROUNDING_MODES[mode])


def to_money(amount: Decimal, currency: Currency, places: int, mode: str = "half_up") -> Money:
    """The final rounding of a full-precision amount in rupees or dollars to
    `places` (0: whole PKR; 2: USD cents), as minor units."""
    if places < 0 or 10**places > MINOR_PER_MAJOR[currency]:
        raise ValueError(f"{currency} has no places finer than its minor unit.")
    return from_major(round_to(amount, places, mode), currency)
