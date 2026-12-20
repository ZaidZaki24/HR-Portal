import { PHASE_TITLES, PROFICIENCY_LABELS } from "./types";
import type {
  CompetencyEvaluation,
  Competency,
  CompetencyResult,
  Feasibility,
  LearningPlan,
  PlanActivity,
  PlanIntake,
  PlanPhase,
  PlanWeek,
  ProficiencyLevel,
  Resource,
  ResourceModality,
} from "./types";
import { MAX_LEVEL } from "./types";

export interface PlannerInput {
  id: string;
  createdAt: string;
  intake: PlanIntake;
  results: CompetencyResult[];
  competencies: Competency[];
  resources: Resource[];
  assessmentRunId: string;
  /**
   * The agent's per-sub-skill reading of the diagnostic. This is what makes a
   * plan targeted rather than generic: "level 2 of 5" says teach the whole
   * competency, whereas "solid on data storytelling, weak on causal design,
   * never probed on statistical reasoning" says exactly what to schedule and,
   * more usefully, what to skip.
   */
  evaluation?: CompetencyEvaluation[];
}

const byId = <T extends { id: string }>(arr: T[]) => new Map(arr.map((x) => [x.id, x]));

/* ------------------------------- Phases ---------------------------- */

/**
 * A learning journey has three acts: learn it, use it, prove it. Weeks are
 * allocated proportionally, with demonstration always getting at least one week
 * once the journey is long enough to have one.
 */
export function phaseForWeeks(totalWeeks: number): PlanPhase[] {
  if (totalWeeks <= 1) return ["foundation"];
  if (totalWeeks === 2) return ["foundation", "application"];
  const foundation = Math.max(1, Math.round(totalWeeks * 0.4));
  const demonstration = Math.max(1, Math.round(totalWeeks * 0.2));
  const application = Math.max(1, totalWeeks - foundation - demonstration);
  const out: PlanPhase[] = [];
  for (let i = 0; i < foundation; i++) out.push("foundation");
  for (let i = 0; i < application; i++) out.push("application");
  for (let i = 0; i < demonstration; i++) out.push("demonstration");
  return out.slice(0, totalWeeks);
}

/** Which phase a given format naturally belongs to. */
const PHASE_OF_MODALITY: Record<ResourceModality, PlanPhase> = {
  Course: "foundation",
  Interactive: "foundation",
  Article: "foundation",
  Video: "foundation",
  Book: "foundation",
  Podcast: "foundation",
  SCORM: "foundation",
  Practice: "application",
  Lab: "application",
  Coaching: "demonstration",
  "On-the-job": "demonstration",
  Assessment: "demonstration",
};

/* ------------------------- Gap & feasibility ------------------------ */

export function computeGapAnalysis(input: PlannerInput): LearningPlan["gapAnalysis"] {
  const comps = byId(input.competencies);
  return input.intake.competencyIds.map((cid) => {
    const comp = comps.get(cid);
    const result = input.results.find((r) => r.competencyId === cid);
    const from = (result?.effectiveLevel ?? 1) as ProficiencyLevel;
    const to = (input.intake.targetLevels[cid] ?? Math.min(MAX_LEVEL, from + 1)) as ProficiencyLevel;
    const climb = Math.max(0, to - from);

    // Each successive level costs more than the last — 4→5 is not 1→2.
    const surcharge = 1 + Math.max(0, (from + to) / 2 - 3) * 0.25;
    const base = comp?.hoursPerLevel ?? 20;
    const estimatedHours = Math.round(climb * base * surcharge);

    const priority: "critical" | "high" | "medium" =
      climb >= 2 ? "critical" : climb === 1 ? "high" : "medium";

    let note: string;
    if (climb === 0) {
      note = `Already at ${PROFICIENCY_LABELS[to]}. This plan consolidates and covers the sub-skills the assessment did not probe.`;
    } else if (result && result.confidence < 0.55) {
      note = `Measurement confidence ${Math.round(result.confidence * 100)}%. A checkpoint early in the plan firms this up.`;
    } else {
      note = `${climb} level${climb > 1 ? "s" : ""} to close. Weakest areas: ${(result?.gaps ?? []).slice(0, 2).join(", ") || "n/a"}.`;
    }

    return { competencyId: cid, from, to, estimatedHours, priority, note };
  });
}

