import "server-only";
import { complete, describeError, RefusalError, runAgent, structured } from "./server/bedrock";
import { aiConfigured, bedrock } from "./server/config";
import { BlockedUrlError, fetchPage, searchConfigured, searchWeb } from "./server/crawler";
import type { CrawlerGuardrails } from "./server/crawler";
import { generateItemSet } from "./server/diagnostic";
import { nativeSearchConfigured, searchForContent } from "./server/websearch";
import { openaiSearchConfigured, searchForContentOpenAI } from "./server/openai-search";
import { PROFICIENCY_FRAMEWORK, PROFICIENCY_LABELS } from "./types";
import type { DepartmentProfile, QuestionType } from "./question-types";
import type { OrgDepartment } from "./org-departments";
import type {
  AnalyticsSpec,
  AssessmentItem,
  Competency,
  CompetencyResult,
  ContentCandidate,
  Feasibility,
  LearningPlan,
  PlanActivity,
  PlanPhase,
  PlanWeek,
  ProficiencyLevel,
  Resource,
  ScormTrack,
} from "./types";
import {
  buildHeuristicPlan,
  buildRationale,
  computeFeasibility,
  computeGapAnalysis,
  phaseForWeeks,
} from "./planner";
import type { PlannerInput } from "./planner";
import { LEVELS, MAX_LEVEL } from "./types";

/**
 * Claude on Amazon Bedrock, through lib/server/bedrock.ts. Nothing in this
 * file talks to an SDK directly: that module owns the endpoint choice, the
 * retry policy, streaming, and the per-tenant usage accounting that a
 * platform billing several clients from one AWS account depends on.
 */
const MODEL = bedrock.modelId;

export const agentAvailable = aiConfigured;

/**
 * Until the repository layer lands (lib/server/db.ts), the running app still
 * serves one organisation out of the JSON store. Every Bedrock call is
 * attributed to this id so `llm_call_log` has a real key to group by the
 * moment the database is wired in, rather than a nullable column bolted on
 * afterwards.
 */
const CURRENT_TENANT =
  process.env.ASCEND_TENANT_ID ?? "11111111-1111-1111-1111-111111111111";

const callContext = (purpose: string) => ({ tenantId: CURRENT_TENANT, purpose });

/* --------------------------- Output schema -------------------------- */

const LEVEL_ENUM = [...LEVELS];

const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "narrative", "rationale", "gapAnalysis", "feasibility", "weeks"],
  properties: {
    title: { type: "string" },
    narrative: { type: "string" },
    rationale: { type: "string" },
    gapAnalysis: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["competencyId", "from", "to", "estimatedHours", "priority", "note"],
        properties: {
          competencyId: { type: "string" },
          from: { type: "integer", enum: LEVEL_ENUM },
          to: { type: "integer", enum: LEVEL_ENUM },
          estimatedHours: { type: "integer" },
          priority: { type: "string", enum: ["critical", "high", "medium"] },
          note: { type: "string" },
        },
      },
    },
    feasibility: {
      type: "object",
      additionalProperties: false,
      required: ["verdict", "requiredHours", "recommendedWeeks", "message", "options"],
      properties: {
        verdict: { type: "string", enum: ["comfortable", "tight", "not-feasible"] },
        requiredHours: { type: "integer" },
        recommendedWeeks: { type: "integer" },
        message: { type: "string" },
        options: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["label", "detail"],
            properties: { label: { type: "string" }, detail: { type: "string" } },
          },
        },
      },
    },
    weeks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "week",
          "phase",
          "theme",
          "focusCompetencyIds",
          "milestone",
          "checkpoint",
          "activities",
        ],
        properties: {
          week: { type: "integer" },
          phase: {
            type: "string",
            enum: ["foundation", "application", "demonstration"],
          },
          theme: { type: "string" },
          focusCompetencyIds: { type: "array", items: { type: "string" } },
          milestone: { type: "string" },
          checkpoint: { type: "string" },
          activities: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["resourceId", "title", "minutes", "competencyId", "rationale"],
              properties: {
                resourceId: { type: "string" },
                title: { type: "string" },
                minutes: { type: "integer" },
                competencyId: { type: "string" },
                rationale: { type: "string" },
              },
            },
          },
        },
      },
    },
  },
} as const;

/* ------------------------------ Prompting -------------------------- */

