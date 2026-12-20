import "server-only";
import { randomUUID } from "node:crypto";
import { structured } from "./bedrock";
import { generateQuestion } from "./question-gen";
import { describeAnswer } from "../question-scoring";
import { QUESTION_TYPES, type DepartmentProfile, type QuestionType } from "../question-types";
import type { OrgDepartment } from "../org-departments";
import type {
  AssessmentItem,
  AssessmentResponse,
  Competency,
  CompetencyResult,
  ProficiencyLevel,
} from "../types";

/* ==================================================================== *
 * Bank authoring and the evaluation of a finished run.
 *
 * Candidate papers are written question by question while they sit them
 * (server/diagnostic-jobs.ts). This module holds the administrator's path —
 * writing a batch of formats and levels for review before it joins the
 * approved bank — and the agent's reading of a finished run.
 * ==================================================================== */

/** How many items an administrator may ask for at one level, and in total. */
export const MAX_ITEMS_PER_LEVEL = 10;
export const MAX_ITEMS_PER_REQUEST = 20;

/**
 * Bedrock throttles before this becomes the bottleneck. Four in flight keeps
 * a twenty-item request to five waves without competing with the
 * candidate-facing papers, which have a person waiting on them.
 */
const AUTHORING_CONCURRENCY = 4;

const normalise = (stem: string) => stem.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Writes a batch for the approved bank: each entry is a format at a level.
 * Sub-skills are dealt round-robin across the batch so five items at level 3
 * spread over five sub-skills instead of asking the same thing five ways.
 * Items that fail validation three times, or restate one already in the
 * bank, are dropped — the caller reports the shortfall.
 */
export async function generateItemSet(
  competency: Competency,
  requests: { type: QuestionType; difficulty: ProficiencyLevel }[],
  department: DepartmentProfile,
  ctx: { tenantId: string; userId?: string },
  avoid: string[] = [],
  bank: AssessmentItem[] = [],
  orgDepartment?: OrgDepartment,
): Promise<AssessmentItem[]> {
  const plan = requests.slice(0, MAX_ITEMS_PER_REQUEST);
  const subSkills = competency.subSkills.length ? competency.subSkills : [competency.name];
  const written: AssessmentItem[] = [];
  const seen = new Set(avoid.map(normalise));
  let cursor = 0;

  const worker = async () => {
    for (;;) {
      const index = cursor++;
      if (index >= plan.length) return;
      const { type, difficulty } = plan[index];
      const nonce = randomUUID().slice(0, 8);
      const item = await generateQuestion(
        {
          competency,
          type,
          difficulty,
          subSkill: subSkills[index % subSkills.length],
          department,
          orgDepartment,
          bank,
          avoid: [...seen],
          seed: nonce,
          id: `${competency.id}-${nonce}`,
          written: type === "chat_reply" && index % 3 === 2,
        },
        { ...ctx, purpose: "assessment.authoring" },
      );
      if (!item) continue;
      const key = normalise(item.stem);
      if (seen.has(key)) continue;
      seen.add(key);
      written.push({ ...item, source: "bank", department: orgDepartment?.id ?? department.id });
    }
  };

  await Promise.all(Array.from({ length: Math.min(AUTHORING_CONCURRENCY, plan.length) }, worker));
  return written.sort((a, b) => a.difficulty - b.difficulty);
}

/* ------------------------- Agent evaluation ------------------------- */

const SINGLE_EVAL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["competencyId", "subSkills", "narrative", "priority"],
  properties: {
    competencyId: { type: "string" },
    subSkills: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["subSkill", "standing", "evidence", "whatToWorkOn"],
        properties: {
          subSkill: { type: "string" },
          standing: { type: "string", enum: ["solid", "partial", "weak", "unproven"] },
          evidence: { type: "string" },
          whatToWorkOn: { type: "string" },
        },
      },
    },
    narrative: { type: "string" },
    priority: { type: "string", enum: ["critical", "high", "medium", "low"] },
  },
} as const;

const EVAL_SYSTEM = `You read a candidate's diagnostic answers for ONE competency and say what they mean, sub-skill by sub-skill. An L&D system uses your verdict to decide what this person is taught, so being vague wastes their time and being wrong sends them to the wrong material.

HOW TO JUDGE
- Judge from what the answers evidence, not from the overall score. A candidate can score 70% and still be dangerous at one sub-skill.
- "solid": answered correctly at a difficulty that demonstrates it. "partial": right at low difficulty, wrong when the constraints conflicted. "weak": wrong where it counted. "unproven": the diagnostic never probed it — say so plainly and do NOT guess. Unproven is not a failing; it is a hole in the evidence.
- evidence: cite what they actually did, in one sentence. "Picked the vanity metric when asked to prove the feature worked." Never restate the score.
- whatToWorkOn: the specific thing to build, in one sentence, phrased so it could become a learning objective. Not "improve data literacy" — "practise choosing a metric that would move if the change worked and stay flat if it did not."
- narrative: 2-3 sentences to the candidate, second person, plain. What they can clearly do, what came apart, and what that means for what comes next. No praise padding, no restating the number, no describing your own reasoning.
- priority: how urgent developing this competency is, given the gap between the measured level and what the role expects. A critical sub-skill at a large gap is "critical"; already at target is "low".
- Return one entry for EVERY sub-skill listed, including the ones never probed.

Where a self-rating overshoots the measurement by two or more levels, say so in the narrative directly and without softening it — that mismatch is the single most useful thing the diagnostic found.`;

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

