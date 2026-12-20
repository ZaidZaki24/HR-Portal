import type { ProficiencyLevel } from "./types";

/* ==================================================================== *
 * The question catalogue: three tiers, forty-four formats.
 *
 * Tier decides how much the candidate has to work with — a short scenario
 * (text), on-screen material to act on (activity), or a situation that moves
 * while they decide (simulation). Format decides the interaction and how it
 * is scored. Everything that varies per format — schema, validation, scoring,
 * rendering — keys off the ids below, so adding a format means adding it here
 * first and then to each of those switches; the compiler finds the rest.
 * ==================================================================== */

export type QuestionTier = "text" | "activity" | "simulation";

export const TIER_LABELS: Record<QuestionTier, string> = {
  text: "Tier 1 · Text",
  activity: "Tier 2 · Activity",
  simulation: "Tier 3 · Simulation",
};

export const TIER_SHORT: Record<QuestionTier, string> = {
  text: "Text",
  activity: "Activity",
  simulation: "Simulation",
};

export type QuestionType =
  // Tier 1 — simple text
  | "single_best"
  | "multi_select"
  | "true_false_reason"
  | "situational_judgment"
  | "short_answer"
  | "fill_blank"
  | "odd_one_out"
  | "reverse_question"
  // Tier 2 — activity screen
  | "scenario_mcq"
  | "ranking"
  | "inbox_triage"
  | "document_review"
  | "data_interpretation"
  | "chat_reply"
  | "matching"
  | "categorize"
  | "hotspot"
  | "form_fill"
  | "spot_difference"
  | "code_debug"
  | "code_output"
  | "code_fill"
  | "code_order"
  | "swipe_cards"
  | "estimate"
  | "priority_matrix"
  | "highlight_errors"
  | "spreadsheet"
  | "diagram_label"
  | "diagram_question"
  | "picture_question"
  | "story_questions"
  | "architecture_review"
  // Tier 3 — animated simulation
  | "live_inbox"
  | "live_chat"
  | "live_dashboard"
  | "timed_decision"
  | "branching_story"
  | "meeting_sim"
  | "live_code_run"
  | "resource_juggling"
  | "phone_call"
  | "quick_fire"
  | "lightning_round";

export interface QuestionTypeMeta {
  tier: QuestionTier;
  label: string;
  /** What the candidate does. Shown to administrators and given to the generator. */
  description: string;
  /** Only offered to departments whose work involves code or queries. */
  technical?: boolean;
  /** Typical minutes to answer — drives the time estimate on the intro screen. */
  minutes: number;
}

