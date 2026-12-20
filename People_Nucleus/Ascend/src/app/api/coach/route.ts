import { NextResponse } from "next/server";
import { getCompetencies, getResources, getScormPackages, getState } from "@/lib/store";
import { apiUser } from "@/lib/session";
import { coach } from "@/lib/agent";
import { fullCatalogue } from "@/lib/catalogue";
import { activePlan } from "@/lib/derive";
import { badJson, readJson } from "@/lib/server/request";

export const maxDuration = 120;

/** Turns the learner's current route into the context the coach reasons over. */
function routeContext(pathname: string, ids: { competencies: string[]; plans: string[] }) {
  const segments = pathname.split("/").filter(Boolean);
  const [section, id] = segments;

  if (section === "competencies" && id && ids.competencies.includes(id)) {
    return { screen: "competency detail", competencyId: id };
  }
  if (section === "plans" && id && ids.plans.includes(id)) {
    return { screen: "learning journey", planId: id };
  }
  if (section === "learn" && id) return { screen: "learning activity", resourceId: id };
  if (section === "scorm" && id) return { screen: "SCORM course", scormPackageId: id };
  if (section === "assessments") return { screen: "assessment centre" };
  if (section === "explore") return { screen: "content library" };
  if (!section) return { screen: "home" };
  return { screen: section };
}

export async function POST(request: Request) {
  const user = await apiUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  }

  const body = await readJson<{
    question?: string;
    pathname?: string;
  }>(request);
  if (!body) return badJson();
  const { question, pathname } = body;

  if (!question?.trim()) {
    return NextResponse.json({ error: "Ask a question first." }, { status: 400 });
  }

  const [competencies, resources, packages, state] = await Promise.all([
    getCompetencies(),
    getResources(),
    getScormPackages(),
    getState(user.id),
  ]);

  const catalogue = fullCatalogue(resources, packages);
  const context = routeContext(pathname ?? "/", {
    competencies: competencies.map((c) => c.id),
    plans: state.plans.map((p) => p.id),
  });

  const plan =
    ("planId" in context && state.plans.find((p) => p.id === context.planId)) ||
    activePlan(state);

  const answer = await coach(question.trim(), {
    plan,
    competencies,
    results: state.assessments[0]?.results ?? [],
    context,
    resource:
      "resourceId" in context
        ? catalogue.find((r) => r.id === context.resourceId)
        : undefined,
    competency:
      "competencyId" in context
        ? competencies.find((c) => c.id === context.competencyId)
        : undefined,
    scormTrack:
      "scormPackageId" in context
        ? state.scormTracks[context.scormPackageId as string]
        : undefined,
  });

  return NextResponse.json({ answer });
}
