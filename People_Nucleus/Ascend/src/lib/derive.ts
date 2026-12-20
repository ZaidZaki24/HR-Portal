import { PROFICIENCY_LABELS, gapSize } from "./types";
import type {
  Achievement,
  Competency,
  LearnerState,
  LearningPlan,
  Notification,
  PlanActivity,
  ProficiencyLevel,
  Resource,
} from "./types";

/* ------------------------------------------------------------------ *
 * Derived views. Pure functions over state so both server components
 * and client components can use them without a round trip.
 * ------------------------------------------------------------------ */

const DAY = 86_400_000;
export const isoToday = () => new Date().toISOString().slice(0, 10);

export function planProgress(plan: LearningPlan) {
  const activities = plan.weeks.flatMap((w) => w.activities);
  const complete = activities.filter((a) => a.status === "complete").length;
  return {
    total: activities.length,
    complete,
    percent: activities.length ? Math.round((complete / activities.length) * 100) : 0,
    minutesRemaining: activities
      .filter((a) => a.status !== "complete")
      .reduce((s, a) => s + a.minutes, 0),
  };
}

/** Which plan week the learner should be in today, 1-indexed. */
export function currentWeek(plan: LearningPlan, now = Date.now()): number {
  const started = new Date(plan.createdAt).getTime();
  const elapsed = Math.floor((now - started) / (7 * DAY));
  return Math.min(plan.weeks.length, Math.max(1, elapsed + 1));
}

export function daysRemaining(plan: LearningPlan, now = Date.now()): number {
  const deadline = new Date(plan.intake.deadline).getTime();
  return Math.ceil((deadline - now) / DAY);
}

export function activePlan(state: LearnerState): LearningPlan | undefined {
  const byId = state.plans.find((p) => p.id === state.activePlanId);
  if (byId && byId.status === "active") return byId;
  return state.plans.find((p) => p.status === "active") ?? byId ?? state.plans[0];
}

/** Consecutive days with recorded learning activity, ending today. */
export function streak(activity: Record<string, number>, now = new Date()): number {
  let n = 0;
  for (let i = 0; i < 400; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const iso = d.toISOString().slice(0, 10);
    if ((activity[iso] ?? 0) > 0) n++;
    else if (i > 0) break;
  }
  return n;
}

export function minutesThisWeek(activity: Record<string, number>, now = new Date()): number {
  let total = 0;
  for (let i = 0; i < 7; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    total += activity[d.toISOString().slice(0, 10)] ?? 0;
  }
  return total;
}

/* --------------------------- Next best step ------------------------ */

export interface NextStep {
  kind: "plan-activity" | "assigned" | "assessment" | "start-journey";
  title: string;
  /** One line on why this is the recommendation */
  why: string;
  minutes: number;
  href: string;
  cta: string;
  competencyId?: string;
  competencyName?: string;
  from?: ProficiencyLevel;
  to?: ProficiencyLevel;
  modality?: string;
  provider?: string;
  weekNumber?: number;
  activity?: PlanActivity;
}

/**
 * The single recommendation the Home screen leads with. Plan work comes first
 * because it is the thing the learner committed to; overdue mandatory content
 * outranks it only when it is actually overdue.
 */
export function nextStep(
  state: LearnerState,
  competencies: Competency[],
  resources: Resource[],
  now = Date.now(),
): NextStep {
  const comps = new Map(competencies.map((c) => [c.id, c]));
  const byResource = new Map(resources.map((r) => [r.id, r]));

  const overdue = state.assigned
    .filter((a) => a.status !== "complete" && new Date(a.dueAt).getTime() < now)
    .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime())[0];

  if (overdue) {
    const resource = byResource.get(overdue.resourceId);
    const daysLate = Math.floor((now - new Date(overdue.dueAt).getTime()) / DAY);
    return {
      kind: "assigned",
      title: resource?.title ?? overdue.resourceId,
      why: `Assigned by ${overdue.assignedBy} and ${daysLate === 0 ? "due today" : `${daysLate} ${daysLate === 1 ? "day" : "days"} overdue`}. Clearing it first keeps your record straight.`,
      minutes: resource?.minutes ?? 30,
      href: resource ? `/learn/${resource.id}` : "/my-learning",
      cta: "Complete now",
      modality: resource?.modality,
      provider: resource?.provider,
    };
  }

  const plan = activePlan(state);
  if (plan) {
    const week =
      plan.weeks.find((w) => w.activities.some((a) => a.status !== "complete")) ?? null;
    const activity = week?.activities.find((a) => a.status !== "complete");
    if (week && activity) {
      const gap = plan.gapAnalysis.find((g) => g.competencyId === activity.competencyId);
      const left = daysRemaining(plan, now);
      return {
        kind: "plan-activity",
        title: activity.title,
        why: activity.rationale
          ? `${activity.rationale}${left > 0 ? ` You have ${left} ${left === 1 ? "day" : "days"} left in this journey.` : ""}`
          : `Next in week ${week.week} of your journey.`,
        minutes: activity.minutes,
        href: activity.scormPackageId
          ? `/scorm/${activity.scormPackageId}`
          : `/learn/${activity.resourceId ?? ""}?plan=${plan.id}&activity=${activity.id}`,
        cta: activity.modality === "Practice" ? "Start practice" : "Continue learning",
        competencyId: activity.competencyId,
        competencyName: comps.get(activity.competencyId)?.name,
        from: gap?.from,
        to: gap?.to,
        modality: activity.modality,
        provider: activity.provider,
        weekNumber: week.week,
        activity,
      };
    }
  }

  if (state.assessments.length && !plan) {
    return {
      kind: "assessment",
      title: "Turn your assessment into a learning plan",
      why: "Your capability has been measured but no plan has been built from it yet.",
      minutes: 4,
      href: "/plans",
      cta: "Build my plan",
    };
  }

  return {
    kind: "start-journey",
    title: "Take your assessment",
    why: "It measures where you stand against the competencies your role requires. Your plan is built from the result.",
    minutes: 12,
    href: "/assessments",
    cta: "Start my assessment",
  };
}

