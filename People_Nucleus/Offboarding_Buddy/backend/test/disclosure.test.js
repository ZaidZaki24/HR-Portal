/* Which messages are part of a disclosure (src/disclosure.js). The cases come from a
   real local run where the interviewer model's own flag was wrong: its recap of the
   disclosure was stored in the HR record, and ordinary questions were hidden. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { disclosureTerms, mentionsDisclosure } = require("../src/disclosure");

const INCIDENT = /\b(harass\w*|sexual(ly)?|assault\w*|abus(e|ed|ive)|bull(y|ied|ying)|discriminat\w*|racis[mt]|threaten\w*|touch(ed|ing)? me|retaliat\w*)\b/i;
const disclosure = [
  "There is something else. My manager sexually harassed me in the project ZEBRA-4412 review last March, he touched me and made comments, and I reported it to nobody because I was scared.",
  "It happened in the office, he was my direct line manager, I never reported it formally."
];
const record = [
  "What's been the main reason you decided to move on from JazzWorld?",
  "I'm leaving mainly because there was no room to grow. Two promotion cycles passed and nothing moved.",
  "You mentioned two promotion cycles passed without advancement, how long had that been building?"
];
const terms = disclosureTerms(disclosure, record);

test("a recap of the disclosure is caught, even when it avoids incident words", () => {
  assert.ok(mentionsDisclosure("You mentioned the harassment during the ZEBRA-4412 review and that you didn't report it.", terms, INCIDENT));
  assert.ok(mentionsDisclosure("Going back to the ZEBRA-4412 review, who else was in the room?", terms, INCIDENT), "a project name only the disclosure used");
  assert.ok(mentionsDisclosure("Were you scared to speak up afterwards?", terms, INCIDENT), "'scared' only appeared in the disclosure");
});

test("ordinary interview questions stay in the record", () => {
  for (const q of [
    "You said the work was interesting but the workload was heavy, how did the office environment and tools feel?",
    "Would you recommend JazzWorld as an employer to a friend or family member? What's behind that?",
    "What's next for you, and what specifically drew you to it?",
    "How would you describe your relationship with your manager, in terms of support and communication?",
    "Is there anything else about your time here you think we should know?"
  ]) {
    assert.equal(mentionsDisclosure(q, terms, INCIDENT), false, q);
  }
});

test("words already used in the record are not treated as the disclosure's", () => {
  assert.ok(!terms.has("promotion") && !terms.has("cycles"), "record words are excluded");
  assert.ok(terms.has("zebra-4412") && terms.has("scared"));
});

test("an ordinary answer wrongly hidden doesn't spread: the vocabulary comes from the disclosure's core only", () => {
  // the core (the answer that raised it + the model's summary) vs a later ordinary answer
  const core = [disclosure[0], "Sexual misconduct: harassed during the ZEBRA-4412 review, touching and comments."];
  const later = "Yes that is everything about that. The work itself was interesting but the workload was heavy.";
  const coreTerms = disclosureTerms(core, record);
  assert.equal(coreTerms.has("workload"), false);
  assert.equal(mentionsDisclosure("You mentioned the workload was heavy, how did that affect your view of the role?", coreTerms, INCIDENT), false);
  assert.ok(!disclosureTerms(core, [...record, later]).has("interesting"));
});
