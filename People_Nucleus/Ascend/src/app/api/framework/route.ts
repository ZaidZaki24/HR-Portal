import { NextResponse } from "next/server";
import {
  getCompetencies,
  getResources,
  saveCompetencies,
  saveResources,
} from "@/lib/store";
import { apiAdmin } from "@/lib/session";
import type { Competency, Resource } from "@/lib/types";
import { badJson, readJson } from "@/lib/server/request";
import { LEVELS } from "@/lib/types";

export async function GET() {
  const user = await apiAdmin();
  if (!user) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const [competencies, resources] = await Promise.all([getCompetencies(), getResources()]);
  return NextResponse.json({ competencies, resources });
}

/** Shape guard — the admin screen posts hand-edited JSON, so validate it. */
function validateCompetencies(input: unknown): { ok: true; value: Competency[] } | { ok: false; error: string } {
  if (!Array.isArray(input)) return { ok: false, error: "Expected a JSON array of competencies." };
  if (input.length < 1) return { ok: false, error: "The framework needs at least one competency." };
  if (input.length > 40) return { ok: false, error: "That is more than 40 competencies — split the framework instead." };

  const ids = new Set<string>();
  for (const [i, item] of input.entries()) {
    const c = item as Partial<Competency>;
    const where = `Entry ${i + 1}`;
    if (!c.id || typeof c.id !== "string") return { ok: false, error: `${where}: "id" is required.` };
    if (!/^[a-z0-9-]+$/.test(c.id))
      return { ok: false, error: `${where}: "id" must be lower-case letters, numbers and hyphens ("${c.id}").` };
    if (ids.has(c.id)) return { ok: false, error: `Duplicate id "${c.id}".` };
    ids.add(c.id);
    if (!c.name || typeof c.name !== "string") return { ok: false, error: `${where}: "name" is required.` };
    if (!c.domain || typeof c.domain !== "string") return { ok: false, error: `${where}: "domain" is required.` };
    if (!Array.isArray(c.subSkills) || c.subSkills.length < 1)
      return { ok: false, error: `${where}: "subSkills" must list at least one sub-skill.` };
    if (!c.levelDescriptors || typeof c.levelDescriptors !== "object")
      return { ok: false, error: `${where}: "levelDescriptors" is required.` };
    for (const level of LEVELS.map(String)) {
      if (!c.levelDescriptors[level])
        return { ok: false, error: `${where}: missing level descriptor "${level}".` };
    }
    if (typeof c.hoursPerLevel !== "number" || c.hoursPerLevel <= 0)
      return { ok: false, error: `${where}: "hoursPerLevel" must be a positive number.` };
  }
  return { ok: true, value: input as Competency[] };
}

/**
 * Level descriptors for a competency created inline while defining a role.
 *
 * The framework screen asks for all five in full, which is right when you are
 * authoring a framework deliberately. It is the wrong ask halfway through
 * creating a role, so these are generated from a progression that holds for
 * any competency — guided work, then routine independence, then full
 * ownership, then setting the approach for others, then defining the practice.
 *
 * They are a starting point, not a finished rubric. An assessment measures
 * against these, so a competency that matters should be refined in
 * Framework & content — which is what the form tells the admin.
 */
function draftLevelDescriptors(name: string): Record<string, string> {
  const it = name.toLowerCase();
  return {
    "1": `Applies ${it} on familiar work, with guidance and an example to follow.`,
    "2": `Handles routine ${it} independently and escalates anything unfamiliar.`,
    "3": `Owns ${it} end to end within their own scope, including the judgement calls.`,
    "4": `Sets the approach to ${it} across a team and resolves the ambiguous cases.`,
    "5": `Defines how the organisation practises ${it} and develops others in it.`,
  };
}

/**
 * Creates one competency. Used by the role editor, so that defining a role
 * does not require the framework to have been authored first — which is the
 * normal state for a client being onboarded.
 */
