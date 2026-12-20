// Canonical taxonomy — mirrors the existing JazzWorld exit-form/backend prototypes exactly,
// so AI tagging, the DB, and admin analytics all stay compatible with the original spec.

const PRIMARY_REASONS = [
  { key: "career", label: "Career", subs: [
    "Career interest lies in a different field or industry",
    "Job or role mismatch",
    "Keen to pursue entrepreneurship",
    "Lack of onsite or travel opportunities",
    "Limited career growth opportunities in the organisation"
  ]},
  { key: "compensation", label: "Compensation", subs: [
    "Received an unsolicited better offer",
    "Compensation not at par with market trend",
    "Not happy with my last compensation increment"
  ]},
  { key: "education", label: "Higher Education", subs: [
    "Pursuing post-graduation",
    "Pursuing education to move to a different field or stream of work",
    "Pursuing additional qualifications or certifications"
  ]},
  { key: "personal", label: "Personal Reasons", subs: [
    "Focus on personal or family obligations",
    "Emigrating to another country / relocating back home",
    "Maternity and child care",
    "Personal health – medical reasons",
    "Career break",
    "Other personal reason"
  ]},
  { key: "workissues", label: "Work-Related Issues", subs: [
    "Dissatisfied with my performance rating",
    "Relationship issues with my line manager",
    "Micromanagement",
    "Lack of access to tools or resources to do my job effectively",
    "Lack of recognition",
    "Unfavourable team environment",
    "Conflict with colleagues or supervisor",
    "Unhappy with onboarding experience or workplace"
  ]},
  { key: "wlb", label: "Work-Life Balance", subs: [
    "Continuous work pressure or stretched working hours",
    "Lack of flexibility at workplace",
    "Required to work on weekends",
    "Daily long office commute"
  ]}
];

const DEEPDIVE = [
  { key: "job", title: "Job Itself & Work Responsibilities", factors: [
    "Innovation","Relevance to job description","Required tools and software","Workload management",
    "Strategic outlook","Inter-team / department interactions","Training opportunities","Other"
  ]},
  { key: "manager", title: "Line Manager & Work Relations", factors: [
    "Coaching and guidance","Effectiveness of communication","Empowerment to take decisions","Fairness and equality",
    "Recognition","Development opportunities offered","Inclusiveness","Leadership","JazzWorld Values in practice","Other"
  ]},
  { key: "team", title: "Team & Culture", factors: [
    "Collaboration","Trust and openness","Culture and shared purpose","Feedback sharing",
    "Mutual respect","Conflict resolution","Sense of belonging","Other"
  ]},
  { key: "growth", title: "Development & Total Rewards", factors: [
    "Learning & development opportunities","Internal growth / promotion pace","Performance management process",
    "Salary competitiveness vs. market","Other benefits and perks"
  ]},
  { key: "env", title: "Work Environment & Ways of Work", factors: [
    "Office layout / facilities","Health & safety measures","Policies and procedures","Working network / communities","Other"
  ]}
];

const POSITIVE_DIRECTIONS = ["Improved over time","Consistently strong throughout","Exceeded my expectations","Other reason"];
const NEGATIVE_DIRECTIONS = ["Got worse over time","Was consistently missing or limited","Doesn't fit my expectations","Other reason"];

// Decision-timeline options (form step 2)
const TIMELINE_WINDOWS = [
  "Less than a month",
  "1–3 months",
  "3–6 months",
  "6+ months",
  "This wasn't really a decision — circumstances forced it"
];
const EXPLORED_INTERNAL = ["Yes", "No", "Didn't know how to"];
const COULD_CHANGE = ["Yes", "No", "Maybe"];
const RAISED_WITH_HR = ["Yes", "No", "Partially"];

const NPS_REASON_OPTIONS = ["Benefits and perks","Culture","Growth and development opportunities","Leadership","Office layout / facilities","Performance management practices","Ways of work (policies & procedures)","Compensation vs. market","Other"];

const ENG_TREND = ["Increased","Stayed the same","Declined"];
const REFER = ["Yes, without hesitation","Yes, with reservations","No"];
const BOOMERANG = ["Very open","Somewhat open","Not open"];
const CANDOR = ["Fully honest","Mostly honest","Held some things back"];

const DEST_MOVE = ["Another job","Further study","Own business / not employed"];
const INDUSTRIES = ["Technology / IT","Telecom","Digital Financial Services","FMCG","Consulting","Banking / Financial Services","Pharmaceuticals","Consumer Goods","Startup","Entrepreneurship / Own Business","Other"];
const COMP_RANGE = ["Lower than current","Similar to current","10–25% higher","25–50% higher","50%+ higher","Prefer not to say"];

const WOULD_RETURN = ["Yes","No","Maybe, depends"];

const DEEPDIVE_KEYS = DEEPDIVE.map(d => d.key);

module.exports = {
  PRIMARY_REASONS, DEEPDIVE, DEEPDIVE_KEYS,
  POSITIVE_DIRECTIONS, NEGATIVE_DIRECTIONS,
  TIMELINE_WINDOWS, EXPLORED_INTERNAL, COULD_CHANGE, RAISED_WITH_HR,
  NPS_REASON_OPTIONS, ENG_TREND, REFER, BOOMERANG, CANDOR,
  DEST_MOVE, INDUSTRIES, COMP_RANGE, WOULD_RETURN
};
