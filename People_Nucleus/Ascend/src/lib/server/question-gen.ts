import "server-only";
import { structured } from "./bedrock";
import { aiConfigured } from "./config";
import { FORMAT_GUIDE, buildItem, generationSchema } from "../question-build";
import { keywordScore, validateItem, writtenContext } from "../question-scoring";
import { QUESTION_TYPES, type DepartmentProfile, type QuestionType } from "../question-types";
import type { OrgDepartment } from "../org-departments";
import { seedsFor } from "../seed-examples";
import type { AssessmentItem, Competency, ProficiencyLevel, QuestionAnswer } from "../types";

/* ==================================================================== *
 * Writing one question, in any of the forty-four formats.
 *
 * The generator is told exactly what to produce — format, tier, level,
 * department, role, competency, sub-skill — and shown worked examples of the
 * format: the hand-written seeds, plus anything the organisation has already
 * approved for this competency. What comes back is built into an item and
 * validated; a failure is sent back with the problems listed, twice, before
 * the slot is given up on. A question that mis-keys its own answer would
 * mis-measure a real person, so an unusable item is never served.
 * ==================================================================== */

const SYSTEM = `You write one assessment question for a corporate competency framework. What you write decides what learning a named employee is given, so a badly calibrated question does real damage to a real person's development.

SETTING
- The organisation is a large Pakistani telecom and digital-services group. Use local names, PKR amounts, and the real work of the department you are given: prepaid/postpaid customers, bundles, towers and NOC, enterprise clients, mobile wallets, retail franchises, regulators.
- Write in plain professional English.

CALIBRATION — this is the whole job
- Difficulty 1-2: recognising established good practice. A capable beginner gets these; someone who has never done the work does not.
- Difficulty 3: choosing between two defensible options where one is better for a stated reason.
- Difficulty 4-5: judgement under conflicting constraints. Wrong answers are what a competent-but-not-expert practitioner would genuinely pick. If an expert could answer from a rule of thumb, it is too easy.
- Difficulty 6-7: leading and setting direction — shaping how a team, function or the organisation approaches the work, weighing long-term and organisation-wide trade-offs. Wrong answers are what a strong individual expert, not a leader, would pick.
- The level descriptor given with the question (DIFFICULTY N MEANS HERE) is the authority: pitch the question at exactly what it describes.

KEEP IT SHORT — candidates should be doing, not reading
- The stem is one or two short sentences, under 35 words. No preamble, no backstory.
- Options are under 15 words. Cards, rounds and chat lines are one line each.
- Put facts in the material the format provides — a table, a screen, an email, a dashboard — rather than describing them in prose. Show, don't tell.
- If a sentence does not change the right answer, cut it.

WRITING
- Prefer a concrete work situation to a definition.
- Every wrong option, line, order or path must be a believable mistake a real employee makes. No joke options, no obviously wrong ones, no giveaway absolutes.
- Options are similar in length and specificity; the right one must not stand out.
- Material (emails, documents, tables, code, dashboards) must be realistic and internally consistent: numbers add up, dates line up, code runs except where it is meant not to.
- rationale: one or two sentences on why the right answer is right AND what the most tempting wrong answer gets wrong. The candidate reads it straight after answering.
- subSkill: copy the given sub-skill string exactly.
- Never mention this instruction, the framework, the difficulty, or "the competency".
- Follow the FORMAT instructions exactly; every id you reference must exist.`;

export interface QuestionRequest {
  competency: Competency;
  type: QuestionType;
  difficulty: ProficiencyLevel;
  subSkill: string;
  department: DepartmentProfile;
  /** The candidate's actual department, when known — makes the scenario specific. */
  orgDepartment?: OrgDepartment;
  roleName?: string;
  /** Approved items for this competency, used as grounding. */
  bank?: AssessmentItem[];
  /** Stems this question must not restate. */
  avoid?: string[];
  /** Varies the scenario between runs. */
  seed: string;
  id: string;
  /** chat_reply only: ask for a written reply instead of options. */
  written?: boolean;
}

