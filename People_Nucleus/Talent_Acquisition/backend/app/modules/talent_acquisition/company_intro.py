"""
The fixed company introduction that opens every job description.

Every JazzWorld / JazzCash job description carries the approved employer-brand
copy verbatim at the very top, before the role-specific content — in the drafted
JD the recruiter reviews, in the approval email, and in the posted job. JazzCash
roles get the JazzCash intro; everything else (JazzWorld and its arms such as
Teknosys) gets the JazzWorld intro.

The copy is FIXED and approved. The AI never writes, paraphrases or regenerates
it; it is inserted here, verbatim, from the constants below.
"""
import re

JAZZWORLD_INTRO = (
    "JazzWorld is building Pakistan's next-generation digital services platform.\n\n"
    "Here, you will build products and solutions that solve real problems at national "
    "scale. The reach of Jazz Telecommunication, combined with shared capabilities "
    "across connectivity, transactions and identity, gives builders the power to take "
    "an idea from zero to tens of millions.\n\n"
    "You will not simply run what already exists. You will create what comes next, "
    "turning ambitious ideas into products, products into businesses and businesses "
    "into category leaders.\n\n"
    "Build. Scale. Learn. Repeat.\n\n"
    "As a certified Top Employer, JazzWorld is committed to global workplace standards "
    "and an inclusive environment where diverse talent can thrive and perform at their best."
)

JAZZCASH_INTRO = (
    "JazzCash is Pakistan's leading mobile financial services platform, part of the "
    "JazzWorld group, giving millions of people access to digital financial services – "
    "from payments and savings to credit and merchant solutions.\n\n"
    "Here, you will shape the voice of a platform transforming how Pakistan transacts "
    "and accesses financial services. You will build trust, influence industry "
    "conversations and amplify the impact of financial inclusion at national scale.\n\n"
    "You won't simply manage communications. You'll shape the narrative of a business "
    "transforming lives across Pakistan.\n\n"
    "Build. Scale. Learn. Repeat.\n\n"
    "As part of the JazzWorld group, a certified Top Employer, JazzCash reflects an "
    "inclusive environment where diverse talent can thrive and perform at their best."
)


# Spacing/case tolerant: "JazzCash", "jazz cash", "JAZZ  CASH" all match.
_JAZZCASH = re.compile(r"jazz\s*cash", re.I)

# Requisition fields that can carry the company/entity signal. Division is the
# primary one, but a JazzCash role may say so in the department, business unit or
# even the job title, so we look across all of them.
_SIGNAL_FIELDS = ("division", "department", "sub_department", "business_unit",
                  "entity", "company", "job_title")


def is_jazzcash(value) -> bool:
    """True when the role is JazzCash's. Accepts either a division string or a
    whole requisition dict (then every signal field is checked)."""
    if isinstance(value, dict):
        text = " ".join(str(value.get(k) or "") for k in _SIGNAL_FIELDS)
    else:
        text = str(value or "")
    return bool(_JAZZCASH.search(text))


def intro_for(value) -> str:
    """The approved intro text for this role (JazzCash or, by default, JazzWorld).
    `value` is a division string or a requisition dict."""
    return JAZZCASH_INTRO if is_jazzcash(value) else JAZZWORLD_INTRO


def paragraphs_for(value) -> list[str]:
    """The fixed intro as its separate paragraphs, for a JD `intro` array."""
    return [p.strip() for p in intro_for(value).split("\n\n") if p.strip()]


def _norm(s) -> str:
    return re.sub(r"\s+", " ", str(s or "")).strip().lower()


def ensure_intro(intro: list | None, value) -> list[str]:
    """Return a JD `intro` paragraph list that OPENS with the fixed company
    paragraphs, exactly once. Any existing copy of them (from a previous draft or
    an AI edit) is removed first, so regenerating or editing never stacks or drops
    the approved block — it is always present and always verbatim."""
    fixed = paragraphs_for(value)
    fixed_norm = {_norm(p) for p in fixed}
    rest = [p for p in (intro or []) if p and _norm(p) not in fixed_norm]
    return fixed + rest


def strip_intro(intro: list | None, value) -> list[str]:
    """Return the JD `intro` with the fixed company paragraphs REMOVED, keeping only
    the role-specific paragraphs. The approved company copy belongs in the "Why
    JazzWorld" section (why_jazz), at the end of the JD — so the intro must open with
    the role, not repeat the company block. Any copy the AI echoed is dropped here."""
    fixed_norm = {_norm(p) for p in paragraphs_for(value)}
    return [p for p in (intro or []) if p and _norm(p) not in fixed_norm]


def prepend(description: str | None, value) -> str:
    """Open a plain-text job description with the fixed company intro, then the
    role description. `value` is a division string or a requisition dict.

    Idempotent: a description that already starts with the intro is returned
    unchanged, so re-posting never stacks the intro twice."""
    intro = intro_for(value)
    body = (description or "").strip()
    if body.startswith(intro[:48]):
        return body
    return f"{intro}\n\n{body}" if body else intro