export function computeFeasibility(
  gapAnalysis: LearningPlan["gapAnalysis"],
  intake: PlanIntake,
  competencies: Competency[],
): LearningPlan["feasibility"] {
  const comps = byId(competencies);
  const requiredHours = gapAnalysis.reduce((s, g) => s + g.estimatedHours, 0);
  const availableHours = Math.round(intake.weeks * intake.hoursPerWeek);
  const ratio = availableHours > 0 ? requiredHours / availableHours : Infinity;

  const verdict: Feasibility =
    requiredHours === 0
      ? "comfortable"
      : ratio <= 0.85
        ? "comfortable"
        : ratio <= 1.15
          ? "tight"
          : "not-feasible";

  const recommendedWeeks = Math.max(
    1,
    Math.ceil(requiredHours / Math.max(1, intake.hoursPerWeek)),
  );

  const options: { label: string; detail: string }[] = [];
  if (verdict === "not-feasible") {
    const sorted = [...gapAnalysis].sort((a, b) => a.estimatedHours - b.estimatedHours);
    const affordable: string[] = [];
    let budget = availableHours;
    for (const g of sorted) {
      if (g.estimatedHours > 0 && g.estimatedHours <= budget) {
        affordable.push(comps.get(g.competencyId)?.name ?? g.competencyId);
        budget -= g.estimatedHours;
      }
    }
    options.push({
      label: `Keep ${intake.weeks} weeks, narrow the scope`,
      detail: affordable.length
        ? `Take ${affordable.join(" and ")} to target in ${intake.weeks} weeks and start a second journey for the rest.`
        : `Even one competency does not fit ${intake.weeks} weeks at ${intake.minutesPerDay} min/day. Aim for a single level on the highest-priority competency.`,
    });
    options.push({
      label: `Keep the scope, extend to ${recommendedWeeks} weeks`,
      detail: `At ${intake.minutesPerDay} min/day across ${intake.daysPerWeek} days, the full scope needs about ${recommendedWeeks} weeks.`,
    });
    const neededPerDay = Math.ceil(
      (requiredHours * 60) / Math.max(1, intake.weeks * intake.daysPerWeek),
    );
    options.push({
      label: `Keep both, raise to ${neededPerDay} min/day`,
      detail:
        neededPerDay > 150
          ? `That is ${Math.round(neededPerDay / 60)} hours a day, which is not realistic alongside a full role. Only viable as a formal secondment.`
          : `Requires agreement with your manager to protect ${neededPerDay} minutes on ${intake.daysPerWeek} days a week.`,
    });
  } else if (verdict === "tight") {
    options.push({
      label: "Protect the time now",
      detail: `You have ${availableHours}h against an estimated ${requiredHours}h. This works only if the sessions are genuinely in your calendar.`,
    });
    options.push({
      label: "Add a buffer week",
      detail: "Recommended if you carry month-end load or travel in this period.",
    });
  }

  const covered = requiredHours > 0 ? Math.round((availableHours / requiredHours) * 100) : 100;

  const message =
    requiredHours === 0
      ? `You already meet the targets you set, so there is no gap to close. This is a consolidation journey covering the sub-skills the assessment did not probe — deliberately shorter than the ${intake.weeks} weeks you asked for. Raise a target level for a development plan instead.`
      : verdict === "comfortable"
        ? `Achievable. About ${requiredHours}h of development against ${availableHours}h available over ${intake.weeks} weeks — roughly ${Math.round(ratio * 100)}% of your capacity, leaving room for practice and a bad week.`
        : verdict === "tight"
          ? `Feasible but tight. About ${requiredHours}h needed against ${availableHours}h available, or ${Math.round(ratio * 100)}% of your capacity. There is no slack.`
          : `Not achievable as stated. The measured gaps need roughly ${requiredHours}h, but ${intake.weeks} weeks at ${intake.minutesPerDay} min/day gives ${availableHours}h — about ${covered}% of what is required. The journey below is built to the highest-value part that does fit.`;

  return { verdict, requiredHours, availableHours, recommendedWeeks, message, options };
}

/* --------------------------- Resource fit -------------------------- */

