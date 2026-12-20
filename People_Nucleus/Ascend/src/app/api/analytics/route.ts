import { NextResponse } from "next/server";
import { getAllStates, getCompetencies } from "@/lib/store";
import { getJobRoles, getUsers } from "@/lib/people";
import { apiAdmin } from "@/lib/session";
import { interpretAnalytics } from "@/lib/agent";
import { overviewMetrics, runAnalytics } from "@/lib/analytics";
import type { AnalyticsInput } from "@/lib/analytics";
import { badJson, readJson } from "@/lib/server/request";

async function loadInput(): Promise<AnalyticsInput> {
  const [users, states, competencies, roles] = await Promise.all([
    getUsers(),
    getAllStates(),
    getCompetencies(),
    getJobRoles(),
  ]);
  return { users, states, competencies, roles };
}

/** GET — the fixed dashboard. Computed locally, no agent involved. */
export async function GET() {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const input = await loadInput();
  return NextResponse.json({
    overview: overviewMetrics(input),
    byCompetency: runAnalytics(input, {
      metric: "avg_level",
      dimension: "competency",
      filters: {},
      chart: "bar",
      title: "Average measured level by competency",
      method: "Mean of every completed assessment result, grouped by competency.",
      sort: "value_asc",
      limit: 12,
    }),
    gaps: runAnalytics(input, {
      metric: "gap_to_target",
      dimension: "competency",
      filters: {},
      chart: "bar",
      title: "Largest gaps against role targets",
      method:
        "Mean shortfall between measured level and the level each learner's job role requires.",
      sort: "value_desc",
      limit: 8,
    }),
    activity: runAnalytics(input, {
      metric: "learning_minutes",
      dimension: "week",
      filters: {},
      chart: "bar",
      title: "Learning time by week",
      method: "Sum of minutes recorded against learning activities, grouped by ISO week.",
      sort: "label",
      limit: 10,
    }),
  });
}

/** POST — a natural-language question. */
export async function POST(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{ question?: string }>(request);
  if (!body) return badJson();
  const { question } = body;
  if (!question?.trim()) {
    return NextResponse.json({ error: "Ask a question first." }, { status: 400 });
  }
  if (question.length > 500) {
    return NextResponse.json(
      { error: "That question is too long — try asking it in one sentence." },
      { status: 400 },
    );
  }

  const input = await loadInput();
  const departments = [...new Set(input.users.map((u) => u.department).filter(Boolean))];

  const { spec, error } = await interpretAnalytics(question, {
    competencies: input.competencies.map((c) => ({ id: c.id, name: c.name })),
    jobRoles: input.roles.map((r) => ({ id: r.id, name: r.name })),
    departments,
  });

  if (!spec) {
    return NextResponse.json({ error: error ?? "That question could not be interpreted." }, {
      status: 422,
    });
  }

  return NextResponse.json({ result: runAnalytics(input, spec) });
}
