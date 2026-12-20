import { NextResponse } from "next/server";
import { DEPARTMENTS } from "@/lib/question-types";
import { ORG_DEPARTMENTS } from "@/lib/org-departments";

/** An org department or a generic bank; anything else clears the choice. */
const validDepartment = (id: string | undefined) =>
  id && (ORG_DEPARTMENTS.some((d) => d.id === id) || DEPARTMENTS.some((d) => d.id === id)) ? id : undefined;
import { randomUUID } from "node:crypto";
import { getJobRoles, getUsers, saveJobRoles } from "@/lib/people";
import { getCompetencies } from "@/lib/store";
import { apiAdmin } from "@/lib/session";
import type { JobRole, ProficiencyLevel } from "@/lib/types";
import { badJson, readJson } from "@/lib/server/request";
import { MAX_LEVEL } from "@/lib/types";

export async function GET() {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }
  const [roles, competencies, users] = await Promise.all([
    getJobRoles(),
    getCompetencies(),
    getUsers(),
  ]);
  return NextResponse.json({
    roles,
    competencies,
    headcount: Object.fromEntries(
      roles.map((r) => [r.id, users.filter((u) => u.jobRoleId === r.id && u.active).length]),
    ),
  });
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);

/**
 * Validates a role's competency requirements. This is the heart of the
 * role-based model: every requirement must point at a competency that exists,
 * appear once, and name a level the framework actually defines.
 */
async function validateRequirements(
  input: unknown,
): Promise<{ ok: true; value: JobRole["requirements"] } | { ok: false; error: string }> {
  if (!Array.isArray(input)) return { ok: false, error: "Requirements must be a list." };
  if (input.length > 15) {
    return {
      ok: false,
      error: "More than 15 required competencies makes a role impossible to develop against.",
    };
  }
  const competencies = await getCompetencies();
  const valid = new Map(competencies.map((c) => [c.id, c.name]));
  const seen = new Set<string>();
  const value: JobRole["requirements"] = [];

  for (const raw of input) {
    const r = raw as { competencyId?: string; targetLevel?: number; critical?: boolean };
    if (!r.competencyId || !valid.has(r.competencyId)) {
      return { ok: false, error: `"${r.competencyId ?? "(blank)"}" is not a competency in the framework.` };
    }
    if (seen.has(r.competencyId)) {
      return { ok: false, error: `${valid.get(r.competencyId)} is listed twice.` };
    }
    const level = Number(r.targetLevel);
    if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) {
      return { ok: false, error: `${valid.get(r.competencyId)} needs a target level between 1 and 5.` };
    }
    seen.add(r.competencyId);
    value.push({
      competencyId: r.competencyId,
      targetLevel: level as ProficiencyLevel,
      critical: Boolean(r.critical),
    });
  }
  return { ok: true, value };
}

export async function POST(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{
    name?: string;
    family?: string;
    description?: string;
    department?: string;
    requirements?: unknown;
  }>(request);
  if (!body) return badJson();

  if (!body.name?.trim()) {
    return NextResponse.json({ error: "Give the role a name." }, { status: 400 });
  }

  const checked = await validateRequirements(body.requirements ?? []);
  if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });

  const roles = await getJobRoles();
  const base = slug(body.name) || `role-${randomUUID().slice(0, 6)}`;
  let id = base;
  let n = 2;
  while (roles.some((r) => r.id === id)) id = `${base}-${n++}`;

  const role: JobRole = {
    id,
    name: body.name.trim(),
    family: body.family?.trim() || "General",
    description: body.description?.trim() || "",
    department: validDepartment(body.department),
    requirements: checked.value,
    createdAt: new Date().toISOString(),
  };

  await saveJobRoles([...roles, role]);
  return NextResponse.json({ role });
}

export async function PATCH(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{
    id?: string;
    name?: string;
    family?: string;
    description?: string;
    department?: string;
    requirements?: unknown;
  }>(request);
  if (!body) return badJson();

  const roles = await getJobRoles();
  const role = roles.find((r) => r.id === body.id);
  if (!role) return NextResponse.json({ error: "No such role." }, { status: 404 });

  if (body.requirements !== undefined) {
    const checked = await validateRequirements(body.requirements);
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
    role.requirements = checked.value;
  }
  if (body.name?.trim()) role.name = body.name.trim();
  if (body.family !== undefined) role.family = body.family.trim() || "General";
  if (body.description !== undefined) role.description = body.description.trim();
  // "" clears the override and returns the role to inference from its family.
  if (body.department !== undefined) {
    role.department = validDepartment(body.department);
  }

  await saveJobRoles(roles);
  return NextResponse.json({ role });
}

export async function DELETE(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{ id?: string }>(request);
  if (!body) return badJson();
  const { id } = body;
  const [roles, users] = await Promise.all([getJobRoles(), getUsers()]);
  const role = roles.find((r) => r.id === id);
  if (!role) return NextResponse.json({ error: "No such role." }, { status: 404 });

  const holders = users.filter((u) => u.jobRoleId === id && u.active);
  if (holders.length) {
    return NextResponse.json(
      {
        error: `${holders.length} ${holders.length === 1 ? "person is" : "people are"} in this role (${holders
          .slice(0, 3)
          .map((u) => u.name)
          .join(", ")}${holders.length > 3 ? "…" : ""}). Move them to another role first.`,
      },
      { status: 409 },
    );
  }

  await saveJobRoles(roles.filter((r) => r.id !== id));
  return NextResponse.json({ ok: true });
}