function scoreResource(
  resource: Resource,
  gap: LearningPlan["gapAnalysis"][number],
  intake: PlanIntake,
  totalCapacityMinutes: number,
): number {
  let score = resource.quality * 3;

  // A resource the learner cannot realistically finish inside the journey is
  // worse than a shorter one: they get three chapters of a ten-chapter book and
  // no closed loop. Anything over 40% of total capacity is effectively excluded.
  if (resource.minutes > totalCapacityMinutes * 0.4) score -= 30;

  const [lo, hi] = resource.levelBand;
  const overlapLo = Math.max(lo, gap.from);
  const overlapHi = Math.min(hi, Math.max(gap.to, gap.from + 1));
  score += Math.max(0, overlapHi - overlapLo + 1) * 2;

  if (hi < gap.from) score -= 8; // already below the learner
  // Readiness: material starting more than one level above where they tested is
  // the wrong entry point, however good it is.
  if (lo > gap.from + 1) score -= 7;

  if ((intake.preferredModalities ?? []).includes(resource.modality)) score += 5;
  if (resource.access === "Free") score += 2;
  if (resource.internal) score += 2;
  if (resource.brief) score += 2; // we host the content, so it is genuinely deliverable
  if (gap.priority === "critical" && resource.quality === 5) score += 2;

  // Short sessions matter when the learner has a small daily window.
  if (intake.minutesPerDay <= 20 && resource.minutes <= 30) score += 3;
  if (intake.weeks <= 4 && resource.minutes > 600) score -= 4;

  return score;
}

/* ------------------------------ Chunking --------------------------- */

interface Chunk {
  resource: Resource;
  minutes: number;
  part?: [number, number];
}

/** Splits long resources into sessions that fit the learner's daily window. */
function chunk(resource: Resource, sessionMinutes: number): Chunk[] {
  const maxChunk = Math.max(15, sessionMinutes);
  if (resource.minutes <= maxChunk) return [{ resource, minutes: resource.minutes }];
  const parts = Math.ceil(resource.minutes / maxChunk);
  const per = Math.round(resource.minutes / parts);
  return Array.from({ length: parts }, (_, i) => ({
    resource,
    minutes: i === parts - 1 ? resource.minutes - per * (parts - 1) : per,
    part: [i + 1, parts] as [number, number],
  }));
}

type PhaseQueues = Record<PlanPhase, Chunk[]>;
const PHASE_ORDER: PlanPhase[] = ["foundation", "application", "demonstration"];

/**
 * When a week's own phase runs dry, which phase to borrow from. A foundation
 * week never borrows demonstration work — it is better to leave the week light
 * than to ask someone to demonstrate a skill they have not learned yet.
 */
const PHASE_FALLBACK: Record<PlanPhase, PlanPhase[]> = {
  foundation: ["foundation", "application"],
  application: ["application", "foundation", "demonstration"],
  demonstration: ["demonstration", "application"],
};

/* ------------------------------- Plan ------------------------------ */

/**
 * The heading for a rule-based plan: weeks, the competency with the largest
 * measured gap, and a count of the others. The agent writes its own title
 * when it authors a plan; this is the fallback path's.
 */
function planTitle(
  weeks: number,
  gapAnalysis: LearningPlan["gapAnalysis"],
  comps: Map<string, Competency>,
): string {
  const ranked = [...gapAnalysis].sort((a, b) => b.to - b.from - (a.to - a.from));
  const lead = ranked.find((g) => g.to > g.from) ?? ranked[0];
  const leadName = lead ? comps.get(lead.competencyId)?.name : undefined;
  if (!leadName) return `${weeks}-week learning journey`;

  const others = gapAnalysis.length - 1;
  return others > 0
    ? `${weeks}-week journey — ${leadName} +${others} more`
    : `${weeks}-week journey — ${leadName}`;
}

