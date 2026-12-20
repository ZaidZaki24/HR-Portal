"""
Exercise the Interactive Assessment Engine against live Bedrock.

    python test_interactive_tasks.py            # selection + one task per primitive
    python test_interactive_tasks.py --all      # generate every task in the catalog

Checks the three things that actually break: that selection picks sensible
exercises for a role, that generation returns a payload the frontend can
render, and that evaluation returns scores plus a follow-up question.
"""
import sys

from dotenv import load_dotenv

load_dotenv()

from app.modules.interviews import tasks as it  # noqa: E402

ROLES = [
    ("Senior Backend Engineer", {"skills": ["Python", "AWS", "PostgreSQL", "microservices"]}),
    ("HR Business Partner", {"skills": ["employee relations", "recruiting"]}),
    ("Finance Manager", {"skills": ["FP&A", "budgeting", "audit"]}),
    ("Data Scientist", {"skills": ["SQL", "pandas", "forecasting"]}),
    ("Customer Support Lead", {"skills": ["zendesk", "escalation"]}),
    ("Chef", {"skills": ["cooking"]}),
]

REQUIRED = {
    "code": ["files"],
    "diagram": ["palette"],
    "ranking": ["items"],
    "allocation": ["options", "total"],
    "investigate": ["panels"],
    "roleplay": ["character", "opening_line"],
    "decision": ["options", "situation"],
}


def main():
    every = "--all" in sys.argv
    print(f"\ncatalog: {len(it.CATALOG)} exercises, "
          f"{len({t['primitive'] for t in it.CATALOG})} primitives, "
          f"{len({t['domain'] for t in it.CATALOG})} domains")

    print("\n1. SELECTION")
    for title, profile in ROLES:
        plan = it.plan_tasks({"title": title, "job_id": f"j-{title}", "seniority": "mid"},
                             profile, 10)
        shown = [f"{p['key']}@Q{p['after_question']}" for p in plan] or ["— none, plain interview"]
        print(f"  {title:<26} {', '.join(shown)}")

    print("\n2. GENERATION (live Bedrock)")
    # One per primitive by default: enough to prove every renderer has a shape
    # it can draw, without 28 model calls on every run.
    seen, targets = set(), []
    for t in it.CATALOG:
        if every or t["primitive"] not in seen:
            targets.append(t)
            seen.add(t["primitive"])

    job = {"title": "Senior Backend Engineer", "seniority": "senior",
           "department": "Engineering"}
    profile = {"skills": ["Python", "AWS", "PostgreSQL"], "headline": "Backend engineer"}
    ok = bad = 0
    generated = {}
    for t in targets:
        task = it.build_task(t["key"], job, profile, [], "en-US")
        if not task:
            print(f"  FAIL  {t['key']:<20} ({t['primitive']}) — no payload")
            bad += 1
            continue
        missing = [k for k in REQUIRED[t["primitive"]] if not task.get(k)]
        if missing:
            print(f"  WARN  {t['key']:<20} ({t['primitive']}) missing {missing}")
            bad += 1
        else:
            print(f"  ok    {t['key']:<20} ({t['primitive']}) "
                  f"intro={'yes' if task.get('intro') else 'no'} "
                  f"| {str(task.get('prompt'))[:52]}")
            ok += 1
            generated[t["primitive"]] = task

    print("\n3. EVALUATION (live Bedrock)")
    sample = generated.get("ranking") or next(iter(generated.values()), None)
    if sample:
        result = it.evaluate_task(
            sample,
            {"order": ["a", "b", "c"], "notes": "I ranked on impact against effort, "
                                                "and put the security item first because "
                                                "it blocks the others."},
            "I'd start with whatever unblocks the most people, so the security "
            "fix goes first even though it is not the loudest complaint.",
            job)
        print(f"  scores    {result['scores']}")
        print(f"  average   {result['average']}")
        print(f"  summary   {result['summary'][:110]}")
        print(f"  follow-up {result['followup_question'][:110]}")
        print(f"  evidence  {len(result['evidence'])} item(s)")
        assert result["followup_question"], "no follow-up question generated"
    else:
        print("  skipped — nothing generated")

    print(f"\n  generated {ok} ok, {bad} problem(s)\n")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