/**
 * Reads what the candidate actually did and says what it means, per
 * sub-skill.
 *
 * The measured LEVEL is not produced here — that stays in
 * lib/assessment.ts, computed from difficulty-weighted responses, because a
 * number that decides someone's development plan has to be reproducible and
 * explainable to the person it is about. What the agent adds is the part
 * arithmetic cannot do: reading four answers and saying which sub-skill came
 * apart and why.
 *
 * That distinction is also what makes the plan targeted. "70% on Commercial
 * Acumen" tells a planner nothing; "solid on margin modelling, weak on
 * discount governance, never probed on elasticity" tells it exactly what to
 * schedule and what to skip.
 */
export async function evaluateRun(
  input: {
    competencies: Competency[];
    items: AssessmentItem[];
    responses: AssessmentResponse[];
    results: CompetencyResult[];
    roleTargets: Record<string, ProficiencyLevel>;
  },
  ctx: { tenantId: string; userId?: string },
): Promise<CompetencyEvaluation[]> {
  const { competencies, items, responses, results, roleTargets } = input;
  const itemById = new Map(items.map((i) => [i.id, i]));

  /** The answer sheet for one competency, as the agent needs to read it. */
  const transcriptFor = (competency: Competency) => {
    const mine = responses.filter((r) => r.competencyId === competency.id);
    const scored = results.find((r) => r.competencyId === competency.id);
    const probed = new Set(mine.map((r) => itemById.get(r.itemId)?.subSkill).filter(Boolean));
    const unprobed = competency.subSkills.filter((s) => !probed.has(s));

    const answers = mine
      .map((response) => {
        const item = itemById.get(response.itemId);
        if (!item) return null;
        const { chose, expected } = describeAnswer(item, response.answer ?? { selected: response.selected });
        const format = item.type ? QUESTION_TYPES[item.type].label : "Multiple choice";
        const score = response.score ?? (response.correct ? 1 : 0);
        return [
          `  · [difficulty ${item.difficulty} · ${format} · ${item.subSkill}] ${item.stem}`,
          `    they answered: ${chose}`,
          `    best answer:   ${expected}`,
          `    score:         ${Math.round(score * 100)}%${response.feedback ? ` — marker: ${response.feedback}` : ""}`,
        ].join("\n");
      })
      .filter(Boolean)
      .join("\n");

    return [
      `COMPETENCY: ${competency.name} (id: ${competency.id})`,
      `Sub-skills: ${competency.subSkills.join(", ")}`,
      `Measured level: ${scored?.measuredLevel ?? "n/a"} of 5. Role expects: ${roleTargets[competency.id] ?? "not set"}.`,
      `Self-rated: ${scored?.selfRatedLevel ?? "n/a"}${scored?.overconfident ? " — OVERSHOOTS THE MEASUREMENT BY 2+ LEVELS" : ""}`,
      unprobed.length ? `Sub-skills this diagnostic never probed: ${unprobed.join(", ")}` : "",
      `What they answered:`,
      answers || "  (no answers recorded)",
    ]
      .filter(Boolean)
      .join("\n");
  };

  // One call per competency, all in flight together. Judging five
  // competencies in a single response meant one long serial generation —
  // about eighty seconds — because the cost here is output volume. Split,
  // they land in roughly the time the slowest one takes on its own.
  const judged = await Promise.all(
    competencies.map(async (competency) => {
      try {
        const result = await structured<CompetencyEvaluation>(
          {
            system: EVAL_SYSTEM,
            prompt: transcriptFor(competency),
            schema: SINGLE_EVAL_SCHEMA as unknown as Record<string, unknown>,
            maxTokens: 4000,
            effort: "high",
          },
          { ...ctx, purpose: "diagnostic.evaluate" },
        );
        return { ...result, competencyId: competency.id };
      } catch (error) {
        console.warn(
          `[diagnostic] evaluation failed for ${competency.id}:`,
          error instanceof Error ? error.message : error,
        );
        return null;
      }
    }),
  );

  // Drop any sub-skill outside the framework: the plan keys off these
  // strings, and an invented one would silently target nothing.
  const valid = new Map(competencies.map((c) => [c.id, c]));
  return judged
    .filter((entry): entry is CompetencyEvaluation => entry !== null)
    .map((entry) => ({
      ...entry,
      subSkills: (entry.subSkills ?? []).filter((s) =>
        valid.get(entry.competencyId)?.subSkills.includes(s.subSkill),
      ),
    }));
}
