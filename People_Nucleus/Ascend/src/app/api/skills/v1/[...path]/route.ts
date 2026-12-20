import { NextResponse } from "next/server";
import { asOfParam, body, callerFor, deny, handle } from "@/lib/skills/http";
import { ensureSeeded } from "@/lib/skills/seed";
import {
  LayerError,
  createRequest,
  getProfile,
  getRole,
  getSkill,
  health,
  listCertifications,
  listClusters,
  listEvents,
  listRoles,
  listSkills,
  resolveSkill,
  subscribe,
  teamOf,
  writeEvidence,
  type EvidenceInput,
} from "@/lib/skills/service";
import type { Actor, EvidenceKind } from "@/lib/skills/types";

/* ==================================================================== *
 * Skills Intelligence Layer API, version 1 (S-51 to S-58).
 *
 * Every consumer — Ascend, Jazzy, Moxiv, the ATS, Bench, the performance
 * module — uses this one API; there is no direct table access. Reads return
 * only what the caller may see; writes are typed evidence, never a level.
 * A breaking change ships as /api/skills/v2 with v1 kept alongside (S-56).
 *
 *   GET  /skills  /skills/resolve?name=  /skills/:id  /clusters
 *   GET  /roles   /roles/:id             (?asOf= replays any date, S-12)
 *   GET  /people/:id/profile             (?evidence=1, ?role= for a target role)
 *   GET  /teams/:managerId
 *   POST /evidence/:kind                 declared | peer | validated | verified_sitting |
 *                                        verified_checkpoint | verified_at_hire | certification |
 *                                        completion | tempo | kpi
 *   POST /requests                       a missing skill, with a reason (S-10)
 *   GET  /events?after=&type=            POST /subscriptions
 *   GET  /certifications                 GET /health
 * ==================================================================== */

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };

async function route(request: Request, ctx: Ctx, method: "GET" | "POST") {
  const actor = await callerFor(request);
  const { path } = await ctx.params;
  const url = new URL(request.url);
  const [a, b, c] = path;

  // Health is open to monitoring; it carries counts, never people.
  if (method === "GET" && a === "health") return handle(async () => health());
  if (!actor) return deny();

  return handle(async () => {
    await ensureSeeded();
    if (method === "GET") {
      if (a === "skills" && b === "resolve") return { skill: await resolveSkill(url.searchParams.get("name") ?? "") };
      if (a === "skills" && b) {
        const s = await getSkill(b, asOfParam(url));
        if (!s) throw new LayerError("No such skill.", 404);
        return s;
      }
      if (a === "skills") {
        return listSkills({
          q: url.searchParams.get("q") ?? undefined,
          clusterId: url.searchParams.get("cluster") ?? undefined,
          status: ["active"],
          asOf: asOfParam(url),
          tenantId: url.searchParams.get("tenant") ?? undefined,
        });
      }
      if (a === "clusters") return listClusters();
      if (a === "roles" && b) {
        const r = await getRole(b, asOfParam(url));
        if (!r) throw new LayerError("No such role.", 404);
        return r;
      }
      if (a === "roles") {
        const tenant = url.searchParams.get("tenant");
        return listRoles({ tenantIds: tenant ? [tenant] : null, asOf: asOfParam(url), status: ["active"] });
      }
      if (a === "people" && b && c === "profile") {
        const p = await getProfile(actor, b, {
          withEvidence: url.searchParams.get("evidence") === "1",
          asOf: asOfParam(url),
          roleId: url.searchParams.get("role") ?? undefined,
        });
        return markClaims(actor, p);
      }
      if (a === "teams" && b) {
        // A manager reads their own team; administrators and systems any team.
        const team = await teamOf(b);
        const profiles = [];
        for (const p of team.direct) {
          profiles.push(markClaims(actor, await getProfile(actor, p.id)));
        }
        return { managerId: b, members: profiles };
      }
      if (a === "events") {
        return listEvents(actor, {
          after: Number(url.searchParams.get("after") ?? 0),
          types: url.searchParams.getAll("type"),
          tenantId: url.searchParams.get("tenant") ?? undefined,
        });
      }
      if (a === "certifications") return listCertifications();
    }
    if (method === "POST") {
      if (a === "evidence" && b) {
        const input = await body<Omit<EvidenceInput, "kind">>(request);
        const result = await writeEvidence(actor, { ...input, kind: b as EvidenceKind });
        return NextResponse.json(result, { status: result.duplicate ? 200 : 201 });
      }
      if (a === "requests") return createRequest(actor, await body(request));
      if (a === "subscriptions") {
        await subscribe(actor, await body(request));
        return { ok: true };
      }
    }
    throw new LayerError("No such endpoint.", 404);
  });
}

/** S-26: systems that read across the organisation get declared skills marked as claims. */
function markClaims(actor: Actor, profile: Awaited<ReturnType<typeof getProfile>>) {
  const { access: _access, ...rest } = profile;
  void _access;
  if (actor.kind !== "system") return rest;
  return { ...rest, lines: rest.lines.map((l) => ({ ...l, claim: l.tier === "declared" })) };
}

export const GET = (request: Request, ctx: Ctx) => route(request, ctx, "GET");
export const POST = (request: Request, ctx: Ctx) => route(request, ctx, "POST");