export const QUESTION_TYPES: Record<QuestionType, QuestionTypeMeta> = {
  single_best: {
    tier: "text",
    label: "Single best answer",
    description: "A short work situation with four options; exactly one is the best action.",
    minutes: 1,
  },
  multi_select: {
    tier: "text",
    label: "Multiple correct",
    description: "Select all that apply — two or three of five options are correct.",
    minutes: 1,
  },
  true_false_reason: {
    tier: "text",
    label: "True / false with reason",
    description: "Judge a statement true or false, then pick the reason that justifies it.",
    minutes: 1,
  },
  situational_judgment: {
    tier: "text",
    label: "Situational judgment",
    description: "Rate each of four possible actions from very effective to very ineffective.",
    minutes: 2,
  },
  short_answer: {
    tier: "text",
    label: "Short written answer",
    description: "Write two or three sentences; scored by AI against a rubric.",
    minutes: 3,
  },
  fill_blank: {
    tier: "text",
    label: "Fill in the blank",
    description: "Supply the one key word or number that completes the statement.",
    minutes: 1,
  },
  odd_one_out: {
    tier: "text",
    label: "Odd one out",
    description: "Four items; pick the one that does not belong and write one line on why.",
    minutes: 1,
  },
  reverse_question: {
    tier: "text",
    label: "Reverse question",
    description: "Here is the answer — write the question or situation it answers. Marked by AI.",
    minutes: 2,
  },

  scenario_mcq: {
    tier: "activity",
    label: "Scenario MCQ",
    description: "Read on-screen material (email, note, brief) and choose the best action.",
    minutes: 2,
  },
  ranking: {
    tier: "activity",
    label: "Rank it",
    description: "Drag four to six options from best to worst, then justify the order in a line or two.",
    minutes: 2,
  },
  inbox_triage: {
    tier: "activity",
    label: "Inbox triage",
    description: "Order four to six emails or tickets and choose an action for each.",
    minutes: 3,
  },
  document_review: {
    tier: "activity",
    label: "Document review",
    description: "Read a policy, contract, claim or report and click the faulty line(s).",
    minutes: 2,
  },
  data_interpretation: {
    tier: "activity",
    label: "Data interpretation",
    description: "Read a table or chart and pick the conclusion the data supports.",
    minutes: 2,
  },
  chat_reply: {
    tier: "activity",
    label: "Chat reply",
    description: "Read a customer or colleague message and pick (or write) the reply.",
    minutes: 2,
  },
  matching: {
    tier: "activity",
    label: "Matching",
    description: "Pair each item on the left with its correct partner on the right.",
    minutes: 2,
  },
  categorize: {
    tier: "activity",
    label: "Categorize",
    description: "Sort around eight items into two or three buckets.",
    minutes: 2,
  },
  hotspot: {
    tier: "activity",
    label: "Hotspot click",
    description: "Click the problem area(s) on a screen, form or dashboard.",
    minutes: 2,
  },
  form_fill: {
    tier: "activity",
    label: "Form fill",
    description: "Complete a half-filled form (invoice, leave request, ticket) correctly.",
    minutes: 3,
  },
  spot_difference: {
    tier: "activity",
    label: "Spot the difference",
    description: "Compare two versions of a document and click what changed.",
    minutes: 2,
  },
  code_debug: {
    tier: "activity",
    label: "Code debug",
    description: "Click the buggy line, then pick the correct fix.",
    technical: true,
    minutes: 2,
  },
  code_output: {
    tier: "activity",
    label: "Code output",
    description: "Read a snippet and say what it prints or returns.",
    technical: true,
    minutes: 2,
  },
  code_fill: {
    tier: "activity",
    label: "Code fill",
    description: "Drag the right line of code into the gap so the snippet works.",
    technical: true,
    minutes: 2,
  },
  code_order: {
    tier: "activity",
    label: "Code order",
    description: "Drag shuffled lines of code into a working order.",
    technical: true,
    minutes: 2,
  },
  swipe_cards: {
    tier: "activity",
    label: "Swipe cards",
    description: "A stack of short cards; swipe each one left or right into the right call.",
    minutes: 1,
  },
  estimate: {
    tier: "activity",
    label: "Estimate slider",
    description: "Read the situation or data and drag a slider to your estimate; the closer you are, the more credit.",
    minutes: 1,
  },
  priority_matrix: {
    tier: "activity",
    label: "Priority matrix",
    description: "Drag each task into the right quadrant of a 2×2 grid, such as urgent/important.",
    minutes: 2,
  },
  highlight_errors: {
    tier: "activity",
    label: "Highlight the mistakes",
    description: "Tap every sentence in an email, policy or report that is wrong.",
    minutes: 2,
  },
  spreadsheet: {
    tier: "activity",
    label: "Spreadsheet cell",
    description: "Type the right value or formula into the blank cells of a small sheet.",
    minutes: 3,
  },
  diagram_label: {
    tier: "activity",
    label: "Label the diagram",
    description: "Drag labels onto the blank parts of a process, network or org diagram.",
    minutes: 2,
  },
  diagram_question: {
    tier: "activity",
    label: "Diagram question",
    description: "Study a process, org or network diagram and click the part the question asks about.",
    minutes: 2,
  },
  picture_question: {
    tier: "activity",
    label: "Picture question",
    description: "A picture of a workplace scene from your own field; click what the question asks you to find.",
    minutes: 2,
  },
  story_questions: {
    tier: "activity",
    label: "Story questions",
    description: "Read a short work story, then find the moment it went wrong, recall a fact, and say what should have happened.",
    minutes: 4,
  },
  architecture_review: {
    tier: "activity",
    label: "Architecture review",
    description: "Click the weak component in a system architecture, then choose the fix.",
    technical: true,
    minutes: 3,
  },

  live_inbox: {
    tier: "simulation",
    label: "Live inbox",
    description: "Messages arrive every few seconds; act on each before it goes stale.",
    minutes: 3,
  },
  live_chat: {
    tier: "simulation",
    label: "Live chat",
    description: "A customer or colleague replies to what you say — three or four branching turns.",
    minutes: 3,
  },
  live_dashboard: {
    tier: "simulation",
    label: "Live dashboard",
    description: "Metrics move in real time; decide when and how to act.",
    minutes: 3,
  },
  timed_decision: {
    tier: "simulation",
    label: "Timed decision",
    description: "A countdown runs and the situation worsens every ten seconds until you act.",
    minutes: 2,
  },
  branching_story: {
    tier: "simulation",
    label: "Branching story",
    description: "Each choice changes the next screen, three to five steps deep; the outcome is scored.",
    minutes: 3,
  },
  meeting_sim: {
    tier: "simulation",
    label: "Meeting simulation",
    description: "A meeting plays out in speech bubbles; choose what to say at the key moments.",
    minutes: 3,
  },
  live_code_run: {
    tier: "simulation",
    label: "Live code run",
    description: "Run the code, watch it fail, choose a fix and run it again.",
    technical: true,
    minutes: 3,
  },
  resource_juggling: {
    tier: "simulation",
    label: "Resource juggling",
    description: "Allocate limited budget, people or time with sliders and watch the outcome.",
    minutes: 3,
  },
  phone_call: {
    tier: "simulation",
    label: "Phone call",
    description: "A call transcript appears line by line; respond at the key moments.",
    minutes: 3,
  },
  quick_fire: {
    tier: "simulation",
    label: "Quick-fire rounds",
    description: "Five fast rounds against the clock — one short prompt, tap the right call before time runs out.",
    minutes: 1,
  },
  lightning_round: {
    tier: "simulation",
    label: "Lightning round",
    description: "Five rapid questions, ten seconds each — type the answer before the clock runs out.",
    minutes: 1,
  },
};

