import "server-only";
import { readCollection, writeCollection } from "../store";
import type { ProficiencyLevel } from "../types";

/* ==================================================================== *
 * Udemy Business: the organisation's licensed course library.
 *
 * Courses here cost the learner nothing — the organisation already pays for
 * them — so a plan should reach for them before anything found on the open
 * web.
 *
 * The Udemy Business API cannot search. `courses/list` returns the whole
 * licensed catalogue (about thirty thousand courses, in every language) a
 * hundred at a time, and ignores any search parameter — verified against the
 * jazz account, Dec 2026. So the catalogue is mirrored: the English,
 * non-practice-test courses are copied into the store, refreshed once a day,
 * and searched here. A full pull is ~300 pages and takes several minutes, so
 * it always runs in the background; a plan built before the first pull
 * finishes simply uses web search, as it did before.
 *
 * There is no timer. The refresh starts whenever the mirror is read and found
 * older than REFRESH_HOURS (plan builds and the admin check both read it), or
 * when an administrator asks for one: POST /api/admin/udemy.
 *
 * Credentials come from four environment variables, set in the `ascend`
 * OpenShift secret (see deploy/README.md):
 *
 *   UDEMY_SUBDOMAIN      the account name, as in <subdomain>.udemy.com
 *   UDEMY_ACCOUNT_ID     the numeric organisation id
 *   UDEMY_CLIENT_ID      the API client id
 *   UDEMY_CLIENT_SECRET  the API client secret
 *
 * This is a deliberate exception to SETUP.md's per-tenant rule, for a
 * single-tenant (JazzWorld) deployment: whichever tenant builds a plan gets
 * this one library. Moving it into a sealed `content_source` row is the
 * multi-tenant version.
 * ==================================================================== */

const FILE = "udemy-catalogue.json";
const PAGE_SIZE = 100; // the API's maximum
const PARALLEL_PAGES = 4;
const TIMEOUT_MS = 60_000;
const REFRESH_HOURS = 24;
const FIELDS = [
  "id", "title", "url", "headline", "level", "locale", "estimated_content_length",
  "is_practice_test_course", "topics", "primary_category", "primary_subcategory",
].join(",");

function settings() {
  const subdomain = (process.env.UDEMY_SUBDOMAIN ?? "").trim().replace(/^https?:\/\//i, "").replace(/\.udemy\.com.*$/i, "");
  return {
    subdomain,
    accountId: (process.env.UDEMY_ACCOUNT_ID ?? "").trim(),
    clientId: (process.env.UDEMY_CLIENT_ID ?? "").trim(),
    clientSecret: (process.env.UDEMY_CLIENT_SECRET ?? "").trim(),
  };
}

export function udemyConfigured(): boolean {
  const s = settings();
  return Boolean(s.subdomain && s.accountId && s.clientId && s.clientSecret);
}

/** Which of the four variables are missing — names only, never values. */
export function udemyMissing(): string[] {
  const s = settings();
  return [
    ["UDEMY_SUBDOMAIN", s.subdomain],
    ["UDEMY_ACCOUNT_ID", s.accountId],
    ["UDEMY_CLIENT_ID", s.clientId],
    ["UDEMY_CLIENT_SECRET", s.clientSecret],
  ].filter(([, v]) => !v).map(([name]) => name);
}

export class UdemyError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

/* ------------------------------ The mirror ------------------------------ */

/** One course as kept in the store: only what search and a plan need. */
interface MirroredCourse {
  id: string;
  title: string;
  url: string;
  headline: string;
  level: string;
  minutes: number;
  topics: string[];
  category: string;
  subcategory: string;
}

interface Catalogue {
  syncedAt: string;
  /** Courses in the whole licensed catalogue, before the English filter. */
  total: number;
  courses: MirroredCourse[];
}

export interface UdemyCourse {
  externalId: string;
  title: string;
  url: string;
  minutes: number;
  summary: string;
  /** Udemy's own level label, as given ("Beginner", "All Levels", …). */
  level: string;
  /** Null for "All Levels" or no label: the caller decides. */
  levelBand: [ProficiencyLevel, ProficiencyLevel] | null;
}

export interface SyncState {
  running: boolean;
  startedAt?: string;
  pagesDone?: number;
  pagesTotal?: number;
  lastError?: string;
}

const g = globalThis as unknown as { __udemySync?: Promise<void>; __udemyState?: SyncState; __udemyCache?: Catalogue };
const state = (): SyncState => (g.__udemyState ??= { running: false });

const str = (v: unknown) => (typeof v === "string" ? v : "");
const titleOf = (v: unknown) => str((v as { title?: unknown } | null)?.title);

function mirror(raw: Record<string, unknown>, subdomain: string): MirroredCourse | null {
  if (raw.is_practice_test_course) return null;
  const locale = str((raw.locale as { locale?: unknown } | null)?.locale);
  if (locale && !locale.toLowerCase().startsWith("en")) return null;
  const title = str(raw.title).trim();
  let url = str(raw.url).trim();
  if (url.startsWith("/")) url = `https://${subdomain}.udemy.com${url}`;
  if (!title || !/^https?:\/\//i.test(url)) return null;
  const minutes = Number(raw.estimated_content_length ?? 0);
  return {
    id: String(raw.id ?? url),
    title,
    url,
    headline: str(raw.headline).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300),
    level: str(raw.level),
    minutes: Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes) : 60,
    topics: Array.isArray(raw.topics) ? raw.topics.map(titleOf).filter(Boolean) : [],
    category: titleOf(raw.primary_category),
    subcategory: titleOf(raw.primary_subcategory),
  };
}

