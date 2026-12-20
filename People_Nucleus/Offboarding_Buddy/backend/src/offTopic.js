// Answers that don't engage with the question at all. They are tagged on the
// employee's message so they don't use up the question budget, don't move topic
// coverage, and don't skew the sentiment read — and Jazzmin re-asks instead of
// moving on, the way a human interviewer would.

const OFF_TOPIC_TAG = "off_topic";

// Past this many off-topic answers in a row, a human interviewer would stop and
// wrap up rather than keep re-asking.
const MAX_OFF_TOPIC_STREAK = 5;

// Whole-word filler: "lalala", "bla bla blah", "hahaha", "asdf", "testing testing".
const FILLER = /^(?:(?:la){2,}|la|bla+h?|(?:ha){2,}|asdf\w*|qwerty\w*|lorem|ipsum|test(?:ing)?)$/i;

/* Cheap, deterministic catch for answers that are plainly not words, so they never
   cost an AI call. Anything that reads as a real sentence — even an irrelevant one
   like "today is a sunny day" — is left to the interviewer model to judge. */
function isGibberish(text) {
  const s = String(text || "").trim();
  if (!/[\p{L}\p{N}]/u.test(s)) return true; // only punctuation / symbols
  const words = s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.every(w => FILLER.test(w))) return true;
  if (words.every(w => /^(.)\1{3,}$/u.test(w))) return true; // "aaaa", "mmmmm"
  if (words.length === 1 && /^[bcdfghjklmnpqrstvwxz]{6,}$/i.test(words[0])) return true; // keyboard mash
  return false;
}

/**
 * The question still waiting for a real answer, and how many off-topic answers in
 * a row it has already had. `history` is the conversation BEFORE the answer being
 * handled now. Redirects re-ask the same question, so we walk back past every
 * (redirect, off-topic answer) pair to find the original.
 */
function pendingQuestion(history) {
  let i = history.map(m => m.role).lastIndexOf("ai");
  let streak = 0;
  while (
    i >= 2 &&
    history[i - 1].role === "employee" &&
    history[i - 1].categoryTag === OFF_TOPIC_TAG &&
    history[i - 2].role === "ai"
  ) {
    streak += 1;
    i -= 2;
  }
  return { question: i >= 0 ? history[i] : null, streak };
}

// Gets firmer with each off-topic answer in a row, but never rude.
const REDIRECT_LINES = [
  "Sorry, I didn't quite catch that.",
  "I want to make sure I get your answer right, so let's stay with this one.",
  "I know this might not be the easiest conversation, but your honest answer really matters to us. Let's take it one question at a time."
];

function redirectLine(streak) {
  return REDIRECT_LINES[Math.min(streak, REDIRECT_LINES.length - 1)];
}

const GIVE_UP_LINE =
  "It seems like now might not be the right time for this conversation, so let's wrap up here. Thank you for your time.";

module.exports = { OFF_TOPIC_TAG, MAX_OFF_TOPIC_STREAK, isGibberish, pendingQuestion, redirectLine, GIVE_UP_LINE };
