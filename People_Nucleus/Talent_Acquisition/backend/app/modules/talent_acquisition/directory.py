"""
Jazz HRBP / Talent-Acquisition directory — the real division → (Stream Head,
Recruiter, HRBP) mapping from the company's "HRBP_TA List". Used to route
requisition approvals and notifications to the right people per division.

Emails are NOT in the source list (names only), so `email_for` returns None
until a name→email mapping is supplied (see the integration notes / TA_EMAILS).
For local testing, approver/notification emails are entered on the form.
"""
import os

# division -> stream_head, recruiters[], hrbps[]  (verbatim from HRBP_TA List)
DIVISIONS: dict[str, dict] = {
    "Jazz GSM":  {"stream_head": "Ali Saeed", "recruiters": ["M Erfan", "Haider Gardezi"], "hrbps": ["Amreen Khan", "Amna Ali"]},
    "JLV":       {"stream_head": "Ali Saeed", "recruiters": ["M Erfan", "Haider Gardezi"], "hrbps": ["Amreen Khan", "Amna Ali"]},
    "TPL":       {"stream_head": "Kamran Mustafa", "recruiters": ["Kamran Mustafa"], "hrbps": []},
    "Technology": {"stream_head": "Qurat ul Ain", "recruiters": ["Labiqua"], "hrbps": ["Esha Aftab", "Khadija Safder"]},
    "JazzCash":  {"stream_head": "Qurat ul Ain", "recruiters": ["Atiq Arshad"], "hrbps": ["Ali Ashraf"]},
    "AI":        {"stream_head": "Qurat ul Ain", "recruiters": ["Qurat Ul Ain"], "hrbps": ["Esha Aftab", "Khadija Safder"]},
    "Teknosys":  {"stream_head": "Qurat ul Ain", "recruiters": ["Atiq Arshad"], "hrbps": ["Esha Aftab", "Khadija Safder", "Amna Ali"]},
    "Legal Affairs": {"stream_head": "Qurat ul Ain", "recruiters": ["Labiqua"], "hrbps": ["Esha Aftab", "Khadija Safder", "Amna Ali"]},
    "Corporate & Regulatory Affairs": {"stream_head": "Qurat ul Ain", "recruiters": ["Labiqua"], "hrbps": ["Esha Aftab", "Khadija Safder", "Amna Ali"]},
    "Strategy":  {"stream_head": "Qurat ul Ain", "recruiters": ["Labiqua"], "hrbps": ["Esha Aftab", "Khadija Safder", "Amna Ali"]},
    "Ethics & Compliance": {"stream_head": "Qurat ul Ain", "recruiters": ["Labiqua"], "hrbps": ["Esha Aftab", "Khadija Safder", "Amna Ali"]},
    "Enterprise Solutions": {"stream_head": "Salman Ghani", "recruiters": ["Fahad Syed", "Humaira Yaseen"], "hrbps": ["Sarah Ayaz", "Zoha Mazhar", "Khadija Nasir"]},
    "Finance":   {"stream_head": "Salman Ghani", "recruiters": ["Fahad Syed", "Humaira Yaseen"], "hrbps": ["Sarah Ayaz", "Zoha Mazhar", "Khadija Nasir"]},
}


def divisions() -> list[str]:
    return list(DIVISIONS.keys())


def for_division(division: str) -> dict:
    return DIVISIONS.get((division or "").strip(), {"stream_head": "", "recruiters": [], "hrbps": []})


# Optional name→email overrides via env (JSON), e.g. TA_EMAILS='{"Labiqua":"labiqua@jazz.com.pk"}'.
def _email_map() -> dict:
    import json
    try:
        return json.loads(os.environ.get("TA_EMAILS", "") or "{}")
    except Exception:  # noqa: BLE001
        return {}


def email_for(name: str) -> str | None:
    return _email_map().get((name or "").strip())