async function fetchPage(page: number): Promise<{ count: number; results: Record<string, unknown>[] }> {
  const s = settings();
  const url =
    `https://${s.subdomain}.udemy.com/api-2.0/organizations/${encodeURIComponent(s.accountId)}/courses/list/` +
    `?page=${page}&page_size=${PAGE_SIZE}&fields[course]=${FIELDS}`;
  const auth = Buffer.from(`${s.clientId}:${s.clientSecret}`).toString("base64");

  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
    } catch (error) {
      if (attempt < 3) continue;
      const cause = error instanceof Error ? ((error.cause as { code?: string } | undefined)?.code ?? error.message) : String(error);
      throw new UdemyError(`Could not reach ${s.subdomain}.udemy.com (${cause}).`);
    }
    if (res.status === 401 || res.status === 403) throw new UdemyError("Udemy rejected the credentials — check UDEMY_CLIENT_ID and UDEMY_CLIENT_SECRET.", res.status);
    if (res.status === 404) throw new UdemyError("Udemy answered 404 — check UDEMY_SUBDOMAIN and UDEMY_ACCOUNT_ID.", res.status);
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, attempt * 5_000));
      continue;
    }
    if (!res.ok) throw new UdemyError(`Udemy answered ${res.status} on page ${page}.`, res.status);
    const body = (await res.json()) as { count?: number; results?: Record<string, unknown>[] };
    return { count: Number(body.count ?? 0), results: body.results ?? [] };
  }
}

async function pullCatalogue(): Promise<void> {
  const s = settings();
  const st = state();
  const first = await fetchPage(1);
  // Paged by what Udemy actually sent, not what was asked for: it caps
  // page_size silently, and trusting the request would skip most pages.
  const perPage = first.results.length || PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(first.count / perPage));
  st.pagesTotal = pages;
  st.pagesDone = 1;

  const courses = first.results.map((r) => mirror(r, s.subdomain)).filter((c): c is MirroredCourse => c !== null);
  let next = 2;
  const worker = async () => {
    while (next <= pages) {
      const page = next++;
      const { results } = await fetchPage(page);
      for (const r of results) {
        const c = mirror(r, s.subdomain);
        if (c) courses.push(c);
      }
      st.pagesDone = (st.pagesDone ?? 0) + 1;
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_PAGES }, worker));

  // A page can shift while the catalogue is read; keep each course once.
  const unique = [...new Map(courses.map((c) => [c.id, c])).values()];
  const catalogue: Catalogue = { syncedAt: new Date().toISOString(), total: first.count, courses: unique };
  await writeCollection(FILE, catalogue);
  g.__udemyCache = catalogue;
  console.log(`[udemy] catalogue synced: ${unique.length} English courses of ${first.count}`);
}

