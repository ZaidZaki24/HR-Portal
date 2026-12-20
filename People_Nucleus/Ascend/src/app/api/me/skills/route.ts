import { NextResponse } from "next/server";
import { apiUser } from "@/lib/session";
import { getResources, getState } from "@/lib/store";
import { actorFor, myProfile } from "@/lib/skills/adapter";
import { body, handle } from "@/lib/skills/http";
import { prefillDeclaration, suggestForRequest } from "@/lib/skills/ai";
import { cvFor } from "@/lib/skills/talent-stub";
import { listMeasureRequests } from "@/lib/server/measure-requests";
import {
  confirmDeclaration,
  createRequest,
  getDraft,
  isManager,
  listCertifications,
  listRequests,
  listSkills,
  saveDraft,
  writeEvidence,
} from "@/lib/skills/service";
import { LayerError } from "@/lib/skills/types";

/* ==================================================================== *
 * My skills (v2.0 C-36 to C-41), for the signed-in person.
 *
 *   GET                         profile by tier with evidence, draft, requests
 *   POST { action: "prefill" }  AI drafts the declaration (C-37)
 *   POST { action: "confirm", items }       writes declared evidence
 *   POST { action: "declare", skillId, level }  change one claim later
 *   POST { action: "request", name, reason }    a skill not on the list (C-38)
 *   POST { action: "certification", certificationId, issuedOn }
 * ==================================================================== */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const user = await apiUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  return handle(async () => {
    const a = actorFor(user);
    const profile = await myProfile(user, { withEvidence: true });
    const [draft, requests, manager, certifications, measure] = await Promise.all([
      getDraft(user.id),
      listRequests(a, { mine: true }),
      isManager(user.id),
      listCertifications(),
      listMeasureRequests(),
    ]);
    const { access: _a, ...rest } = profile as typeof profile & { access?: unknown };
    void _a;
    return {
      ...rest,
      confirmed: Boolean(profile.person.profileConfirmedAt),
      draft,
      requests,
      isManager: manager,
      certifications,
      measureRequests: measure.filter((m) => m.personId === user.id && m.status === "open"),
    };
  });
}

export async function POST(request: Request) {
  const user = await apiUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  return handle(async () => {
    const a = actorFor(user);
    const input = await body<Record<string, unknown>>(request);
    const action = String(input.action ?? "");

    if (action === "prefill") {
      const profile = await myProfile(user);
      const state = await getState(user.id);
      const library = await getResources();
      const history = [
        ...state.completed.map((c) => `Completed: ${library.find((r) => r.id === c.resourceId)?.title ?? c.resourceId}`),
        ...state.assessments.flatMap((r) => r.results.map((x) => `Assessment ${r.createdAt.slice(0, 10)}: ${x.competencyId} measured P${x.measuredLevel}`)),
      ];
      const skills = profile.lines
        .filter((l) => l.required)
        .map((l) => ({ id: l.skillId, name: l.skillName, target: l.target, descriptors: l.descriptors }));
      if (!skills.length) {
        throw new LayerError("Your role has no skills set yet, so there is nothing to pre-fill. Ask your administrator to assign your role.", 409);
      }
      const out = await prefillDeclaration(
        { person: { name: user.name, title: user.jobTitle ?? "", department: user.department }, role: profile.role, skills, history, cv: cvFor({ name: user.name, title: user.jobTitle ?? "", department: user.department }) },
        profile.person.tenantId,
        user.id,
      );
      await saveDraft(user.id, out.items.map((i) => ({ ...i, level: i.level, source: out.source })));
      return { draft: await getDraft(user.id), source: out.source };
    }

    if (action === "confirm") {
      const items = (input.items as { skillId: string; level: number | null }[]) ?? [];
      return confirmDeclaration(a, user.id, items);
    }

    if (action === "declare") {
      return writeEvidence(a, {
        kind: "declared",
        personId: user.id,
        skillId: String(input.skillId ?? ""),
        level: Number(input.level),
        reference: `declaration:${user.id}:${new Date().toISOString()}`,
      });
    }

    if (action === "request") {
      const name = String(input.name ?? "");
      const reason = String(input.reason ?? "");
      const list = (await listSkills({ status: ["active"] })).map((s) => ({ id: s.id, name: s.name, aliases: s.aliases }));
      const suggested = await suggestForRequest(name, reason, list, "jazz");
      return createRequest(a, { name, reason, suggestedSkillId: suggested });
    }

    if (action === "certification") {
      const certs = await listCertifications();
      const cert = certs.find((c) => c.id === input.certificationId);
      if (!cert) throw new LayerError("Pick a certification from the approved list.", 400, "S-19");
      const issued = String(input.issuedOn ?? "") || new Date().toISOString().slice(0, 10);
      return writeEvidence(a, {
        kind: "certification",
        personId: user.id,
        skillId: cert.skillId,
        level: cert.level,
        reference: `certification:${user.id}:${cert.id}:${issued}`,
        observedAt: new Date(issued).toISOString(),
        detail: { certificationId: cert.id },
      });
    }

    throw new LayerError("Unknown action.", 400);
  });
}
