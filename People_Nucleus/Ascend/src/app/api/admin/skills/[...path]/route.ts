import { NextResponse } from "next/server";
import { apiAdmin } from "@/lib/session";
import { actorFor, flushOutbox, invalidateSkillsCache } from "@/lib/skills/adapter";
import { body, handle } from "@/lib/skills/http";
import { ensureSeeded } from "@/lib/skills/seed";
import * as svc from "@/lib/skills/service";
import * as cold from "@/lib/skills/coldstart";
import { suggestForRequest, writeDescriptors } from "@/lib/skills/ai";
import { LayerError } from "@/lib/skills/types";
import { LEVELS } from "@/lib/types";

/* ==================================================================== *
 * The Skills console, hosted in Ascend's admin (v2.0 A-41 to A-43; layer
 * S-45 to S-50). The screens call the layer only; Ascend stores nothing
 * from them. Administrators are scoped to their tenants.
 * ==================================================================== */

export const dynamic = "force-dynamic";
// Cold-start steps make several model calls.
export const maxDuration = 300;

type Ctx = { params: Promise<{ path: string[] }> };

async function route(request: Request, ctx: Ctx, method: "GET" | "POST") {
  const admin = await apiAdmin();
  if (!admin) return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  const a = actorFor(admin);
  const scope = a.kind === "person" ? (a.adminTenants ?? null) : null;
  const { path } = await ctx.params;
  const url = new URL(request.url);
  const [p0, p1, p2] = path;

  return handle(async () => {
    await ensureSeeded();

    if (method === "GET") {
      if (p0 === "overview") {
        const [tenants, clusters, skills, roles, requests, health, certifications] = await Promise.all([
          svc.listTenants(),
          svc.listClusters(),
          svc.listSkills(),
          svc.listRoles({ tenantIds: scope }),
          svc.listRequests(a, { status: ["open"] }),
          svc.health(),
          svc.listCertifications(),
        ]);
        // A-56: approved content per skill and level, against the levels roles need.
        const { getResources, getScormPackages } = await import("@/lib/store");
        const { fullCatalogue } = await import("@/lib/catalogue");
        const library = fullCatalogue(await getResources(), await getScormPackages());
        const coverage = skills
          .filter((s) => s.status === "active")
          .map((s) => {
            const counts = LEVELS.map(
              (lvl) => library.filter((r) => r.competencyIds.includes(s.id) && r.levelBand[0] <= lvl && r.levelBand[1] >= lvl).length,
            );
            const needed = Math.max(0, ...roles.flatMap((r) => r.requirements.filter((q) => q.skillId === s.id).map((q) => q.targetLevel)));
            return { skillId: s.id, name: s.name, counts, needed };
          });
        return {
          coverage,
          tenants: scope ? tenants.filter((t) => scope.includes(t.id)) : tenants,
          clusters,
          skills,
          roles,
          openRequests: requests.length,
          health,
          certifications,
          groupWide: scope === null,
          cap: svc.MAX_ACTIVE_SKILLS,
        };
      }
      if (p0 === "requests") return svc.listRequests(a, { status: url.searchParams.getAll("status") as never });
      if (p0 === "export") {
        const file = await svc.exportList(a);
        return new NextResponse(JSON.stringify(file, null, 2), {
          headers: {
            "content-type": "application/json",
            "content-disposition": `attachment; filename="skills-list-${new Date().toISOString().slice(0, 10)}.json"`,
          },
        });
      }
      if (p0 === "audit") return svc.auditTrail(a, url.searchParams.get("entity") ?? "", url.searchParams.get("id") ?? "");
      if (p0 === "role" && p1) {
        const asOf = url.searchParams.get("asOf");
        return svc.getRole(p1, asOf ? new Date(asOf) : undefined);
      }
      if (p0 === "coldstart" && p1 === "departments") return cold.departments(a, url.searchParams.get("tenant") ?? "jazz");
      if (p0 === "coldstart" && p1) return cold.getRun(a, p1);
      if (p0 === "coldstart") return cold.listRuns(a);
      if (p0 === "person" && p1) return svc.getProfile(a, p1, { withEvidence: true });
    }

    if (method === "POST") {
      const input = await body<Record<string, unknown>>(request).catch(() => ({}) as Record<string, unknown>);
      const done = <T>(v: T) => {
        invalidateSkillsCache();
        return v;
      };
      if (p0 === "tenants") return done(await svc.saveTenant(a, input as never));
      if (p0 === "clusters") return done(await svc.saveCluster(a, input as never));
      if (p0 === "skills" && !p1) return done(await svc.saveSkill(a, input as never));
      if (p0 === "skills" && p1 && p2 === "merge") return done(await svc.mergeSkill(a, p1, String(input.into ?? "")));
      if (p0 === "skills" && p1 && p2 === "unmerge") return done(await svc.unmergeSkill(a, p1));
      if (p0 === "skills" && p1 && p2 === "retire") return done(await svc.retireSkill(a, p1));
      if (p0 === "skills" && p1 && p2 === "describe") {
        // AI drafts descriptors for the owner to edit (S-05); nothing is saved here.
        const s = await svc.getSkill(p1);
        if (!s) throw new LayerError("No such skill.", 404);
        return writeDescriptors(s.name, s.summary, scope?.[0] ?? "jazz");
      }
      if (p0 === "roles" && !p1) return done(await svc.saveRole(a, input as never));
      if (p0 === "roles" && p1 && p2 === "requirements") {
        const role = await svc.setRequirements(a, p1, (input.requirements as never) ?? [], { reason: String(input.reason ?? "") || undefined });
        return done(role);
      }
      if (p0 === "roles" && p1 && p2 === "delete") return done(await svc.deleteRole(a, p1));
      if (p0 === "requests" && p1 && p2 === "decide") return done(await svc.decideRequest(a, Number(p1), input as never));
      if (p0 === "requests" && p1 && p2 === "suggest") {
        const reqs = await svc.listRequests(a);
        const r = reqs.find((x) => x.id === Number(p1));
        if (!r) throw new LayerError("No such request.", 404);
        const list = (await svc.listSkills({ status: ["active"] })).map((s) => ({ id: s.id, name: s.name, aliases: s.aliases }));
        return { skillId: await suggestForRequest(r.name, r.reason, list, r.tenantId) };
      }
      if (p0 === "import") return done(await svc.importList(a, input as never));
      if (p0 === "evidence" && p1 && p2 === "supersede") return done(await svc.supersedeEvidence(a, Number(p1), String(input.reason ?? "")));
      if (p0 === "maintenance") {
        const result = await svc.runMaintenance();
        return { ...result, outbox: await flushOutbox() };
      }
      if (p0 === "coldstart" && !p1) return cold.startRun(a, String(input.tenantId ?? ""), (input.departments as string[]) ?? []);
      if (p0 === "coldstart" && p1) {
        const step = p2;
        if (step === "cluster") return cold.clusterRun(a, p1);
        if (step === "roles") return cold.reviewRoles(a, p1, (input.edits as never) ?? []);
        if (step === "draft") return cold.draftRun(a, p1);
        if (step === "drafts") return cold.editDrafts(a, p1, String(input.proposalId ?? ""), (input.lines as never) ?? []);
        if (step === "merge") return cold.mergeRun(a, p1);
        if (step === "merges") return cold.decideMerges(a, p1, (input.decisions as never) ?? []);
        if (step === "describe") return cold.describeRun(a, p1);
        if (step === "skill") return cold.editNewSkill(a, p1, String(input.name ?? ""), (input.patch as never) ?? {});
        if (step === "load") {
          const run = await cold.loadRun(a, p1);
          invalidateSkillsCache();
          const { pullRolesFromLayer } = await import("@/lib/skills/roles-sync");
          await pullRolesFromLayer();
          return run;
        }
      }
    }
    throw new LayerError("No such endpoint.", 404);
  });
}

export const GET = (request: Request, ctx: Ctx) => route(request, ctx, "GET");
export const POST = (request: Request, ctx: Ctx) => route(request, ctx, "POST");
