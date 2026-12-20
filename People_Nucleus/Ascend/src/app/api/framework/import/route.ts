import { NextResponse } from "next/server";
import { apiAdmin } from "@/lib/session";
import { saveCompetencies } from "@/lib/store";
import { saveJobRoles } from "@/lib/people";
import { buildFramework, readMasterSheet } from "@/lib/framework-import";
import type { Competency, JobRole } from "@/lib/types";
import { badJson, readJson } from "@/lib/server/request";

export const maxDuration = 60;

const MAX_BYTES = 15 * 1024 * 1024;

/**
 * POST — parse an uploaded master framework sheet (.xlsx or .csv) into
 * competencies and roles, and return them for review. Nothing is written.
 */
export async function POST(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "The upload could not be read." }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Attach the framework sheet (.xlsx or .csv)." }, { status: 400 });
  }
  if (!/\.(xlsx|csv|tsv|txt)$/i.test(file.name)) {
    return NextResponse.json(
      { error: "Upload the framework as .xlsx (from Excel) or .csv." },
      { status: 400 },
    );
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "That file is over 15 MB." }, { status: 413 });
  }

  try {
    const sheet = readMasterSheet(file.name, new Uint8Array(await file.arrayBuffer()));
    const result = buildFramework(sheet);
    if (!result.competencies.length && !result.roles.length) {
      return NextResponse.json(
        {
          error:
            result.problems[0] ??
            "Nothing usable was found. Check the sheet has Domain, Role and Competency columns.",
          problems: result.problems,
        },
        { status: 422 },
      );
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error("[framework/import] parse failed:", error);
    return NextResponse.json(
      { error: "That file could not be parsed. Re-save it as .xlsx or .csv and try again." },
      { status: 422 },
    );
  }
}

/**
 * PUT — commit a reviewed framework. Replaces both the competency library and
 * the role library atomically-ish (competencies first, so a role can never
 * reference a competency that is not there yet).
 */
export async function PUT(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{ competencies?: Competency[]; roles?: JobRole[] }>(request);
  if (!body) return badJson();
  const competencies = Array.isArray(body.competencies) ? body.competencies : [];
  const roles = Array.isArray(body.roles) ? body.roles : [];

  // This replaces the whole framework, so a malformed entry is refused
  // rather than saved and left to break assessment and planning later.
  const named = (x: unknown) =>
    !!x && typeof x === "object" && typeof (x as { id?: unknown }).id === "string" && typeof (x as { name?: unknown }).name === "string";
  if (!competencies.every(named) || !roles.every((r) => named(r) && Array.isArray(r.requirements))) {
    return NextResponse.json(
      { error: "Every competency and role needs an id and a name, and every role a list of requirements." },
      { status: 400 },
    );
  }

  if (!competencies.length || !roles.length) {
    return NextResponse.json(
      { error: "Both competencies and roles are required to publish a framework." },
      { status: 400 },
    );
  }

  // Referential integrity: every role requirement must point at a competency
  // that is being saved. A dangling reference would break assessment scoping.
  const ids = new Set(competencies.map((c) => c.id));
  const dangling = roles
    .flatMap((r) => r.requirements.map((req) => req.competencyId))
    .filter((cid) => !ids.has(cid));
  if (dangling.length) {
    return NextResponse.json(
      { error: `Some roles reference competencies that are not in the upload: ${[...new Set(dangling)].slice(0, 3).join(", ")}.` },
      { status: 400 },
    );
  }

  await saveCompetencies(competencies);
  await saveJobRoles(roles);

  return NextResponse.json({
    ok: true,
    competencies: competencies.length,
    roles: roles.length,
  });
}