export function buildHeuristicPlan(input: PlannerInput): LearningPlan {
  const { intake, competencies, resources } = input;
  const comps = byId(competencies);
  const gapAnalysis = computeGapAnalysis(input);
  const feasibility = computeFeasibility(gapAnalysis, intake, competencies);

  const weekCapacity = Math.max(30, Math.round(intake.hoursPerWeek * 60));
  const totalCapacityMinutes = weekCapacity * intake.weeks;
  // One activity should fit one sitting.
  const sessionMinutes = Math.max(15, intake.minutesPerDay);

  // Critical gaps first, largest climb first.
  const ordered = [...gapAnalysis].sort(
    (a, b) =>
      ({ critical: 0, high: 1, medium: 2 })[a.priority] -
        ({ critical: 0, high: 1, medium: 2 })[b.priority] ||
      b.estimatedHours - a.estimatedHours,
  );

  // Per-competency queues, split by the phase each resource belongs to.
  // `claimed` stops a resource tagged to two competencies being scheduled twice.
  const queues = new Map<string, PhaseQueues>();
  const claimed = new Set<string>();
  for (const gap of ordered) {
    const targetMinutes =
      gap.estimatedHours > 0
        ? Math.max(weekCapacity, gap.estimatedHours * 60 * 0.8)
        : Math.round(weekCapacity * 0.6);

    const chosen: { resource: Resource; score: number }[] = [];
    let allocated = 0;
    const candidates = resources
      .filter((r) => r.competencyIds.includes(gap.competencyId))
      .map((r) => ({ resource: r, score: scoreResource(r, gap, intake, totalCapacityMinutes) }))
      .sort((a, b) => b.score - a.score || a.resource.minutes - b.resource.minutes);

    for (const candidate of candidates) {
      if (allocated >= targetMinutes) break;
      if (claimed.has(candidate.resource.id)) continue;
      claimed.add(candidate.resource.id);
      chosen.push(candidate);
      allocated += candidate.resource.minutes;
    }

    // Make sure the journey can actually reach a demonstration phase: pull in the
    // best application and demonstration item even if the budget ran out.
    for (const phase of ["application", "demonstration"] as PlanPhase[]) {
      const has = chosen.some((c) => PHASE_OF_MODALITY[c.resource.modality] === phase);
      if (has) continue;
      const best = candidates.find(
        (c) => PHASE_OF_MODALITY[c.resource.modality] === phase && !claimed.has(c.resource.id),
      );
      if (best) {
        claimed.add(best.resource.id);
        chosen.push(best);
      }
    }

    const q: PhaseQueues = { foundation: [], application: [], demonstration: [] };
    for (const phase of PHASE_ORDER) {
      chosen
        .filter((c) => PHASE_OF_MODALITY[c.resource.modality] === phase)
        // Within a phase, work upwards through the levels.
        .sort(
          (a, b) =>
            a.resource.levelBand[0] - b.resource.levelBand[0] || b.score - a.score,
        )
        .forEach((c) => q[phase].push(...chunk(c.resource, sessionMinutes)));
    }
    queues.set(gap.competencyId, q);
  }

  const remaining = (cid: string) => {
    const q = queues.get(cid);
    return q ? q.foundation.length + q.application.length + q.demonstration.length : 0;
  };

  const phases = phaseForWeeks(intake.weeks);
  const weeks: PlanWeek[] = [];
  let activitySeq = 0;

  for (let w = 1; w <= intake.weeks; w++) {
    const withWork = ordered.filter((g) => remaining(g.competencyId) > 0);
    if (!withWork.length) break;

    const phase = phases[w - 1] ?? "application";
    // At most two competencies a week, so the learner is not context-switching.
    const focus = withWork.slice(0, Math.min(2, withWork.length));
    const activities: PlanActivity[] = [];
    const placedResources = new Set<string>();
    let used = 0;

    /** Draw the next chunk for a competency, preferring this week's phase. */
    const draw = (cid: string, allowRepeat: boolean): Chunk | null => {
      const q = queues.get(cid);
      if (!q) return null;
      for (const p of PHASE_FALLBACK[phase]) {
        const next = q[p][0];
        if (!next) continue;
        if (!allowRepeat && next.part && placedResources.has(next.resource.id)) continue;
        if (used + next.minutes > weekCapacity * 1.08 && activities.length) continue;
        q[p].shift();
        return next;
      }
      return null;
    };

    const fill = (allowRepeat: boolean) => {
      let guard = 0;
      while (used < weekCapacity * 0.95 && guard < 40) {
        guard++;
        let placed = false;
        for (const gap of focus) {
          const next = draw(gap.competencyId, allowRepeat);
          if (!next) continue;
          placedResources.add(next.resource.id);
          used += next.minutes;
          activitySeq++;
          const comp = comps.get(gap.competencyId);
          const subSkill =
            input.results.find((r) => r.competencyId === gap.competencyId)?.gaps[0] ??
            comp?.subSkills[0] ??
            comp?.name ??
            "";
          activities.push({
            id: `${input.id}-a${activitySeq}`,
            resourceId: next.resource.id,
            title: next.part
              ? `${next.resource.title} — Part ${next.part[0]} of ${next.part[1]}`
              : next.resource.title,
            provider: next.resource.provider,
            modality: next.resource.modality,
            minutes: next.minutes,
            competencyId: gap.competencyId,
            url: next.resource.url,
            scormPackageId: next.resource.scormPackageId,
            rationale: rationaleFor(next.resource, phase, subSkill, gap.to),
            status: "not-started",
          });
          placed = true;
        }
        if (!placed) break;
      }
    };

    fill(false);
    if (used < weekCapacity * 0.7) fill(true);
    if (!activities.length) break;

    const primary = comps.get(focus[0].competencyId);
    const secondary = focus[1] ? comps.get(focus[1].competencyId) : undefined;

    weeks.push({
      week: w,
      phase,
      theme: secondary ? `${primary?.name} + ${secondary?.name}` : (primary?.name ?? ""),
      focusCompetencyIds: focus.map((f) => f.competencyId),
      activities,
      milestone: "",
      checkpoint:
        w === intake.weeks
          ? "Final re-assessment across every competency in this journey. Your measured level updates from the result."
          : `Short ${focus.length * 4}-question checkpoint on ${focus
              .map((f) => comps.get(f.competencyId)?.name)
              .join(" and ")}.`,
      plannedMinutes: used,
    });
  }

  applyMilestones(weeks, gapAnalysis, comps, input.results);

  const totalMinutes = weeks.reduce((s, wk) => s + wk.plannedMinutes, 0);
  const names = intake.competencyIds
    .map((c) => comps.get(c)?.name)
    .filter(Boolean)
    .join(", ");

  const narrative =
    feasibility.requiredHours === 0
      ? `You already meet your targets for ${names}, so this is a ${weeks.length}-week consolidation journey rather than a development one.`
      : feasibility.verdict === "not-feasible"
        ? `A ${weeks.length}-week journey through ${names}, built to what ${intake.minutesPerDay} minutes a day actually buys. Read the timing note before you commit — this is the highest-value part of your ask, not all of it.`
        : `A ${weeks.length}-week journey taking you from your measured level to target across ${names}, at ${intake.minutesPerDay} minutes a day.`;

  return {
    id: input.id,
    createdAt: input.createdAt,
    // A title, not a manifest. Joining every competency name produced
    // headings that ran past the width of the page and told the learner
    // nothing the plan does not already show; the gap analysis lists what is
    // covered. Name the biggest gap, count the rest.
    title: planTitle(weeks.length, gapAnalysis, comps),
    narrative,
    rationale: buildRationale(input, gapAnalysis, feasibility, weeks),
    intake,
    assessmentRunId: input.assessmentRunId,
    gapAnalysis,
    feasibility,
    weeks,
    totalMinutes,
    authoredBy: "heuristic",
    adaptations: [],
    status: "active",
  };
}

