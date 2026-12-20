// Speech recognition mishears the company name ("Jail World", "Jais World", ...)
// and offers no custom vocabulary, so known mishearings are corrected as the
// employee speaks. Same rule as backend/src/vocabulary.js, which re-applies it
// server-side to everything stored; keep the two in sync.

// Only matched when directly followed by "world", so "a jail term" or
// "jazz music" are left alone.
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
export function fixBrandNames(text) {
  return String(text || "").replace(JAZZWORLD, (m, s) => (s ? "JazzWorld's" : "JazzWorld"));
}
