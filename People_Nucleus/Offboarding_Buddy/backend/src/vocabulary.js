// Speech-to-text reliably mishears the company name: browser recognition turns
// "JazzWorld" into "Jail World", "Jais World", "Jays World" and the like, and
// there is no way to give it custom vocabulary. Known mishearings are corrected
// here, before an answer is stored, judged or sent to the interviewer model.
//
// Keep in sync with frontend/src/vocabulary.js, which applies the same fix to
// the live transcript so the employee sees the right name while speaking.

// First word as recognisers actually hear it. Only ever matched when it is
// directly followed by "world", so "a jail term" or "jazz music" are untouched.
const HEARD_AS_JAZZ = [
  "jazz", "jaz", "jazzy", "jass", "jas", "jess", "jez",
  "jail", "jails", "jale", "jais", "jays", "jay's", "jase", "jace",
  "jars", "jar's", "jaws", "jaw's", "chaz", "chas"
].join("|");

const JAZZWORLD = new RegExp(
  `\\b(?:${HEARD_AS_JAZZ})\\s*-?\\s*(?:world|word|wold|whirled)(?:['’]?(s))?\\b`,
  "gi"
);

/** "Jail World's culture" -> "JazzWorld's culture". */
function fixBrandNames(text) {
  return String(text || "").replace(JAZZWORLD, (m, s) => (s ? "JazzWorld's" : "JazzWorld"));
}

// Whisper accepts a short prompt that biases its spelling toward these names.
const WHISPER_PROMPT = "JazzWorld, Jazzmin. An exit interview with a JazzWorld employee.";

/* Given silence or noise, Whisper tends to "hear" its own prompt: a recording
   with no speech comes back as "JazzWorld, JazzWorld." That is not an answer, so
   a transcript made only of prompt words is treated as nothing heard. */
const PROMPT_WORDS = new Set(
  ["jazzworld", "jazzworld's", "jazz", "world", "jazzmin"].concat(
    WHISPER_PROMPT.toLowerCase().replace(/[^a-z' ]/g, " ").split(/\s+/).filter(Boolean)
  )
);

function isPromptEcho(text) {
  const words = String(text || "").toLowerCase().replace(/[^a-z' ]/g, " ").split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every(w => PROMPT_WORDS.has(w));
}

module.exports = { fixBrandNames, isPromptEcho, WHISPER_PROMPT };