/* ---------------------------- Copy helpers ------------------------- */

function rationaleFor(
  resource: Resource,
  phase: PlanPhase,
  subSkill: string,
  target: ProficiencyLevel,
): string {
  if (phase === "foundation") {
    return `Closes the knowledge gap on ${subSkill.toLowerCase()} before you apply it.`;
  }
  if (phase === "application") {
    return resource.brief
      ? `Applies ${subSkill.toLowerCase()} to your own live work, which is where it actually sticks.`
      : `Moves ${subSkill.toLowerCase()} from understood to practised.`;
  }
  return `Evidence for ${PROFICIENCY_LABELS[target]} level — something you can point a manager at.`;
}

/** Milestones progress: sub-skill gaps early, the target descriptor at the end. */
function applyMilestones(
  weeks: PlanWeek[],
  gapAnalysis: LearningPlan["gapAnalysis"],
  comps: Map<string, Competency>,
  results: CompetencyResult[],
) {
  const primaryWeeks = new Map<string, PlanWeek[]>();
  for (const week of weeks) {
    const primary = week.focusCompetencyIds[0];
    if (!primary) continue;
    primaryWeeks.set(primary, [...(primaryWeeks.get(primary) ?? []), week]);
  }

  for (const [competencyId, list] of primaryWeeks) {
    const gap = gapAnalysis.find((g) => g.competencyId === competencyId);
    const comp = comps.get(competencyId);
    if (!gap || !comp) continue;

    const diagnosed = results.find((r) => r.competencyId === competencyId)?.gaps;
    const focusSkills = diagnosed?.length ? diagnosed : comp.subSkills;
    const perWeek = Math.max(1, Math.ceil(focusSkills.length / Math.max(1, list.length - 1)));

    list.forEach((week, i) => {
      if (i === list.length - 1) {
        week.milestone = `Target reached — demonstrable ${PROFICIENCY_LABELS[gap.to]} behaviour: ${comp.levelDescriptors[String(gap.to)]}`;
        return;
      }
      const slice = focusSkills.slice(i * perWeek, i * perWeek + perWeek);
      if (slice.length) {
        week.milestone = `Working confidently on ${slice.join(" and ")}.`;
        return;
      }
      const skill = focusSkills[i % focusSkills.length];
      const lead = week.activities[0]?.title.replace(/\s+—\s+Part \d+ of \d+$/, "");
      week.milestone = lead
        ? `${skill} applied in practice: finish "${lead}" and be able to walk a colleague through it.`
        : `${skill} moving towards ${PROFICIENCY_LABELS[gap.to]} level.`;
    });
  }

  for (const week of weeks) {
    if (!week.milestone) {
      week.milestone = `Complete this week's activities and be able to explain what you took from each.`;
    }
  }
}