export const ALL_TYPES = Object.keys(QUESTION_TYPES) as QuestionType[];

export const typesInTier = (tier: QuestionTier): QuestionType[] =>
  ALL_TYPES.filter((t) => QUESTION_TYPES[t].tier === tier);

/** Questions written before the tiered catalogue carry only a `kind`. */
export const LEGACY_KIND_TYPE: Record<"single" | "multiple" | "scenario", QuestionType> = {
  single: "single_best",
  multiple: "multi_select",
  scenario: "scenario_mcq",
};

/* ------------------------------------------------------------------ *
 * Tiers by level
 *
 * Text checks recognition, activity checks application on real material,
 * simulation checks judgement under pressure — so the tier follows the level
 * being probed. Overlaps at 2 and 4 give the quota room to balance.
 * ------------------------------------------------------------------ */

export const TIERS_FOR_LEVEL: Record<ProficiencyLevel, QuestionTier[]> = {
  1: ["text", "activity"],
  2: ["text", "activity"],
  3: ["activity"],
  4: ["activity", "simulation"],
  5: ["simulation", "activity"],
  6: ["simulation", "activity"],
  7: ["simulation"],
};

/**
 * Share of a candidate's paper in each tier. Weighted away from text: a paper
 * that is mostly reading measures reading stamina as much as competence, and
 * candidates disengage. Hands-on and animated formats carry most of it.
 */
export const TIER_MIX: Record<QuestionTier, number> = {
  text: 0.2,
  activity: 0.45,
  simulation: 0.35,
};

/** Every candidate sits at least this many simulations, whatever their level. */
export const MIN_SIMULATIONS = 3;

/* ------------------------------------------------------------------ *
 * Variety
 *
 * What the candidate physically does, by format. Two questions in a row
 * with the same interaction feel like the same question, so the paper
 * avoids it; and formats answered by picking from a list — however they
 * are dressed — are capped, so a paper never reads as a multiple-choice
 * test.
 * ------------------------------------------------------------------ */

export type Interaction =
  | "pick"
  | "write"
  | "rate"
  | "order"
  | "place"
  | "click"
  | "fill"
  | "slide"
  | "read"
  | "swipe"
  | "live"
  | "rapid";

export const INTERACTION: Record<QuestionType, Interaction> = {
  single_best: "pick",
  multi_select: "pick",
  scenario_mcq: "pick",
  data_interpretation: "pick",
  code_output: "pick",
  chat_reply: "pick",
  true_false_reason: "pick",
  odd_one_out: "write",
  short_answer: "write",
  reverse_question: "write",
  fill_blank: "write",
  situational_judgment: "rate",
  ranking: "order",
  code_order: "order",
  inbox_triage: "order",
  matching: "place",
  categorize: "place",
  priority_matrix: "place",
  diagram_label: "place",
  code_fill: "place",
  document_review: "click",
  hotspot: "click",
  spot_difference: "click",
  highlight_errors: "click",
  code_debug: "click",
  diagram_question: "click",
  picture_question: "click",
  architecture_review: "click",
  form_fill: "fill",
  spreadsheet: "fill",
  estimate: "slide",
  story_questions: "read",
  swipe_cards: "swipe",
  live_inbox: "live",
  live_chat: "live",
  branching_story: "live",
  meeting_sim: "live",
  phone_call: "live",
  live_dashboard: "live",
  timed_decision: "live",
  live_code_run: "live",
  resource_juggling: "live",
  quick_fire: "rapid",
  lightning_round: "rapid",
};

/** Answered by choosing one entry from a list of options, whatever the dressing. */
export const LIST_CHOICE = new Set<QuestionType>([
  "single_best",
  "multi_select",
  "scenario_mcq",
  "data_interpretation",
  "code_output",
  "chat_reply",
  "true_false_reason",
  "live_chat",
  "branching_story",
  "meeting_sim",
  "phone_call",
  "live_dashboard",
  "timed_decision",
  "live_code_run",
]);

/** At most this many list-choice questions in one paper. */
export const MAX_LIST_CHOICE = 3;

/* ------------------------------------------------------------------ *
 * Picture vocabulary
 *
 * Diagrams and workplace pictures are drawn by the app from a fixed set of
 * icons and settings, so the generator describes a picture in words the
 * renderer is guaranteed to draw.
 * ------------------------------------------------------------------ */

