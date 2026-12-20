/* ------------------------------------------------------------------ *
 * Ascend LXP — domain model
 * ------------------------------------------------------------------ */

/**
 * Seven levels, matching the Nucleus skills taxonomy and SFIA 1–7 one to one
 * (no folding). MAX_LEVEL / LEVELS are the only places the count is written.
 */
export type ProficiencyLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const MAX_LEVEL = 7 as const;
export const LEVELS: ProficiencyLevel[] = [1, 2, 3, 4, 5, 6, 7];
/** A number as a valid level: rounded and held to 1..MAX_LEVEL. */
export const clampLevel = (n: number): ProficiencyLevel =>
  Math.max(1, Math.min(MAX_LEVEL, Math.round(Number.isFinite(n) ? n : 1))) as ProficiencyLevel;

export const PROFICIENCY_LABELS: Record<ProficiencyLevel, string> = {
  1: "Foundational",
  2: "Developing",
  3: "Proficient",
  4: "Advanced",
  5: "Expert",
  6: "Leading",
  7: "Strategic",
};

/** Short form used inside compact meters and chips. */
export const PROFICIENCY_SHORT: Record<ProficiencyLevel, string> = {
  1: "Found.",
  2: "Devel.",
  3: "Prof.",
  4: "Adv.",
  5: "Expert",
  6: "Lead.",
  7: "Strat.",
};

/**
 * The framework's own nomenclature (SFIA verbs), one Ascend level per SFIA
 * level — the Nucleus skills taxonomy describes all seven.
 */
export const PROFICIENCY_FRAMEWORK: Record<ProficiencyLevel, string> = {
  1: "L1 (Follow)",
  2: "L2 (Assist)",
  3: "L3 (Apply)",
  4: "L4 (Enable)",
  5: "L5 (Ensure, advise)",
  6: "L6 (Initiate, influence)",
  7: "L7 (Set strategy, inspire)",
};

export type GapSize = "none" | "slight" | "moderate" | "significant";

export function gapSize(from: ProficiencyLevel, to: ProficiencyLevel): GapSize {
  const climb = Math.max(0, to - from);
  return climb === 0 ? "none" : climb === 1 ? "slight" : climb === 2 ? "moderate" : "significant";
}

/** A functional competency in the organisation's framework. Fully data-driven —
 *  replace `data/competencies.json` when the official framework lands. */
export interface Competency {
  id: string;
  name: string;
  /** Functional family, e.g. "Leadership", "Analytics", "Commercial" */
  domain: string;
  summary: string;
  /** Observable behaviours per level, 1..5 */
  levelDescriptors: Record<string, string>;
  /** Constituent sub-skills the assessment and plan target */
  subSkills: string[];
  /** Roles for which this competency is core */
  criticalFor: string[];
  /** Baseline effort, in hours, to advance one full level */
  hoursPerLevel: number;
}

/** Pre-tier question shape. Kept so attempts recorded before the tiered
 *  catalogue still render; new items carry `type` instead. */
export type QuestionKind = "single" | "multiple" | "scenario";

export interface QuestionOption {
  id: string;
  text: string;
}

/** A panel of on-screen material: the email, ticket or brief a task is about. */
export interface MaterialBlock {
  kind: "email" | "ticket" | "note" | "document" | "brief" | "social";
  title?: string;
  from?: string;
  to?: string;
  /** Small print under the heading — a timestamp, priority or SLA. */
  meta?: string;
  body: string;
}

export interface InboxMessage {
  id: string;
  from: string;
  subject: string;
  body: string;
  /** e.g. "VIP · SLA 2h" or "Internal". */
  meta?: string;
}

export interface ChatTurn {
  from: "them" | "you";
  name: string;
  text: string;
}

export interface ScreenField {
  id: string;
  label: string;
  value: string;
}

export interface FormField {
  id: string;
  label: string;
  /** Prefilled value. Fields without one are for the candidate to complete. */
  value?: string;
  /** Offered choices for a field to complete; free text when absent. */
  choices?: string[];
}

export interface DataTable {
  caption?: string;
  columns: string[];
  rows: string[][];
}