const SYSTEM = `You are the learning coach inside Ascend, Jazz's learning experience platform. You author personalised learning journeys for named employees.

How you work:
- You start from measured evidence. The assessment result is the baseline, not the learner's self-assessment. Where the two disagree, plan from the measurement and say so.
- You only ever schedule resources from the supplied catalogue, referenced by their exact id. Never invent a resource, a provider, or a URL.
- You are honest about time. If the measured gap cannot be closed in the weeks the learner has asked for at the daily time they have, say "not-feasible", build the journey for the highest-value part that does fit, and give real options. Never quietly produce a plan that cannot work.
- Every journey has three acts, and each week is labelled with the one it belongs to: "foundation" (close the knowledge gaps), "application" (use the skill on real work), "demonstration" (show it where someone can judge it). Foundation weeks come first; a journey of three weeks or more must reach demonstration.
- Sequence deliberately: the diagnosed weak sub-skills first, foundations before advanced material, and practice after new concepts rather than stacking theory.
- Where a SUB-SKILL DIAGNOSIS is given, plan against it rather than against the overall level. Schedule against WEAK and PARTIAL sub-skills. Spend a little time confirming UNPROVEN ones, since the diagnostic never probed them. Do NOT schedule content for a SOLID sub-skill — re-teaching something the evidence shows they can already do is the fastest way to lose someone, and it spends hours they do not have.
- Each activity must fit one sitting at the learner's stated daily minutes. A resource longer than that may be split across sittings: reference the same resourceId each time and mark the part in the title.
- For learning (foundation weeks especially), schedule the real courses, videos, books and articles in the catalogue — Coursera, Udemy, LinkedIn Learning, edX, vendor academies and the like. Items from the provider "Ascend practice" are hosted practice and on-the-job tasks: use them to apply a skill after it has been taught (application and demonstration weeks), never as the only learning for a skill when real material exists.
- Items from the provider "Udemy Business" are in the organisation's licensed library: the learner takes them at no cost. Where one covers the same ground as a paid or subscription item, prefer the Udemy Business one.
- Draw from as many different resources and providers as the catalogue supports. Splitting one course into five parts when four other resources cover the same sub-skills is a worse plan: it gives one provider's framing, one format, and one voice, and a learner who bounces off that course has nothing else. Prefer a different resource over another part of the current one whenever a suitable one exists.
- Vary the format deliberately. A week of five readings is worse than a reading, a video, a course module and a practice task, even when the readings are individually stronger — the mix is what keeps someone going and what makes the skill transfer.
- Where two resources cover the same ground, prefer the higher quality score, then the one whose level band fits the learner more tightly, then the provider that is not already heavily represented in the plan.
- Every week has one or two focus competencies at most, a milestone stated as an observable behaviour, and a checkpoint the platform can re-assess against.
- Weekly load must respect the stated weekly capacity. Going more than 10% over is a planning error.
- The "rationale" field answers "Why this plan?" for the learner in three or four sentences: what the assessment showed, how their time and deadline shaped the structure, and why the sequence is what it is. Write it as an explanation to them, not as a description of your process. Do not describe your own reasoning steps.
- The "title" is a heading, not a summary: at most eight words, no list of competency names, no colon-separated subtitle.
- Write to the learner in second person, plainly, with no filler and no motivational padding.`;

function buildUserPrompt(input: PlannerInput): string {
  const { intake, competencies, resources, results, evaluation } = input;
  const byId = new Map(competencies.map((c) => [c.id, c]));

  const targeted = intake.competencyIds.map((cid) => {
    const c = byId.get(cid);
    const r = results.find((x) => x.competencyId === cid);
    const verdict = evaluation?.find((e) => e.competencyId === cid);
    const target = intake.targetLevels[cid] ?? Math.min(MAX_LEVEL, (r?.effectiveLevel ?? 1) + 1);

    // The sub-skill breakdown, where the diagnostic produced one. Ordered
    // weak-first so the most schedulable information is read first.
    const rank = { weak: 0, partial: 1, unproven: 2, solid: 3 } as const;
    const subSkills = (verdict?.subSkills ?? [])
      .slice()
      .sort((a, b) => rank[a.standing] - rank[b.standing])
      .map(
        (s) =>
          `    · ${s.subSkill} — ${s.standing.toUpperCase()}: ${s.evidence} Needs: ${s.whatToWorkOn}`,
      );

    return [
      `- ${c?.name} (id: ${cid}) — domain ${c?.domain}`,
      `  measured level: ${r?.measuredLevel ?? "n/a"} (${PROFICIENCY_LABELS[(r?.measuredLevel ?? 1) as ProficiencyLevel]}), self-rated: ${r?.selfRatedLevel ?? "n/a"}, planning baseline: ${r?.effectiveLevel ?? 1}`,
      `  measurement confidence: ${Math.round((r?.confidence ?? 0) * 100)}%${r?.overconfident ? " — SELF-RATING OVERSHOOTS MEASUREMENT BY 2+ LEVELS" : ""}`,
      `  target level: ${target} (${PROFICIENCY_LABELS[target as ProficiencyLevel]})`,
      `  behaviour required at target: ${c?.levelDescriptors[String(target)] ?? ""}`,
      verdict ? `  development priority: ${verdict.priority}` : "",
      subSkills.length
        ? `  SUB-SKILL DIAGNOSIS — plan against these, not the overall level:\n${subSkills.join("\n")}`
        : `  demonstrated strengths: ${(r?.strengths ?? []).join("; ") || "none demonstrated"}\n  gaps to close: ${(r?.gaps ?? []).join("; ") || "n/a"}`,
      `  benchmark effort per level: ${c?.hoursPerLevel}h`,
    ]
      .filter(Boolean)
      .join("\n");
  });

  const relevant = resources.filter((r) =>
    r.competencyIds.some((c) => intake.competencyIds.includes(c)),
  );

  const catalogue = relevant.map(
    (r) =>
      `- id: ${r.id} | "${r.title}" | ${r.provider} | ${r.modality} | ${r.minutes} min | levels ${r.levelBand[0]}-${r.levelBand[1]} | quality ${r.quality}/5 | ${r.access}${r.internal ? " | internal Jazz content" : ""} | develops: ${r.competencyIds.join(", ")} | ${r.summary}`,
  );

  return `LEARNER
Role: ${intake.role || "not stated"}

STATED REQUIREMENT (learner's own words)
"${intake.motivation || "No additional context given."}"
Constraints: ${intake.constraints || "none stated"}

TIME AVAILABLE
${intake.minutesPerDay} minutes per day on ${intake.daysPerWeek} days a week — about ${intake.hoursPerWeek} hours per week, ${Math.round(intake.weeks * intake.hoursPerWeek)} hours in total.
Deadline: ${intake.weeks} week${intake.weeks === 1 ? "" : "s"} from now (${intake.deadline}).
Preferred formats: ${(intake.preferredModalities ?? []).join(", ") || "no preference"}

ASSESSMENT RESULTS AND TARGETS
${targeted.join("\n\n")}

RESOURCE CATALOGUE — schedule only from these ids
${catalogue.join("\n")}

Produce the journey. Cover exactly ${intake.weeks} week${intake.weeks === 1 ? "" : "s"} unless the scope has to be narrowed, in which case use however many weeks the narrowed scope genuinely needs and explain that in the feasibility message. Label every week with its phase. No single activity should exceed ${Math.max(20, intake.minutesPerDay)} minutes, and no week should exceed ${Math.round(intake.hoursPerWeek * 60)} minutes in total.`;
}

