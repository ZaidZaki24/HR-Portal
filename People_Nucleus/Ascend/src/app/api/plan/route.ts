import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import {
  getCompetencies,
  getResources,
  getScormPackages,
  getState,
  mutateState,
} from "@/lib/store";
import { apiUser } from "@/lib/session";
import { getJobRoles } from "@/lib/people";
import { clearPlanBuild, planBuildFor, startPlanBuild } from "@/lib/server/plan-jobs";
import { fullCatalogue } from "@/lib/catalogue";
import { computeGapAnalysis } from "@/lib/planner";
import type { PlanIntake, ProficiencyLevel } from "@/lib/types";
import { myProfile, recordEvidence } from "@/lib/skills/adapter";
import { badJson, readJson } from "@/lib/server/request";

// Plan authoring runs an adaptive-thinking request; give it room.
export const maxDuration = 300;

/** GET /api/plan — is a plan currently being written for me? */
export async function GET() {
  const user = await apiUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  }
  const build = planBuildFor(user.id);
  if (!build) return NextResponse.json({ building: false });
  if (build.status === "done") {
    clearPlanBuild(user.id);
    return NextResponse.json({ building: false, planId: build.planId, notice: build.notice });
  }
  if (build.status === "failed") {
    clearPlanBuild(user.id);
    return NextResponse.json({ building: false, error: build.error }, { status: 500 });
  }
  return NextResponse.json({
    building: true,
    stage: build.stage,
    elapsedSeconds: Math.round((Date.now() - build.startedAt) / 1000),
  });
}

export async function POST(request: Request) {
  const user = await apiUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  }

  const body = await readJson<{
    intake?: Partial<PlanIntake>;
    assessmentRunId?: string;
  }>(request);
  if (!body) return badJson();

  // The candidate is asked for duration, capacity and format — nothing else.
  // WHICH competencies the plan covers, and to what level, come from the job
  // role their administrator assigned, so a plan cannot quietly target less
  // than the role requires.
  const roles = await getJobRoles();
  const role = roles.find((r) => r.id === user.jobRoleId);
  const requirements = role?.requirements ?? [];

  if (!requirements.length) {
    return NextResponse.json(
      {
        error:
          "No functional competencies are assigned to you yet. Your administrator sets these on your job role.",
        needsRole: true,
      },
      { status: 409 },
    );
  }

  const [competencies, packages, state] = await Promise.all([
    getCompetencies(),
    getScormPackages(),
    getState(user.id),
  ]);

  const intake = {
    ...body.intake,
    competencyIds: requirements.map((r) => r.competencyId),
    targetLevels: Object.fromEntries(
      requirements.map((r) => [r.competencyId, r.targetLevel]),
    ),
    // Format preferences come from the learner's profile, not a form — the
    // plan is built straight from the assessment without a separate intake
    // step. Always an array so the planner never reads undefined.
    preferredModalities:
      body.intake?.preferredModalities ??
      (state.profile.preferences as PlanIntake["preferredModalities"]) ??
      [],
  } as PlanIntake;

  // v2.0 C-47: a plan is built only on skills with a verified or validated
  // level. A skill in the gap that is only declared, or not measured at all,
  // is measured first; the plan is offered once that sitting is done.
  const profile = await myProfile(user);
  const planning = (id: string) => {
    const l = profile.lines.find((x) => x.skillId === id);
    return l && (l.tier === "verified" || l.tier === "validated") && l.level ? l : null;
  };
  const missing = intake.competencyIds.filter((id) => !planning(id));
  if (missing.length) {
    const names = missing.map((id) => competencies.find((c) => c.id === id)?.name ?? id).join(", ");
    return NextResponse.json(
      {
        error: `Measure these first: ${names}. A plan is built on verified or validated levels only, so it starts from where you really are.`,
        needsAssessment: true,
        missing,
      },
      { status: 409 },
    );
  }

  // Each skill's planning level from the profile, with what its latest sitting found (C-40).
  const latestResult = (id: string) =>
    state.assessments.flatMap((a) => a.results.map((r) => ({ r, a }))).find((x) => x.r.competencyId === id);
  const results = intake.competencyIds.map((id) => {
    const line = planning(id)!;
    const latest = latestResult(id)?.r;
    const level = line.level as ProficiencyLevel;
    return {
      competencyId: id,
      measuredLevel: level,
      selfRatedLevel: (line.declaredLevel ?? level) as ProficiencyLevel,
      effectiveLevel: level,
      itemsAttempted: latest?.itemsAttempted ?? 0,
      itemsCorrect: latest?.itemsCorrect ?? 0,
      confidence: line.confidence / 100,
      overconfident: false,
      strengths: latest?.strengths ?? [],
      gaps: latest?.gaps ?? [],
      narrative: latest?.narrative ?? `${line.tier === "verified" ? "Verified" : "Validated by your manager"} at P${level}.`,
    };
  });
  const evaluation = intake.competencyIds
    .map((id) => state.assessments.flatMap((a) => a.evaluation ?? []).find((e) => e.competencyId === id))
    .filter((e): e is NonNullable<typeof e> => Boolean(e));
  const runId = state.assessments.find((a) => a.results.some((r) => intake.competencyIds.includes(r.competencyId)))?.id ?? "profile";
  const run = { id: runId, results, evaluation };

  // v2.0 C-48: critical skills are scheduled first.
  const critical = new Set(requirements.filter((r) => r.critical).map((r) => r.competencyId));
  intake.competencyIds.sort((x, y) => Number(critical.has(y)) - Number(critical.has(x)));

  // Skills with no approved content get hosted practice tasks written from
  // their own level descriptions, so the plan can always be built.
  const { ensurePracticeContent } = await import("@/lib/practice-content");
  const library = await ensurePracticeContent(intake.competencyIds, competencies, intake.targetLevels as Record<string, ProficiencyLevel>);
  const catalogueForPlan = fullCatalogue(library, packages);
  const uncovered = intake.competencyIds.filter(
    (id) => !catalogueForPlan.some((r) => r.competencyIds.includes(id)),
  );
  if (uncovered.length === intake.competencyIds.length) {
    const names = uncovered
      .map((id) => competencies.find((c) => c.id === id)?.name ?? id)
      .join(", ");
    return NextResponse.json(
      {
        error:
          `There is no approved learning content for ${names}. A plan is only as good as the ` +
          `catalogue behind it, so rather than scheduling something that does not exist, nothing ` +
          `has been built. An administrator can add content in the Content library, or run ` +
          `Content discovery to find and approve it.`,
        needsContent: true,
        uncovered,
      },
      { status: 409 },
    );
  }

  // Normalise capacity: the UI collects minutes per day, the planner works in
  // hours per week, and both are stored so each surface can show its own units.
  const minutesPerDay = Math.max(5, Math.round(intake.minutesPerDay || 30));
  const daysPerWeek = Math.min(7, Math.max(1, Math.round(intake.daysPerWeek || 5)));
  const weeks = Math.min(52, Math.max(1, Math.round(intake.weeks || 3)));
  const deadlineAt = new Date();
  deadlineAt.setDate(deadlineAt.getDate() + weeks * 7);

  const normalised: PlanIntake = {
    ...intake,
    weeks,
    minutesPerDay,
    daysPerWeek,
    hoursPerWeek: Math.round(((minutesPerDay * daysPerWeek) / 60) * 10) / 10,
    deadline: deadlineAt.toISOString().slice(0, 10),
  };

  // Authoring takes about ninety seconds. It runs after the response so the
  // candidate gets a progress screen rather than a stalled request, and so a
  // dropped connection does not throw away work already paid for.
  startPlanBuild(user.id, {
    id: `plan-${randomUUID().slice(0, 8)}`,
    createdAt: new Date().toISOString(),
    intake: normalised,
    results: run.results.filter((r) => normalised.competencyIds.includes(r.competencyId)),
    competencies,
    resources: catalogueForPlan,
    assessmentRunId: run.id,
    // The per-sub-skill reading of that diagnostic. This is what keeps the
    // plan off ground the candidate has already proved.
    evaluation: run.evaluation?.filter((e) =>
      normalised.competencyIds.includes(e.competencyId),
    ),
  });

  // The gap analysis is computed here, not by the agent, so it can be shown
  // immediately — the candidate sees what the plan will close while it is
  // being written.
  return NextResponse.json({
    building: true,
    gapAnalysis: computeGapAnalysis({
      id: "preview",
      createdAt: new Date().toISOString(),
      intake: normalised,
      results: run.results.filter((r) => normalised.competencyIds.includes(r.competencyId)),
      competencies,
      resources: catalogueForPlan,
      assessmentRunId: run.id,
    }),
  });
}

