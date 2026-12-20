// Alex's rules-first parser. No browser, no network, no test framework:
//   node src/components/alex/alex-rules.test.mjs
import assert from "node:assert/strict";
import { ruleParse } from "./alex-rules.ts";

const board = {
  jobs: ["AI Engineer", "Data Scientist", "Senior Backend Engineer"],
  names: ["Sara Khan", "Usman Tariq", "Omar Farooq", "Ali Raza", "Ali Hassan", "Hina Shah"],
  currentJob: "AI Engineer",
};
const dashboard = { jobs: board.jobs, names: [] };

// What the rules answer on their own.
const handled = [
  ["move sara khan to shortlist", board, { tool: "move_candidate", args: { job: "AI Engineer", candidate_name: "Sara Khan", to_stage: "SHORTLIST" } }],
  ["Move Sarah to the panel interview.", board, { tool: "move_candidate", args: { job: "AI Engineer", candidate_name: "Sara Khan", to_stage: "INTERVIEW_2" } }],
  ["put usman in the culture fit stage", board, { tool: "move_candidate", args: { job: "AI Engineer", candidate_name: "Usman Tariq", to_stage: "CULTURE_QUOTIENT" } }],
  ["move omar farooq into the long list", board, { tool: "move_candidate", args: { job: "AI Engineer", candidate_name: "Omar Farooq", to_stage: "LONGLIST" } }],
  ["reject usman tariq", board, { tool: "move_candidate", args: { job: "AI Engineer", candidate_name: "Usman Tariq", to_stage: "REJECTED" } }],
  ["um so like reject osman tarik", board, { tool: "move_candidate", args: { job: "AI Engineer", candidate_name: "Usman Tariq", to_stage: "REJECTED" } }],
  ["disqualify hina shah", board, { tool: "move_candidate", args: { job: "AI Engineer", candidate_name: "Hina Shah", to_stage: "REJECTED" } }],
  ["run shortlisting", board, { tool: "run_shortlisting", args: { job: "AI Engineer" } }],
  ["run the shortlisting agent for data scientist", dashboard, { tool: "run_shortlisting", args: { job: "Data Scientist" } }],
  ["undo the shortlist", board, { tool: "undo_shortlisting", args: { job: "AI Engineer" } }],
  ["open the pipeline for data scientist", dashboard, { tool: "open_pipeline", args: { job: "Data Scientist" } }],
  ["show me the board for the senior backend engineer role", dashboard, { tool: "open_pipeline", args: { job: "Senior Backend Engineer" } }],
  ["how many candidates are in the longlist", board, { tool: "count_stage", args: { job: "AI Engineer", stage: "LONGLIST" } }],
  ["hey alex how many are in shortlist", board, { tool: "count_stage", args: { job: "AI Engineer", stage: "SHORTLIST" } }],
];

// What the rules must leave to the interpreter.
const deferred = [
  ["move ali to shortlist", board],                       // two Alis: Alex asks which
  ["move ali raza and hina shah to shortlist", board],    // two people
  ["shortlist the top 20 percent", board],                // a percentage
  ["move the top ten percent into culture quotient", board],
  ["move sara khan to the interview", board],             // which round?
  ["move sara khan to interview round 2", board],         // a number
  ["move zainab malik to shortlist", board],              // not on this board
  ["don't reject usman tariq", board],                    // a correction
  ["reject usman tariq", dashboard],                      // no board open
  ["open the pipeline for mobile app developer", dashboard], // not live: maybe a new role
  ["run shortlisting", dashboard],                        // which role?
  ["send the cq link to omar farooq", board],             // left to the interpreter's wording rules
  ["what does the shortlisting agent do", board],
  ["how many candidates are in the longlist?", board],    // punctuation: a typed question
  ["create a requisition for a data scientist in karachi", dashboard],
  ["move sara khan to shortlist then open the pipeline", board],
  ["approve it", board],
  ["yes", board],
];

let failed = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  PASS  ${name}`); }
  catch (e) { failed++; console.log(`  FAIL  ${name}\n        ${e.message.split("\n").join("\n        ")}`); }
};
for (const [said, known, want] of handled) {
  check(`rules: ${said}`, () => {
    const got = ruleParse(said, known);
    assert.ok(got, "returned null");
    assert.deepEqual({ tool: got.tool, args: got.args }, want);
  });
}
for (const [said, known] of deferred) {
  check(`interpreter: ${said}`, () => assert.equal(ruleParse(said, known), null));
}
const total = handled.length + deferred.length;
console.log(`\n  ${total - failed}/${total} passed`);
process.exit(failed ? 1 : 0);