export interface ChartSpec {
  kind: "bar" | "line";
  title: string;
  unit?: string;
  labels: string[];
  series: { name: string; values: number[] }[];
  /** Where the value axis starts. Non-zero on purpose in "misleading chart" items. */
  axisFrom?: number;
}

export interface DashboardMetric {
  id: string;
  label: string;
  unit?: string;
  /** One reading per tick of the simulation clock. */
  values: number[];
  /** Readings at or beyond these are drawn as alarming. */
  warnAbove?: number;
  warnBelow?: number;
}

export interface AllocationTarget {
  id: string;
  label: string;
  description: string;
  /** Units this target asks for. Total requests always exceed what is available. */
  need: number;
}

/** A diagram drawn by the app from structure, so the AI never has to place anything. */
export interface DiagramSpec {
  /** flow: steps left to right · layers: tiers top to bottom (architecture) · cycle: a loop · hub: one centre, many spokes */
  kind: "flow" | "layers" | "cycle" | "hub";
  title: string;
  /** layers: the tiers, top first. */
  groups?: { id: string; label: string }[];
  nodes: {
    id: string;
    label: string;
    /** layers: which tier the node sits in. */
    group?: string;
    /** One of SCENE_ICONS. */
    icon?: string;
    /** diagram_label: the label is the candidate's to place — blank in what they are sent. */
    hidden?: boolean;
  }[];
  edges: { from: string; to: string; label?: string }[];
}

/** A picture of a workplace, composed from icons at positions — the "domain picture" formats. */
export interface SceneSpec {
  title: string;
  /** The setting, which decides the backdrop. One of SCENE_BACKDROPS. */
  backdrop: string;
  elements: {
    id: string;
    /** One of SCENE_ICONS. */
    icon: string;
    label: string;
    /** A short tag under the label — a reading, a status, a sign. */
    note?: string;
    /** Position as a percentage of the picture, 0-100. */
    x: number;
    y: number;
  }[];
}

export interface QuestionAssets {
  material?: MaterialBlock[];
  diagram?: DiagramSpec;
  scene?: SceneSpec;
  /** estimate — the slider. */
  estimate?: { min: number; max: number; step: number; unit: string; label: string };
  /** priority_matrix — the two axes; quadrants are hh, hl, lh, ll (x then y, high or low). */
  matrix?: { x: { label: string; low: string; high: string }; y: { label: string; low: string; high: string } };
  /** highlight_errors — a piece of prose, one sentence per entry. */
  passage?: { title: string; kind: "email" | "policy" | "report" | "message"; from?: string; sentences: QuestionOption[] };
  /** spreadsheet — column titles are row 1, data from row 2; blank cells listed in `inputs` are the candidate's. */
  sheet?: { title: string; columns: string[]; rows: string[][]; inputs: string[] };
  /** story_questions — the story, paragraph by paragraph, and what is asked about it. */
  story?: { title: string; paragraphs: QuestionOption[] };
  subQuestions?: { id: string; kind: "moment" | "fact" | "written"; prompt: string }[];
  /** odd_one_out, ranking — asks for a written reason alongside the answer. */
  justify?: string;
  /** true_false_reason — the statement under judgement. */
  statement?: string;
  /** true_false_reason — the reasons on offer. */
  reasons?: QuestionOption[];
  /** SJT actions to rate; triage, live-inbox and dashboard action buttons. */
  actions?: QuestionOption[];
  /** ranking, categorize, matching (left side), code_order (one line each). */
  items?: QuestionOption[];
  /** matching (right side), categorize (buckets). */
  targets?: QuestionOption[];
  messages?: InboxMessage[];
  chat?: ChatTurn[];
  /** document_review, spot_difference (the original). */
  document?: { title: string; lines: QuestionOption[] };
  /** spot_difference — the version to inspect. */
  revised?: { title: string; lines: QuestionOption[] };
  /** hotspot — a mocked account screen, form or dashboard. */
  screen?: { title: string; sections: { title: string; fields: ScreenField[] }[] };
  form?: { title: string; fields: FormField[] };
  table?: DataTable;
  chart?: ChartSpec;
  code?: { language: string; lines: string[]; /** code_fill: index of the missing line */ blankLine?: number };
  metrics?: DashboardMetric[];
  /** Seconds per metric reading. */
  tickSeconds?: number;
  participants?: { id: string; name: string; role: string }[];
  allocation?: { resource: string; unit: string; total: number; targets: AllocationTarget[] };
  /** live_code_run — log of the first, failing run. */
  initialRun?: string[];
  /** live_code_run — log produced by running with each fix applied. */
  runOutputs?: Record<string, string[]>;
  /** Length of a timed simulation. */
  durationSeconds?: number;
  /** quick_fire — short rounds, each a one-line prompt with two to four calls. */
  rounds?: { id: string; prompt: string; options: QuestionOption[] }[];
  /** quick_fire — seconds allowed per round. */
  secondsPerRound?: number;
}

