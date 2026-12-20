// Every question in the original exit *form*, re-expressed as interview topics.
// The interview asks these conversationally; answers get mapped back onto the
// form's structured fields (see interviewAI.getFinalConsolidation).
//
// Topics are grouped into 5 phases so the UI's progress bar stays legible.

const PHASES = [
  { key: "why", label: "Why" },
  { key: "work", label: "The work" },
  { key: "people", label: "People" },
  { key: "growth", label: "Growth" },
  { key: "next", label: "What's next" }
];

const TOPICS = [
  // ---- Why (form steps: primary reason + decision timeline) ----
  {
    key: "primary",
    phase: "why",
    label: "The main reason",
    anchor: "What's been the main reason you decided to move on from JazzWorld?",
    covers: "primaryCategory, primarySubs, biggestFactor"
  },
  {
    key: "timeline",
    phase: "why",
    label: "How long",
    anchor: "How long had this been building, and was there a particular moment that tipped it?",
    covers: "timelineWindow, tippingPoint"
  },
  {
    key: "internal",
    phase: "why",
    label: "Internal moves",
    anchor: "Before you decided, did you look at any other roles or teams inside JazzWorld?",
    covers: "exploredInternal, exploredWhyNot"
  },
  {
    key: "retention",
    phase: "why",
    label: "What would've kept you",
    anchor: "Could anything JazzWorld did in your last few months have changed your mind?",
    covers: "couldChangeMind, couldChangeDetail"
  },

  // ---- The work (form deep-dives: job, env) ----
  {
    key: "job",
    phase: "work",
    label: "Job",
    anchor: "How did you feel about your day-to-day responsibilities and workload, and did the role match what you signed up for?",
    covers: "deepdive:job"
  },
  {
    key: "env",
    phase: "work",
    label: "Environment",
    anchor: "What was the working environment like, in terms of the place, the tools, and the ways of working?",
    covers: "deepdive:env"
  },

  // ---- People (form deep-dives: manager, team) ----
  {
    key: "manager",
    phase: "people",
    label: "Manager",
    anchor: "How would you describe your relationship with your manager, in terms of support and communication?",
    covers: "deepdive:manager"
  },
  {
    key: "team",
    phase: "people",
    label: "Team",
    anchor: "What was the team environment like day to day, and did you feel like you belonged there?",
    covers: "deepdive:team"
  },

  // ---- Growth (form deep-dive: growth + the eNPS step) ----
  {
    key: "growth",
    phase: "growth",
    label: "Growth",
    anchor: "Did you feel like there was a real path forward here, in terms of growth, promotions, learning and pay?",
    covers: "deepdive:growth"
  },
  {
    key: "recommend",
    phase: "growth",
    label: "Recommending us",
    anchor: "Would you recommend JazzWorld as an employer to a friend or family member? What's behind that?",
    covers: "nps, npsReasons"
  },

  // ---- What's next (form steps: engagement signals, destination, closing) ----
  {
    key: "engagement",
    phase: "next",
    label: "Engagement",
    anchor: "Over your last six months here, did you feel more engaged, about the same, or less? And would you refer a friend to your team?",
    covers: "engagementTrend, referFriend, boomerang"
  },
  {
    key: "destination",
    phase: "next",
    label: "What's next",
    anchor: "What's next for you, and what specifically drew you to it?",
    covers: "destMoveType, destIndustry, destCompany, destJobTitle, destCompRange, destAttracted"
  },
  {
    key: "raised",
    phase: "next",
    label: "Raising concerns",
    anchor: "Did you raise any of this with HR or your manager before you decided, and what came back?",
    covers: "raisedWithHR, raisedResponse"
  },
  {
    key: "closing",
    phase: "next",
    label: "Looking back",
    // "coming back" is asked here because no other topic prompts it, and the form
    // records it twice (wouldReturn, boomerang); without it the AI never asked.
    anchor: "Looking back at the whole thing, what did you value most, what did you like least, what would you tell your manager to do differently, and would you ever consider coming back to JazzWorld?",
    covers: "valued, likedLeast, recommendManager, doBetter, wouldReturn"
  }
];

const TOPIC_KEYS = TOPICS.map(t => t.key);
const DEEPDIVE_TOPIC_KEYS = ["job", "manager", "team", "growth", "env"];

function topic(key) {
  return TOPICS.find(t => t.key === key) || null;
}

/** Progress payload for the UI's phase bar. */
function buildProgress(coverage = {}) {
  const phases = PHASES.map(p => {
    const inPhase = TOPICS.filter(t => t.phase === p.key);
    return {
      key: p.key,
      label: p.label,
      done: inPhase.filter(t => (coverage[t.key] || 0) > 0).length,
      total: inPhase.length
    };
  });
  return {
    done: TOPIC_KEYS.filter(k => (coverage[k] || 0) > 0).length,
    total: TOPIC_KEYS.length,
    phases
  };
}

/** Next topic with no question asked yet, in interview order. */
function nextOpenTopic(coverage = {}) {
  return TOPICS.find(t => !(coverage[t.key] || 0)) || null;
}

/** Valid, de-duplicated topic keys from whatever the model returned. */
function topicKeys(list) {
  return [...new Set((Array.isArray(list) ? list : []).filter(k => TOPIC_KEYS.includes(k)))];
}

/* A topic the employee already talked about in passing counts as opened, so it
   is never asked cold later. It stays open for one follow-up, like any topic
   that has had a single question. */
function creditAnswered(coverage, answeredTopics) {
  const next = { ...coverage };
  topicKeys(answeredTopics).forEach(k => {
    if (!next[k]) next[k] = 1;
  });
  return next;
}

/* One topic per question is how people talk. Long questions that chained three or
   four topics confused employees, and their answers then mixed the topics up. Two
   closely related topics may share a question when the budget is tight, and never
   more than two. */
const MAX_TOPICS_PER_QUESTION = 2;

/* What an interview must always ask when there aren't questions left for every
   topic: the reason, what would have kept them, the two biggest levers (manager,
   growth), where they're going, and the closing (coming back, what to change).
   The rest is asked when there's room, or is credited when an answer covers it. */
const CORE_TOPIC_KEYS = ["primary", "retention", "manager", "growth", "destination", "closing"];

/* How many still-open topics the next question should open: one, or two when the
   remaining questions can't fit them one at a time. */
function topicsPerQuestion(openCount, questionsLeft) {
  if (openCount <= 0) return 0;
  return Math.min(openCount, MAX_TOPICS_PER_QUESTION, Math.max(1, Math.ceil(openCount / Math.max(1, questionsLeft))));
}

/** Still-open topics, the ones that must be asked first, then interview order. */
function openTopicsByPriority(coverage = {}) {
  const open = TOPICS.filter(t => !(coverage[t.key] || 0));
  return [...open.filter(t => CORE_TOPIC_KEYS.includes(t.key)), ...open.filter(t => !CORE_TOPIC_KEYS.includes(t.key))];
}

module.exports = {
  PHASES,
  TOPICS,
  TOPIC_KEYS,
  DEEPDIVE_TOPIC_KEYS,
  topic,
  buildProgress,
  nextOpenTopic,
  topicKeys,
  creditAnswered,
  topicsPerQuestion,
  openTopicsByPriority,
  CORE_TOPIC_KEYS,
  MAX_TOPICS_PER_QUESTION
};
