"""
Requisition chat: competencies from the JazzWorld skills taxonomy.

The chat looks the role up, shows its competencies, lets the user change them
(or list them when the role is not in the taxonomy), and only then asks for the
interview panel. The agreed list goes into the requisition, the JD prompt and
the posted job's competency framework.

No network: the model is stubbed; the taxonomy is read from the bundled file
(DB_BACKEND=local).

Run:  python tests/test_requisition_competencies.py
"""
import json
import os
import sys
import tempfile

os.environ["DB_BACKEND"] = "local"
os.environ["SQLITE_PATH"] = os.path.join(tempfile.mkdtemp(), "reqcomp.db")
os.environ["LLM_USAGE_ENABLED"] = "false"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.modules.talent_acquisition import chat, service as ta  # noqa: E402
from app.modules.agents import job_posting  # noqa: E402

chat.org.configured = lambda: False
REPLIES: list = []          # queued answers for the competency-edit model call


def _model(prefix, volatile, **kw):
    if prefix == chat._COMP_EDIT_PREFIX:
        if not REPLIES:
            raise RuntimeError("model down")
        r = REPLIES.pop(0)
        if isinstance(r, Exception):
            raise r
        return json.dumps(r)
    return json.dumps({"say": "", "slots": {}, "ready": True, "ask": ""})


chat.llm.assistant_small = _model


def base(title="API Development Engineer", grade="L2", division="Technology"):
    return {"job_title": title, "division": division, "location": "Islamabad", "grade": grade,
            "jobs_to_be_done": "Build and run the channel APIs"}


def say(slots, text, last_alex="Got it."):
    return chat.requisition_chat("t", [{"role": "assistant", "content": last_alex},
                                       {"role": "user", "content": text}], slots)


def test_found_role_is_shown_then_confirmed_then_panel():
    r = say(base(), "ok")
    assert not r["ready"] and r["ask"]["field"] == "competencies" and r["ask"]["options"] == ["Use these"]
    card = r["competencies"]
    assert card["role"]["title"] == "API Development Engineer" and card["role"]["grade"] == "L2"
    names = [c["skill"] for c in card["items"]]
    assert len(names) == 5 and "Requirements definition and management" in names
    top = card["items"][0]
    assert top["level"] == 3 and top["level_description"] and top["definition"]
    assert "JazzWorld skills framework" in r["say"]

    r2 = say(r["slots"], "use these", last_alex=r["say"])
    assert r2["slots"]["comp_status"] == "confirmed"
    assert r2["ask"]["field"] == "interviewers" and "who will interview" in r2["say"]

    r3 = say(r2["slots"], "a.b@jazz.com.pk", last_alex=r2["say"])
    r4 = say(r3["slots"], "yes", last_alex=r3["say"])
    # Panel confirmed → the one remaining question is the last date to apply.
    assert not r4["ready"] and r4["ask"]["field"] == "last_date_to_apply"
    r5 = say(r4["slots"], "2026-02-15", last_alex=r4["say"])
    assert r5["ready"] and r5["slots"]["last_date_to_apply"] == "2026-02-15"
    assert r5["slots"]["comp_status"] == "confirmed" and len(r5["slots"]["competencies"]) == 5


def test_edit_keeps_untouched_skills_and_adds_new_ones():
    r = say(base(), "ok")
    current = [{"skill": c["skill"], "level": c["level"]} for c in r["competencies"]["items"]]
    edited = [c for c in current if c["skill"] != "User acceptance testing"]
    edited[0]["level"] = 4
    edited.append({"skill": "Machine learning", "level": 3})
    REPLIES[:] = [{"competencies": edited}]
    r2 = say(r["slots"], "remove user acceptance testing, raise the first one to 4, add machine learning at 3",
             last_alex=r["say"])
    items = {c["skill"]: c for c in r2["competencies"]["items"]}
    assert "User acceptance testing" not in items and len(items) == 5
    first = items[edited[0]["skill"]]
    assert first["level"] == 4 and first["definition"]          # kept its definition, new level text
    ml = items["Machine learning"]
    assert ml["source"] == "taxonomy" and ml["level"] == 3 and ml["level_description"]
    assert r2["slots"]["comp_status"] == "review"


def test_failed_edit_changes_nothing():
    r = say(base(), "ok")
    before = r["slots"]["competencies"]
    REPLIES[:] = [RuntimeError("down")]
    r2 = say(r["slots"], "remove governance", last_alex=r["say"])
    assert r2["slots"]["competencies"] == before and "couldn't apply" in r2["say"]