/** Something that happens at a moment on a simulation's clock. */
export interface TimelineEvent {
  /** Seconds from the start. */
  at: number;
  kind: "message" | "say" | "escalate" | "moment";
  /** message: the InboxMessage id; moment: the BranchNode id to decide at. */
  ref?: string;
  /** say: participant id. */
  speaker?: string;
  text?: string;
}

export interface BranchChoice {
  id: string;
  text: string;
  /** Next node; absent where a choice ends the branch or the moment. */
  next?: string;
  /** 0..1 — how good this choice is. Never sent to the candidate. */
  score?: number;
}

export interface BranchNode {
  id: string;
  speaker?: string;
  text: string;
  choices: BranchChoice[];
  /** An outcome screen rather than a decision. */
  ending?: boolean;
  /** 0..1 — the outcome's worth. Never sent to the candidate. */
  outcomeScore?: number;
}

export interface ScoringRubric {
  criteria: { id: string; description: string; points: number }[];
  modelAnswer: string;
  /** Terms a good answer would use — the fallback when the AI marker is unavailable. */
  keywords?: string[];
}

/** The answer key for formats where "the correct option ids" does not describe it. */
export interface AnswerKey {
  order?: string[];
  pairs?: Record<string, string>;
  lines?: string[];
  ratings?: Record<string, number>;
  truth?: boolean;
  reason?: string;
  accepted?: string[];
  fields?: Record<string, string[]>;
  /** live_dashboard — the right action and the window, in seconds, to take it in. */
  action?: string;
  window?: [number, number];
  /** timed_decision — how good each option is, 0..1. */
  optionScores?: Record<string, number>;
  /** resource_juggling — relative importance of each target. */
  weights?: Record<string, number>;
  /** live_inbox — seconds from arrival within which an urgent message must be handled. */
  deadlines?: Record<string, number>;
  /** estimate — the right value, full marks within `tolerance`, nothing from `zeroAt` away. */
  target?: number;
  tolerance?: number;
  zeroAt?: number;
  /** spreadsheet — cell reference → accepted values. */
  cells?: Record<string, string[]>;
  /** lightning_round, story_questions (fact) — question id → accepted answers. */
  answers?: Record<string, string[]>;
}

export interface AssessmentItem {
  id: string;
  competencyId: string;
  /** 1 (easiest) .. 5 (hardest) — drives the adaptive ladder */
  difficulty: ProficiencyLevel;
  /** Absent on items written before the tiered catalogue — see LEGACY_KIND_TYPE. */
  tier?: import("./question-types").QuestionTier;
  type?: import("./question-types").QuestionType;
  /** Legacy shape marker. */
  kind?: QuestionKind;
  /** Department bank the item was written for. */
  department?: string;
  /** Sub-skill this item probes */
  subSkill: string;
  /** The instruction the candidate reads. */
  stem: string;
  /** Choice-based formats only; empty otherwise. */
  options: QuestionOption[];
  /** Ids of correct options for choice-based formats; empty otherwise. */
  correct: string[];
  rationale: string;
  assets?: QuestionAssets;
  timeline?: TimelineEvent[];
  branches?: BranchNode[];
  scoringRubric?: ScoringRubric;
  key?: AnswerKey;
  /** Where the item came from: written for this run, the approved bank, or a seed example. */
  source?: "generated" | "bank" | "seed";
}

