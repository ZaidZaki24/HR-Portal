"""
Alex's product help, answered from the approved guide (copilot/product_guide.py).

Covers the review's check (ask what Candidate CRM, Candidate Pipeline, Talent
Acquisition and Culture Quotient mean: understandable answers that lead to the
right available page), honesty about previews and gaps, role access, "what can
I do on this page?", how-to steps, and that the guide covers every page in the
frontend menu with the same access rules.

No network: the model is stubbed to fail, so any answer here came from the guide.

Run:  python tests/test_product_guide.py
"""
import os
import pathlib
import re
import sys
import tempfile
import traceback

os.environ["DB_BACKEND"] = "local"
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "guide.db")
os.environ["LLM_USAGE_ENABLED"] = "false"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.modules.copilot import product_guide as guide, service as copilot  # noqa: E402

NAV = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "src" / "config" / "nav.ts"


def ask(text, role="hr", path="/dashboard", jobs=None):
    return guide.answer(text, {"path": path, "jobs": jobs or []}, role)


def test_crm_is_explained_and_opens_the_crm():
    r = ask("what does candidate CRM mean?")
    say = r["say"]
    assert "Candidate Relationship Management" in say
    assert "not applying for a current job" in say
    assert "sample data" not in say                            # it shows real candidates now
    assert r["args"]["open"] == "/crm"


def test_pipeline_talent_acquisition_and_cq_lead_to_their_pages():
    cases = {
        "what is the candidate pipeline": ("/pipeline", "Applied, Longlist, Shortlist"),
        "what is talent acquisition": ("/talent-acquisition", "hiring side of Nucleus"),
        "explain culture quotient": ("/culture-quotient", "culture-fit assessment"),
        "what is CQ?": ("/culture-quotient", "10 principles"),
    }
    for q, (path, words) in cases.items():
        r = ask(q)
        assert r and r["args"]["open"] == path, (q, r)
        assert words in r["say"] and "It's live" in r["say"], (q, r["say"])
        assert "Hiring" in r["say"], "says where it is in the menu"


def test_pages_describe_what_is_real():
    r = ask("what is the candidates page")
    assert "Candidate Pipeline" in r["say"] and "aren't active" not in r["say"]
    r = ask("what is the dashboard")
    assert "sample" not in r["say"].lower()


def test_no_page_is_a_sample_data_preview_any_more():
    # Nucleus is live: every page in the guide shows real data.
    r = ask("what is automation")
    assert "preview" not in r["say"].lower() and "sample" not in r["say"].lower()
    assert not [e["key"] for e in guide.GUIDE if e["status"] == "preview"]


def test_role_access_is_respected():
    r = ask("what is the crm", role="line_manager")
    assert "isn't available with your access" in r["say"] and r["args"]["open"] == ""
    r = ask("what is the candidate pipeline", role="employee")
    assert "isn't available with your access" in r["say"] and r["args"]["open"] == ""
    r = ask("what is the admin console", role="hr")
    assert "for admins" in r["say"] and r["args"]["open"] == ""
    r = ask("what is the admin console", role="admin")
    assert r["args"]["open"] == "/admin-console"


def test_this_page_question_uses_the_current_page():
    r = ask("what can I do on this page?", path="/pipeline?job=j1")
    assert r["say"].startswith("You're on Candidate Pipeline") and r["args"]["open"] == ""
    assert "run or undo the Shortlisting Agent" in r["say"]
    r = ask("explain this page", path="/crm")
    assert "Candidate Relationship Management" in r["say"] and "preview" not in r["say"]


def test_already_on_the_page_is_not_reopened():
    r = ask("what is culture quotient", path="/culture-quotient")
    assert r["args"]["open"] == "" and "You're on it now" in r["say"]


def test_how_to_gives_steps_and_opens_the_page():
    r = ask("how do I raise a requisition?")
    assert r["say"].startswith("Here's how: 1.") and "skills framework" in r["say"]
    assert r["args"]["open"] == "/talent-acquisition/new"
    r = ask("how can I see the CQ results?")
    assert r["args"]["page"] == "culture-quotient"
    r = ask("how do I resign?", role="employee")
    assert r["args"]["open"] == "/resignation"
    r = ask("how do I move a candidate", role="employee")
    assert "isn't available with your access" in r["say"]


def test_actions_and_data_questions_go_to_the_model():
    assert ask("how many candidates are in the shortlist") is None
    assert ask("what is the pipeline for Data Scientist", jobs=["Data Scientist"]) is None
    assert ask("move sara khan to the shortlist") is None
    assert ask("open the pipeline") is None
    assert ask("create a requisition for a data scientist") is None


def test_alex_answers_from_the_guide_without_the_model():
    def boom(*a, **k):
        raise AssertionError("the model must not be called for a guide answer")
    copilot.bedrock.assistant_small = boom
    r = copilot.alex("t", "what is candidate crm?", {"path": "/dashboard"}, role="hr")
    assert r["tool"] == "answer" and r["source"] == "product_guide" and r["args"]["open"] == "/crm"
    r = copilot.alex("t", "what is candidate crm?", {"path": "/dashboard", "role": "hr"}, role="line_manager")
    assert r["args"]["open"] == "", "the signed-in role wins over the client's context"


def test_guide_covers_every_menu_page_with_the_same_access():
    src = NAV.read_text()
    hrefs = re.findall(r'href: "(/[^"]*)"', src)
    def hrefset(name):
        return set(re.findall(r'"(/[^"]*)"', re.search(name + r" = new Set<string>\(\[(.*?)\]\)", src, re.S).group(1)))
    employee, manager, admin_only = hrefset("EMPLOYEE_HREFS"), hrefset("MANAGER_HREFS"), hrefset("ADMIN_ONLY_HREFS")
    assert len(hrefs) >= 20
    for h in hrefs:
        e = guide.entry_for_path(h)
        assert e and e["path"] == h, f"no guide entry for menu page {h}"
        aud = set(e["audience"])
        assert ("employee" in aud) == (h in employee), h
        assert ("manager" in aud) == (h in manager), h
        assert ("hr" in aud) == (h not in admin_only), h
        assert "admin" in aud, h


def test_guide_text_is_clean_and_complete():
    text = guide.prompt_text()
    for e in guide.GUIDE:
        assert e["name"] in text and e["status"] in ("live", "partial", "preview")
        assert e["what"].strip() and (e["status"] == "live" or e.get("not_yet")), e["key"]
        for s in [e["what"], *e.get("can_do", []), *e.get("not_yet", [])]:
            assert "—" not in s and "–" not in s, f"dash in {e['key']}"
    # Alex's portal knowledge is the guide, plus extra notes added after it.
    assert copilot._ALEX_PORTAL.startswith(text)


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
