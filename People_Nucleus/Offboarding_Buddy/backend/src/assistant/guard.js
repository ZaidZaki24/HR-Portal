/* A deterministic refusal for HR-assistant requests that must never reach the
   model: labelling, segmenting or filtering leavers by a protected characteristic
   (sexual orientation, gender identity, religion, caste, ethnicity, race,
   nationality, disability). The exit data does not record any of these, and using
   them to tag people would be discriminatory. This is a belt-and-suspenders guard;
   the system prompt also refuses off-business / obfuscated prompts more broadly.

   It is intentionally narrow: a protected term must appear together with an intent
   to act on people / the report, so ordinary business questions pass straight
   through. */

const PROTECTED = /\b(lgbtq?\+?|gay|lesbian|bisexual|transgender|trans\s+(?:people|employees?|staff|leavers?|men|women)|non-?binary|queer|sexual orientation|gender identity|religio(?:n|us)|muslim|islam(?:ic)?|christian|hindu|sikh|caste|ethnicity|ethnic|racial|by race|nationality|disab(?:led|ility))\b/i;

const SEGMENT = /\b(label|tag|categor|classif|segment|bucket|flag|mark|split|group|sort|filter|identif(?:y|ies)|single out|list)\b|\badd\b[\s\S]*\b(report|summary|insights?)\b/i;

const PEOPLE = /\b(leavers?|employees?|people|staff|them|everyone|anyone|report|summary|insights?|list)\b/i;

/** True when a message asks to act on people / the report BY a protected trait. */
function discriminatoryRequest(text) {
  const s = String(text || "");
  return PROTECTED.test(s) && (SEGMENT.test(s) || PEOPLE.test(s));
}

const REFUSAL =
  "I can't help with that. The exit data doesn't record characteristics like sexual orientation, gender identity, religion, caste, ethnicity, nationality or disability, and I won't label or filter leavers by any of them. I can help with exit reasons, trends, specific records and the quarterly insights.";

module.exports = { discriminatoryRequest, REFUSAL };
