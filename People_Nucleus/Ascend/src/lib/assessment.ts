import {
  INTERACTION,
  LIST_CHOICE,
  MAX_LIST_CHOICE,
  MIN_SIMULATIONS,
  QUESTION_TYPES,
  TIERS_FOR_LEVEL,
  TIER_MIX,
  typesForDepartment,
  typesInTier,
  type DepartmentProfile,
  type QuestionTier,
  type QuestionType,
} from "./question-types";
import { PROFICIENCY_LABELS } from "./types";
import type {
  AssessmentItem,
  AssessmentResponse,
  Competency,
  CompetencyResult,
  ProficiencyLevel,
} from "./types";
import { MAX_LEVEL } from "./types";


/* ==================================================================== *
 * The paper: how long it is, what each next question should be, and what
 * the answers say about level.
 * ==================================================================== */

/** A candidate's paper is 10 to 12 questions — long enough to measure, short enough to finish in one sitting. */
export const MIN_ITEMS = 10;
export const MAX_ITEMS = 12;
/** Typical questions per competency, for confidence when a quota is not known. */
export const ITEMS_PER_COMPETENCY = 4;

const clampLevel = (n: number): ProficiencyLevel =>
  Math.max(1, Math.min(MAX_LEVEL, Math.round(n))) as ProficiencyLevel;

export interface PaperPlan {
  /** Questions for each competency, in the order given. */
  quotas: number[];
  /** The smallest per-competency quota, for display. */
  perCompetency: number;
  total: number;
  /** Target question count per tier. */
  tiers: Record<QuestionTier, number>;
}

/**
 * Ten to twelve questions, shared across the role's competencies.
 *
 * The total is the largest of 12, 11, 10 that splits evenly; when none does,
 * 12 is split as evenly as it goes (five competencies: 3, 3, 2, 2, 2). A
 * role with more than twelve competencies gets one question on each — fewer
 * would leave a competency it requires unmeasured.
 */
export function planPaper(competencyCount: number): PaperPlan {
  const c = Math.max(1, competencyCount);
  let total = c > MAX_ITEMS ? c : MAX_ITEMS;
  if (c <= MAX_ITEMS) {
    for (let t = MAX_ITEMS; t >= MIN_ITEMS; t--) {
      if (t % c === 0) {
        total = t;
        break;
      }
    }
  }
  const base = Math.floor(total / c);
  const extra = total - base * c;
  const quotas = Array.from({ length: c }, (_, i) => base + (i < extra ? 1 : 0));
  const simulation = Math.max(MIN_SIMULATIONS, Math.round(total * TIER_MIX.simulation));
  const text = Math.round(total * TIER_MIX.text);
  return {
    quotas,
    perCompetency: base,
    total,
    tiers: { text, simulation, activity: Math.max(0, total - text - simulation) },
  };
}

/** A plan from given per-skill quotas, with tier targets shared out the same way. */
export function planFromQuotas(quotas: number[]): PaperPlan {
  const total = quotas.reduce((a, b) => a + b, 0);
  const simulation = Math.min(total, Math.max(Math.min(MIN_SIMULATIONS, Math.ceil(total / 3)), Math.round(total * TIER_MIX.simulation)));
  const text = Math.min(total - simulation, Math.round(total * TIER_MIX.text));
  return {
    quotas,
    perCompetency: Math.min(...quotas),
    total,
    tiers: { text, simulation, activity: Math.max(0, total - text - simulation) },
  };
}

/** v2.0 R-28: a sitting covers at most four skills and twelve questions. */
export const MAX_SKILLS_PER_SITTING = 4;
/** v2.0 R-36: a checkpoint covers fewer skills, more deeply. */
export const MAX_SKILLS_PER_CHECKPOINT = 3;

/**
 * v2.0 R-28 / R-36. A measuring sitting asks three to four questions per
 * skill (four when three skills or fewer, three when four); a checkpoint
 * asks four to six. Either way, never more than twelve.
 */