def test_no_exact_title_offers_close_roles():
    r = say(base("Product Manager"), "ok")
    opts = r["ask"]["options"]
    assert r["slots"]["comp_status"] == "choose_role" and opts[-1] == "None of these"
    assert all("Product" in o for o in opts[:2])
    r2 = say(r["slots"], opts[0], last_alex=r["say"])
    assert r2["competencies"]["role"]["title"] == opts[0] and r2["slots"]["comp_status"] == "review"


def test_same_title_in_two_divisions_asks_which():
    r = say(base("Expert Business Support", division="Deodar"), "ok")
    assert r["slots"]["comp_status"] == "choose_division"
    assert r["ask"]["options"] == ["Finance", "JazzCash", "None of these"]
    r2 = say(r["slots"], "Finance", last_alex=r["say"])
    assert r2["competencies"]["role"]["division"] == "Finance"


def test_division_hint_breaks_the_tie():
    r = say(base("Expert Business Support", division="Finance"), "ok")
    assert r["competencies"]["role"]["division"] == "Finance"


def test_not_in_taxonomy_asks_the_user_and_parses_without_the_model():
    r = say(base("Chief Happiness Officer", grade="L3"), "ok")
    r2 = say(r["slots"], "None of these", last_alex=r["say"])
    assert r2["slots"]["comp_status"] == "manual" and "skills or competencies" in r2["say"]
    REPLIES[:] = []                                    # model down: fall back to a plain parse
    r3 = say(r2["slots"], "Employee engagement 4, Machine learning level 2 and Stakeholder management",
             last_alex=r2["say"])
    items = {c["skill"]: c for c in r3["competencies"]["items"]}
    assert items["Employee engagement"]["level"] == 4 and items["Employee engagement"]["source"] == "manual"
    assert items["Machine learning"]["level"] == 2 and items["Machine learning"]["level_description"]
    assert items["Stakeholder management"]["level"] is None
    assert r3["slots"]["competency_source"] == "manual"
    r4 = say(r3["slots"], "use these", last_alex=r3["say"])
    assert r4["slots"]["comp_status"] == "confirmed"


def test_skip_continues_without_competencies():
    r = say(base("Chief Happiness Officer", grade="L3"), "ok")
    r2 = say(r["slots"], "None of these", last_alex=r["say"])
    r3 = say(r2["slots"], "skip", last_alex=r2["say"])
    assert r3["slots"]["comp_status"] == "confirmed" and r3["slots"]["competencies"] == []
    assert r3["slots"]["competency_source"] == "none" and r3["ask"]["field"] == "interviewers"


def test_changing_the_grade_looks_the_role_up_again():
    r = say(base(), "ok")
    r2 = say(r["slots"], "use these", last_alex=r["say"])
    slots = dict(r2["slots"], grade="L1")
    r3 = say(slots, "ok")
    assert r3["slots"]["comp_status"] == "review" and r3["competencies"]["role"]["grade"] == "L1"


def test_requisition_jd_and_job_carry_the_competencies():
    r = say(base(), "ok")
    slots = r["slots"]
    item = ta._normalize("t", "rq_1", slots, None)
    assert len(item["competencies"]) == 5 and item["competency_role"]["title"] == "API Development Engineer"
    assert item["required_skills"] == [c["skill"] for c in item["competencies"]]
    assert item["competency_source"] == "taxonomy"
    seen = {}
    from app.infra.llm import provider as llm
    llm.large = lambda prefix, volatile, **kw: seen.setdefault("v", volatile) and "{}"
    ta._draft_jd(item)
    assert "Required competencies" in seen["v"] and "Requirements definition and management (level 3)" in seen["v"]
    comps = job_posting.job_competencies(item)
    assert len(comps) == 5 and comps[0]["rubric"].startswith("Required level 3:")
    empty = ta._normalize("t", "rq_2", base(), None)
    assert empty["competencies"] == [] and empty["competency_source"] == "none"
    assert job_posting.job_competencies(empty) == []


if __name__ == "__main__":
    tests = [(n, f) for n, f in globals().items() if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"  PASS  {name}")
        except Exception as exc:  # noqa: BLE001
            failed += 1
            import traceback; traceback.print_exc()
            print(f"  FAIL  {name}: {type(exc).__name__}: {exc}")
    print(f"\n  {len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