/** PATCH /api/plan — toggle an activity's completion state. */
export async function PATCH(request: Request) {
  const user = await apiUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  }

  const body = await readJson<{
    planId?: string;
    activityId?: string;
    status?: "not-started" | "in-progress" | "complete";
  }>(request);
  if (!body) return badJson();

  const status = body.status ?? "complete";
  if (!["not-started", "in-progress", "complete"].includes(status)) {
    return NextResponse.json({ error: "Unknown status." }, { status: 400 });
  }

  let found = false;
  const finished: { resourceId: string; skillId: string }[] = [];
  const next = await mutateState(user.id, (s) => {
    const plan = s.plans.find((p) => p.id === body.planId);
    if (!plan) return;
    for (const week of plan.weeks) {
      const activity = week.activities.find((a) => a.id === body.activityId);
      if (!activity) continue;
      found = true;
      // Anything already complete has had its credit, whenever that was.
      const wasComplete = activity.status === "complete";
      if (wasComplete) activity.credited = true;
      activity.status = status;
      // Credit comes with the first completion only; toggling it off and on
      // again must not earn the points and minutes a second time.
      if (activity.status === "complete" && !wasComplete && !activity.credited) {
        activity.credited = true;
        const today = new Date().toISOString().slice(0, 10);
        s.activity[today] = (s.activity[today] ?? 0) + activity.minutes;
        s.profile.points += 10;
        s.profile.pointsThisMonth += 10;
        if (activity.resourceId) {
          finished.push({ resourceId: activity.resourceId, skillId: activity.competencyId });
          s.completed.unshift({
            resourceId: activity.resourceId,
            completedAt: today,
            minutes: activity.minutes,
          });
        }
      }
    }
  });

  if (!found) return NextResponse.json({ error: "No such activity in your plans." }, { status: 404 });
  // S-20: a completion adds confidence to the skill it is tagged to, never a level.
  for (const f of finished) {
    await recordEvidence({
      kind: "completion",
      personId: user.id,
      skillId: f.skillId,
      reference: `completion:${user.id}:${f.resourceId}`,
      detail: { resourceId: f.resourceId },
    });
  }
  const plan = next.plans.find((p) => p.id === body.planId);
  return NextResponse.json({ plan });
}