export async function POST(request: Request) {
  const user = await apiAdmin();
  if (!user) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{
    name?: string;
    domain?: string;
    summary?: string;
    subSkills?: unknown;
    hoursPerLevel?: number;
  }>(request);
  if (!body) return badJson();

  const name = body.name?.trim();
  if (!name) return NextResponse.json({ error: "Give the competency a name." }, { status: 400 });
  if (name.length > 60) {
    return NextResponse.json({ error: "Keep the name under 60 characters." }, { status: 400 });
  }

  const subSkills = Array.isArray(body.subSkills)
    ? body.subSkills.map((s) => String(s).trim()).filter(Boolean).slice(0, 12)
    : [];
  if (subSkills.length < 1) {
    return NextResponse.json(
      {
        error:
          "List at least one sub-skill. Sub-skills are what the diagnostic measures separately, " +
          "and they are how a plan targets the actual gap rather than the whole competency.",
      },
      { status: 400 },
    );
  }

  // A pasted competency description carries its own level bands ("L1–2: …",
  // "Level 3 — …"). Splitting that on commas produces fragments like
  // "calling model APIs" and "L3: Can build RAG pipelines", which then become
  // the topics the diagnostic is spread across and the gap profile is keyed
  // on. The result is a plausible-looking framework that measures nothing, so
  // this is refused rather than accepted and quietly degraded.
  const levelBand = /^L\s*\d\s*[–\-—]?\s*\d?\s*:|^Level\s*\d/i;
  const bands = subSkills.filter((s) => levelBand.test(s));
  if (bands.length) {
    return NextResponse.json(
      {
        error:
          `"${bands[0]}" is a level descriptor, not a sub-skill. Sub-skills are the distinct ` +
          `topics inside the competency — "RAG pipelines", "Prompt evaluation" — each one a ` +
          `thing the diagnostic can test separately. What each level looks like is set per ` +
          `competency in Framework & content, not here.`,
      },
      { status: 400 },
    );
  }
  const tooLong = subSkills.find((s) => s.length > 80);
  if (tooLong) {
    return NextResponse.json(
      {
        error:
          `"${tooLong.slice(0, 60)}…" is too long for a sub-skill. Each one should be a short ` +
          `topic name, not a description — they are used as labels on the gap profile.`,
      },
      { status: 400 },
    );
  }

  const competencies = await getCompetencies();
  if (competencies.length >= 40) {
    return NextResponse.json(
      { error: "That is more than 40 competencies — split the framework instead." },
      { status: 400 },
    );
  }
  const clash = competencies.find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (clash) {
    return NextResponse.json(
      { error: `"${clash.name}" is already in the framework. Select it from the list instead.` },
      { status: 409 },
    );
  }

  const base =
    name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) ||
    "competency";
  let id = base;
  let n = 2;
  while (competencies.some((c) => c.id === id)) id = `${base}-${n++}`;

  const competency: Competency = {
    id,
    name,
    domain: body.domain?.trim() || "General",
    summary: body.summary?.trim() || `What good ${name.toLowerCase()} looks like in this organisation.`,
    levelDescriptors: draftLevelDescriptors(name),
    subSkills,
    criticalFor: [],
    hoursPerLevel:
      typeof body.hoursPerLevel === "number" && body.hoursPerLevel > 0 ? body.hoursPerLevel : 12,
  };

  await saveCompetencies([...competencies, competency]);
  return NextResponse.json({ competency });
}

export async function PUT(request: Request) {
  const user = await apiAdmin();
  if (!user) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{
    competencies?: unknown;
    resources?: unknown;
  }>(request);
  if (!body) return badJson();

  if (body.competencies !== undefined) {
    const checked = validateCompetencies(body.competencies);
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
    await saveCompetencies(checked.value);
  }

  if (body.resources !== undefined) {
    if (!Array.isArray(body.resources)) {
      return NextResponse.json({ error: "Expected a JSON array of resources." }, { status: 400 });
    }
    const ids = new Set<string>();
    for (const [i, item] of body.resources.entries()) {
      const r = item as Partial<Resource>;
      if (!r.id || !r.title || !r.provider || !r.modality) {
        return NextResponse.json(
          { error: `Resource ${i + 1} needs at least id, title, provider and modality.` },
          { status: 400 },
        );
      }
      if (ids.has(r.id)) {
        return NextResponse.json({ error: `Duplicate resource id "${r.id}".` }, { status: 400 });
      }
      ids.add(r.id);
    }
    await saveResources(body.resources as Resource[]);
  }

  const [competencies, resources] = await Promise.all([getCompetencies(), getResources()]);
  return NextResponse.json({ competencies, resources });
}
