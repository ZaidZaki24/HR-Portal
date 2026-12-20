"""
End-to-end test of the reordered pipeline.

Applied → screened → Longlist → Shortlist → Round 1 (Teams) → top slice →
Culture Quotient.

Teams runs in simulation for this test so no real meetings are created; the
Graph path is proven separately. Everything else is the real code: the real
agents, the real evaluation, the real Culture Quotient enrolment.
"""
import sys
from dotenv import load_dotenv
load_dotenv("/Users/zaid/Documents/TA-Nucleus /Talent-System/backend/.env")

from app.core import config
# Simulation for the booking step: a test must not put five meetings in
# somebody's Teams calendar. teams.mode() reads this at call time.
config.MS_ORGANIZER_USER_ID = ""

from app.db import facade as db
from app.core.utils import now_iso, to_dynamo, from_dynamo
from app.modules.jobs import service as jobs_mod
from app.modules.candidates import service as crm
from app.modules.talent_acquisition import pipeline as ta_pipeline
from app.modules.agents.shortlist import ShortlistAgent
from app.modules.agents.round_one import RoundOneAgent, round_one_score
from app.modules.interviews import pipeline as interview_pipeline

T = "tenant_demo"
PASS, FAIL = [], []


def check(label, got, want):
    ok = got == want
    (PASS if ok else FAIL).append(label)
    print(f"  {'PASS' if ok else 'FAIL'}  {label}: got {got!r}" + ("" if ok else f", wanted {want!r}"))
    return ok


def stage_of(cid):
    c = from_dynamo(db.tenant_get(config.T_CANDIDATES, T, "candidate_id", cid))
    return ta_pipeline.derive_stage(c), c


print("\n=== 0. stage order ===")
keys = [s["key"] for s in config.TA_PIPELINE_STAGES]
print("  order:", " → ".join(keys))
check("Interview Round 1 before Culture Quotient",
      keys.index("INTERVIEW_1") < keys.index("CULTURE_QUOTIENT"), True)

print("\n=== 1. set up a job and five screened candidates ===")
job = jobs_mod.create_job(T, {
    "title": "E2E Pipeline Test Role",
    "description": "Temporary role used to verify the hiring pipeline end to end.",
    "location": "Karachi",
    "required_skills": ["Python", "SQL", "Communication"],
})
jid = job["job_id"]
print("  job:", jid)

cands = []
for i, score in enumerate([92, 84, 76, 68, 55], start=1):
    c = crm.create_candidate(T, {
        "name": f"E2E Candidate {i}",
        "email": f"e2e.candidate{i}@jazz.com.pk",
        "cnic": f"350202000000{i}",
        "job_id": jid,
    })
    cid = c.get("candidate_id") or c["candidate"]["candidate_id"]
    # Screened and eligible: what the Screening Agent would have left behind.
    db.update(config.T_CANDIDATES, {"tenant_id": T, "candidate_id": cid},
              "SET screening_score = :s, pipeline_stage = :p",
              {":s": float(score), ":p": "LONGLIST"})
    cands.append((cid, score))
    print(f"   {cid}  fit {score}")

check("all five on the Longlist",
      [stage_of(cid)[0] for cid, _ in cands], ["LONGLIST"] * 5)

print("\n=== 2. shortlisting: top 40% → Shortlist, and books round one ===")
agent = ShortlistAgent({"tenant_id": T, "agent_id": "e2e_shortlist",
                        "config": {"top_percent": 40, "min_pool": 1}})
print("  tick:", agent.tick())

stages = [stage_of(cid)[0] for cid, _ in cands]
print("  stages now:", stages)
check("top two moved into Round 1 (booked automatically)", stages[:2], ["INTERVIEW_1"] * 2)
check("the rest stay on the Longlist", stages[2:], ["LONGLIST"] * 3)

booked = []
for cid, score in cands[:2]:
    _, c = stage_of(cid)
    iid = c.get("round1_interview_id")
    booked.append(iid)
    print(f"   {c['name']}: interview {iid} at {c.get('round1_scheduled_at')}")
check("both have a round-one interview record", all(booked), True)

civil = from_dynamo(db.tenant_get(config.T_CANDIDATES, T, "candidate_id", cands[0][0]))
hour = (civil.get("round1_scheduled_at") or "")[11:13]
print("  booked at (UTC hour):", hour, "→ PKT", (int(hour) + 5) % 24 if hour else "?")
check("booked inside working hours, not whenever the agent ticked",
      6 <= int(hour) <= 13 if hour else False, True)

