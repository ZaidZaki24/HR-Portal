import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import {
  getCandidates,
  getCompetencies,
  getResources,
  saveCandidates,
  saveResources,
} from "@/lib/store";
import { apiAdmin } from "@/lib/session";
import { discoverContent } from "@/lib/agent";
import type { ContentCandidate, ProficiencyLevel, Resource } from "@/lib/types";
import { badJson, readJson } from "@/lib/server/request";
import { MAX_LEVEL } from "@/lib/types";

export const maxDuration = 300;

export async function GET() {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }
  return NextResponse.json({ candidates: await getCandidates() });
}

/** POST — run a discovery sweep for one competency and level band. */
export async function POST(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{
    competencyId?: string;
    levelFrom?: number;
    levelTo?: number;
    preferredProviders?: string[];
    maxResults?: number;
  }>(request);
  if (!body) return badJson();

  const competencies = await getCompetencies();
  const competency = competencies.find((c) => c.id === body.competencyId);
  if (!competency) {
    return NextResponse.json({ error: "Choose a competency to search for." }, { status: 400 });
  }

  const from = Math.min(MAX_LEVEL, Math.max(1, body.levelFrom ?? 1)) as ProficiencyLevel;
  const to = Math.min(MAX_LEVEL, Math.max(from, body.levelTo ?? 3)) as ProficiencyLevel;

  const [resources, existingCandidates] = await Promise.all([getResources(), getCandidates()]);
  const existingTitles = [
    ...resources.map((r) => r.title),
    ...existingCandidates.map((c) => c.title),
  ];

  const { candidates, notice } = await discoverContent({
    competency,
    levelBand: [from, to],
    existingTitles,
    preferredProviders: body.preferredProviders?.filter(Boolean),
    maxResults: Math.min(15, Math.max(1, body.maxResults ?? 8)),
  });

  const now = new Date().toISOString();
  const created: ContentCandidate[] = candidates.map((c) => ({
    ...c,
    id: `cand-${randomUUID().slice(0, 8)}`,
    competencyIds: [competency.id],
    status: "pending",
    discoveredAt: now,
  }));

  if (created.length) {
    await saveCandidates([...created, ...existingCandidates]);
  }

  return NextResponse.json({
    created,
    candidates: created.length ? [...created, ...existingCandidates] : existingCandidates,
    notice,
  });
}

/**
 * PATCH — an administrator's verdict on a candidate. Approving is the only path
 * into the live catalogue; nothing the agent finds is used until this happens.
 */
export async function PATCH(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }

  const body = await readJson<{
    id?: string;
    decision?: "approved" | "rejected";
  }>(request);
  if (!body) return badJson();
  const { id, decision } = body;
  if (!id || (decision !== "approved" && decision !== "rejected")) {
    return NextResponse.json({ error: "Send a candidate id and a decision." }, { status: 400 });
  }

  const candidates = await getCandidates();
  const candidate = candidates.find((c) => c.id === id);
  if (!candidate) return NextResponse.json({ error: "No such candidate." }, { status: 404 });

  candidate.status = decision;

  if (decision === "approved") {
    const resources = await getResources();
    const resourceId = `res-${candidate.id.replace(/^cand-/, "")}`;
    if (!resources.some((r) => r.id === resourceId || r.url === candidate.url)) {
      const resource: Resource = {
        id: resourceId,
        title: candidate.title,
        provider: candidate.provider,
        url: candidate.url,
        modality: candidate.modality,
        minutes: candidate.minutes,
        levelBand: candidate.levelBand,
        competencyIds: candidate.competencyIds,
        summary: candidate.summary,
        access: candidate.access,
        // Discovered items start at the middle of the quality scale — an
        // administrator can raise it in the catalogue editor once it has been
        // used. Claiming best-in-class on the agent's word would distort the
        // planner's ranking.
        quality: 3,
        discovered: true,
        discoveryRationale: candidate.rationale,
      };
      await saveResources([resource, ...resources]);
    }
  }

  await saveCandidates(candidates);
  return NextResponse.json({ candidate });
}

export async function DELETE(request: Request) {
  const admin = await apiAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Administrator access required." }, { status: 403 });
  }
  const body = await readJson<{ id?: string }>(request);
  if (!body) return badJson();
  const { id } = body;
  const candidates = await getCandidates();
  await saveCandidates(candidates.filter((c) => c.id !== id));
  return NextResponse.json({ ok: true });
}