/** What the candidate submits. Each format fills the fields it uses. */
export interface QuestionAnswer {
  selected?: string[];
  order?: string[];
  pairs?: Record<string, string>;
  ratings?: Record<string, number>;
  truth?: boolean;
  reason?: string;
  text?: string;
  fields?: Record<string, string>;
  /** branching formats — the choice ids taken, in order. */
  path?: string[];
  /** meeting / phone — decision node id → choice id. */
  choices?: Record<string, string>;
  action?: string;
  /** Seconds into the simulation when `action` was taken. */
  actedAt?: number;
  /** live_inbox — message id → seconds after its arrival that it was handled. */
  handledAfter?: Record<string, number>;
  /** live_code_run — fix ids in the order they were tried. */
  attempts?: string[];
  allocation?: Record<string, number>;
  /** code_debug, architecture_review — the fix chosen after clicking. */
  fix?: string;
  /** estimate — the value set on the slider. */
  value?: number;
  /** spreadsheet — cell reference → what was typed (a value or a formula). */
  cells?: Record<string, string>;
  /** lightning_round, story_questions — question id → typed answer. */
  texts?: Record<string, string>;
}

export type ResourceModality =
  | "Course"
  | "Interactive"
  | "Article"
  | "Video"
  | "Book"
  | "Podcast"
  | "Practice"
  | "Lab"
  | "SCORM"
  | "Coaching"
  | "Assessment"
  | "On-the-job";

export const MODALITY_LABELS: Record<ResourceModality, string> = {
  Course: "Course",
  Interactive: "Interactive course",
  Article: "Reading",
  Video: "Video",
  Book: "Book",
  Podcast: "Podcast",
  Practice: "Practice",
  Lab: "Lab",
  SCORM: "SCORM course",
  Coaching: "Coaching",
  Assessment: "Assessment",
  "On-the-job": "On-the-job",
};

export interface Resource {
  id: string;
  title: string;
  provider: string;
  modality: ResourceModality;
  url: string;
  minutes: number;
  /** Competency ids this resource develops */
  competencyIds: string[];
  /** Level band this resource is appropriate for */
  levelBand: [ProficiencyLevel, ProficiencyLevel];
  summary: string;
  /** Editorial quality signal, 1..5 — the agent prefers best-in-class material */
  quality: 1 | 2 | 3 | 4 | 5;
  access: "Free" | "Subscription" | "Paid";
  cost?: number;
  internal?: boolean;
  /** Full exercise instructions for internal practice and on-the-job items,
   *  rendered by the learning player. Present only where we host the content. */
  brief?: string;
  /** Set when this resource is a SCORM package hosted in the platform */
  scormPackageId?: string;
  /** True when the agent found this on the web and an administrator approved it */
  discovered?: boolean;
  /** The agent's stated reason for proposing it, kept for provenance */
  discoveryRationale?: string;
  /** A governance (mandatory / compliance) course everyone completes; counted on Today. */
  governance?: boolean;
}

/* --------------------------- Assessment --------------------------- */

export interface AssessmentResponse {
  itemId: string;
  competencyId: string;
  difficulty: ProficiencyLevel;
  /** Choice ids, where the format has them. */
  selected: string[];
  /** Score of at least PASS_SCORE. Kept for views that count right answers. */
  correct: boolean;
  /** 0..1, with partial credit. Absent on legacy responses, where it is `correct` as 0 or 1. */
  score?: number;
  answer?: QuestionAnswer;
  type?: import("./question-types").QuestionType;
  tier?: import("./question-types").QuestionTier;
  /** Marker's note on a written answer. */
  feedback?: string;
  /** The time limit ran out before the answer arrived. */
  timedOut?: boolean;
  seconds: number;
}

export interface CompetencyResult {
  competencyId: string;
  /** Measured level from the adaptive ladder */
  measuredLevel: ProficiencyLevel;
  /** Candidate's own claim, captured at intake */
  selfRatedLevel: ProficiencyLevel;
  /** Blended level actually used for planning */
  effectiveLevel: ProficiencyLevel;
  itemsAttempted: number;
  itemsCorrect: number;
  /** 0..1 — low when few items or inconsistent answers */
  confidence: number;
  /** True when self-rating overshoots measurement by 2+ levels */
  overconfident: boolean;
  strengths: string[];
  gaps: string[];
  /** Plain-language diagnosis shown on the results screen */
  narrative: string;
}