/* ------------------------------ Validation ------------------------- */

/** Caps a plan heading at something that fits on one line. */
function shortTitle(raw: string): string {
  const clean = raw.trim().replace(/\s+/g, " ");
  if (clean.length <= 72) return clean;
  // Prefer cutting at the subtitle break the model tends to use.
  const split = clean.search(/\s[—:–]\s/);
  if (split > 0 && split <= 72) return clean.slice(0, split).trim();
  return `${clean.slice(0, 69).trimEnd()}…`;
}

/** True when the model's plan is coherent enough to show a learner. */
function isUsable(
  raw: { weeks?: unknown[]; gapAnalysis?: unknown[] },
  matchedActivityRatio: number,
): boolean {
  if (!Array.isArray(raw.weeks) || raw.weeks.length === 0) return false;
  return matchedActivityRatio >= 0.6;
}

function coercePlan(
  raw: Record<string, unknown>,
  input: PlannerInput,
): LearningPlan | null {
  const resourceById = new Map(input.resources.map((r) => [r.id, r]));
  const competencyIds = new Set(input.competencies.map((c) => c.id));

  let proposed = 0;
  let matched = 0;
  let seq = 0;

  const rawWeeks = Array.isArray(raw.weeks) ? raw.weeks : [];
  // Positional phases are the safety net: if the agent omits or invents a phase
  // label, the week still lands in a sensible act of the journey.
  const fallbackPhases = phaseForWeeks(rawWeeks.length || input.intake.weeks);
  const PHASES: PlanPhase[] = ["foundation", "application", "demonstration"];

  const weeks: PlanWeek[] = rawWeeks.map((w, wi) => {
    const week = w as Record<string, unknown>;
    const claimed = String(week.phase) as PlanPhase;
    const phase: PlanPhase = PHASES.includes(claimed)
      ? claimed
      : (fallbackPhases[wi] ?? "application");
    const rawActivities = Array.isArray(week.activities) ? week.activities : [];
    const activities: PlanActivity[] = [];

    for (const a of rawActivities) {
      const act = a as Record<string, unknown>;
      proposed++;
      const resource = resourceById.get(String(act.resourceId));
      if (!resource) continue; // hallucinated id — drop it rather than show a dead link
      matched++;
      seq++;
      const minutes = Number(act.minutes);
      activities.push({
        id: `${input.id}-a${seq}`,
        resourceId: resource.id,
        title: String(act.title || resource.title),
        provider: resource.provider,
        modality: resource.modality,
        minutes:
          Number.isFinite(minutes) && minutes > 0
            ? Math.min(minutes, resource.minutes)
            : resource.minutes,
        competencyId: competencyIds.has(String(act.competencyId))
          ? String(act.competencyId)
          : resource.competencyIds[0],
        url: resource.url,
        scormPackageId: resource.scormPackageId,
        rationale: String(act.rationale || ""),
        status: "not-started",
      });
    }

    const focus = (Array.isArray(week.focusCompetencyIds) ? week.focusCompetencyIds : [])
      .map(String)
      .filter((c) => competencyIds.has(c));

    return {
      week: Number(week.week) || wi + 1,
      phase,
      theme: String(week.theme || `Week ${wi + 1}`),
      focusCompetencyIds: focus.length
        ? focus
        : Array.from(new Set(activities.map((a) => a.competencyId))).slice(0, 2),
      activities,
      milestone: String(week.milestone || ""),
      checkpoint: String(week.checkpoint || ""),
      plannedMinutes: activities.reduce((s, a) => s + a.minutes, 0),
    };
  });

  const ratio = proposed ? matched / proposed : 0;
  if (!isUsable(raw as { weeks?: unknown[] }, ratio)) return null;

  const populated = weeks.filter((w) => w.activities.length > 0);
  if (!populated.length) return null;

  // Gap analysis and feasibility are recomputed locally so the arithmetic the
  // learner sees is ours, not the model's — but the agent's narrative reasoning
  // is kept where it adds judgement the numbers cannot express.
  const gapAnalysis = computeGapAnalysis(input);
  const localFeasibility = computeFeasibility(gapAnalysis, input.intake, input.competencies);

  const rawFeas = (raw.feasibility ?? {}) as Record<string, unknown>;
  const agentVerdict = String(rawFeas.verdict) as Feasibility;
  const verdicts: Feasibility[] = ["comfortable", "tight", "not-feasible"];
  const rank = (v: Feasibility) => verdicts.indexOf(v);
  // Take whichever assessment is more cautious — the agent sees the catalogue's
  // actual content volume, our model sees the framework's benchmark hours.
  const verdict: Feasibility = verdicts.includes(agentVerdict)
    ? verdicts[Math.max(rank(agentVerdict), rank(localFeasibility.verdict))]
    : localFeasibility.verdict;

  const agentOptions = Array.isArray(rawFeas.options)
    ? (rawFeas.options as Record<string, unknown>[])
        .map((o) => ({ label: String(o.label ?? ""), detail: String(o.detail ?? "") }))
        .filter((o) => o.label && o.detail)
    : [];

  const rawGaps = Array.isArray(raw.gapAnalysis)
    ? (raw.gapAnalysis as Record<string, unknown>[])
    : [];

  return {
    id: input.id,
    createdAt: input.createdAt,
    // The agent is asked for a short heading, but a title long enough to
    // wrap three lines makes the plan page look broken, so it is capped here
    // rather than trusted.
    title: shortTitle(String(raw.title || "Personalised learning journey")),
    narrative: String(raw.narrative || ""),
    // The agent's explanation is preferred because it can say things the
    // template cannot; the template covers the case where it omits one.
    rationale:
      String(raw.rationale ?? "").trim() ||
      buildRationale(input, gapAnalysis, localFeasibility, populated),
    adaptations: [],
    status: "active",
    intake: input.intake,
    assessmentRunId: input.assessmentRunId,
    // Keep our levels and hours; adopt the agent's note, which reads better.
    gapAnalysis: gapAnalysis.map((g) => {
      const note = rawGaps.find((x) => String(x.competencyId) === g.competencyId)?.note;
      return note ? { ...g, note: String(note) } : g;
    }),
    feasibility: {
      ...localFeasibility,
      verdict,
      message: String(rawFeas.message || localFeasibility.message),
      options: agentOptions.length ? agentOptions : localFeasibility.options,
    },
    weeks: populated.map((w, i) => ({ ...w, week: i + 1 })),
    totalMinutes: populated.reduce((s, w) => s + w.plannedMinutes, 0),
    authoredBy: "claude",
    model: MODEL,
  };
}