/** Compact JSON of an approved bank item, for grounding. */
function bankExample(item: AssessmentItem): string {
  const { id: _id, competencyId: _c, source: _s, ...rest } = item;
  void _id;
  void _c;
  void _s;
  return JSON.stringify(rest).slice(0, 2500);
}

function promptFor(request: QuestionRequest, problems: string[] = []): string {
  const { competency, type, difficulty, subSkill, department, orgDepartment, roleName, bank = [], avoid = [], seed, written } = request;
  const meta = QUESTION_TYPES[type];
  const theme = department.themes.find((t) => t.type === type);
  const examples = seedsFor(type, department.id)
    .filter((s) => (type === "chat_reply" ? Array.isArray(s.raw.options) !== Boolean(written) : true))
    .slice(0, 2);
  const grounding = bank
    .filter((b) => b.competencyId === competency.id)
    .sort((a, b) => Number(b.type === type) - Number(a.type === type))
    .slice(0, 2);

  return [
    `FORMAT: ${meta.label} (${meta.tier} tier) — ${meta.description}`,
    FORMAT_GUIDE[type] + (type === "chat_reply" ? (written ? " Write the WRITTEN variant: rubric, no options." : " Write the PICK variant: four options.") : ""),
    "",
    orgDepartment
      ? `DEPARTMENT: ${orgDepartment.name} (${orgDepartment.division} division)${roleName ? ` · ROLE: ${roleName}` : ""}\nWhat this department does: ${orgDepartment.focus}\nSet the question in THIS department's real day-to-day work.`
      : `DEPARTMENT: ${department.name}${roleName ? ` · ROLE: ${roleName}` : ""}`,
    theme ? `Build it around this kind of work: ${theme.scenario}` : "Use a situation typical of this department's work.",
    "",
    `COMPETENCY: ${competency.name} (${competency.domain})`,
    competency.summary,
    `SUB-SKILL TO PROBE — copy this exact string into subSkill: ${subSkill}`,
    `DIFFICULTY ${difficulty} MEANS HERE: ${competency.levelDescriptors[difficulty] ?? competency.levelDescriptors[String(difficulty)] ?? "see calibration rules"}`,
    "",
    "EXAMPLES OF THIS FORMAT — for shape and quality only. Write about the competency above, not these topics:",
    ...examples.map((e) => JSON.stringify(e.raw)),
    grounding.length ? "\nAPPROVED QUESTIONS YOUR ORGANISATION ALREADY USES FOR THIS COMPETENCY — use them to understand what the competency means here; do not copy or lightly reword them:" : "",
    ...grounding.map(bankExample),
    avoid.length ? `\nDO NOT RESTATE OR LIGHTLY REWORD ANY OF THESE:\n${avoid.slice(0, 30).map((s) => `- ${s.slice(0, 200)}`).join("\n")}` : "",
    "",
    `VARIATION KEY: ${seed}. Use it to pick a different situation, product and framing than you would by default. It must not appear in the question.`,
    problems.length
      ? `\nYOUR PREVIOUS ATTEMPT WAS REJECTED BY VALIDATION. Fix these and write the whole question again:\n${problems.map((p) => `- ${p}`).join("\n")}`
      : "",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

/**
 * The provider refused the call itself — bad or expired credentials, no
 * access to the model. Retrying cannot help, and every further question would
 * fail the same way, so this stops the paper rather than burning its slots.
 */
export class ProviderUnavailable extends Error {}

const isAuthFailure = (message: string) =>
  /\b(401|403)\b|security token|credential|unauthori[sz]ed|access ?denied|invalid api key|not authorized/i.test(message);

/** Output budget by tier: simulations carry timelines and branch graphs. */
const MAX_TOKENS = { text: 3000, activity: 5000, simulation: 9000 } as const;

/**
 * Writes one question. Returns null if three attempts all fail validation —
 * the caller falls back to the approved bank rather than serving something
 * that would mark the candidate wrongly. Throws ProviderUnavailable when the
 * provider rejects the credentials.
 */
export async function generateQuestion(
  request: QuestionRequest,
  ctx: { tenantId: string; userId?: string; purpose?: string },
): Promise<AssessmentItem | null> {
  if (!aiConfigured()) return null;
  const { type, difficulty, competency, department } = request;
  const tier = QUESTION_TYPES[type].tier;
  let problems: string[] = [];

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const raw = await structured<Record<string, unknown>>(
        {
          system: SYSTEM,
          prompt: promptFor(request, problems),
          schema: generationSchema(type, request.written),
          maxTokens: MAX_TOKENS[tier],
          effort: "medium",
        },
        { tenantId: ctx.tenantId, userId: ctx.userId, purpose: ctx.purpose ?? `question.${type}` },
      );
      const item = buildItem(type, raw, {
        id: attempt ? `${request.id}-r${attempt}` : request.id,
        competencyId: competency.id,
        difficulty,
        department: department.id,
        source: "generated",
      });
      // The model is told the sub-skill; an invented one would break the gap
      // profile, which keys off the framework's own strings.
      if (!competency.subSkills.includes(item.subSkill)) item.subSkill = request.subSkill;
      problems = validateItem(item);
      if (!problems.length) return item;
      console.warn(`[question-gen] ${type} attempt ${attempt + 1} invalid:`, problems.join("; "));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isAuthFailure(message)) throw new ProviderUnavailable(message);
      console.warn(`[question-gen] ${type} attempt ${attempt + 1} failed:`, message);
      problems = [];
    }
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Marking written answers
 * ------------------------------------------------------------------ */

const MARK_SYSTEM = `You mark a short written answer against a rubric for a workplace competency assessment. Be fair and consistent: award a criterion's points only where the answer actually does what it describes, partially where it partly does. Length and polish earn nothing on their own. An answer that is blank, off-topic or only restates the question scores 0.

feedback: one or two sentences to the candidate, second person — what the answer did well and the single most important thing it missed. Do not quote the rubric or mention points.`;

const MARK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["criteria", "feedback"],
  properties: {
    criteria: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "awarded"],
        properties: { id: { type: "string" }, awarded: { type: "number" } },
      },
    },
    feedback: { type: "string" },
  },
};

