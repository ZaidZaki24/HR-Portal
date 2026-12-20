import { NextResponse } from "next/server";
import { getCompetencies, getResources, getScormPackages, getState, mutateState } from "@/lib/store";
import { apiUser } from "@/lib/session";
import { adaptPlan } from "@/lib/adapt";
import { scormAsResources } from "@/lib/catalogue";
import { badJson, readJson } from "@/lib/server/request";

/**
 * POST /api/plan/adapt — run one adaptation pass over a plan.
 *
 * Returns `{ adaptation: null, reason }` when nothing warrants a change, so the
 * UI can say "you are on track" rather than inventing an adjustment.
 */
export async function POST(request: Request) {
  const user = await apiUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  }

  const body = await readJson<{ planId?: string }>(request);
  if (!body) return badJson();
  const { planId } = body;

  const [state, competencies, catalogue, packages] = await Promise.all([
    getState(user.id),
    getCompetencies(),
    getResources(),
    getScormPackages(),
  ]);

  const plan = state.plans.find((p) => p.id === planId) ?? state.plans[0];
  if (!plan) {
    return NextResponse.json({ error: "No journey to adapt." }, { status: 404 });
  }

  const result = adaptPlan({
    plan,
    state,
    competencies,
    resources: [...catalogue, ...scormAsResources(packages)],
  });

  if (!result.adaptation) {
    return NextResponse.json({ adaptation: null, reason: result.reason, plan });
  }

  const next = await mutateState(user.id, (s) => {
    const index = s.plans.findIndex((p) => p.id === result.plan.id);
    if (index >= 0) s.plans[index] = result.plan;
  });

  return NextResponse.json({
    adaptation: result.adaptation,
    plan: next.plans.find((p) => p.id === result.plan.id),
  });
}