/* ------------------------------ Entry point ------------------------ */

export interface PlanGeneration {
  plan: LearningPlan;
  /** Populated when the agent was skipped or its output was rejected. */
  notice?: string;
}

export async function generatePlan(input: PlannerInput): Promise<PlanGeneration> {
  const fallback = () => buildHeuristicPlan(input);

  if (!agentAvailable()) {
    return {
      plan: fallback(),
      notice:
        "Built with the platform's rule-based planner. Set AWS credentials in .env.local to have the Claude agent author the plan.",
    };
  }

  try {
    const parsed = await structured<Record<string, unknown>>(
      {
        system: SYSTEM,
        prompt: buildUserPrompt(input),
        schema: PLAN_SCHEMA as unknown as Record<string, unknown>,
        // A multi-week plan is the longest generation in the product.
        maxTokens: 32000,
        effort: "high",
      },
      callContext("plan.generate"),
    );

    const plan = coercePlan(parsed, input);
    if (!plan) {
      return {
        plan: fallback(),
        notice:
          "The agent's plan referenced content outside the approved catalogue, so it was rejected. The rule-based planner was used instead.",
      };
    }
    return { plan };
  } catch (error) {
    // Every failure lands the learner on a real plan. The notice says which
    // planner wrote it, because "the AI wrote this" is a claim the product
    // should not make when it didn't.
    const detail = describeError(error);
    const notice = /max_tokens/.test(detail)
      ? "The agent's plan was cut short before it was complete. The rule-based planner was used instead."
      : `The agent could not author this plan (${detail}). The rule-based planner was used instead.`;
    return { plan: fallback(), notice };
  }
}

/* ------------------------------ Skill coach ------------------------ */

export interface CoachContext {
  plan?: LearningPlan;
  competencies: Competency[];
  results: CompetencyResult[];
  /** Where the learner is in the product right now */
  context: Record<string, string | undefined>;
  resource?: Resource;
  competency?: Competency;
  scormTrack?: ScormTrack;
}