export const SCENE_ICONS = [
  "person", "people", "agent", "manager", "customer", "phone", "smartphone", "sim", "router", "wifi",
  "tower", "server", "database", "cloud", "laptop", "monitor", "printer", "shield", "lock", "unlock",
  "key", "document", "receipt", "cash", "wallet", "card", "cart", "store", "box", "truck",
  "warehouse", "factory", "building", "bank", "clipboard", "calendar", "clock", "alert", "fire",
  "extinguisher", "door", "camera", "mail", "chat", "megaphone", "chart", "trend-down", "trend-up",
  "gauge", "battery", "plug", "cable", "power", "cpu", "disk", "network", "globe", "pin", "car",
  "tools", "helmet", "trash", "coffee", "id-card", "badge", "scale", "book", "idea", "bot", "code",
  "terminal", "branch", "bug", "queue", "api", "balancer", "container", "firewall", "cache", "app",
  "user-check", "user-x", "star", "thumbs-up", "thumbs-down", "question", "check", "cross", "flag",
] as const;

export const SCENE_BACKDROPS = [
  "store", "office", "callcenter", "network", "warehouse", "street", "datacenter", "meeting", "factory", "branch", "tower-site", "home",
] as const;

/* ------------------------------------------------------------------ *
 * Department banks
 *
 * The same competency is tested through different work in different
 * departments: "prioritisation" is a ticket queue in Support and a backlog
 * in Product. A department profile tells the generator which formats suit
 * the work and gives it a concrete scenario to build each one around.
 * ------------------------------------------------------------------ */

export interface DepartmentTheme {
  type: QuestionType;
  scenario: string;
}

export interface DepartmentProfile {
  id: string;
  name: string;
  /** Matched against the job role's family, name and description. */
  keywords: string[];
  /** May sit code formats. */
  technical: boolean;
  themes: DepartmentTheme[];
}

