import { NextResponse } from "next/server";
import { getState, mutateState, resetState } from "@/lib/store";
import { apiUser } from "@/lib/session";
import { badJson, readJson } from "@/lib/server/request";

export async function GET() {
  const user = await apiUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  }

  return NextResponse.json({ state: await getState(user.id) });
}

/** PATCH — set the active plan, or update the learner's profile card. */
export async function PATCH(request: Request) {
  const user = await apiUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  }

  const body = await readJson<{
    activePlanId?: string;
    profile?: Partial<{ name: string; role: string; department: string; location: string }>;
  }>(request);
  if (!body) return badJson();

  const state = await mutateState(user.id, (s) => {
    if (body.activePlanId && s.plans.some((p) => p.id === body.activePlanId)) {
      s.activePlanId = body.activePlanId;
    }
    if (body.profile && typeof body.profile === "object") {
      // Only the descriptive fields are the learner's to edit — points and
      // the like are earned, so they are never copied from the request.
      for (const key of ["name", "role", "department", "location"] as const) {
        const value = body.profile[key];
        if (typeof value === "string") s.profile[key] = value.trim().slice(0, 120);
      }
      if (typeof body.profile.name === "string" && body.profile.name.trim()) {
        s.profile.avatarInitials = body.profile.name
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0]?.toUpperCase() ?? "")
          .join("");
      }
    }
  });

  return NextResponse.json({ state });
}

/** DELETE — clear assessments, plans and progress. Framework and SCORM stay. */
export async function DELETE() {
  const user = await apiUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  }

  return NextResponse.json({ state: await resetState(user.id) });
}