export async function coach(question: string, ctx: CoachContext): Promise<string> {
  if (!agentAvailable()) {
    return "Your coach is not configured on this deployment yet. Everything else — your assessments, your journey and SCORM tracking — works without it.";
  }

  const names = new Map(ctx.competencies.map((c) => [c.id, c.name]));
  const baseline = ctx.results.length
    ? ctx.results
        .map(
          (r) =>
            `${names.get(r.competencyId)}: measured ${PROFICIENCY_FRAMEWORK[r.measuredLevel]}, gaps: ${r.gaps.join("; ") || "none recorded"}`,
        )
        .join("\n")
    : "No assessment on record yet.";

  const planSummary = ctx.plan
    ? [
        `Title: ${ctx.plan.title} (${ctx.plan.status}, deadline ${ctx.plan.intake.deadline}, ${ctx.plan.intake.minutesPerDay} min/day)`,
        ...ctx.plan.weeks.map(
          (w) =>
            `Week ${w.week} [${w.phase}] — ${w.theme}: ${w.activities
              .map((a) => `${a.title} (${a.minutes}m, ${a.status})`)
              .join("; ")} | milestone: ${w.milestone}`,
        ),
        ctx.plan.adaptations.length
          ? `Recent adaptations: ${ctx.plan.adaptations.map((a) => a.message).join(" | ")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n")
    : "No active journey.";

  const screen = [
    `Screen: ${ctx.context.screen ?? "unknown"}`,
    ctx.competency
      ? `Competency in view: ${ctx.competency.name} — ${ctx.competency.summary} Sub-skills: ${ctx.competency.subSkills.join(", ")}.`
      : "",
    ctx.resource
      ? `Activity in view: "${ctx.resource.title}" by ${ctx.resource.provider} (${ctx.resource.modality}, ${ctx.resource.minutes} min). ${ctx.resource.summary}`
      : "",
    ctx.scormTrack
      ? `Course tracking: status ${ctx.scormTrack.lessonStatus}${ctx.scormTrack.scoreRaw !== undefined ? `, score ${ctx.scormTrack.scoreRaw}/${ctx.scormTrack.scoreMax ?? 100}` : ""}, ${ctx.scormTrack.attempts} attempt(s).`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const answer = await complete(
      {
        maxTokens: 6000,
        effort: "medium",
        system: `You are the Learning Coach inside Ascend — a personal coach AND tutor for one employee. You do two jobs, and you do whatever they ask within them:

1. TEACH. When they ask you to explain or teach something, actually teach it. Explain the concept from your own knowledge, clearly, with concrete examples, worked steps, and analogies where they help. Go as deep as the question needs — "teach me MLOps" deserves a real lesson, not a pointer back to their plan. End a lesson with one small thing they can do to practise it. If they ask to be quizzed, quiz them. If they ask you to compare, summarise, or work through a problem, do that.

2. COACH. When they ask about their own standing — levels, plan, next step, what to focus on — answer from their record: their measured levels, their journey, their progress.

How you work:
- Help them learn. That is the point of you. Never refuse to teach a topic just because it sits above their current plan or level — if they want to learn ahead, teach it, and you can note where it fits relative to their plan.
- Personalise with their record when it helps ("you tested at Practitioner here, so I'll start one step up"), but treat their record as context, not a fence around what you're allowed to discuss.
- Be honest about the platform, not about the subject: never invent a specific course, provider, link, score or statistic that isn't in their record. Teaching a subject from your own knowledge is exactly what you should do.
- Match length to the task: a sentence for a quick "what's next", a full structured explanation for a teaching request. Use short headings, numbered steps or bullets when they make a lesson easier to follow.
- No motivational filler, no restating the question, no describing your own reasoning. Give the substance.`,
        prompt: `MY RECORD — context to personalise with, NOT a limit on what you may teach.\n\nWHERE I AM IN THE PRODUCT\n${screen}\n\nMY MEASURED BASELINE\n${baseline}\n\nMY ACTIVE JOURNEY\n${planSummary}\n\nMY QUESTION\n${question}`,
      },
      callContext("coach.answer"),
    );

    if (answer.stopReason === "refusal") {
      return "I couldn't answer that one — try rephrasing. I can explain or teach a topic, quiz you, review your plan and levels, or help you prep for your next assessment.";
    }
    return answer.text.trim();
  } catch (error) {
    return `The coach is unreachable right now (${describeError(error)}).`;
  }
}

/* ------------------------------------------------------------------ *
 * Prompt-based analytics
 *
 * The agent's only job is to turn a question into a typed query. Every number
 * the admin sees is computed by src/lib/analytics.ts over the real records.
 * ------------------------------------------------------------------ */

const ANALYTICS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["metric", "dimension", "filters", "chart", "title", "method", "sort", "limit"],
  properties: {
    metric: {
      type: "string",
      enum: [
        "learners",
        "avg_level",
        "measured_competencies",
        "journey_completion",
        "learning_minutes",
        "completions",
        "assessment_attempts",
        "gap_to_target",
      ],
    },
    dimension: {
      type: "string",
      enum: ["competency", "job_role", "department", "level", "week", "none"],
    },
    filters: {
      type: "object",
      additionalProperties: false,
      required: ["competencyIds", "jobRoleIds", "departments"],
      properties: {
        competencyIds: { type: "array", items: { type: "string" } },
        jobRoleIds: { type: "array", items: { type: "string" } },
        departments: { type: "array", items: { type: "string" } },
        minLevel: { type: "integer", enum: LEVEL_ENUM },
      },
    },
    chart: { type: "string", enum: ["bar", "list", "single"] },
    title: { type: "string" },
    method: { type: "string" },
    sort: { type: "string", enum: ["value_desc", "value_asc", "label"] },
    limit: { type: "integer", minimum: 1, maximum: 30 },
  },
} as const;

export interface AnalyticsVocabulary {
  competencies: { id: string; name: string }[];
  jobRoles: { id: string; name: string }[];
  departments: string[];
}

export async function interpretAnalytics(
  question: string,
  vocab: AnalyticsVocabulary,
): Promise<{ spec?: AnalyticsSpec; error?: string }> {
  if (!agentAvailable()) {
    return {
      error:
        "Prompt-based analytics needs AWS credentials for Bedrock. The fixed dashboards below are computed locally and work without them.",
    };
  }

  try {
    const spec = await structured<AnalyticsSpec>(
      {
        maxTokens: 3000,
        effort: "medium",
        // The admin is watching a spinner. This is a constrained translation
        // into a small enum-heavy schema, not a judgement call, so the
        // seconds thinking would cost buy nothing here.
        thinking: false,
        schema: ANALYTICS_SCHEMA as unknown as Record<string, unknown>,
        system: `You translate an L&D leader's question into a query against Ascend's learning records. You never compute or estimate a number — the platform does that.

METRICS
- learners: how many people
- avg_level: average measured proficiency (1-7) from completed assessments
- measured_competencies: count of (person, competency) measurements
- journey_completion: average % of learning-plan activities completed
- learning_minutes: total time recorded against learning activities
- completions: count of completed learning items
- assessment_attempts: how many assessments have been taken
- gap_to_target: average shortfall between a person's measured level and the level their job role requires

DIMENSIONS: competency, job_role, department, level, week (activity over time), none (a single number).

RULES
- Choose the metric that answers the question literally. "Who is weakest at X" -> avg_level dimension competency filtered to X, sort value_asc.
- "Where are our biggest gaps" -> gap_to_target.
- Only use ids from the vocabulary given. Leave a filter array empty rather than guessing an id.
- chart: "single" when dimension is none, "bar" for comparisons, "list" for long rankings.
- title: a short, plain heading (no more than 8 words).
- method: one sentence stating exactly what was measured and over which population, so the reader can trust the number.`,
        prompt: `COMPETENCIES\n${vocab.competencies.map((c) => `${c.id} = ${c.name}`).join("\n")}\n\nJOB ROLES\n${vocab.jobRoles.map((r) => `${r.id} = ${r.name}`).join("\n")}\n\nDEPARTMENTS\n${vocab.departments.join(", ")}\n\nQUESTION\n${question}`,
      },
      callContext("analytics.interpret"),
    );

    // Discard any id the agent invented — a filter on a non-existent id would
    // silently return an empty chart that looks like a real finding.
    const validCompetency = new Set(vocab.competencies.map((c) => c.id));
    const validRole = new Set(vocab.jobRoles.map((r) => r.id));
    spec.filters = {
      competencyIds: (spec.filters.competencyIds ?? []).filter((id) => validCompetency.has(id)),
      jobRoleIds: (spec.filters.jobRoleIds ?? []).filter((id) => validRole.has(id)),
      departments: spec.filters.departments ?? [],
      minLevel: spec.filters.minLevel,
    };
    return { spec };
  } catch (error) {
    if (error instanceof RefusalError) {
      return { error: "That question can't be answered from the learning records." };
    }
    return { error: `The question could not be interpreted (${describeError(error)}).` };
  }
}

/* ------------------------------------------------------------------ *
 * Agentic content discovery
 *
 * Step 1 searches the live web with Claude's server-side search tool.
 * Step 2 normalises what it found into catalogue candidates. Nothing enters
 * the catalogue until an administrator approves it.
 * ------------------------------------------------------------------ */

const CANDIDATES_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["candidates"],
  properties: {
    candidates: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "title",
          "provider",
          "url",
          "modality",
          "minutes",
          "levelFrom",
          "levelTo",
          "summary",
          "rationale",
          "access",
        ],
        properties: {
          title: { type: "string" },
          provider: { type: "string" },
          url: { type: "string" },
          modality: {
            type: "string",
            enum: [
              "Course",
              "Video",
              "Article",
              "Book",
              "Podcast",
              "Practice",
              "Assessment",
              "On-the-job",
              "Coaching",
            ],
          },
          minutes: { type: "integer", minimum: 5, maximum: 2400 },
          levelFrom: { type: "integer", enum: LEVEL_ENUM },
          levelTo: { type: "integer", enum: LEVEL_ENUM },
          summary: { type: "string" },
          rationale: { type: "string" },
          access: { type: "string", enum: ["Free", "Subscription", "Paid"] },
        },
      },
    },
  },
} as const;

export interface DiscoveryRequest {
  competency: Competency;
  levelBand: [ProficiencyLevel, ProficiencyLevel];
  /** Titles already in the catalogue, so the agent does not re-find them */
  existingTitles: string[];
  /** Domains the organisation has licences for, if any */
  preferredProviders?: string[];
  maxResults: number;
  /**
   * Administrator-configured source rules. Enforced inside the fetch tool,
   * not in the prompt — a whitelist the model is merely told about is a
   * suggestion, and this one has to hold.
   */
  guardrails?: CrawlerGuardrails;
}

export async function discoverContent(
  request: DiscoveryRequest,
): Promise<{ candidates: Omit<ContentCandidate, "id" | "status" | "discoveredAt" | "competencyIds">[]; sources: string[]; notice?: string }> {
  if (!agentAvailable()) {
    return { candidates: [], sources: [], notice: "Content discovery needs an AI provider configured." };
  }
  if (!openaiSearchConfigured() && !nativeSearchConfigured() && !searchConfigured()) {
    // Deliberately not "let the model recall some courses". This fills a
    // catalogue an organisation spends training budget against, and a
    // plausible course that does not exist is worse than an empty result,
    // because nobody audits a catalogue that looks full.
    return {
      candidates: [],
      sources: [],
      notice:
        "Content discovery needs web search. On OpenAI it uses the search API automatically; otherwise set ANTHROPIC_API_KEY for Claude's web search, or BRAVE_SEARCH_API_KEY / SERPER_API_KEY for the built-in crawler. Without one, there is no way to verify a course exists, and discovery will not guess.",
    };
  }

  const {
    competency,
    levelBand,
    existingTitles,
    preferredProviders,
    maxResults,
    guardrails = {},
  } = request;

  const sources = new Set<string>();
  const blocked: string[] = [];

  try {
    // OpenAI search first when it's the active provider, then Claude-native,
    // then the self-coded crawler. Each returns the same curation notes.
    const findings = openaiSearchConfigured()
      ? await viaOpenAISearch()
      : nativeSearchConfigured()
        ? await viaClaudeSearch()
        : await viaOwnCrawler();

    if (!findings.trim()) {
      return { candidates: [], sources: [...sources], notice: "The search returned nothing usable." };
    }

    const parsed = await shapeIntoRows(findings);

    const seen = new Set(existingTitles.map((t) => t.toLowerCase()));
    const candidates = parsed.candidates
      .filter((c) => c.url && /^https?:\/\//i.test(c.url))
      .filter((c) => !seen.has(c.title.toLowerCase()))
      .slice(0, maxResults)
      .map((c) => ({
        title: c.title,
        provider: c.provider,
        url: c.url,
        modality: c.modality,
        minutes: c.minutes,
        levelBand: [
          Math.min(c.levelFrom, c.levelTo) as ProficiencyLevel,
          Math.max(c.levelFrom, c.levelTo) as ProficiencyLevel,
        ] as [ProficiencyLevel, ProficiencyLevel],
        summary: c.summary,
        rationale: c.rationale,
        access: c.access,
        sources: [...sources].slice(0, 12),
      }));

    const blockedNote = blocked.length
      ? ` ${blocked.length} page${blocked.length === 1 ? " was" : "s were"} refused by the crawler guardrails.`
      : "";

    return {
      candidates,
      sources: [...sources],
      notice: candidates.length
        ? blockedNote.trim() || undefined
        : `The search found nothing that isn't already in the catalogue.${blockedNote}`,
    };
  } catch (error) {
    if (error instanceof RefusalError) {
      return { candidates: [], sources: [...sources], notice: "The search request was declined." };
    }
    return {
      candidates: [],
      sources: [...sources],
      notice: `Discovery could not run (${describeError(error)}).`,
    };
  }

  /**
   * OpenAI's web search, on the OpenAI provider. The search runs on OpenAI's
   * infrastructure and citations come back as annotations — see
   * lib/server/openai-search.ts.
   */
  async function viaOpenAISearch(): Promise<string> {
    const result = await searchForContentOpenAI({
      competency,
      levelBand,
      existingTitles,
      preferredProviders,
      maxResults,
      allowedDomains: guardrails.allowedHosts,
      blockedDomains: guardrails.blockedHosts,
    });
    for (const url of result.sources) sources.add(url);
    console.info(
      `[discovery] ${competency.id}: OpenAI search, ${result.sources.length} sources`,
    );
    return result.notes;
  }

  /**
   * Claude's own web search, on the first-party API. Bedrock rejects the
   * server-side search tools outright, so this is the one call that does not
   * go through it — see lib/server/websearch.ts.
   */
  async function viaClaudeSearch(): Promise<string> {
    const result = await searchForContent({
      competency,
      levelBand,
      existingTitles,
      preferredProviders,
      maxResults,
      allowedDomains: guardrails.allowedHosts,
      blockedDomains: guardrails.blockedHosts,
    });
    for (const url of result.sources) sources.add(url);
    console.info(
      `[discovery] ${competency.id}: ${result.searches} searches, ${result.sources.length} sources`,
    );
    return result.notes;
  }

  /**
   * The alternative: search and fetch functions we implement, driven by the
   * self-coded loop. Used when there is a search-provider key but no
   * ANTHROPIC_API_KEY. The guardrails live in the tool bodies rather than in
   * the prompt, so the model cannot reason its way past them.
   */
  async function viaOwnCrawler(): Promise<string> {
    const brief = `Find learning content that develops "${competency.name}" for someone moving from ${PROFICIENCY_LABELS[levelBand[0]]} (level ${levelBand[0]}) to ${PROFICIENCY_LABELS[levelBand[1]]} (level ${levelBand[1]}).

WHAT THE COMPETENCY MEANS HERE
${competency.summary}
Sub-skills: ${competency.subSkills.join(", ")}
Level ${levelBand[0]} looks like: ${competency.levelDescriptors[levelBand[0]]}
Level ${levelBand[1]} looks like: ${competency.levelDescriptors[levelBand[1]]}

CONSTRAINTS
- Use search_web to find candidates, then fetch_page on the most promising to confirm the title, provider and length before reporting it.
${preferredProviders?.length ? `- The organisation licenses these providers, so prefer them: ${preferredProviders.join(", ")}.\n` : ""}- Do not return anything already in our catalogue: ${existingTitles.slice(0, 60).join("; ") || "(catalogue is empty)"}
- Aim for ${maxResults} genuinely different items across formats.
- Report only what a page you actually fetched supports. If you could not confirm an item, leave it out and say so.

When you are done, list what you found with its provider, its URL, roughly how long it takes, and why it suits this level band.`;

    const run = await runAgent(
      {
        system:
          "You are Ascend's content curator for a corporate L&D catalogue. Search for learning content and open the pages you intend to recommend. You report only what a fetched page actually supports — never an invented course, provider, URL or duration. If a fetch is refused, move on rather than reporting the item.",
        messages: [{ role: "user", content: brief }],
        maxTokens: 8000,
        effort: "medium",
        maxIterations: 10,
        tools: [
          {
            name: "search_web",
            description:
              "Search the web for learning content. Call this first, and again with different wording if the first results are thin.",
            inputSchema: {
              type: "object",
              properties: {
                query: { type: "string", description: "The search query." },
                limit: { type: "integer", minimum: 1, maximum: 10 },
              },
              required: ["query"],
            },
            run: async (input) => {
              const hits = await searchWeb(String(input.query), Math.min(Number(input.limit) || 8, 10));
              for (const hit of hits) sources.add(hit.url);
              return hits;
            },
          },
          {
            name: "fetch_page",
            description:
              "Open one search result and read it. Call this before recommending anything, to confirm the item exists and matches its description.",
            inputSchema: {
              type: "object",
              properties: { url: { type: "string", description: "Absolute http(s) URL." } },
              required: ["url"],
            },
            run: async (input) => {
              const url = String(input.url);
              try {
                const page = await fetchPage(url, guardrails);
                sources.add(page.url);
                return page;
              } catch (error) {
                if (error instanceof BlockedUrlError) blocked.push(url);
                throw error;
              }
            },
          },
        ],
      },
      callContext("discovery.search"),
    );
    return run.text.trim();
  }

  /** Turns curation notes into catalogue rows the admin can approve. */
  async function shapeIntoRows(findings: string) {
    return structured<{
      candidates: {
        title: string;
        provider: string;
        url: string;
        modality: ContentCandidate["modality"];
        minutes: number;
        levelFrom: ProficiencyLevel;
        levelTo: ProficiencyLevel;
        summary: string;
        rationale: string;
        access: ContentCandidate["access"];
      }[];
    }>(
      {
        maxTokens: 8000,
        effort: "medium",
        schema: CANDIDATES_SCHEMA as unknown as Record<string, unknown>,
        system:
          "You convert curation notes into catalogue rows. Include an item only if the notes name a real title, provider and URL. Drop anything vague. summary: one sentence on what the learner gets. rationale: one sentence on why it fits this competency at this level. Never widen the level band beyond what the notes support.",
        prompt: `COMPETENCY: ${competency.name} (levels ${levelBand[0]}-${levelBand[1]})\n\nCURATION NOTES\n${findings}\n\nSOURCES SEEN\n${[...sources].slice(0, 40).join("\n")}`,
      },
      callContext("discovery.shape"),
    );
  }
}