/** The "Why this plan?" explanation — concise, user-facing, no internal reasoning. */
export function buildRationale(
  input: PlannerInput,
  gapAnalysis: LearningPlan["gapAnalysis"],
  feasibility: LearningPlan["feasibility"],
  weeks: PlanWeek[],
): string {
  const comps = byId(input.competencies);
  const { intake } = input;

  const worst = [...gapAnalysis].sort((a, b) => b.estimatedHours - a.estimatedHours)[0];
  const worstResult = input.results.find((r) => r.competencyId === worst?.competencyId);
  const worstName = comps.get(worst?.competencyId ?? "")?.name ?? "this competency";
  const gapList = (worstResult?.gaps ?? []).slice(0, 2).join(" and ").toLowerCase();

  const counts = weeks.reduce<Record<PlanPhase, number>>(
    (acc, w) => ({ ...acc, [w.phase]: (acc[w.phase] ?? 0) + 1 }),
    { foundation: 0, application: 0, demonstration: 0 },
  );

  const parts: string[] = [];

  parts.push(
    gapList
      ? `Your assessment showed the gap in ${worstName} sits specifically in ${gapList}, rather than in the fundamentals.`
      : `Your assessment set the starting point for ${worstName}, and this journey works from that rather than from a self-rating.`,
  );

  parts.push(
    `Because you have ${intake.minutesPerDay} minutes a day across ${intake.daysPerWeek} days and ${intake.weeks} week${intake.weeks === 1 ? "" : "s"}, every activity is sized to one sitting.`,
  );

  const shape: string[] = [];
  if (counts.foundation)
    shape.push(
      `${counts.foundation} week${counts.foundation === 1 ? "" : "s"} closing the knowledge gaps`,
    );
  if (counts.application)
    shape.push(
      `${counts.application} applying the skill to your own work`,
    );
  if (counts.demonstration)
    shape.push(
      `${counts.demonstration} demonstrating it where someone can judge it`,
    );
  if (shape.length) parts.push(`The shape is ${shape.join(", then ")}.`);

  if ((intake.preferredModalities ?? []).length) {
    parts.push(
      `Your format preferences (${(intake.preferredModalities ?? []).join(", ").toLowerCase()}) are weighted in the selection, but fit to your measured level takes priority over preference.`,
    );
  }

  if (feasibility.verdict === "not-feasible") {
    parts.push(
      `Your deadline does not fit the measured gap, so the scope has been narrowed to what genuinely fits — the alternatives are set out above.`,
    );
  } else if (feasibility.verdict === "tight") {
    parts.push(`There is no slack in this timetable, so protect the sessions in your calendar.`);
  }

  if ((intake.constraints ?? "").trim()) {
    parts.push(`Your stated constraints are recorded on the journey and reflected in the weekly load.`);
  }

  return parts.join(" ");
}

/** Weeks are labelled by the act of the journey they belong to. */
export const phaseTitle = (phase: PlanPhase) => PHASE_TITLES[phase];