/** One thing the browser saw that suggests the candidate left the paper. */
export interface IntegrityEvent {
  kind: import("./integrity").IntegrityKind;
  at: string;
}

/** What proctoring recorded during a paper. */
export interface IntegrityRecord {
  events: IntegrityEvent[];
  /** Serious events: leaving the tab, the window or fullscreen. */
  violations: number;
  /** Ended early because violations reached the limit. */
  terminated?: boolean;
}

export interface AssessmentRun {
  id: string;
  createdAt: string;
  /** Proctoring record. Absent on attempts taken before proctoring existed. */
  integrity?: IntegrityRecord;
  competencyIds: string[];
  responses: AssessmentResponse[];
  results: CompetencyResult[];
  minutes: number;
  /**
   * The paper this candidate actually sat. Items are written per run, so
   * they are not in any shared bank and the only record of what was asked is
   * here. Without it a result cannot be explained back to the person it is
   * about, which an HR system has to be able to do.
   */
  items?: AssessmentItem[];
  /** Per-sub-skill judgement from the agent. This is what a plan targets. */
  evaluation?: CompetencyEvaluation[];
  /** Competencies whose items came from the static bank rather than the agent. */
  fellBackTo?: string[];
  /** Set when the agent's reading of the answers could not be produced. */
  evaluationFailed?: boolean;
  /** A measuring sitting or a plan checkpoint. Absent on attempts before v2.0 (measuring). */
  kind?: "measure" | "checkpoint";
  checkpoint?: { planId: string; phase: PlanPhase; levels: Record<string, ProficiencyLevel> };
  /** What each skill wrote to the skills database when the sitting closed (R-33). */
  evidence?: { skillId: string; level: ProficiencyLevel | null; written: boolean; note: string }[];
  /** Where the candidate rated themselves on each skill before the sitting. */
  selfRatings?: Record<string, ProficiencyLevel>;
}

/** One sub-skill's standing, judged from the answers rather than the score. */
export interface SubSkillVerdict {
  subSkill: string;
  standing: "solid" | "partial" | "weak" | "unproven";
  evidence: string;
  whatToWorkOn: string;
}

export interface CompetencyEvaluation {
  competencyId: string;
  subSkills: SubSkillVerdict[];
  narrative: string;
  priority: "critical" | "high" | "medium" | "low";
}

/* ------------------------------ Intake ---------------------------- */

export interface PlanIntake {
  competencyIds: string[];
  targetLevels: Record<string, ProficiencyLevel>;
  /** Deadline in weeks */
  weeks: number;
  /** What the learner said they can give per day */
  minutesPerDay: number;
  /** Study days per week */
  daysPerWeek: number;
  /** Derived capacity the planner works to */
  hoursPerWeek: number;
  /** Calculated target date, ISO */
  deadline: string;
  preferredModalities: ResourceModality[];
  /** The learner's objective, in their own words */
  motivation: string;
  role: string;
  constraints: string;
}

/* ------------------------------- Plan ----------------------------- */

export type PlanPhase = "foundation" | "application" | "demonstration";

export const PHASE_TITLES: Record<PlanPhase, string> = {
  foundation: "Build the Foundation",
  application: "Apply the Skill",
  demonstration: "Demonstrate the Skill",
};

export const PHASE_INTENT: Record<PlanPhase, string> = {
  foundation: "Close the knowledge gaps the assessment found, before applying anything.",
  application: "Put the skill to work on real situations and get feedback on it.",
  demonstration: "Show the behaviour at target level, in front of someone who can judge it.",
};

export interface PlanActivity {
  id: string;
  resourceId?: string;
  title: string;
  provider: string;
  modality: ResourceModality;
  minutes: number;
  competencyId: string;
  url?: string;
  scormPackageId?: string;
  /** One line on why the agent chose this — shown to the learner */
  rationale: string;
  status: "not-started" | "in-progress" | "complete";
  /** Set when the adaptation engine added this activity after the plan was made */
  addedByAdaptation?: boolean;
  /** Set the first time it is completed, so un-ticking and re-ticking earns nothing more. */
  credited?: boolean;
}

