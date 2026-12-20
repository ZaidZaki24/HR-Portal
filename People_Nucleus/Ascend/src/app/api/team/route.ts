import { NextResponse } from "next/server";
import { apiUser } from "@/lib/session";
import { getAllStates, getResources, getScormPackages } from "@/lib/store";
import { fullCatalogue } from "@/lib/catalogue";
import { actorFor } from "@/lib/skills/adapter";
import { body, handle } from "@/lib/skills/http";
import { ensureSeeded } from "@/lib/skills/seed";
import { distribution, getPerson, getProfile, teamOf, writeEvidenceBatch } from "@/lib/skills/service";
import { createMeasureRequest, listMeasureRequests } from "@/lib/server/measure-requests";
import { LayerError, type Person, type ProfileLine } from "@/lib/skills/types";

/* ==================================================================== *
 * The manager's screens (v2.0 M-01 to M-08).
 *
 * A manager sees direct reports and acts on them; one level further down is
 * read-only (M-07). What a manager may read and write is decided by the
 * layer from the people record, not by this route.
 * ==================================================================== */

export const dynamic = "force-dynamic";

const summarise = (lines: ProfileLine[]) => ({
  verified: lines.filter((l) => l.tier === "verified").length,
  validated: lines.filter((l) => l.tier === "validated").length,
  declared: lines.filter((l) => l.tier === "declared").length,
  dueRemeasure: lines.filter((l) => l.remeasureDue).length,
  biggestGap: [...lines].filter((l) => l.required).sort((a, b) => b.gap - a.gap || Number(b.critical) - Number(a.critical))[0] ?? null,
});

export async function GET(request: Request) {
  const user = await apiUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  return handle(async () => {
    await ensureSeeded();
    const a = actorFor(user);
    const url = new URL(request.url);
    const team = await teamOf(user.id);

    // S-33 / M-03: the distribution beside the validation control.
    const skillId = url.searchParams.get("distribution");
    if (skillId) {
      const me = await getPerson(user.id);
      const personId = url.searchParams.get("person");
      const person = personId ? team.direct.find((p) => p.id === personId) : null;
      return distribution(skillId, {
        tenantId: person?.tenantId ?? me?.tenantId ?? "jazz",
        roleId: person?.roleId ?? null,
        teamIds: team.direct.map((p) => p.id),
      });
    }

    const states = new Map((await getAllStates()).map((s) => [s.userId, s.state]));
    const requests = await listMeasureRequests();
    const library = fullCatalogue(await getResources(), await getScormPackages());

    const member = async (p: Person, readOnly: boolean) => {
      const profile = await getProfile(a, p.id);
      const state = states.get(p.id);
      const plan = state?.plans.find((x) => x.id === state.activePlanId) ?? state?.plans.find((x) => x.status === "active");
      const acts = plan?.weeks.flatMap((w) => w.activities) ?? [];
      const latest = state?.assessments[0];
      return {
        person: p,
        role: profile.role ? { id: profile.role.id, name: profile.role.name } : null,
        confirmed: Boolean(p.profileConfirmedAt),
        lines: profile.lines,
        ...summarise(profile.lines),
        plan: plan ? { title: plan.title, done: acts.filter((x) => x.status === "complete").length, total: acts.length } : null,
        // R-34: an integrity end is shown as a flag, without the detail.
        integrityFlag: Boolean(latest?.integrity?.terminated),
        openRequests: requests.filter((r) => r.personId === p.id && r.status === "open"),
        readOnly,
      };
    };

    const direct = [];
    for (const p of team.direct) direct.push(await member(p, false));
    const wider = [];
    for (const p of team.skip.slice(0, 60)) wider.push(await member(p, true));

    // M-06: skills where the team is short of target, with the content that exists.
    const gaps = new Map<string, { skillId: string; skillName: string; people: number; totalGap: number; content: number; critical: boolean }>();
    for (const m of direct) {
      for (const l of m.lines) {
        if (!l.required || l.gap <= 0) continue;
        const g = gaps.get(l.skillId) ?? {
          skillId: l.skillId,
          skillName: l.skillName,
          people: 0,
          totalGap: 0,
          content: library.filter((r) => r.competencyIds.includes(l.skillId)).length,
          critical: false,
        };
        g.people++;
        g.totalGap += l.gap;
        g.critical ||= l.critical;
        gaps.set(l.skillId, g);
      }
    }

    return {
      direct,
      wider,
      gaps: [...gaps.values()].sort((x, y) => Number(y.critical) - Number(x.critical) || y.people - x.people || y.totalGap - x.totalGap),
    };
  });
}

export async function POST(request: Request) {
  const user = await apiUser();
  if (!user) return NextResponse.json({ error: "Sign in to continue." }, { status: 401 });
  return handle(async () => {
    await ensureSeeded();
    const a = actorFor(user);
    const input = await body<Record<string, unknown>>(request);
    const action = String(input.action ?? "");

    if (action === "validate") {
      // M-02: several skills and people in one go; the layer checks each is a direct report (S-18).
      const items = (input.items as { personId: string; skillId: string; level: number; reason?: string }[]) ?? [];
      if (!items.length) throw new LayerError("Choose at least one level to validate.", 400);
      const stamp = new Date().toISOString();
      const results = await writeEvidenceBatch(
        a,
        items.map((i) => ({
          kind: "validated" as const,
          personId: i.personId,
          skillId: i.skillId,
          level: i.level,
          reason: i.reason ?? null,
          reference: `validation:${user.id}:${i.personId}:${stamp}`,
        })),
      );
      return { saved: results.length };
    }

    if (action === "request-measure") {
      const personId = String(input.personId ?? "");
      const person = await getPerson(personId);
      if (!person || person.managerId !== user.id) throw new LayerError("You can ask your direct reports to measure.", 403, "M-05");
      const skillIds = ((input.skillIds as string[]) ?? []).filter(Boolean);
      if (!skillIds.length) throw new LayerError("Name the skills to measure.", 400);
      return createMeasureRequest({ personId, managerId: user.id, managerName: user.name, skillIds, note: String(input.note ?? "") });
    }

    throw new LayerError("Unknown action.", 400);
  });
}
