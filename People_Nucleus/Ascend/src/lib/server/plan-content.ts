import "server-only";
import { createHash } from "node:crypto";
import { discoverContent } from "../agent";
import { getCandidates, getResources, saveCandidates, saveResources } from "../store";
import { searchUdemy, udemyConfigured } from "./udemy";
import type { PlannerInput } from "../planner";
import type { ContentCandidate, ProficiencyLevel, Resource } from "../types";

/* ==================================================================== *
 * The best learning material on the web, found for this plan.
 *
 * When Udemy Business is configured (see udemy.ts), the organisation's
 * licensed library is searched first, and the web only for skills it left
 * short of ENOUGH.
 *
 * Before a plan is written, the content agent searches the web (Coursera,
 * Udemy, LinkedIn Learning, edX, YouTube, vendor academies, books, articles)
 * for each skill the plan covers that has little real content in the
 * library yet, pitched from the person's measured level to their role's
 * target. It only returns material it has confirmed exists (see
 * discoverContent). What it finds goes into the plan's catalogue and into the
 * content library (marked as discovered, provider as found), and is logged
 * as an approved candidate in Content discovery so administrators can see
 * where it came from and remove anything they don't want.
 * ==================================================================== */

/** Skills with at least this many real (non-internal) items are not searched again. */
const ENOUGH = 3;
const PER_SKILL = 4;
const PARALLEL = 3;

/** How licensed Udemy Business courses are labelled; the planner prefers it by name. */
export const UDEMY_PROVIDER = "Udemy Business";

const idFor = (url: string) => `res-web-${createHash("sha1").update(url).digest("hex").slice(0, 10)}`;

export async function findWebContent(input: PlannerInput): Promise<{ added: Resource[]; searched: number; notice?: string }> {
  const real = (skillId: string) => input.resources.filter((r) => !r.internal && r.competencyIds.includes(skillId)).length;
  const wanted = input.intake.competencyIds.filter((id) => real(id) < ENOUGH);
  if (!wanted.length) return { added: [], searched: 0 };

  const byId = new Map(input.competencies.map((c) => [c.id, c]));
  const library = await getResources();
  const knownUrls = new Set(library.map((r) => r.url));
  const existingTitles = library.map((r) => r.title);
  const added: Resource[] = [];
  const logged: ContentCandidate[] = [];
  let notice: string | undefined;

  const bandFor = (skillId: string): [ProficiencyLevel, ProficiencyLevel] => {
    const measured = input.results.find((r) => r.competencyId === skillId)?.measuredLevel ?? 1;
    const target = (input.intake.targetLevels[skillId] ?? measured) as ProficiencyLevel;
    return [Math.min(measured, target) as ProficiencyLevel, Math.max(measured, target) as ProficiencyLevel];
  };

  // The organisation's licensed Udemy Business library first: free to the
  // learner, and real by construction, so no verification step is needed.
  if (udemyConfigured()) {
    const licensed = wanted.map((skillId) => async () => {
      const competency = byId.get(skillId);
      if (!competency) return;
      const band = bandFor(skillId);
      try {
        const courses = await searchUdemy(competency.name, PER_SKILL);
        const now = new Date().toISOString();
        for (const c of courses) {
          if (knownUrls.has(c.url)) continue;
          knownUrls.add(c.url);
          const id = idFor(c.url);
          const levelBand = c.levelBand ?? band;
          const rationale = `In the organisation's Udemy Business library${c.level ? ` (${c.level})` : ""}, matched on ${competency.name}.`;
          added.push({
            id,
            title: c.title,
            provider: UDEMY_PROVIDER,
            modality: "Course",
            url: c.url,
            minutes: c.minutes,
            competencyIds: [skillId],
            levelBand,
            summary: c.summary,
            quality: 4,
            access: "Subscription",
            discovered: true,
            discoveryRationale: rationale,
          });
          logged.push({
            id: `cand-${id.slice(8)}`, title: c.title, provider: UDEMY_PROVIDER, url: c.url, modality: "Course",
            minutes: c.minutes, levelBand, summary: c.summary, rationale, competencyIds: [skillId],
            access: "Subscription", status: "approved", discoveredAt: now, sources: [c.url],
          });
        }
      } catch (error) {
        console.error(`[plan] Udemy search for ${competency.name} failed:`, error instanceof Error ? error.message : error);
      }
    });
    for (let i = 0; i < licensed.length; i += PARALLEL) await Promise.all(licensed.slice(i, i + PARALLEL).map((run) => run()));
  }

  // The open web only for skills the licensed library left short.
  const fromLibrary = (skillId: string) => added.filter((r) => r.competencyIds.includes(skillId)).length;
  const work = wanted.filter((skillId) => real(skillId) + fromLibrary(skillId) < ENOUGH).map((skillId) => async () => {
    const competency = byId.get(skillId);
    if (!competency) return;
    const band = bandFor(skillId);
    try {
      const found = await discoverContent({ competency, levelBand: band, existingTitles, maxResults: PER_SKILL });
      if (found.notice && !found.candidates.length) notice ??= found.notice;
      const now = new Date().toISOString();
      for (const c of found.candidates) {
        if (!c.url || knownUrls.has(c.url)) continue;
        knownUrls.add(c.url);
        const id = idFor(c.url);
        added.push({
          id,
          title: c.title,
          provider: c.provider,
          modality: c.modality,
          url: c.url,
          minutes: c.minutes,
          competencyIds: [skillId],
          levelBand: c.levelBand,
          summary: c.summary,
          quality: 4,
          access: c.access,
          discovered: true,
          discoveryRationale: `${c.rationale} (Found by the planning agent.)`,
        });
        logged.push({ ...c, id: `cand-${id.slice(8)}`, competencyIds: [skillId], status: "approved", discoveredAt: now });
      }
    } catch (error) {
      console.error(`[plan] web search for ${competency.name} failed:`, error instanceof Error ? error.message : error);
    }
  });

  // A few skills at a time: each search makes several web calls.
  for (let i = 0; i < work.length; i += PARALLEL) await Promise.all(work.slice(i, i + PARALLEL).map((run) => run()));

  if (added.length) {
    // Re-read before writing: someone may have changed the library meanwhile.
    const current = await getResources();
    const urls = new Set(current.map((r) => r.url));
    await saveResources([...current, ...added.filter((r) => !urls.has(r.url))]);
    await saveCandidates([...logged, ...(await getCandidates())]);
  }
  return { added, searched: wanted.length, notice };
}