/** Start a refresh unless one is running. Returns at once; the pull runs on. */
export function startUdemySync(): SyncState {
  const st = state();
  if (!udemyConfigured() || g.__udemySync) return st;
  Object.assign(st, { running: true, startedAt: new Date().toISOString(), pagesDone: 0, pagesTotal: undefined, lastError: undefined });
  g.__udemySync = pullCatalogue()
    .catch((error) => {
      st.lastError = error instanceof Error ? error.message : String(error);
      console.error("[udemy] catalogue sync failed:", st.lastError);
    })
    .finally(() => {
      st.running = false;
      g.__udemySync = undefined;
    });
  return st;
}

async function catalogue(): Promise<Catalogue> {
  const current = g.__udemyCache ?? (g.__udemyCache = await readCollection<Catalogue>(FILE, () => ({ syncedAt: "", total: 0, courses: [] })));
  const age = current.syncedAt ? Date.now() - Date.parse(current.syncedAt) : Infinity;
  if (age > REFRESH_HOURS * 3_600_000) startUdemySync();
  return current;
}

export async function udemyStatus() {
  const c = await catalogue();
  return { syncedAt: c.syncedAt || null, courses: c.courses.length, catalogueTotal: c.total, sync: { ...state() } };
}

/* ------------------------------- Search -------------------------------- */

const STOP = new Set(["and", "the", "for", "with", "of", "to", "in", "on", "a", "an", "&", "skills", "skill"]);
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9+#.]+/).filter(Boolean);

/** Udemy's labels onto the platform's 1..7 proficiency scale. */
function bandFor(level: string): [ProficiencyLevel, ProficiencyLevel] | null {
  const l = level.toLowerCase();
  if (l.includes("beginner") || l.includes("introductory")) return [1, 3];
  if (l.includes("intermediate")) return [3, 5];
  if (l.includes("expert") || l.includes("advanced")) return [5, 7];
  return null;
}

/**
 * Rank the mirrored catalogue against a skill name. A course must mention
 * enough of the skill's words to count at all; where it mentions them matters
 * (title and Udemy's own topic tags outweigh the headline), and the whole
 * phrase in the title outranks scattered words. "Skills" is dropped: in
 * "Communication Skills" only "communication" says anything.
 */
function rank(courses: MirroredCourse[], query: string, max: number): MirroredCourse[] {
  const phrase = query.toLowerCase().trim();
  const all = [...new Set(words(phrase))];
  const keys = all.filter((w) => !STOP.has(w) && w.length > 1);
  const terms = keys.length ? keys : all;
  if (!terms.length) return [];
  const needed = terms.length <= 2 ? terms.length : Math.ceil(terms.length * 0.6);

  const scored: { c: MirroredCourse; score: number }[] = [];
  for (const c of courses) {
    const title = new Set(words(c.title));
    const topics = new Set(c.topics.flatMap(words));
    const sub = new Set(words(`${c.subcategory} ${c.category}`));
    const head = new Set(words(c.headline));
    let hits = 0;
    let score = 0;
    for (const t of terms) {
      const w = (title.has(t) ? 3 : 0) + (topics.has(t) ? 3 : 0) + (sub.has(t) ? 1 : 0) + (head.has(t) ? 1 : 0);
      if (w) hits++;
      score += w;
    }
    if (hits < needed) continue;
    if (c.title.toLowerCase().includes(phrase)) score += 6;
    if (c.topics.some((t) => t.toLowerCase() === phrase)) score += 6;
    scored.push({ c, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, max).map((x) => x.c);
}

/**
 * Search the licensed library for a skill. Empty while the first mirror is
 * still being pulled — the caller falls back to web search.
 */
export async function searchUdemy(query: string, max = 4): Promise<UdemyCourse[]> {
  if (!udemyConfigured()) throw new UdemyError(`Udemy is not configured: ${udemyMissing().join(", ")} not set.`);
  const { courses } = await catalogue();
  return rank(courses, query, max).map((c) => ({
    externalId: c.id,
    title: c.title,
    url: c.url,
    minutes: c.minutes,
    summary: c.headline,
    level: c.level,
    levelBand: bandFor(c.level),
  }));
}