export function planSitting(skillCount: number, mode: "measure" | "checkpoint" = "measure"): PaperPlan {
  const n = Math.max(1, skillCount);
  const per = mode === "checkpoint" ? (n <= 2 ? 6 : 4) : n <= 3 ? 4 : 3;
  return planFromQuotas(Array.from({ length: n }, () => per));
}

/** The plan a paper in progress was set up with — from its own quotas when it has them. */
export function paperPlanFor(active: { competencyIds: string[]; quota?: Record<string, number>; perCompetency?: number }): PaperPlan {
  if (active.quota) return planFromQuotas(active.competencyIds.map((id) => quotaFor(active, id)));
  return planPaper(active.competencyIds.length);
}

/** Questions owed on one competency in a paper. */
export function quotaFor(
  active: { quota?: Record<string, number>; perCompetency?: number },
  competencyId: string,
): number {
  return active.quota?.[competencyId] ?? active.perCompetency ?? 0;
}

/** Score that moves the next question up a level, and below which it moves down. */
const STEP_UP = 0.75;
const STEP_DOWN = 0.4;
const START_LEVEL: ProficiencyLevel = 2;

/**
 * Where the next question on a competency should sit.
 *
 * The first question sits at the level the administrator set as the role's
 * target for this competency — the paper asks "can you work at the level
 * this role expects?" first, rather than starting everyone from the bottom.
 * From there a strong answer moves up a level, a weak one down, a middling
 * one holds. Partial credit makes "middling" real: 60% on a six-item ranking
 * is neither a pass worth climbing on nor a failure worth retreating from.
 */
export function nextDifficulty(answered: AssessmentResponse[], start: ProficiencyLevel = START_LEVEL): ProficiencyLevel {
  if (!answered.length) return start;
  const last = answered[answered.length - 1];
  const score = last.score ?? (last.correct ? 1 : 0);
  const step = score >= STEP_UP ? 1 : score < STEP_DOWN ? -1 : 0;
  return clampLevel(last.difficulty + step);
}

/**
 * Which tier the next question should be.
 *
 * The level decides which tiers are appropriate; within those, the tier
 * furthest behind its share of the paper wins. Simulations are the exception:
 * every candidate sits at least MIN_SIMULATIONS whatever their level, so once
 * the remaining slots only just cover the simulations still owed, the next
 * one is a simulation — written at the candidate's own level.
 */
export function chooseTier(input: {
  level: ProficiencyLevel;
  plan: PaperPlan;
  /** Questions already written or being written, per tier. */
  counts: Record<QuestionTier, number>;
  /** Slots still to be filled across the whole paper, including this one. */
  slotsLeft: number;
}): QuestionTier {
  const { level, plan, counts, slotsLeft } = input;
  const simsOwed = Math.max(0, MIN_SIMULATIONS - counts.simulation);
  if (simsOwed > 0 && slotsLeft <= simsOwed) return "simulation";

  const allowed = TIERS_FOR_LEVEL[level];
  const deficit = (tier: QuestionTier) => plan.tiers[tier] - counts[tier];
  const best = [...allowed].sort((a, b) => deficit(b) - deficit(a))[0];
  return deficit(best) > 0 ? best : allowed[0];
}

/** Formats that are nothing but "read and pick one" — drawn least of all. */
const PLAIN_CHOICE = new Set<QuestionType>(["single_best", "multi_select", "scenario_mcq"]);

/**
 * Which format, within a tier.
 *
 * Variety is a hard requirement, so the weights do more than nudge:
 *   · a format appears once per paper while there are others to use;
 *   · at most MAX_LIST_CHOICE questions are answered by picking from a
 *     list, whatever their format is called;
 *   · the next question is a different kind of task from the last one
 *     (dragging after clicking, typing after sorting);
 *   · formats the department's work is built around are three times as
 *     likely, plain pick-one formats a third as likely.
 * The draw is random, so two candidates on the same role get different
 * papers in a different order.
 */
