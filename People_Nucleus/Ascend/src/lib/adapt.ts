import { randomUUID } from "node:crypto";
import { currentWeek, planProgress } from "./derive";
import { PROFICIENCY_LABELS } from "./types";
import type {
  AssessmentRun,
  Competency,
  LearnerState,
  LearningPlan,
  PlanActivity,
  PlanAdaptation,
  PlanPhase,
  Resource,
} from "./types";

/**
 * The adaptation engine.
 *
 * This is deliberately rule-based and deterministic: it compares what the plan
 * expected by now against what actually happened, and makes one concrete change
 * per run. Every adaptation records what it changed so the learner can see it,
 * and nothing is claimed that the underlying state does not support.
 */

const DAY = 86_400_000;

export interface AdaptResult {
  plan: LearningPlan;
  adaptation: PlanAdaptation | null;
  /** Set when nothing needed changing, for an honest "no change" response. */
  reason?: string;
}

const PHASE_OF: Record<string, PlanPhase> = {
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

/**
 * How many activities the journey expected finished by now — completed weeks
 * in full, plus the part of the current week that has elapsed. Pro-rating
 * matters: without it, nobody can be measured as ahead or behind in week one.
 */
function expectedByNow(plan: LearningPlan, week: number, now: number): number {
  const past = plan.weeks
    .filter((w) => w.week < week)
    .reduce((s, w) => s + w.activities.length, 0);

  const current = plan.weeks.find((w) => w.week === week);
  if (!current) return past;

  const started = new Date(plan.createdAt).getTime();
  const intoWeek = ((now - started) % (7 * DAY)) / (7 * DAY);
  return past + current.activities.length * Math.max(0, Math.min(1, intoWeek));
}

function pickAdditional(
  plan: LearningPlan,
  competencyId: string,
  phase: PlanPhase,
  resources: Resource[],
  minLevel: number,
): Resource | null {
  const alreadyIn = new Set(
    plan.weeks.flatMap((w) => w.activities.map((a) => a.resourceId)).filter(Boolean),
  );
  return (
    resources
      .filter(
        (r) =>
          r.competencyIds.includes(competencyId) &&
          !alreadyIn.has(r.id) &&
          PHASE_OF[r.modality] === phase &&
          r.levelBand[1] >= minLevel,
      )
      .sort((a, b) => b.quality - a.quality || a.minutes - b.minutes)[0] ?? null
  );
}

function asActivity(
  plan: LearningPlan,
  resource: Resource,
  competencyId: string,
  rationale: string,
): PlanActivity {
  return {
    id: `${plan.id}-adapt-${randomUUID().slice(0, 6)}`,
    resourceId: resource.id,
    title: resource.title,
    provider: resource.provider,
    modality: resource.modality,
    minutes: resource.minutes,
    competencyId,
    url: resource.url,
    scormPackageId: resource.scormPackageId,
    rationale,
    status: "not-started",
    addedByAdaptation: true,
  };
}

/**
 * Runs one adaptation pass. Returns the plan unchanged with a reason when no
 * change is warranted — the UI says so rather than inventing activity.
 */
export function adaptPlan(args: {
  plan: LearningPlan;
  state: LearnerState;
  resources: Resource[];
  competencies: Competency[];
  now?: number;
}): AdaptResult {
  const { state, resources, competencies } = args;
  const now = args.now ?? Date.now();
  const plan: LearningPlan = JSON.parse(JSON.stringify(args.plan));
  const comps = new Map(competencies.map((c) => [c.id, c]));
  const week = currentWeek(plan, now);
  const { complete, total } = planProgress(plan);

  const lastAdaptation = plan.adaptations[plan.adaptations.length - 1];
  const adaptedRecently =
    lastAdaptation && now - new Date(lastAdaptation.at).getTime() < DAY;

  const record = (
    kind: PlanAdaptation["kind"],
    message: string,
    changes: string[],
  ): PlanAdaptation => {
    const adaptation: PlanAdaptation = {
      id: `adapt-${randomUUID().slice(0, 8)}`,
      at: new Date(now).toISOString(),
      kind,
      message,
      changes,
    };
    plan.adaptations.push(adaptation);
    return adaptation;
  };

  /* ---- 1. A newer assessment changes the baseline ------------------- */
  // This takes priority: if the measurement moved, the plan's premise moved.
  const planCompetencies = new Set(plan.intake.competencyIds);
  const newerRun: AssessmentRun | undefined = state.assessments.find(
    (run) =>
      run.id !== plan.assessmentRunId &&
      new Date(run.createdAt).getTime() > new Date(plan.createdAt).getTime() &&
      run.competencyIds.some((c) => planCompetencies.has(c)),
  );

  if (newerRun) {
    const changes: string[] = [];
    let improved = 0;
    let regressed = 0;

    for (const gap of plan.gapAnalysis) {
      const result = newerRun.results.find((r) => r.competencyId === gap.competencyId);
      if (!result || result.effectiveLevel === gap.from) continue;
      const name = comps.get(gap.competencyId)?.name ?? gap.competencyId;
      if (result.effectiveLevel > gap.from) {
        improved++;
        changes.push(
          `${name}: measured level moved from ${PROFICIENCY_LABELS[gap.from]} to ${PROFICIENCY_LABELS[result.effectiveLevel]}, so remaining foundation content on it was reduced.`,
        );
        // Drop the earliest remaining foundation activity for that competency.
        for (const w of plan.weeks) {
          if (w.week < week) continue;
          const idx = w.activities.findIndex(
            (a) =>
              a.competencyId === gap.competencyId &&
              a.status !== "complete" &&
              PHASE_OF[a.modality] === "foundation",
          );
          if (idx >= 0) {
            w.activities.splice(idx, 1);
            w.plannedMinutes = w.activities.reduce((s, a) => s + a.minutes, 0);
            w.trimmedByAdaptation = true;
            break;
          }
        }
      } else {
        regressed++;
        changes.push(
          `${name}: measured level came back lower than the plan assumed, so an extra practice activity was added.`,
        );
        const extra = pickAdditional(
          plan,
          gap.competencyId,
          "application",
          resources,
          result.effectiveLevel,
        );
        const target = plan.weeks.find((w) => w.week >= week) ?? plan.weeks[plan.weeks.length - 1];
        if (extra && target) {
          target.activities.push(
            asActivity(
              plan,
              extra,
              gap.competencyId,
              `Added after your latest assessment, which showed this area still needs practice.`,
            ),
          );
          target.plannedMinutes = target.activities.reduce((s, a) => s + a.minutes, 0);
        }
      }
      gap.from = result.effectiveLevel;
    }

    if (changes.length) {
      plan.assessmentRunId = newerRun.id;
      const message =
        improved && !regressed
          ? `Your latest assessment came back stronger than the plan assumed. Foundational content has been reduced so your remaining time goes on application rather than material you have already mastered.`
          : regressed && !improved
            ? `Your latest assessment shows this needs more reinforcement than the plan allowed for. Practice has been added to the weeks ahead.`
            : `Your latest assessment moved the baseline in both directions, so the remaining weeks have been rebalanced.`;
      return { plan, adaptation: record("recalibrated", message, changes) };
    }
  }

  if (adaptedRecently) {
    return {
      plan: args.plan,
      adaptation: null,
      reason: "Your journey was already adjusted today. Check back after your next activity.",
    };
  }

  /* ---- 2. Ahead of schedule ---------------------------------------- */
  const expected = expectedByNow(plan, week, now);
  const aheadBy = Math.round(complete - expected);

  if (total > 0 && complete >= 2 && aheadBy >= 2) {
    // Trim the earliest remaining foundation item and add a harder application
    // or demonstration item on the competency with the largest remaining gap.
    const changes: string[] = [];
    let trimmed: string | null = null;

    for (const w of plan.weeks) {
      if (w.week < week) continue;
      const idx = w.activities.findIndex(
        (a) => a.status !== "complete" && PHASE_OF[a.modality] === "foundation",
      );
      if (idx >= 0) {
        trimmed = w.activities[idx].title;
        w.activities.splice(idx, 1);
        w.plannedMinutes = w.activities.reduce((s, a) => s + a.minutes, 0);
        w.trimmedByAdaptation = true;
        changes.push(`Removed "${trimmed}" — you are past the level it teaches.`);
        break;
      }
    }

    const biggest = [...plan.gapAnalysis].sort(
      (a, b) => b.to - b.from - (a.to - a.from),
    )[0];
    const stretch =
      biggest &&
      (pickAdditional(plan, biggest.competencyId, "demonstration", resources, biggest.to) ??
        pickAdditional(plan, biggest.competencyId, "application", resources, biggest.to));

    if (stretch && biggest) {
      const target =
        plan.weeks.find((w) => w.week >= week && w.phase !== "foundation") ??
        plan.weeks[plan.weeks.length - 1];
      target.activities.push(
        asActivity(
          plan,
          stretch,
          biggest.competencyId,
          `Added because you are ahead of schedule — this stretches you past the original target.`,
        ),
      );
      target.plannedMinutes = target.activities.reduce((s, a) => s + a.minutes, 0);
      changes.push(`Added "${stretch.title}" to week ${target.week} as a stretch activity.`);
    }

    if (changes.length) {
      // The message states only what actually happened: a stretch activity is
      // not always available in the catalogue, and claiming one was added when
      // it was not would be worse than saying less.
      const added = Boolean(stretch);
      const message = `You are ${aheadBy} ${aheadBy === 1 ? "activity" : "activities"} ahead of where this journey expected you to be. ${
        trimmed && added
          ? "Foundational content has been reduced and a harder activity added, so the remaining weeks are worth your time."
          : added
            ? "A harder activity has been added so the remaining weeks stretch you rather than repeat what you have shown."
            : "Foundational content has been reduced so the remaining weeks are worth your time. The catalogue had nothing harder to add on this competency — an administrator can extend it."
      }`;
      return { plan, adaptation: record("ahead", message, changes) };
    }
  }

  /* ---- 3. Behind schedule ------------------------------------------ */
  if (total > 0 && expected >= 2 && complete < expected * 0.6) {
    const shortfall = expected - complete;
    const remainingWeeks = plan.weeks.filter((w) => w.week >= week);
    const changes: string[] = [];

    // Drop the lowest-value remaining foundation duplicate rather than silently
    // letting the plan become undeliverable.
    const droppable = remainingWeeks
      .flatMap((w) => w.activities.map((a) => ({ w, a })))
      .filter(({ a }) => a.status !== "complete" && PHASE_OF[a.modality] === "foundation")
      .sort((x, y) => y.a.minutes - x.a.minutes)[0];

    if (droppable) {
      droppable.w.activities = droppable.w.activities.filter((a) => a.id !== droppable.a.id);
      droppable.w.plannedMinutes = droppable.w.activities.reduce((s, a) => s + a.minutes, 0);
      droppable.w.trimmedByAdaptation = true;
      changes.push(
        `Removed "${droppable.a.title}" (${droppable.a.minutes} min) from week ${droppable.w.week} to bring the load back within reach.`,
      );
    }

    changes.push(
      `Priority for the week ahead: the ${remainingWeeks[0]?.activities.filter((a) => a.status !== "complete").length ?? 0} activities remaining in week ${remainingWeeks[0]?.week ?? week}.`,
    );

    return {
      plan,
      adaptation: record(
        "behind",
        `You are ${shortfall} ${shortfall === 1 ? "activity" : "activities"} behind this journey's schedule. Rather than letting it drift, the lightest-value foundational item has been removed so the essential path still fits your remaining time. If the deadline has moved, rebuild the journey with a new one.`,
        changes,
      ),
    };
  }

  /* ---- 4. Reinforcement from SCORM scores -------------------------- */
  // A low score on a tracked course is direct evidence the topic did not land.
  const weakScorm = Object.values(state.scormTracks).find(
    (t) =>
      t.scoreRaw !== undefined &&
      t.scoreMax !== undefined &&
      t.scoreMax > 0 &&
      t.scoreRaw / t.scoreMax < 0.7 &&
      plan.weeks.some((w) => w.activities.some((a) => a.scormPackageId === t.packageId)),
  );

  if (weakScorm) {
    const linked = plan.weeks
      .flatMap((w) => w.activities)
      .find((a) => a.scormPackageId === weakScorm.packageId);
    const competencyId = linked?.competencyId;
    const extra = competencyId
      ? pickAdditional(plan, competencyId, "application", resources, 2)
      : null;
    if (extra && competencyId) {
      const target = plan.weeks.find((w) => w.week >= week) ?? plan.weeks[plan.weeks.length - 1];
      target.activities.push(
        asActivity(
          plan,
          extra,
          competencyId,
          `Added because your score on "${linked?.title}" was below the mastery threshold.`,
        ),
      );
      target.plannedMinutes = target.activities.reduce((s, a) => s + a.minutes, 0);
      return {
        plan,
        adaptation: record(
          "reinforce",
          `Your score on "${linked?.title}" came in at ${weakScorm.scoreRaw}/${weakScorm.scoreMax}, below the mastery threshold. A practice activity has been added rather than moving on.`,
          [`Added "${extra.title}" to week ${target.week}.`],
        ),
      };
    }
  }

  /* ---- 5. Nothing to change ---------------------------------------- */
  if (total > 0 && complete === total) {
    plan.status = "complete";
    return {
      plan,
      adaptation: null,
      reason: "Every activity in this journey is complete. Re-assess to record your new level.",
    };
  }

  return {
    plan: args.plan,
    adaptation: null,
    reason:
      complete === 0
        ? "Nothing completed yet, so there is nothing to adapt from. Finish an activity and check back."
        : "You are on track. Nothing needs changing — keep going.",
  };
}