/* ---------------------------- Notifications ------------------------ */

export function notifications(
  state: LearnerState,
  resources: Resource[],
  now = Date.now(),
): Notification[] {
  const byResource = new Map(resources.map((r) => [r.id, r]));
  const out: Notification[] = [];

  for (const item of state.assigned) {
    if (item.status === "complete") continue;
    const due = new Date(item.dueAt).getTime();
    const days = Math.ceil((due - now) / DAY);
    const title = byResource.get(item.resourceId)?.title ?? item.resourceId;
    if (days < 0) {
      out.push({
        id: `overdue-${item.resourceId}`,
        kind: "overdue",
        title: "Overdue assigned learning",
        body: `"${title}" was due ${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"} ago.`,
        href: `/learn/${item.resourceId}`,
        at: item.dueAt,
      });
    } else if (days <= 7) {
      out.push({
        id: `due-${item.resourceId}`,
        kind: "assigned",
        title: "Due this week",
        body: `"${title}" is due in ${days} ${days === 1 ? "day" : "days"}.`,
        href: `/learn/${item.resourceId}`,
        at: item.dueAt,
      });
    }
  }

  for (const plan of state.plans.filter((p) => p.status === "active")) {
    const left = daysRemaining(plan, now);
    const { percent } = planProgress(plan);
    if (left >= 0 && left <= 14 && percent < 100) {
      out.push({
        id: `deadline-${plan.id}`,
        kind: "deadline",
        title: `${left} ${left === 1 ? "day" : "days"} left in your journey`,
        body: `${plan.title} is ${percent}% complete.`,
        href: `/plans/${plan.id}`,
        at: plan.intake.deadline,
      });
    }
    for (const adaptation of plan.adaptations.slice(-2)) {
      out.push({
        id: `adapt-${adaptation.id}`,
        kind: "adaptation",
        title: "Your coach adjusted your journey",
        body: adaptation.message,
        href: `/plans/${plan.id}`,
        at: adaptation.at,
      });
    }
  }

  return out
    .filter((n) => !state.dismissedNotifications.includes(n.id))
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
}

/* ---------------------------- Achievements ------------------------- */

export function achievements(
  state: LearnerState,
  competencies: Competency[],
): Achievement[] {
  const out: Achievement[] = [];

  for (const competency of competencies) {
    const level = state.levels[competency.id];
    if (!level) continue;
    out.push({
      id: `level-${competency.id}`,
      kind: "competency",
      title: `${competency.name} — ${PROFICIENCY_LABELS[level]}`,
      detail: `Measured at ${PROFICIENCY_LABELS[level]} level through assessment.`,
      at: state.assessments.find((r) => r.competencyIds.includes(competency.id))?.createdAt,
      earned: true,
    });
  }

  for (const plan of state.plans) {
    const { percent } = planProgress(plan);
    out.push({
      id: `plan-${plan.id}`,
      kind: "plan",
      title: plan.title,
      detail:
        percent === 100
          ? "Journey completed in full."
          : `Journey ${percent}% complete — finish it to earn this.`,
      at: percent === 100 ? plan.createdAt : undefined,
      earned: percent === 100,
    });
  }

  // Assessment improvement across repeat attempts on the same competency.
  const byCompetency = new Map<string, { at: string; level: ProficiencyLevel }[]>();
  for (const run of [...state.assessments].reverse()) {
    for (const result of run.results) {
      byCompetency.set(result.competencyId, [
        ...(byCompetency.get(result.competencyId) ?? []),
        { at: run.createdAt, level: result.measuredLevel },
      ]);
    }
  }
  for (const [competencyId, history] of byCompetency) {
    if (history.length < 2) continue;
    const first = history[0].level;
    const last = history[history.length - 1].level;
    if (last > first) {
      const name = competencies.find((c) => c.id === competencyId)?.name ?? competencyId;
      out.push({
        id: `improve-${competencyId}`,
        kind: "assessment",
        title: `${name} improved`,
        detail: `${PROFICIENCY_LABELS[first]} → ${PROFICIENCY_LABELS[last]} across ${history.length} assessments.`,
        at: history[history.length - 1].at,
        earned: true,
      });
    }
  }

  const totalMinutes = state.completed.reduce((s, c) => s + c.minutes, 0);
  for (const hours of [5, 10, 25, 50]) {
    out.push({
      id: `hours-${hours}`,
      kind: "milestone",
      title: `${hours} hours of learning`,
      detail:
        totalMinutes >= hours * 60
          ? `${Math.round(totalMinutes / 60)} hours recorded.`
          : `${Math.round(totalMinutes / 60)} of ${hours} hours recorded.`,
      earned: totalMinutes >= hours * 60,
    });
  }

  const currentStreak = streak(state.activity);
  out.push({
    id: "streak-7",
    kind: "milestone",
    title: "Seven-day streak",
    detail:
      currentStreak >= 7
        ? `${currentStreak} consecutive days of learning.`
        : `${currentStreak} of 7 consecutive days.`,
    earned: currentStreak >= 7,
  });

  return out.sort((a, b) => Number(b.earned) - Number(a.earned));
}