/* ------------------------------------------------------------------ *
 * Dynamic assessment authoring
 * ------------------------------------------------------------------ */

/**
 * Items for the bank: each request is a format at a level, written for a
 * department's kind of work.
 *
 * This is the same per-question generator the candidate-facing paper uses,
 * so a bank item and a run-time item are written to one standard. Items are
 * written concurrently, so the request costs roughly what its slowest item
 * does rather than the sum.
 */
export async function generateAssessmentItems(input: {
  competency: Competency;
  requests: { type: QuestionType; difficulty: ProficiencyLevel }[];
  department: DepartmentProfile;
  orgDepartment?: OrgDepartment;
  existingPrompts: string[];
  bank: AssessmentItem[];
}): Promise<{ items: AssessmentItem[]; notice?: string }> {
  if (!agentAvailable()) {
    return {
      items: [],
      notice: "Generating new assessment items needs an AI provider configured in .env.local.",
    };
  }

  const { competency, requests, department, orgDepartment, existingPrompts, bank } = input;
  const asked = requests.length;
  if (!asked) return { items: [], notice: "Choose how many items to write." };

  try {
    const items = await generateItemSet(
      competency,
      requests,
      department,
      { tenantId: CURRENT_TENANT },
      existingPrompts,
      bank,
      orgDepartment,
    );

    if (!items.length) {
      return {
        items: [],
        notice: "Every item that came back duplicated the existing bank or failed validation.",
      };
    }
    // Say so rather than quietly returning four when five were asked for: the
    // shortfall is the administrator's to decide about, not ours to hide.
    const short = asked - items.length;
    return {
      items,
      notice: short > 0
        ? `${short} of the ${asked} items asked for were dropped — they duplicated the bank or failed validation. Run it again to top up.`
        : undefined,
    };
  } catch (error) {
    if (error instanceof RefusalError) {
      return { items: [], notice: "The request to write items was declined." };
    }
    return { items: [], notice: `Item generation could not run (${describeError(error)}).` };
  }
}