export interface PlanWeek {
  week: number;
  phase: PlanPhase;
  theme: string;
  focusCompetencyIds: string[];
  activities: PlanActivity[];
  milestone: string;
  checkpoint: string;
  plannedMinutes: number;
  /** True when the adaptation engine removed content from this week */
  trimmedByAdaptation?: boolean;
}

export type Feasibility = "comfortable" | "tight" | "not-feasible";

export interface PlanFeasibility {
  verdict: Feasibility;
  requiredHours: number;
  availableHours: number;
  recommendedWeeks: number;
  message: string;
  options: { label: string; detail: string }[];
}

export type AdaptationKind = "ahead" | "behind" | "reinforce" | "recalibrated";

export interface PlanAdaptation {
  id: string;
  at: string;
  kind: AdaptationKind;
  /** Learner-facing summary of what the coach changed and why */
  message: string;
  /** The concrete changes made, one line each */
  changes: string[];
}

export interface LearningPlan {
  id: string;
  createdAt: string;
  title: string;
  /** Two-sentence framing written for the learner */
  narrative: string;
  /** "Why this plan?" — the user-facing reasoning behind the shape of it */
  rationale: string;
  intake: PlanIntake;
  assessmentRunId: string;
  gapAnalysis: {
    competencyId: string;
    from: ProficiencyLevel;
    to: ProficiencyLevel;
    estimatedHours: number;
    priority: "critical" | "high" | "medium";
    note: string;
  }[];
  feasibility: PlanFeasibility;
  weeks: PlanWeek[];
  totalMinutes: number;
  authoredBy: "claude" | "heuristic";
  model?: string;
  adaptations: PlanAdaptation[];
  status: "active" | "complete" | "archived";
}

/* ------------------------------ SCORM ----------------------------- */

export interface ScormPackage {
  id: string;
  title: string;
  version: "1.2" | "2004";
  launchHref: string;
  identifier: string;
  fileCount: number;
  sizeBytes: number;
  uploadedAt: string;
  competencyIds: string[];
  organizationTitle?: string;
  masteryScore?: number;
  scos: { identifier: string; title: string; href: string }[];
}

export interface ScormTrack {
  packageId: string;
  lessonStatus: string;
  scoreRaw?: number;
  scoreMax?: number;
  totalTime?: string;
  location?: string;
  suspendData?: string;
  cmi: Record<string, string>;
  updatedAt: string;
  /** Number of times the package has been launched and initialised */
  attempts: number;
  /**
   * Minutes of the current session already credited to the activity log.
   * session_time is cumulative and a SCO commits constantly, so this is the
   * watermark that stops one session being counted on every write.
   */
  creditedMinutes?: number;
  /** When the package was first completed — points and the completion record are given once. */
  completedAt?: string;
}

/**
 * One package's tracking across the whole organisation, for the admin console.
 *
 * Deliberately a rollup rather than a ScormTrack: a single track belongs to a
 * single learner, and showing one of those on a page about the course reads as
 * the course's status when it is nothing of the kind.
 */
export interface ScormRollup {
  /** Learners in scope — the denominator. Administrators are not counted. */
  learners: number;
  attempted: number;
  completed: number;
  /** Launches summed across everyone, so a heavily re-sat course is visible. */
  attempts: number;
  /** Mean of score as a percentage of max, over learners who scored. */
  averageScore?: number;
  /**
   * Plan activities pointing at this package. Deleting it leaves each of them
   * with nothing to open, which is the consequence worth warning about.
   */
  scheduledActivities: number;
}

/* --------------------------- Learner state ------------------------ */

export interface LearnerProfile {
  id: string;
  name: string;
  role: string;
  department: string;
  organisation: string;
  location: string;
  manager: string;
  avatarInitials: string;
  /** Annual learning budget in PKR */
  budgetTotal: number;
  budgetSpent: number;
  points: number;
  pointsThisMonth: number;
  joinedAt: string;
  /** Free-text professional overview, learner-editable */
  overview: string;
  /** Preferred learning formats, carried forward into plan intake */
  preferences: ResourceModality[];
  /** Minutes per day the learner normally commits */
  defaultMinutesPerDay: number;
}

export interface AssignedItem {
  resourceId: string;
  assignedBy: string;
  dueAt: string;
  status: "not-started" | "in-progress" | "complete";
  progress: number;
}