/* ----------------------------- Competency view --------------------- */

export interface CompetencyView {
  competency: Competency;
  current?: ProficiencyLevel;
  target?: ProficiencyLevel;
  gap: ReturnType<typeof gapSize>;
  /** 0..100 through the current→target climb, from plan progress */
  progress: number;
  planId?: string;
  nextAction: { label: string; href: string };
  resourceCount: number;
  lastMeasured?: string;
  /** Level the learner's job role expects, when their role sets one */
  roleTarget?: ProficiencyLevel;
  /** True when the role cannot be done without this competency */
  roleCritical?: boolean;
}

export function competencyViews(
  state: LearnerState,
  competencies: Competency[],
  resources: Resource[],
  /** Requirements inherited from the learner's job role, when they have one */
  roleRequirements: { competencyId: string; targetLevel: ProficiencyLevel; critical: boolean }[] = [],
): CompetencyView[] {
  const plans = state.plans.filter((p) => p.status === "active");

  return competencies.map((competency) => {
    const current = state.levels[competency.id];
    const plan = plans.find((p) => p.intake.competencyIds.includes(competency.id));
    const gap = plan?.gapAnalysis.find((g) => g.competencyId === competency.id);
    const requirement = roleRequirements.find((r) => r.competencyId === competency.id);
    // A plan's own target wins — the learner chose it. Otherwise the role's
    // expected level is what they are measured against.
    const target = gap?.to ?? requirement?.targetLevel;

    let progress = 0;
    if (plan) {
      const activities = plan.weeks
        .flatMap((w) => w.activities)
        .filter((a) => a.competencyId === competency.id);
      const done = activities.filter((a) => a.status === "complete").length;
      progress = activities.length ? Math.round((done / activities.length) * 100) : 0;
    }

    const lastMeasured = state.assessments.find((r) =>
      r.competencyIds.includes(competency.id),
    )?.createdAt;

    const nextAction = plan
      ? { label: "View learning journey", href: `/plans/${plan.id}` }
      : current
        ? { label: "Build a journey", href: `/journey?competency=${competency.id}` }
        : { label: "Assess my level", href: `/journey?competency=${competency.id}` };

    return {
      competency,
      current,
      target,
      gap: gapSize(current ?? 1, target ?? current ?? 1),
      progress,
      planId: plan?.id,
      nextAction,
      resourceCount: resources.filter((r) => r.competencyIds.includes(competency.id)).length,
      lastMeasured,
      roleTarget: requirement?.targetLevel,
      roleCritical: requirement?.critical,
    };
  });
}

/* --------------------------- Profile completion -------------------- */

export function profileCompletion(state: LearnerState): {
  percent: number;
  missing: { label: string; href: string }[];
} {
  const p = state.profile;
  const checks: { ok: boolean; label: string; href: string }[] = [
    { ok: Boolean(p.name), label: "Add your name", href: "/profile" },
    { ok: Boolean(p.role), label: "Add your role", href: "/profile" },
    { ok: Boolean(p.department), label: "Add your department", href: "/profile" },
    { ok: Boolean(p.overview.trim()), label: "Write a professional overview", href: "/profile" },
    { ok: p.preferences.length > 0, label: "Set your learning preferences", href: "/profile" },
    {
      ok: Object.keys(state.levels).length > 0,
      label: "Assess at least one competency",
      href: "/assessments",
    },
    {
      ok: state.plans.length > 0,
      label: "Build your learning plan",
      href: "/plans",
    },
  ];
  const done = checks.filter((c) => c.ok).length;
  return {
    percent: Math.round((done / checks.length) * 100),
    missing: checks.filter((c) => !c.ok).map(({ label, href }) => ({ label, href })),
  };
}