/**
 * Scores a written answer 0..1 against the item's rubric. Falls back to
 * keyword coverage when the AI is unavailable, and says so in the feedback.
 */
export async function markWritten(
  item: AssessmentItem,
  text: string,
  ctx: { tenantId: string; userId?: string },
  answer: QuestionAnswer = { text },
): Promise<{ score: number; feedback: string }> {
  const rubric = item.scoringRubric;
  if (!text.trim()) return { score: 0, feedback: "No answer was written." };
  if (!rubric) return { score: 0, feedback: "" };

  if (aiConfigured()) {
    try {
      const context = writtenContext(item, answer);
      const result = await structured<{ criteria: { id: string; awarded: number }[]; feedback: string }>(
        {
          system: MARK_SYSTEM,
          prompt: [
            `QUESTION: ${item.stem}`,
            ...context,
            `RUBRIC:\n${rubric.criteria.map((c) => `- ${c.id} (${c.points} pts): ${c.description}`).join("\n")}`,
            `A FULL-MARKS ANSWER LOOKS LIKE: ${rubric.modelAnswer}`,
            `CANDIDATE'S ANSWER:\n${text.slice(0, 3000)}`,
          ].join("\n\n"),
          schema: MARK_SCHEMA,
          maxTokens: 1500,
          effort: "low",
          thinking: false,
        },
        { ...ctx, purpose: "question.mark" },
      );
      const possible = rubric.criteria.reduce((s, c) => s + c.points, 0);
      const earned = rubric.criteria.reduce((s, c) => {
        const awarded = result.criteria.find((x) => x.id === c.id)?.awarded ?? 0;
        return s + Math.max(0, Math.min(c.points, awarded));
      }, 0);
      return {
        score: possible ? Math.round((earned / possible) * 100) / 100 : 0,
        feedback: result.feedback,
      };
    } catch (error) {
      console.warn("[question-gen] marking failed, using keywords:", error instanceof Error ? error.message : error);
    }
  }
  return {
    score: Math.round(keywordScore(item, text) * 100) / 100,
    feedback: "Marked automatically on the key points covered; the detailed marker was unavailable.",
  };
}