export interface ResourceProgress {
  percent: number;
  minutes: number;
  lastAt: string;
  notes?: string;
}

export interface LearnerState {
  profile: LearnerProfile;
  levels: Record<string, ProficiencyLevel>;
  assessments: AssessmentRun[];
  plans: LearningPlan[];
  activePlanId?: string;
  assigned: AssignedItem[];
  completed: { resourceId: string; completedAt: string; minutes: number }[];
  /** Resource ids the learner saved for later */
  saved: string[];
  /** Per-resource progress and notes from the learning player */
  resourceProgress: Record<string, ResourceProgress>;
  scormTracks: Record<string, ScormTrack>;
  /** Activity minutes by ISO date */
  activity: Record<string, number>;
  /** Ids of notifications the learner has dismissed */
  dismissedNotifications: string[];
  /**
   * The diagnostic currently being sat. Items are generated per candidate,
   * so the server has to hold them between serving a question and grading
   * the answer — there is no shared bank to look them up in.
   */
  activeDiagnostic?: ActiveDiagnostic;
  /** Tempo audio listening — credited time, per-title progress, saved titles. */
  tempo?: import("./tempo").TempoLearnerState;
}

export interface ActiveDiagnostic {
  id: string;
  startedAt: string;
  /** A measuring sitting (default) or a plan checkpoint (v2.0 C-52). */
  mode?: "measure" | "checkpoint";
  /** For a checkpoint: the plan stage and the level each skill's content was tagged at. */
  checkpoint?: { planId: string; phase: PlanPhase; levels: Record<string, ProficiencyLevel> };
  competencyIds: string[];
  /** Every item written for this run, served or not. */
  items: AssessmentItem[];
  /** Item ids in the order they were put in front of the candidate. */
  served?: string[];
  /** Scored answers, recorded server-side as each is graded. */
  responses?: AssessmentResponse[];
  /** Questions per competency for this run, and the total. */
  perCompetency?: number;
  /** Questions per competency for this run — they can differ by one. */
  quota?: Record<string, number>;
  /** When each question was put in front of the candidate — the server's clock for time limits. */
  servedAt?: Record<string, string>;
  /** Where each competency's questions start: the target level the administrator set on the role. */
  startLevels?: Record<string, ProficiencyLevel>;
  /** Where the candidate rated themselves on each skill before the sitting. */
  selfRatings?: Record<string, ProficiencyLevel>;
  total?: number;
  /** Department bank (family of work) this run draws from. */
  department?: string;
  /** The candidate's actual department in the organisation, when known. */
  orgDepartment?: string;
  /** The candidate's job role, given to the generator for context. */
  roleName?: string;
  /** Questions being written right now. The tier and format are decided when
   *  the slot is reserved, so the paper's mix counts them before they land. */
  pending?: {
    id: string;
    competencyId: string;
    tier: import("./question-types").QuestionTier;
    type: import("./question-types").QuestionType;
    difficulty: ProficiencyLevel;
    startedAt: string;
  }[];
  /** Slots that could not be filled by any route, per competency. */
  skipped?: Record<string, number>;
  fellBackTo: string[];
  /**
   * Competencies whose items are still being written. Writing five
   * calibrated scenario items takes over a minute per competency, so the
   * paper is prepared in the background and the candidate starts as soon as
   * the first competency is ready — holding an HTTP request open for the
   * whole job would be both a worse wait and a more fragile one.
   */
  preparing: string[];
  /** Set when preparation failed outright, so the UI can say why. */
  error?: string;
  /** When `error` was set — a provider failure is retried after a pause. */
  errorAt?: string;
  /** Proctoring record so far. */
  integrity?: IntegrityRecord;
}

/* --------------------------- Derived views ------------------------ */

export type NotificationKind = "overdue" | "deadline" | "adaptation" | "milestone" | "assigned";

export interface Notification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  href: string;
  at: string;
}

export interface Achievement {
  id: string;
  title: string;
  detail: string;
  at?: string;
  earned: boolean;
  kind: "competency" | "plan" | "assessment" | "milestone" | "course";
}

/* ------------------------------------------------------------------ *
 * People, roles and access
 * ------------------------------------------------------------------ */

export type UserRole = "admin" | "learner";