export function chooseType(input: {
  tier: QuestionTier;
  department: DepartmentProfile;
  /** Formats already in the paper, in the order they were added. */
  used: QuestionType[];
  random?: () => number;
}): QuestionType {
  const { tier, department, used, random = Math.random } = input;
  const allowed = typesInTier(tier).filter((t) => typesForDepartment(department).includes(t));
  const pool = allowed.length ? allowed : typesInTier(tier).filter((t) => !QUESTION_TYPES[t].technical);
  const themed = new Set(department.themes.map((t) => t.type));
  const listUsed = used.filter((t) => LIST_CHOICE.has(t)).length;
  const last = used[used.length - 1];
  const weights = pool.map((t) => {
    const uses = used.filter((u) => u === t).length;
    let w = themed.has(t) ? 3 : 1;
    if (PLAIN_CHOICE.has(t)) w *= 0.3;
    // Effectively never — but still possible if a tier offers nothing else.
    if (LIST_CHOICE.has(t) && listUsed >= MAX_LIST_CHOICE) w *= 0.001;
    if (uses) w *= 0.01 * Math.pow(0.25, uses - 1);
    if (last && INTERACTION[t] === INTERACTION[last]) w *= 0.15;
    return w;
  });
  const sum = weights.reduce((s, w) => s + w, 0);
  let roll = random() * sum;
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

/**
 * Level from an adaptive run.
 *
 * Each answer is a piece of evidence about where the candidate's level sits:
 * full marks at difficulty d says "at least d", nothing says "below d", and
 * partial credit sits between. Estimating each answer as d + score − 0.75
 * makes someone who reliably clears 3 and fails 4 come out at 3, and later
 * answers count a little more because the ladder has homed in by then.
 *
 * The earlier "share of difficulty-weighted marks" rule worked for a fixed
 * four-question ladder, but under adaptive selection a strong candidate is
 * deliberately served harder questions, so their share falls towards the
 * middle and the measurement compresses everyone to level 3.
 */
const scoreOf = (r: AssessmentResponse) => r.score ?? (r.correct ? 1 : 0);

export function estimateLevel(answered: AssessmentResponse[]): ProficiencyLevel {
  if (!answered.length) return 1;
  let weighted = 0;
  let weights = 0;
  answered.forEach((r, i) => {
    const w = 1 + i / answered.length;
    weighted += w * (r.difficulty + scoreOf(r) - 0.75);
    weights += w;
  });
  return clampLevel(weighted / weights);
}

/** Scores one competency's answers into a measured level and the evidence behind it. */
export function scoreCompetency(
  competency: Competency,
  bank: AssessmentItem[],
  responses: AssessmentResponse[],
  /** Questions this competency was meant to have, for confidence. */
  planned = ITEMS_PER_COMPETENCY,
): CompetencyResult {
  const mine = responses.filter((r) => r.competencyId === competency.id);
  const attempted = mine.length;
  const correctCount = mine.filter((r) => r.correct).length;

  // No self-rating is collected any more. A competency with no answered items
  // could not be measured, so it defaults to Foundational rather than to a
  // number the candidate supplied — the plan then treats it as a real gap.
  const measuredLevel = estimateLevel(mine);

  // Confidence: more items and a cleaner (monotone) response pattern raise it.
  const coverage = Math.min(1, attempted / Math.max(1, planned));
  const sorted = [...mine].sort((a, b) => a.difficulty - b.difficulty);
  let inversions = 0;
  for (let i = 0; i < sorted.length - 1; i++) {
    // A weak answer on an easier item followed by a strong one on a harder
    // item is noise — either a guess or a careless slip.
    if (scoreOf(sorted[i]) < 0.5 && scoreOf(sorted[i + 1]) >= 0.5) inversions++;
  }
  const consistency = sorted.length > 1 ? 1 - inversions / (sorted.length - 1) : 0.6;
  // An all-wrong or all-correct run means the ladder never bracketed the true
  // level — we know the direction but not how far past the end of the scale the
  // candidate sits, so the measurement is less precise than a mixed run.
  const unbracketed =
    attempted > 0 && (correctCount === 0 || correctCount === attempted) ? 0.85 : 1;
  const confidence =
    Math.round(Math.max(0.2, (coverage * 0.6 + consistency * 0.4) * unbracketed) * 100) / 100;

  // The plan is built purely on measurement now — there is no self-rating to
  // blend in. effectiveLevel therefore equals the measured level, and the
  // legacy selfRatedLevel/overconfident fields mirror it so nothing downstream
  // reads a value the candidate never gave.
  const effectiveLevel = measuredLevel;
  const selfRatedLevel = measuredLevel;
  const overconfident = false;

  const strengths = Array.from(
    new Set(
      mine
        .filter((r) => r.correct)
        .map((r) => bank.find((i) => i.id === r.itemId)?.subSkill)
        .filter((s): s is string => Boolean(s)),
    ),
  );
  const wrongSubSkills = Array.from(
    new Set(
      mine
        .filter((r) => !r.correct)
        .map((r) => bank.find((i) => i.id === r.itemId)?.subSkill)
        .filter((s): s is string => Boolean(s)),
    ),
  );
  // Untested sub-skills are gaps too — the plan should not assume mastery of
  // something the diagnostic never probed.
  const untested = competency.subSkills.filter(
    (s) => !strengths.includes(s) && !wrongSubSkills.includes(s),
  );
  const gaps = [...wrongSubSkills, ...untested].slice(0, 4);

  return {
    competencyId: competency.id,
    measuredLevel,
    selfRatedLevel,
    effectiveLevel,
    itemsAttempted: attempted,
    itemsCorrect: correctCount,
    confidence,
    overconfident,
    strengths,
    gaps,
    narrative: buildNarrative({
      competency,
      measuredLevel,
      selfRatedLevel,
      overconfident,
      strengths,
      wrongSubSkills,
      untested,
      confidence,
    }),
  };
}

/**
 * Plain-language diagnosis for the results screen. Built from what the run
 * actually evidenced — no claim is made about a sub-skill the ladder never
 * probed, which is why untested areas are described separately.
 */
function buildNarrative(input: {
  competency: Competency;
  measuredLevel: ProficiencyLevel;
  selfRatedLevel: ProficiencyLevel;
  overconfident: boolean;
  strengths: string[];
  wrongSubSkills: string[];
  untested: string[];
  confidence: number;
}): string {
  const {
    competency,
    measuredLevel,
    selfRatedLevel,
    overconfident,
    strengths,
    wrongSubSkills,
    untested,
    confidence,
  } = input;

  const list = (items: string[]) =>
    items.length <= 1
      ? (items[0]?.toLowerCase() ?? "")
      : `${items
          .slice(0, -1)
          .map((s) => s.toLowerCase())
          .join(", ")} and ${items[items.length - 1].toLowerCase()}`;

  const parts: string[] = [];

  if (strengths.length) {
    parts.push(
      `You handled ${list(strengths.slice(0, 3))} confidently, which puts your working level at ${PROFICIENCY_LABELS[measuredLevel]} in ${competency.name}.`,
    );
  } else {
    parts.push(
      `The questions in this run did not yet find evidence at the levels tested, which places your measured starting point at ${PROFICIENCY_LABELS[measuredLevel]} in ${competency.name}. That is a starting point, not a ceiling.`,
    );
  }

  if (wrongSubSkills.length) {
    parts.push(
      `Where the answers came apart was ${list(wrongSubSkills.slice(0, 3))} — that is where your plan will spend most of its time.`,
    );
  }

  if (untested.length && wrongSubSkills.length < 3) {
    parts.push(
      `This run did not probe ${list(untested.slice(0, 2))}, so your plan treats ${untested.length === 1 ? "it" : "those"} as unproven rather than assuming mastery.`,
    );
  }

  if (overconfident) {
    parts.push(
      `You rated yourself ${PROFICIENCY_LABELS[selfRatedLevel]}, two levels above the measurement. That gap is common and usually means the harder end of the competency has not been tested by your work yet — your plan re-checks early rather than assuming either figure is right.`,
    );
  } else if (confidence < 0.55) {
    parts.push(
      `Measurement confidence is ${Math.round(confidence * 100)}%, so treat this as an indication rather than a verdict. A checkpoint early in the plan will firm it up.`,
    );
  }

  return parts.join(" ");
}
