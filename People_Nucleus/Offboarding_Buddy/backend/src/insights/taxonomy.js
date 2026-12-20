/* The insight taxonomy (v1): why people leave, in the codes Tazeen's insight report
   uses (PROG, MGR, COMP...), and the levers that would have kept them. Versioned, so
   a coding made under one version is never silently re-read under another. */

const TAXONOMY_VERSION = "2026-11-v1";

const DRIVERS = [
  { code: "PROG", label: "Progression", hint: "promotion, career path, being stuck at a level" },
  { code: "MGR", label: "Manager", hint: "the line manager: support, feedback, development, fairness, availability" },
  { code: "COMP", label: "Pay", hint: "salary, increments, bonus, market rate, an offer with more money" },
  { code: "CULTURE", label: "Culture and team", hint: "team, belonging, colleagues, politics, values" },
  { code: "WLB", label: "Workload and hours", hint: "hours, weekends, pressure, flexibility, commute" },
  { code: "ROLE", label: "The role itself", hint: "the work, its fit, interest, scope, mismatch with what was promised" },
  { code: "LND", label: "Learning", hint: "training, skills, certifications, learning opportunities" },
  { code: "RECOG", label: "Recognition", hint: "credit, appreciation, being noticed" },
  { code: "TOOLS", label: "Tools and ways of working", hint: "systems, resources, processes, approvals" },
  { code: "LEAD", label: "Leadership and direction", hint: "senior leadership, strategy, restructuring, job security" },
  { code: "EDU", label: "Further study", hint: "leaving to study" },
  { code: "PERS", label: "Personal reasons", hint: "family, health, relocation, emigration" },
  { code: "ENTRE", label: "Own venture", hint: "starting a business" }
];
const DRIVER_CODES = DRIVERS.map(d => d.code);
const driverLabel = code => (DRIVERS.find(d => d.code === code) || { label: code }).label;

const LEVERS = [
  { code: "PROMOTION_PATH", label: "Promotion or a dated path to it" },
  { code: "MANAGER_CHANGE", label: "Manager change" },
  { code: "COMP_UPLIFT", label: "Pay uplift" },
  { code: "ROLE_CHANGE", label: "Role change or internal move" },
  { code: "FLEXIBILITY", label: "Flexibility or hours" },
  { code: "DEVELOPMENT", label: "Learning and development" },
  { code: "RECOGNITION", label: "Recognition" },
  { code: "WORKLOAD", label: "Lighter workload or more people" },
  { code: "NOTHING", label: "Nothing would have changed it" },
  { code: "UNCLEAR", label: "Not clear from the interview" }
];
const LEVER_CODES = LEVERS.map(l => l.code);
const leverLabel = code => (LEVERS.find(l => l.code === code) || { label: code }).label;

// Things that can happen on the way out, as the interview tells it
const EVENT_TYPES = [
  "trigger", "started_looking", "offer", "resigned", "manager_change", "internal_application_declined",
  "promotion_denied", "pay_review", "stay_conversation", "counter_offer", "raised_concern", "other"
];

/* The interview's own primary reason (taxonomy.js PRIMARY_REASONS) read as a driver:
   a baseline for interviews coded before this layer existed, and a cross-check on
   the AI's coding. */
const CROSSWALK = {
  "Career interest lies in a different field or industry": "ROLE",
  "Job or role mismatch": "ROLE",
  "Keen to pursue entrepreneurship": "ENTRE",
  "Lack of onsite or travel opportunities": "PROG",
  "Limited career growth opportunities in the organisation": "PROG",
  "Received an unsolicited better offer": "COMP",
  "Compensation not at par with market trend": "COMP",
  "Not happy with my last compensation increment": "COMP",
  "Pursuing post-graduation": "EDU",
  "Pursuing education to move to a different field or stream of work": "EDU",
  "Pursuing additional qualifications or certifications": "EDU",
  "Focus on personal or family obligations": "PERS",
  "Emigrating to another country / relocating back home": "PERS",
  "Maternity and child care": "PERS",
  "Personal health – medical reasons": "PERS",
  "Career break": "PERS",
  "Other personal reason": "PERS",
  "Dissatisfied with my performance rating": "RECOG",
  "Relationship issues with my line manager": "MGR",
  "Micromanagement": "MGR",
  "Lack of access to tools or resources to do my job effectively": "TOOLS",
  "Lack of recognition": "RECOG",
  "Unfavourable team environment": "CULTURE",
  "Conflict with colleagues or supervisor": "CULTURE",
  "Unhappy with onboarding experience or workplace": "TOOLS",
  "Continuous work pressure or stretched working hours": "WLB",
  "Lack of flexibility at workplace": "WLB",
  "Required to work on weekends": "WLB",
  "Daily long office commute": "WLB"
};
const CATEGORY_DRIVER = { career: "PROG", compensation: "COMP", education: "EDU", personal: "PERS", workissues: "MGR", wlb: "WLB" };

/** The driver the interview's own primary reason points at, or null. */
function crosswalkDriver(primaryCategory, primarySubs = []) {
  for (const s of primarySubs || []) if (CROSSWALK[s]) return CROSSWALK[s];
  return CATEGORY_DRIVER[primaryCategory] || null;
}

module.exports = {
  TAXONOMY_VERSION, DRIVERS, DRIVER_CODES, driverLabel, LEVERS, LEVER_CODES, leverLabel, EVENT_TYPES, CROSSWALK, crosswalkDriver
};