print("\n=== 3. the interviews happen: transcripts delivered ===")
TRANSCRIPTS = {
    booked[0]: ("Interviewer: Walk me through a system you designed. "
                "Candidate: I built the billing reconciliation service at my last role — "
                "Python and PostgreSQL, handling about two million records a night. "
                "I cut the nightly run from four hours to forty minutes by batching the "
                "writes and adding a covering index. Interviewer: How did you find the "
                "bottleneck? Candidate: I profiled it, found we were doing a query per "
                "row, and rewrote it as a single set-based statement. Interviewer: Tell "
                "me about a disagreement with a stakeholder. Candidate: Finance wanted "
                "same-day reporting; I showed them the cost, proposed hourly batches, and "
                "we agreed on that. I wrote it up so the decision was on record."),
    booked[1]: ("Interviewer: Walk me through a system you designed. "
                "Candidate: I mostly worked on tickets that came to me. "
                "Interviewer: Any performance work? Candidate: Not really, someone else "
                "handled that. Interviewer: Tell me about a disagreement with a "
                "stakeholder. Candidate: I try to avoid conflict, I just do what is asked."),
}
for iid, text in TRANSCRIPTS.items():
    db.update(config.T_INTERVIEWS, {"tenant_id": T, "interview_id": iid},
              "SET transcript = :t, teams_status = :s",
              {":t": text, ":s": "TRANSCRIBED"})
    print(f"   {iid}: transcript delivered ({len(text)} chars)")

print("\n=== 4. evaluation (real LLM, real scoring) ===")
for iid in booked:
    res = interview_pipeline.evaluate_teams_interview(T, iid, owner="e2e")
    score = (res or {}).get("overall_score")
    rec = (res or {}).get("recommendation")
    print(f"   {iid}: score {score} | {rec}")

scores = [round_one_score(T, cid) for cid, _ in cands[:2]]
print("  round-one scores:", scores)
check("both interviews produced a score", all(s is not None for s in scores), True)
check("the stronger interview scored higher",
      (scores[0] or 0) > (scores[1] or 0), True)

print("\n=== 5. round-one ranking: top 50% → Culture Quotient ===")
r1 = RoundOneAgent({"tenant_id": T, "agent_id": "e2e_round_one",
                    "config": {"top_percent": 50, "min_pool": 2}})
print("  tick:", r1.tick())

stages = [stage_of(cid)[0] for cid, _ in cands[:2]]
print("  stages now:", stages)
winner_first = stages[0] == "CULTURE_QUOTIENT"
check("exactly one of the two advanced", stages.count("CULTURE_QUOTIENT"), 1)
check("the higher scorer is the one who advanced", winner_first, True)
check("the weaker one stays in round one", stages[1], "INTERVIEW_1")

_, adv = stage_of(cands[0][0])
print(f"   advanced: rank {adv.get('round1_rank')} of {adv.get('round1_pool_size')}, "
      f"score {adv.get('round1_score')}, CQ status {adv.get('cq_status')}")
check("the cultural assessment was actually invited",
      adv.get("cq_status") in ("INVITED", "COMPLETED"), True)
check("an assessment link was issued", bool(adv.get("cq_portal_url")), True)

print("\n=== 6. unmeasured candidates are not ranked as zero ===")
# A third candidate reaches round one with no transcript: they must not be
# ranked (and so silently rejected) for a Teams failure.
third_cid = cands[2][0]
db.update(config.T_CANDIDATES, {"tenant_id": T, "candidate_id": third_cid},
          "SET pipeline_stage = :p", {":p": "INTERVIEW_1"})
check("no score for the candidate who never sat it",
      round_one_score(T, third_cid), None)
r1.tick()
check("and they stay in round one rather than being ranked last",
      stage_of(third_cid)[0], "INTERVIEW_1")

print("\n=== 7. idempotence: repeated passes must not ratchet ===")
# The pool must stay the screened POPULATION. If it shrank to "whoever is
# left", each pass would promote a fresh top slice of the remainder until
# everyone had been shortlisted — which is what the first run of this test
# caught.
before = [stage_of(cid)[0] for cid, _ in cands]
for _ in range(3):
    ShortlistAgent({"tenant_id": T, "agent_id": "e2e_shortlist",
                    "config": {"top_percent": 40, "min_pool": 1}}).tick()
    r1.tick()
after = [stage_of(cid)[0] for cid, _ in cands]
print("  before:", before)
print("  after :", after)
check("three more passes promote nobody new", after, before)

print("\n=== cleanup ===")
for cid, _ in cands:
    for intv in [from_dynamo(x) for x in db.tenant_query(config.T_INTERVIEWS, T)]:
        if intv.get("candidate_id") == cid:
            db.delete(config.T_RESULTS, {"tenant_id": T, "interview_id": intv["interview_id"]})
            db.delete(config.T_INTERVIEWS, {"tenant_id": T, "interview_id": intv["interview_id"]})
    db.delete(config.T_CANDIDATES, {"tenant_id": T, "candidate_id": cid})
print("  local candidates, interviews and results removed")
print("  NOTE: the Culture Quotient candidate and the Moxiv role created by this")
print("        run are cleaned up by the caller (they live in other systems).")
print(f"  job left for inspection: {jid}")

print(f"\n=== RESULT: {len(PASS)} passed, {len(FAIL)} failed ===")
for f in FAIL:
    print("  FAILED:", f)
sys.exit(1 if FAIL else 0)
