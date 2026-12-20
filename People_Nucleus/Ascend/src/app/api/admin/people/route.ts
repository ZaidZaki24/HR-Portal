import { NextResponse } from "next/server";
import { getJobRoles, getUsers, lockUsers, saveUsers, upsertUser } from "@/lib/people";
import {
  deleteLearnerState,
  getAllStates,
  getState,
  resetState,
} from "@/lib/store";
import { apiAdmin } from "@/lib/session";
import { planProgress } from "@/lib/derive";
import { badJson, readJson } from "@/lib/server/request";

export async function GET() {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const [users, roles, states] = await Promise.all([getUsers(), getJobRoles(), getAllStates()]);
  const byUser = new Map(states.map((s) => [s.userId, s.state]));

  // Send a summary rather than every learner's full record — the People screen
  // shows engagement, not raw state.
  const people = users.map((u) => {
    const state = byUser.get(u.id);
    const plans = state?.plans.filter((p) => p.status !== "archived") ?? [];
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      jobRoleId: u.jobRoleId,
      department: u.department,
      location: u.location,
      manager: u.manager,
      avatarInitials: u.avatarInitials,
      active: u.active,
      createdAt: u.createdAt,
      lastSeenAt: u.lastSeenAt,
      measured: state ? Object.keys(state.levels).length : 0,
      assessments: state?.assessments.length ?? 0,
      plans: plans.length,
      completion: plans.length
        ? Math.round(plans.reduce((s, p) => s + planProgress(p).percent, 0) / plans.length)
        : 0,
      minutes: state ? Object.values(state.activity).reduce((s, m) => s + m, 0) : 0,
    };
  });

  return NextResponse.json({ people, roles });
}

export async function POST(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{
    email?: string;
    name?: string;
    role?: "admin" | "learner";
    jobRoleId?: string;
    department?: string;
    location?: string;
    manager?: string;
    password?: string;
  }>(request);
  if (!body) return badJson();

  if (!body.email || !body.name) {
    return NextResponse.json({ error: "A name and email address are required." }, { status: 400 });
  }
  if (body.jobRoleId) {
    const roles = await getJobRoles();
    if (!roles.some((r) => r.id === body.jobRoleId)) {
      return NextResponse.json({ error: "That job role no longer exists." }, { status: 400 });
    }
  }

  const result = await upsertUser({
    email: body.email,
    name: body.name,
    role: body.role === "admin" ? "admin" : "learner",
    jobRoleId: body.jobRoleId,
    department: body.department ?? "",
    location: body.location,
    manager: body.manager,
    password: body.password,
  });

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  if (body.jobRoleId !== undefined && "user" in result && result.user) {
    const { markRoleManual } = await import("@/lib/people");
    await markRoleManual(result.user.id);
  }

  // Create the learner record immediately so the person appears in analytics
  // with a zero baseline rather than being invisible until first sign-in.
  await getState(result.user.id);

  return NextResponse.json({ user: { ...result.user, passwordHash: undefined } });
}

export async function PATCH(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{
    id?: string;
    email?: string;
    name?: string;
    role?: "admin" | "learner";
    jobRoleId?: string | null;
    department?: string;
    location?: string;
    manager?: string;
    password?: string;
    active?: boolean;
    resetProgress?: boolean;
  }>(request);
  if (!body) return badJson();

  const users = await getUsers();
  const existing = users.find((u) => u.id === body.id);
  if (!existing) return NextResponse.json({ error: "No such person." }, { status: 404 });

  // Guard against locking every administrator out of the platform.
  const otherAdmins = users.filter((u) => u.role === "admin" && u.active && u.id !== existing.id);
  const demoting = existing.role === "admin" && body.role === "learner";
  const deactivating = existing.role === "admin" && body.active === false;
  if ((demoting || deactivating) && otherAdmins.length === 0) {
    return NextResponse.json(
      { error: "This is the only active administrator. Promote someone else first." },
      { status: 409 },
    );
  }

  const result = await upsertUser({
    id: existing.id,
    email: body.email ?? existing.email,
    name: body.name ?? existing.name,
    role: body.role ?? existing.role,
    jobRoleId: body.jobRoleId === null ? undefined : (body.jobRoleId ?? existing.jobRoleId),
    department: body.department ?? existing.department,
    location: body.location ?? existing.location,
    manager: body.manager ?? existing.manager,
    password: body.password,
    active: body.active ?? existing.active,
  });

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  if (body.jobRoleId !== undefined && "user" in result && result.user) {
    const { markRoleManual } = await import("@/lib/people");
    await markRoleManual(result.user.id);
  }
  if (body.jobRoleId === null && existing.jobRoleId) {
    await import("@/lib/skills/adapter").then(({ clearPersonRole }) => clearPersonRole(result.user)).catch(() => {});
  }
  // Only once the edit is accepted — a rejected change must not wipe progress.
  if (body.resetProgress) await resetState(existing.id);
  return NextResponse.json({ user: { ...result.user, passwordHash: undefined } });
}

/** DELETE — remove a person and their learning record. */
export async function DELETE(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{ id?: string }>(request);
  if (!body) return badJson();
  const { id } = body;
  const users = await getUsers();
  const target = users.find((u) => u.id === id);
  if (!target) return NextResponse.json({ error: "No such person." }, { status: 404 });
  if (target.id === admin.id) {
    return NextResponse.json({ error: "You cannot delete your own account." }, { status: 409 });
  }
  if (
    target.role === "admin" &&
    users.filter((u) => u.role === "admin" && u.active && u.id !== target.id).length === 0
  ) {
    return NextResponse.json(
      { error: "This is the only other administrator. Promote someone else first." },
      { status: 409 },
    );
  }

  await lockUsers(async () => saveUsers((await getUsers()).filter((u) => u.id !== target.id)));
  await deleteLearnerState(target.id);
  // The skills record keeps the person, deactivated: evidence is never deleted (layer SP-06).
  await import("@/lib/skills/adapter")
    .then(({ pushPeople }) => pushPeople([{ ...target, active: false }]))
    .catch((error) => console.error("[people] layer not updated:", error));
  return NextResponse.json({ ok: true });
}