export interface User {
  id: string;
  email: string;
  name: string;
  /** Platform access level */
  role: UserRole;
  /** Job role id from data/roles.json — drives the competency set */
  jobRoleId?: string;
  department: string;
  location: string;
  manager: string;
  avatarInitials: string;
  /** Empty for directory-synced learners, who sign in with their email. */
  passwordHash: string;
  createdAt: string;
  lastSeenAt?: string;
  active: boolean;
  /** Where the account came from: created here, synced from Microsoft Entra ID (Teams), or from Nucleus. */
  source?: "local" | "msgraph" | "nucleus";
  /** Entra ID object id, for directory-synced accounts. */
  externalId?: string;
  jobTitle?: string;
  /** HR grade (e.g. "L3"), from Nucleus. */
  grade?: string;
  /** HR division, from Nucleus. */
  division?: string;
  /**
   * Who set jobRoleId: "nucleus" (matched from the person's HR title and grade,
   * kept in step by the sync) or "manual" (an administrator; never overwritten).
   */
  jobRoleSource?: "nucleus" | "manual";
  /** The entity this person belongs to (Jazz, JazzCash, …) — v2.0 N-12. */
  tenantId?: string;
  /** The platform user id of their line manager, from the directory (I-02). */
  managerId?: string;
  /**
   * For administrators: the tenants they administer. Absent means every
   * tenant (a group-wide administrator).
   */
  adminTenants?: string[];
}

/**
 * A job role in the organisation. This is what makes the competency model
 * role-based: the role owns the competencies expected of it and the level each
 * is expected at, and every learner in that role inherits them.
 */
export interface JobRole {
  id: string;
  name: string;
  family: string;
  /** Seniority grade from the framework, e.g. "L3". The employee inherits it. */
  grade?: string;
  description: string;
  /** Department question bank, set by an administrator. Inferred from the family when absent. */
  department?: string;
  /** Expected competencies and the level the role requires */
  requirements: { competencyId: string; targetLevel: ProficiencyLevel; critical: boolean }[];
  createdAt: string;
  /** The entity the role belongs to; roles are tenant-scoped in the skills layer. */
  tenantId?: string;
}

/* ------------------------------------------------------------------ *
 * Agentic content discovery
 * ------------------------------------------------------------------ */

export interface ContentCandidate {
  id: string;
  title: string;
  provider: string;
  url: string;
  modality: ResourceModality;
  minutes: number;
  levelBand: [ProficiencyLevel, ProficiencyLevel];
  summary: string;
  /** Why the agent believes this fits the competency and level */
  rationale: string;
  competencyIds: string[];
  access: "Free" | "Subscription" | "Paid";
  /** Set once an administrator accepts or rejects it */
  status: "pending" | "approved" | "rejected";
  discoveredAt: string;
  /** Search results the agent actually consulted, for auditability */
  sources: string[];
}

/* ------------------------------------------------------------------ *
 * Prompt-based analytics
 * ------------------------------------------------------------------ */

export type AnalyticsMetric =
  | "learners"
  | "avg_level"
  | "measured_competencies"
  | "journey_completion"
  | "learning_minutes"
  | "completions"
  | "assessment_attempts"
  | "gap_to_target";

export type AnalyticsDimension =
  | "competency"
  | "job_role"
  | "department"
  | "level"
  | "week"
  | "none";

/**
 * The typed shape the agent produces from a natural-language question. The
 * agent never computes a number: it chooses a metric, a dimension and filters,
 * and application code executes that against the real data.
 */
export interface AnalyticsSpec {
  metric: AnalyticsMetric;
  dimension: AnalyticsDimension;
  filters: {
    competencyIds?: string[];
    jobRoleIds?: string[];
    departments?: string[];
    minLevel?: ProficiencyLevel;
  };
  chart: "bar" | "list" | "single";
  title: string;
  /** One line telling the user how the number was derived */
  method: string;
  sort: "value_desc" | "value_asc" | "label";
  limit: number;
}

export interface AnalyticsResult {
  spec: AnalyticsSpec;
  rows: { label: string; value: number; hint?: string }[];
  unit: string;
  total?: number;
  /** Populated when the question could not be mapped to available data */
  unsupported?: string;
}