export const DEPARTMENTS: DepartmentProfile[] = [
  {
    id: "sales",
    name: "Sales",
    keywords: ["sales", "account", "business development", "commercial", "revenue", "key account"],
    technical: false,
    themes: [
      { type: "swipe_cards", scenario: "Qualify or drop: swipe each lead card by whether it is worth a meeting this week." },
      { type: "quick_fire", scenario: "Rapid objection handling: one-line customer objections, pick the best comeback fast." },
      { type: "live_chat", scenario: "A client raises objections in chat and the conversation branches on each reply." },
      { type: "resource_juggling", scenario: "Negotiate discounts across line items without breaching the margin limit." },
      { type: "ranking", scenario: "Rank the deals in the pipeline: which five to chase this week." },
      { type: "document_review", scenario: "Spot the mistake in a sales proposal before it goes to the client." },
      { type: "single_best", scenario: "The best response when a client says \"your price is too high\"." },
      { type: "picture_question", scenario: "A Jazz franchise counter during a busy hour: click what is losing the sale." },
      { type: "estimate", scenario: "Estimate next month's corporate line sales from this quarter's run-rate." },
      { type: "priority_matrix", scenario: "Place this week's deals on deal-size versus likelihood-to-close." },
      { type: "story_questions", scenario: "A key account renewal that slipped away over three weeks." },
      { type: "reverse_question", scenario: "The answer is a pricing concession; write the client situation that justifies it." },
    ],
  },
  {
    id: "support",
    name: "Customer Support",
    keywords: ["support", "customer service", "customer experience", "contact centre", "call center", "care", "helpdesk", "service desk"],
    technical: false,
    themes: [
      { type: "swipe_cards", scenario: "Escalate or resolve: swipe each one-line customer issue." },
      { type: "quick_fire", scenario: "Rapid first-contact calls: refund, escalate, or resolve — decide in seconds." },
      { type: "live_chat", scenario: "An angry customer in live chat whose mood follows your replies." },
      { type: "live_inbox", scenario: "A live ticket queue with SLA timers ticking down." },
      { type: "document_review", scenario: "A refund request that sits on an edge of the refund policy." },
      { type: "hotspot", scenario: "Find the wrong information on a customer's account screen." },
      { type: "single_best", scenario: "Escalate or resolve: decide at first contact." },
      { type: "picture_question", scenario: "A contact-centre floor at peak time: click the problems hurting service." },
      { type: "highlight_errors", scenario: "An agent's reply email to a complaint: tap the sentences that break policy or tone." },
      { type: "diagram_question", scenario: "A complaint escalation flow: click where tickets are getting stuck." },
      { type: "lightning_round", scenario: "Rapid recall: USSD codes, SLA hours and refund limits — ten seconds each." },
      { type: "story_questions", scenario: "A customer who called five times about the same billing error." },
    ],
  },
  {
    id: "hr",
    name: "HR",
    keywords: ["hr", "human resources", "people", "talent", "recruit", "learning", "l&d", "employee relations", "reward"],
    technical: false,
    themes: [
      { type: "swipe_cards", scenario: "Policy breach or not: swipe each short workplace scenario." },
      { type: "quick_fire", scenario: "Rapid HR policy calls: leave, conduct and confidentiality decisions in seconds." },
      { type: "meeting_sim", scenario: "Mediate a meeting between two employees in conflict." },
      { type: "ranking", scenario: "Screen five CVs and rank them against the job description." },
      { type: "document_review", scenario: "Review a policy-violation report for what does not hold up." },
      { type: "categorize", scenario: "Sort complaints into those needing investigation versus coaching." },
      { type: "single_best", scenario: "Handling a confidential disclosure from an employee." },
      { type: "highlight_errors", scenario: "A draft leave policy: tap the clauses that break labour law or internal policy." },
      { type: "priority_matrix", scenario: "Place employee-relations cases on risk versus urgency." },
      { type: "diagram_label", scenario: "Label the stages of the hiring process from requisition to onboarding." },
      { type: "story_questions", scenario: "A new joiner's first month that ended in resignation." },
      { type: "reverse_question", scenario: "The answer is a performance improvement plan; write the situation that calls for it." },
    ],
  },
  {
    id: "finance",
    name: "Finance",
    keywords: ["finance", "accounting", "accounts", "audit", "treasury", "tax", "controller", "payroll", "procurement"],
    technical: false,
    themes: [
      { type: "swipe_cards", scenario: "Approve or reject: swipe each expense or invoice line." },
      { type: "quick_fire", scenario: "Rapid accounting calls: capex or opex, accrue or not, approve or query." },
      { type: "document_review", scenario: "Review an expense claim and click the line items that should not be paid." },
      { type: "data_interpretation", scenario: "Interpret a budget-variance table." },
      { type: "spot_difference", scenario: "Two versions of an invoice — find the fraudulent change." },
      { type: "form_fill", scenario: "Complete a payment voucher correctly." },
      { type: "live_dashboard", scenario: "A cash-flow alert on a live treasury dashboard." },
      { type: "spreadsheet", scenario: "A budget-variance sheet with the totals and variance cells left blank." },
      { type: "estimate", scenario: "Estimate the quarter's closing cash position from these flows." },
      { type: "highlight_errors", scenario: "A vendor payment request email: tap the details that should stop the payment." },
      { type: "diagram_question", scenario: "A procure-to-pay flow: click the step missing a control." },
      { type: "lightning_round", scenario: "Rapid accounting recall: capex or opex, VAT rates, approval limits." },
    ],
  },
  {
    id: "marketing",
    name: "Marketing",
    keywords: ["marketing", "brand", "digital", "communications", "content", "social", "growth", "pr"],
    technical: false,
    themes: [
      { type: "swipe_cards", scenario: "On-brand or off-brand: swipe each headline or post." },
      { type: "quick_fire", scenario: "Rapid channel picks: which channel or audience for each one-line brief." },
      { type: "scenario_mcq", scenario: "Pick the best ad copy for a given audience." },
      { type: "data_interpretation", scenario: "Campaign metrics by channel: which one to cut." },
      { type: "live_inbox", scenario: "A live social feed during a brand crisis — posts keep arriving and each needs a response." },
      { type: "matching", scenario: "Match each content type to the platform it suits." },
      { type: "single_best", scenario: "Choosing the target audience for a launch." },
      { type: "estimate", scenario: "Estimate the campaign's click-through rate from these numbers." },
      { type: "priority_matrix", scenario: "Place campaign ideas on impact versus cost." },
      { type: "picture_question", scenario: "A billboard and retail-shelf display: click what is off-brand." },
      { type: "highlight_errors", scenario: "A social post draft: tap the sentences that break brand or PTA guidelines." },
      { type: "story_questions", scenario: "A product launch whose social campaign backfired." },
    ],
  },
  {
    id: "operations",
    name: "Operations / Network",
    keywords: ["operations", "network", "noc", "telecom", "field", "infrastructure", "service delivery", "supply chain", "logistics", "rf", "transmission"],
    technical: false,
    themes: [
      { type: "swipe_cards", scenario: "P1 or P3: swipe each network alarm by severity." },
      { type: "quick_fire", scenario: "Rapid incident triage: first action for each one-line network fault." },
      { type: "live_dashboard", scenario: "A live outage dashboard with towers turning red — decide the fix order." },
      { type: "document_review", scenario: "Review an SLA-breach report." },
      { type: "branching_story", scenario: "A key vendor is late and every response changes what happens next." },
      { type: "resource_juggling", scenario: "Allocate field engineers across three sites." },
      { type: "single_best", scenario: "The first step in an incident." },
      { type: "picture_question", scenario: "A tower site visit: click the safety and equipment faults." },
      { type: "diagram_label", scenario: "Label the parts of a mobile network from handset to core." },
      { type: "diagram_question", scenario: "A transmission ring: click the link whose failure isolates the most sites." },
      { type: "estimate", scenario: "Estimate the hours to restore service from this outage timeline." },
      { type: "spreadsheet", scenario: "A site-availability sheet with uptime percentages to complete." },
    ],
  },
  {
    id: "product",
    name: "Product",
    keywords: ["product", "ux", "design", "product owner", "product manager"],
    technical: false,
    themes: [
      { type: "swipe_cards", scenario: "Build now or later: swipe each feature request." },
      { type: "quick_fire", scenario: "Rapid prioritisation: must-have or nice-to-have for each request." },
      { type: "ranking", scenario: "Rank the feature backlog." },
      { type: "data_interpretation", scenario: "Interpret A/B test results." },
      { type: "meeting_sim", scenario: "A stakeholder-conflict meeting over the roadmap." },
      { type: "categorize", scenario: "Sort incoming items into bug, feature or tech debt." },
      { type: "single_best", scenario: "Saying no to a senior stakeholder." },
      { type: "priority_matrix", scenario: "Place backlog items on customer value versus effort." },
      { type: "diagram_question", scenario: "A customer sign-up funnel: click the step losing the most users." },
      { type: "estimate", scenario: "Estimate the uplift from this A/B test result." },
      { type: "story_questions", scenario: "A feature that shipped on time and nobody used." },
      { type: "reverse_question", scenario: "The answer is “cut the scope”; write the product situation it answers." },
    ],
  },
  {
    id: "management",
    name: "Management",
    keywords: ["manager", "management", "leadership", "head of", "director", "lead", "supervisor", "team lead"],
    technical: false,
    themes: [
      { type: "swipe_cards", scenario: "Delegate or do yourself: swipe each task card." },
      { type: "quick_fire", scenario: "Rapid people calls: coach, delegate, escalate or decide." },
      { type: "branching_story", scenario: "A one-to-one with an underperformer where each response shapes the next." },
      { type: "timed_decision", scenario: "Deadline versus quality, decided against the clock." },
      { type: "matching", scenario: "Delegate tasks to team members based on their skills." },
      { type: "situational_judgment", scenario: "Rate possible responses to a team problem." },
      { type: "single_best", scenario: "Giving negative feedback." },
      { type: "priority_matrix", scenario: "Place your week's demands on urgent versus important." },
      { type: "story_questions", scenario: "A team whose best performer quietly disengaged." },
      { type: "diagram_label", scenario: "Label the roles in a team's RACI for a cross-functional project." },
      { type: "reverse_question", scenario: "The answer is “delegate it”; write the situation where that is right." },
      { type: "estimate", scenario: "Estimate how many hires the team needs from this workload data." },
    ],
  },
  {
    id: "engineering",
    name: "Engineering",
    keywords: ["engineer", "engineering", "developer", "software", "devops", "sre", "platform", "backend", "frontend", "it", "technology", "ai", "machine learning", "ml", "security"],
    technical: true,
    themes: [
      { type: "swipe_cards", scenario: "Safe to merge or block: swipe each one-line change description." },
      { type: "quick_fire", scenario: "Rapid debugging calls: likely cause for each one-line symptom." },
      { type: "live_code_run", scenario: "Run failing code, read the error, fix it and rerun." },
      { type: "code_debug", scenario: "Find the buggy line." },
      { type: "code_order", scenario: "Put the lines of a function into a working order." },
      { type: "live_dashboard", scenario: "A live server dashboard with a CPU spike — find the cause." },
      { type: "code_debug", scenario: "Review a pull request and click the line with the security issue." },
      { type: "single_best", scenario: "Which approach scales better." },
      { type: "architecture_review", scenario: "A self-care app's architecture: click the single point of failure, then pick the fix." },
      { type: "diagram_label", scenario: "Label the components of a microservices deployment." },
      { type: "lightning_round", scenario: "Rapid recall: HTTP status codes, Big-O and Git commands." },
      { type: "estimate", scenario: "Estimate the p95 latency after this change from the load-test numbers." },
      { type: "diagram_question", scenario: "A CI/CD pipeline: click the stage where the bad build should have been stopped." },
    ],
  },
  {
    id: "data",
    name: "Data / Analytics",
    keywords: ["data", "analytics", "analyst", "bi", "business intelligence", "insight", "science", "statistic", "reporting"],
    technical: true,
    themes: [
      { type: "swipe_cards", scenario: "Valid insight or misleading: swipe each one-line claim about a chart." },
      { type: "quick_fire", scenario: "Rapid stats calls: which metric or test fits each one-line question." },
      { type: "document_review", scenario: "A messy dataset — click the bad rows." },
      { type: "scenario_mcq", scenario: "Pick the correct SQL query for the question asked." },
      { type: "data_interpretation", scenario: "Interpret a chart, including spotting a misleading one." },
      { type: "code_output", scenario: "What a pandas or SQL snippet returns." },
      { type: "single_best", scenario: "Correlation versus causation." },
      { type: "spreadsheet", scenario: "A KPI sheet with the conversion-rate and growth cells left blank." },
      { type: "estimate", scenario: "Read the trend and estimate next month's churn." },
      { type: "architecture_review", scenario: "A data pipeline from CDRs to the dashboard: click where data quality breaks, then pick the fix." },
      { type: "diagram_label", scenario: "Label the stages of a data pipeline from source to dashboard." },
      { type: "lightning_round", scenario: "Rapid recall: SQL functions, statistics terms and metric definitions." },
    ],
  },
  {
    id: "legal",
    name: "Legal & Compliance",
    keywords: ["legal", "compliance", "litigation", "governance", "contracts", "data protection", "privacy", "investigation", "enforcement"],
    technical: false,
    themes: [
      { type: "document_review", scenario: "Review a contract or policy and click the clauses that create risk." },
      { type: "spot_difference", scenario: "A counterparty returned the agreement with edits — find the ones that shift risk." },
      { type: "swipe_cards", scenario: "Compliant or breach: swipe each short business practice." },
      { type: "branching_story", scenario: "A regulator or court deadline unfolds and each response changes what happens next." },
      { type: "categorize", scenario: "Sort issues into escalate to legal, handle in business, or no issue." },
      { type: "quick_fire", scenario: "Rapid compliance calls: gift, conflict or data-sharing scenarios decided in seconds." },
      { type: "highlight_errors", scenario: "A contract clause set: tap the clauses that expose the company." },
      { type: "story_questions", scenario: "A vendor dispute that began with an unsigned amendment." },
      { type: "reverse_question", scenario: "The answer is “this needs PTA approval”; write the situation." },
      { type: "priority_matrix", scenario: "Place legal matters on exposure versus deadline." },
    ],
  },
  {
    id: "audit",
    name: "Audit & Assurance",
    keywords: ["audit", "assurance", "revenue assurance", "fraud management", "controls testing"],
    technical: false,
    themes: [
      { type: "document_review", scenario: "Audit evidence or a reconciliation — click the exceptions." },
      { type: "data_interpretation", scenario: "A leakage or exception table: which conclusion is supported." },
      { type: "hotspot", scenario: "A system screen during a controls walkthrough — click the control weakness." },
      { type: "swipe_cards", scenario: "Finding or not: swipe each audit observation." },
      { type: "live_dashboard", scenario: "Live revenue-assurance dashboard showing a billing leakage developing." },
      { type: "spreadsheet", scenario: "A sample-testing sheet with error rates and totals to complete." },
      { type: "highlight_errors", scenario: "An audit finding write-up: tap the statements the evidence doesn't support." },
      { type: "diagram_question", scenario: "A cash-handling process: click the step with no segregation of duties." },
      { type: "estimate", scenario: "Estimate the population error from this sample." },
    ],
  },
  {
    id: "security",
    name: "Cyber Security",
    keywords: ["cyber", "security operations", "soc", "infosec", "information security"],
    technical: true,
    themes: [
      { type: "swipe_cards", scenario: "Phishing or legitimate: swipe each email preview." },
      { type: "live_dashboard", scenario: "A live SOC dashboard: failed logins and data egress climbing." },
      { type: "live_inbox", scenario: "Security alerts and user reports arriving during an incident." },
      { type: "hotspot", scenario: "An email or login screen — click every sign of an attack." },
      { type: "code_debug", scenario: "Find the line that opens a security hole." },
      { type: "quick_fire", scenario: "Rapid threat calls: contain, investigate or ignore." },
      { type: "picture_question", scenario: "An office floor after hours: click the security breaches." },
      { type: "architecture_review", scenario: "A network architecture: click the exposure an attacker would use, then pick the fix." },
      { type: "highlight_errors", scenario: "A suspicious email: tap the sentences that give the phishing away." },
      { type: "lightning_round", scenario: "Rapid recall: ports, attack names and incident steps." },
    ],
  },
  {
    id: "corporate",
    name: "Corporate & Regulatory Affairs",
    keywords: ["corporate affairs", "regulatory", "public policy", "communications", "sustainability", "public affairs"],
    technical: false,
    themes: [
      { type: "live_inbox", scenario: "Media and regulator queries arriving during a network outage." },
      { type: "meeting_sim", scenario: "A meeting with a regulator or government stakeholder." },
      { type: "document_review", scenario: "A press release or regulatory filing — click the statements that cause trouble." },
      { type: "swipe_cards", scenario: "Say it or don't: swipe each line a spokesperson might use." },
      { type: "ranking", scenario: "Rank stakeholders to brief first." },
      { type: "story_questions", scenario: "A town hall announcement that leaked early." },
      { type: "priority_matrix", scenario: "Place stakeholder requests on influence versus interest." },
      { type: "highlight_errors", scenario: "A press statement draft: tap the sentences that should not go out." },
    ],
  },
  {
    id: "fintech",
    name: "JazzCash & Digital Financial Services",
    keywords: ["jazzcash", "dfs", "digital financial", "wallet", "payments", "fintech", "mobile money"],
    technical: false,
    themes: [
      { type: "swipe_cards", scenario: "Suspicious or normal: swipe each wallet transaction." },
      { type: "live_dashboard", scenario: "Live transaction-success dashboard as a bank switch starts failing." },
      { type: "hotspot", scenario: "A wallet transaction screen — click what points to fraud or a wrong transfer." },
      { type: "data_interpretation", scenario: "A wallet onboarding funnel — where users drop and why." },
      { type: "live_chat", scenario: "A customer whose payment failed but money was deducted." },
      { type: "quick_fire", scenario: "Rapid KYC and limits calls for wallet requests." },
      { type: "picture_question", scenario: "A JazzCash agent shop: click the compliance and fraud risks." },
      { type: "diagram_question", scenario: "A wallet-to-bank transfer flow: click where the failed payment got stuck." },
      { type: "estimate", scenario: "Estimate next week's transaction volume from this trend." },
      { type: "architecture_review", scenario: "A payments platform: click the component that can't scale for Eid traffic, then pick the fix." },
    ],
  },
  {
    id: "strategy",
    name: "Strategy & Transformation",
    keywords: ["strategy", "pmo", "programme", "mergers", "acquisitions", "transformation", "strategic projects", "new business", "alliance"],
    technical: false,
    themes: [
      { type: "resource_juggling", scenario: "Split a limited investment budget across competing initiatives." },
      { type: "ranking", scenario: "Rank initiatives in the portfolio by value and urgency." },
      { type: "data_interpretation", scenario: "Market or business-case numbers — which conclusion holds." },
      { type: "branching_story", scenario: "A partnership or deal negotiation where each move changes the terms." },
      { type: "swipe_cards", scenario: "Green, amber or red: swipe each project status update." },
      { type: "priority_matrix", scenario: "Place strategic initiatives on impact versus feasibility." },
      { type: "estimate", scenario: "Estimate the market share gained from this scenario." },
      { type: "story_questions", scenario: "A market entry that looked good on paper." },
      { type: "spreadsheet", scenario: "A simple business case with NPV inputs and totals to complete." },
    ],
  },
  {
    id: "hse",
    name: "Workplace, HSE & Admin",
    keywords: ["hse", "health", "safety", "environment", "workplace", "real estate", "facilities", "administration", "admin"],
    technical: false,
    themes: [
      { type: "hotspot", scenario: "A site or office inspection checklist — click the hazards." },
      { type: "timed_decision", scenario: "An emergency on site that worsens until you act." },
      { type: "swipe_cards", scenario: "Safe or unsafe: swipe each short site scenario." },
      { type: "categorize", scenario: "Sort incidents into near miss, minor and reportable." },
      { type: "quick_fire", scenario: "Rapid safety calls: stop work, report or proceed." },
      { type: "picture_question", scenario: "A warehouse or tower site: click every safety hazard." },
      { type: "diagram_label", scenario: "Label the steps of the incident-reporting process." },
      { type: "story_questions", scenario: "A near-miss on a rooftop site that nobody reported." },
      { type: "lightning_round", scenario: "Rapid recall: PPE, emergency numbers and permit types." },
    ],
  },
  {
    id: "general",
    name: "General",
    keywords: [],
    technical: false,
    themes: [],
  },
];

