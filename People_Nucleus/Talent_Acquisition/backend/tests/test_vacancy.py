"""
A requisition's vacancy reads as three labelled facts, not loose tags.

The review's check: one job replacing one person who resigned, and another for
three new positions. A recruiter must understand the quantity and the reason
without interpreting unexplained tags. Also: older requisitions (which only
have hiring_type / reason_for_hiring) map to the right labels, a replacement
with no recorded reason says "Not recorded" instead of guessing, and the
approval email uses the labels.

Run:  python tests/test_vacancy.py
"""
import os
import sys
import traceback

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.modules.talent_acquisition import vacancy  # noqa: E402


def test_one_replacement_for_a_resignation():
    stored = vacancy.normalize({"headcount": 1, "vacancy_type": "Replacement", "replacement_reason": "Resignation"})
    d = vacancy.describe(stored)
    assert d["people_to_hire"] == 1
    assert d["vacancy_type_label"] == "Replacement"
    assert d["replacement_reason_label"] == "Resignation"
    assert vacancy.summary(stored) == \
        "People to hire: 1 · Type of vacancy: Replacement · Reason for replacement: Resignation"
    # The older fields stay consistent for code that still reads them.
    assert stored["reason_for_hiring"] == "Replacement" and stored["hiring_type"] == "backfill"


def test_three_new_positions_have_no_reason():
    stored = vacancy.normalize({"headcount": "3", "vacancy_type": "new_position"})
    d = vacancy.describe(stored)
    assert d["people_to_hire"] == 3 and d["vacancy_type_label"] == "New position"
    assert d["replacement_reason_label"] is None and d["replacing"] is None
    assert vacancy.summary(stored) == "People to hire: 3 · Type of vacancy: New position"
    assert stored["hiring_type"] == "new_headcount"


def test_older_requisitions_map_to_the_right_labels():
    cases = [
        ({"hiring_type": "new_headcount", "reason_for_hiring": "New headcount"}, "New position", None),
        ({"hiring_type": "backfill", "reason_for_hiring": "Replacement"}, "Replacement", "Not recorded"),
        ({"hiring_type": "resignation", "reason_for_hiring": "Replacement"}, "Replacement", "Resignation"),
        ({"hiring_type": "new_headcount", "resignation_id": "res_1"}, "Replacement", "Resignation"),
        ({"reason_for_hiring": "Backfill"}, "Replacement", "Not recorded"),
        ({"reason_for_hiring": "Intern/Contractual"}, "Intern / contractual", None),
        ({}, "New position", None),
    ]
    for req, kind, reason in cases:
        d = vacancy.describe(req)
        assert (d["vacancy_type_label"], d["replacement_reason_label"]) == (kind, reason), (req, d)


def test_reasons_and_types_accept_words_people_use():
    assert vacancy.replacement_reason("resigned") == "resignation"
    assert vacancy.replacement_reason("Transfer or promotion") == "transfer"
    assert vacancy.replacement_reason("terminated") == "termination"
    assert vacancy.vacancy_type("Intern / contractual") == "intern_contract"
    assert vacancy.vacancy_type("Resignation replacement") == "replacement"
    # A reason is only kept for a replacement.
    assert vacancy.describe({"vacancy_type": "new_position", "replacement_reason": "resignation"})["replacement_reason"] is None


def test_a_resignation_link_records_resignation():
    stored = vacancy.normalize({"hiring_type": "resignation", "resignation_id": "res_9"})
    assert stored["vacancy_type"] == "replacement" and stored["replacement_reason"] == "resignation"
    assert stored["hiring_type"] == "resignation"


def test_approval_email_uses_the_labels():
    from app.infra.email import notifications
    sent = {}
    real = notifications.send_html_email
    notifications.send_html_email = lambda tenant, ref, to, subject, html, text: sent.update(html=html) or {"ok": True}
    try:
        notifications.send_requisition_approval_email(
            "t", "rq_1", "boss@jazz.com.pk", approver_name="Boss",
            req={"job_title": "AI Engineer", "headcount": 1, "vacancy_type": "replacement",
                 "replacement_reason": "resignation", "replacement_details": "Ali Khan"},
            approve_url="https://x/a", reject_url="https://x/r")
    finally:
        notifications.send_html_email = real
    html = sent.get("html", "")
    for text in ("People to hire", "Type of vacancy", "Replacement", "Reason for replacement", "Resignation", "Ali Khan"):
        assert text in html, text
    assert "Headcount" not in html


if __name__ == "__main__":
    tests = [(n, f) for n, f in globals().items() if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"  PASS  {name}")
        except Exception as exc:  # noqa: BLE001
            failed += 1
            traceback.print_exc()
            print(f"  FAIL  {name}: {type(exc).__name__}: {exc}")
    print(f"\n  {len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
