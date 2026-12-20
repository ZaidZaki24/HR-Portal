"""What never reaches the voice assistant's model or speech (owner's rule
A-188, 28 Oct 2026): an employee's email address, phone number and address.
Everything else the speaker may see on screen Alex may read and say.

- `scrub` runs on every action's result before the model sees it, the
  call's memory keeps it, or anything is spoken: a field whose name says
  email, phone, mobile or address is dropped, and an email address or a phone
  number inside any text is masked.
- `mask` runs on the person's own words before they go to the model, and on
  every sentence before it is spoken.

A street address written into free text cannot be found reliably, so only
fields cover it: no portal data holds an address today (the people source
has none, A-175).
"""

import re
from typing import Any

# Field names never sent (any case, anywhere in the name: work_email, phone_number).
_BANNED = re.compile(r"e[-_]?mail|phone|mobile|address", re.IGNORECASE)
_EMAIL = re.compile(r"[\w.+'-]+@[\w-]+(?:\.[\w-]+)+")
# A phone number starts with + or 0 (Pakistan's 03xx and +92, or any country
# code) and has 10 to 15 digits, spaces, dots, dashes and brackets between.
_PHONE = re.compile(r"(?<![\w+])(?:\+|\(?0)[\d\s().-]{8,20}\d(?!\w)")
EMAIL_SHOWN = "[email withheld]"
PHONE_SHOWN = "[phone withheld]"


def _phone(found: re.Match[str]) -> str:
    digits = sum(c.isdigit() for c in found.group(0))
    return PHONE_SHOWN if 10 <= digits <= 15 else found.group(0)


def mask(text: str) -> str:
    """The text with every email address and phone number withheld."""
    return _PHONE.sub(_phone, _EMAIL.sub(EMAIL_SHOWN, text))


def banned_field(name: str) -> bool:
    return bool(_BANNED.search(name))


def scrub(value: Any) -> Any:
    """A copy with contact fields dropped and contact details masked."""
    if isinstance(value, dict):
        return {k: scrub(v) for k, v in value.items() if not banned_field(str(k))}
    if isinstance(value, (list, tuple)):
        return [scrub(v) for v in value]
    if isinstance(value, str):
        return mask(value)
    return value