export const departmentById = (id: string | undefined): DepartmentProfile =>
  DEPARTMENTS.find((d) => d.id === id) ?? DEPARTMENTS[DEPARTMENTS.length - 1];

/**
 * Which department bank a role draws from. An administrator's explicit choice
 * wins; otherwise the role's family, name and description are matched against
 * each department's vocabulary, and the person's own department is the last
 * resort. Longest keyword wins so "data engineer" is not filed as plain
 * engineering when "data" is the better fit — ties go to the earlier entry.
 */
export function resolveDepartment(input: {
  explicit?: string;
  roleText?: string;
  personDepartment?: string;
}): DepartmentProfile {
  if (input.explicit && DEPARTMENTS.some((d) => d.id === input.explicit)) {
    return departmentById(input.explicit);
  }
  for (const text of [input.roleText, input.personDepartment]) {
    const haystack = ` ${(text ?? "").toLowerCase()} `;
    if (!haystack.trim()) continue;
    let best: { profile: DepartmentProfile; score: number } | null = null;
    for (const profile of DEPARTMENTS) {
      for (const keyword of profile.keywords) {
        const pattern = new RegExp(`[^a-z]${keyword.replace(/[.*+?^${}()|[\]\\&]/g, "\\$&")}[^a-z]`);
        if (pattern.test(haystack) && (!best || keyword.length > best.score)) {
          best = { profile, score: keyword.length };
        }
      }
    }
    if (best) return best.profile;
  }
  return departmentById("general");
}

/** Formats this department may sit. Code formats only where the work involves code. */
export function typesForDepartment(department: DepartmentProfile): QuestionType[] {
  return ALL_TYPES.filter((t) => department.technical || !QUESTION_TYPES[t].technical);
}
