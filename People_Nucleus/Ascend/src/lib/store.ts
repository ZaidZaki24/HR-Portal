import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { db, dbConfigured, tx } from "./server/pg";
import { nucleusLinked } from "./skills/link";
import type {
  AssessmentItem,
  Competency,
  ContentCandidate,
  LearnerState,
  Resource,
  ScormPackage,
  User,
} from "./types";

/* ------------------------------------------------------------------ *
 * Persistence.
 *
 * Every read and write in the platform goes through this module. It is a
 * file-backed store, which is the right shape for a pilot and the wrong shape
 * for a rollout — but because it is the only place that touches storage, moving
 * to Postgres, DynamoDB or S3 means reimplementing these functions and nothing
 * else. The collection/document split below is deliberately the same split a
 * database schema would use.
 * ------------------------------------------------------------------ */

const DATA_DIR = path.join(process.cwd(), "data");
const LEARNER_DIR = path.join(DATA_DIR, "learners");

/**
 * Where documents live. With ASCEND_STORE_URL set (every deployment), it is
 * Postgres: one row per document, tenant on each (N-12, N-13). Without it —
 * a laptop with no database — the original JSON files. Callers cannot tell
 * the difference, which is the point of keeping every read and write here.
 */
const usePg = () => dbConfigured("ascend");

async function readFileJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(path.join(DATA_DIR, file), "utf8")) as T;
  } catch {
    return fallback;
  }
}

async function writeFileJson(file: string, value: unknown) {
  const target = path.join(DATA_DIR, file);
  await fs.mkdir(path.dirname(target), { recursive: true });
  // Uniquely named temp file then rename, so a crash mid-write cannot leave
  // a truncated store and two writers cannot race to the same temp path.
  const tmp = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), "utf8");
  await fs.rename(tmp, target);
}

/* ------------------------- Postgres documents ------------------------ */

/** "learners/abc.json" is the learner collection, id abc; anything else is its own collection. */
function locate(file: string): { collection: string; id?: string } {
  const m = /^learners\/(.+)\.json$/.exec(file);
  return m ? { collection: "learner", id: m[1] } : { collection: file };
}

/** A person's tenant, learnt whenever the people list is read or written. */
const userTenant = new Map<string, string>();
const DEFAULT_TENANT = "jazz";

function tenantFor(collection: string, id: string, data: unknown): string {
  if (collection === "users.json") return (data as { tenantId?: string }).tenantId ?? DEFAULT_TENANT;
  if (collection === "learner") return userTenant.get(id) ?? DEFAULT_TENANT;
  return "shared";
}

/** What each row last held, so a save only writes the rows that changed. */
const rowCache = new Map<string, Map<string, string>>();

const SHAPE = "__shape";
const DOC = "__doc";

async function pgRead<T>(file: string): Promise<T | null> {
  const { collection, id } = locate(file);
  const q = await db("ascend");
  if (id) {
    const row = await q.one<{ data: T }>("SELECT data FROM ascend_record WHERE collection = $1 AND id = $2", [collection, id]);
    return row ? row.data : null;
  }
  const rows = await q.query<{ id: string; data: unknown }>(
    "SELECT id, data FROM ascend_record WHERE collection = $1 ORDER BY pos, id",
    [collection],
  );
  if (!rows.length) return null;
  const doc = rows.find((r) => r.id === DOC);
  if (doc) return doc.data as T;
  const items = rows.filter((r) => r.id !== SHAPE);
  const cache = new Map<string, string>();
  items.forEach((r, i) => cache.set(r.id, `${i}:${JSON.stringify(r.data)}`));
  rowCache.set(collection, cache);
  if (collection === "users.json") for (const r of items) userTenant.set(r.id, tenantFor(collection, r.id, r.data));
  return items.map((r) => r.data) as T;
}

async function pgWrite(file: string, value: unknown) {
  const { collection, id } = locate(file);
  await tx("ascend", async (q) => {
    if (id) {
      await q.query(
        `INSERT INTO ascend_record (collection, id, tenant_id, data, updated_at) VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, tenant_id = EXCLUDED.tenant_id, updated_at = now()`,
        [collection, id, tenantFor(collection, id, value), JSON.stringify(value)],
      );
      return;
    }
    const isList = Array.isArray(value) && value.every((v) => v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string");
    if (!isList) {
      await q.query(
        `INSERT INTO ascend_record (collection, id, data) VALUES ($1, $2, $3)
         ON CONFLICT (collection, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
        [collection, DOC, JSON.stringify(value)],
      );
      return;
    }
    const items = value as { id: string }[];
    const before = rowCache.get(collection) ?? new Map<string, string>();
    const after = new Map<string, string>();
    await q.query(
      `INSERT INTO ascend_record (collection, id, data) VALUES ($1, $2, '{"array": true}')
       ON CONFLICT (collection, id) DO NOTHING`,
      [collection, SHAPE],
    );
    const changed: { id: string; tenant: string; pos: number; data: string }[] = [];
    items.forEach((item, pos) => {
      const data = JSON.stringify(item);
      const key = `${pos}:${data}`;
      after.set(item.id, key);
      if (before.get(item.id) !== key) changed.push({ id: item.id, tenant: tenantFor(collection, item.id, item), pos, data });
      if (collection === "users.json") userTenant.set(item.id, tenantFor(collection, item.id, item));
    });
    // Batched, so a sync that touches thousands of people is a few statements.
    for (let i = 0; i < changed.length; i += 500) {
      const batch = changed.slice(i, i + 500);
      await q.query(
        `INSERT INTO ascend_record (collection, id, tenant_id, pos, data, updated_at)
         SELECT $1, x.id, x.tenant, x.pos, x.data::jsonb, now()
           FROM jsonb_to_recordset($2::jsonb) AS x(id text, tenant text, pos int, data text)
         ON CONFLICT (collection, id) DO UPDATE
           SET tenant_id = EXCLUDED.tenant_id, pos = EXCLUDED.pos, data = EXCLUDED.data, updated_at = now()`,
        [collection, JSON.stringify(batch)],
      );
    }
    const gone = rowCache.has(collection)
      ? [...before.keys()].filter((k) => !after.has(k))
      : (await q.query<{ id: string }>("SELECT id FROM ascend_record WHERE collection = $1 AND id <> $2", [collection, SHAPE]))
          .map((r) => r.id)
          .filter((k) => !after.has(k));
    if (gone.length) await q.query("DELETE FROM ascend_record WHERE collection = $1 AND id = ANY($2)", [collection, gone]);
    rowCache.set(collection, after);
  });
}

/**
 * First read of a collection in Postgres brings its JSON file across, so
 * moving a running server onto the database loses nothing.
 */
async function readJson<T>(file: string, fallback: T): Promise<T> {
  if (!usePg()) return readFileJson(file, fallback);
  const stored = await pgRead<T>(file);
  if (stored !== null) return stored;
  // Linked to Nucleus: a fresh start. The old files on the volume (people,
  // learner records, question bank, library) stay there as a backup and are
  // not brought across — skills and people come from Nucleus.
  if (nucleusLinked()) return fallback;
  const onDisk = await readFileJson<T | null>(file, null);
  if (onDisk === null) return fallback;
  await pgWrite(file, onDisk);
  return onDisk;
}

/** Per-file write chain: concurrent writes to one file are serialised. */
const writeQueue = new Map<string, Promise<void>>();

async function writeJson(file: string, value: unknown) {
  const previous = writeQueue.get(file) ?? Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(() => (usePg() ? pgWrite(file, value) : writeFileJson(file, value)));
  writeQueue.set(file, next);
  try {
    await next;
  } finally {
    if (writeQueue.get(file) === next) writeQueue.delete(file);
  }
}

/** Learner records on disk that have not been brought into Postgres yet. */
let learnersImported: Promise<void> | null = null;
function importLearners(): Promise<void> {
  if (!usePg() || nucleusLinked()) return Promise.resolve();
  learnersImported ??= (async () => {
    const q = await db("ascend");
    const have = new Set(
      (await q.query<{ id: string }>("SELECT id FROM ascend_record WHERE collection = 'learner'")).map((r) => r.id),
    );
    const files = await fs.readdir(LEARNER_DIR).catch(() => [] as string[]);
    for (const f of files.filter((x) => x.endsWith(".json"))) {
      const id = f.slice(0, -5);
      if (have.has(id)) continue;
      const state = await readFileJson<unknown>(`learners/${f}`, null);
      if (state) await pgWrite(`learners/${f}`, state);
    }
  })().catch((error) => {
    learnersImported = null;
    throw error;
  });
  return learnersImported;
}

/* --------------------------- Collections --------------------------- */

const seeding = new Map<string, Promise<unknown>>();

/**
 * Reads a collection, seeding it once if the file does not exist yet. The
 * in-flight map stops two concurrent first requests from both seeding.
 */
export async function readCollection<T>(file: string, seed: () => T): Promise<T> {
  const stored = await readJson<T | null>(file, null);
  if (stored !== null && (!Array.isArray(stored) || stored.length > 0)) return stored;

  if (!seeding.has(file)) {
    const run = (async () => {
      const raced = await readJson<T | null>(file, null);
      if (raced !== null && (!Array.isArray(raced) || raced.length > 0)) return raced;
      const value = seed();
      await writeJson(file, value);
      return value;
    })().finally(() => seeding.delete(file));
    seeding.set(file, run);
  }
  return seeding.get(file) as Promise<T>;
}

export const writeCollection = <T>(file: string, value: T) => writeJson(file, value);

/* ----------------------------- Framework --------------------------- */

/**
 * Skills, read from the Skills Intelligence Layer in the shape the engine
 * already speaks (Ascend BRD v2.0 I-01). Ascend no longer stores a framework
 * of its own: every place that asked for "competencies" now gets the layer's
 * active skills, keyed by the layer's skill ids.
 */
export async function getCompetencies(): Promise<Competency[]> {
  const { skillsAsCompetencies } = await import("./skills/adapter");
  return skillsAsCompetencies();
}
/** Retired with the in-house framework: skills are changed in the hosted Skills console only. */
export const saveCompetencies = async (_c: Competency[]) => {
  throw new Error("Skills are managed in the Skills console now.");
};

export const getResources = () => readJson<Resource[]>("resources.json", []);
export const saveResources = (r: Resource[]) => writeJson("resources.json", r);

export const getQuestions = () => readJson<AssessmentItem[]>("questions.json", []);
export const saveQuestions = (q: AssessmentItem[]) => writeJson("questions.json", q);

export const getScormPackages = () => readJson<ScormPackage[]>("scorm.json", []);
export const saveScormPackages = (p: ScormPackage[]) => writeJson("scorm.json", p);

export const getCandidates = () => readJson<ContentCandidate[]>("candidates.json", []);
export const saveCandidates = (c: ContentCandidate[]) => writeJson("candidates.json", c);

/* --------------------------- Learner state ------------------------- */

const isoDay = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};

/**
 * A learner's record. New people start empty apart from assigned compliance
 * learning — everything else is earned through assessment and completion.
 */
export function seedLearnerState(user: Pick<User, "id" | "name" | "role" | "department" | "location" | "manager" | "avatarInitials">): LearnerState {
  return {
    profile: {
      id: user.id,
      name: user.name,
      role: user.role === "admin" ? "Platform Administrator" : "",
      department: user.department,
      organisation: "Jazz",
      location: user.location,
      manager: user.manager,
      avatarInitials: user.avatarInitials,
      budgetTotal: 0,
      budgetSpent: 0,
      points: 0,
      pointsThisMonth: 0,
      joinedAt: isoDay(0),
      overview: "",
      preferences: ["Interactive", "Practice", "Article"],
      defaultMinutesPerDay: 30,
    },
    levels: {},
    assessments: [],
    plans: [],
    // A new learner has nothing assigned until they sit their diagnostic.
    // There is no seeded compliance item — everything is earned from a real
    // assessment against this person's role.
    assigned: [],
    completed: [],
    saved: [],
    resourceProgress: {},
    scormTracks: {},
    activity: {},
    dismissedNotifications: [],
  };
}

const learnerFile = (userId: string) => path.join("learners", `${userId}.json`);

/**
 * A learner's levels are not Ascend's to keep (v2.0 I-01): they are read from
 * the person's skills profile each time the record is loaded, and stripped
 * again before it is saved. Only verified and validated levels count here —
 * those are the ones a plan may be built on (C-47).
 */
async function withLevels(userId: string, state: LearnerState): Promise<LearnerState> {
  const { planningLevels } = await import("./skills/adapter");
  state.levels = await planningLevels(userId).catch((error) => {
    console.error("[store] skills profile unavailable:", error instanceof Error ? error.message : error);
    return {};
  });
  return state;
}

export async function getState(userId: string): Promise<LearnerState> {
  return withLevels(userId, await readState(userId));
}

async function readState(userId: string): Promise<LearnerState> {
  const stored = await readJson<LearnerState | null>(learnerFile(userId), null);
  if (stored && stored.profile) return stored;

  // Seeding needs the person's details, which live in the users collection.
  const { findUser } = await import("./people");
  const user = await findUser(userId);
  const seeded = seedLearnerState(
    user ?? {
      id: userId,
      name: "Learner",
      role: "learner",
      department: "",
      location: "",
      manager: "",
      avatarInitials: "L",
    },
  );
  await writeJson(learnerFile(userId), seeded);
  return seeded;
}

export async function saveState(userId: string, next: LearnerState): Promise<LearnerState> {
  await writeJson(learnerFile(userId), { ...next, levels: {} });
  return next;
}

/**
 * Serialises read-modify-write per learner, so concurrent mutations cannot
 * clobber each other. A SCORM course fires initialise, commit and terminate
 * almost simultaneously; without this the earlier writes are lost.
 */
const mutations = new Map<string, Promise<unknown>>();

export async function mutateState(
  userId: string,
  fn: (s: LearnerState) => LearnerState | void,
): Promise<LearnerState> {
  const previous = mutations.get(userId) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(async () => {
    const current = await getState(userId);
    const draft: LearnerState = JSON.parse(JSON.stringify(current));
    const returned = fn(draft);
    return saveState(userId, returned ?? draft);
  });
  mutations.set(userId, run);
  return run as Promise<LearnerState>;
}

export async function resetState(userId: string): Promise<LearnerState> {
  const { findUser } = await import("./people");
  const user = await findUser(userId);
  const seeded = seedLearnerState(
    user ?? {
      id: userId,
      name: "Learner",
      role: "learner",
      department: "",
      location: "",
      manager: "",
      avatarInitials: "L",
    },
  );
  // Through the learner's queue, so a write already in flight (a heartbeat,
  // a SCORM commit) cannot land after the reset and put the old state back.
  return mutateState(userId, () => seeded);
}

/**
 * Every learner record, for organisation-level views.
 *
 * Only learners who have a record — who have signed in and done something —
 * are read, and nothing is created. With the whole directory synced, seeding
 * a record for everyone on every admin page load would write thousands of
 * files for people who have never opened the platform.
 */
export async function getAllStates(): Promise<{ userId: string; state: LearnerState }[]> {
  const { getUsers } = await import("./people");
  const users = await getUsers();
  const active = new Set(users.filter((u) => u.role === "learner" && u.active).map((u) => u.id));
  let records: { userId: string; state: LearnerState | null }[];
  if (usePg()) {
    await importLearners();
    const rows = await (await db("ascend")).query<{ id: string; data: LearnerState }>(
      "SELECT id, data FROM ascend_record WHERE collection = 'learner'",
    );
    records = rows.filter((r) => active.has(r.id)).map((r) => ({ userId: r.id, state: r.data }));
  } else {
    const files = await fs.readdir(LEARNER_DIR).catch(() => [] as string[]);
    const ids = files.filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).filter((id) => active.has(id));
    records = await Promise.all(
      ids.map(async (userId) => ({ userId, state: await readFileJson<LearnerState | null>(learnerFile(userId), null) })),
    );
  }
  const kept = records.filter((x): x is { userId: string; state: LearnerState } => Boolean(x.state?.profile));
  const { planningLevelsFor } = await import("./skills/adapter");
  const levels = await planningLevelsFor(kept.map((k) => k.userId)).catch(() => new Map<string, LearnerState["levels"]>());
  for (const k of kept) k.state.levels = levels.get(k.userId) ?? {};
  return kept;
}

export async function deleteLearnerState(userId: string) {
  if (usePg()) {
    await (await db("ascend")).query("DELETE FROM ascend_record WHERE collection = 'learner' AND id = $1", [userId]);
  }
  await fs.rm(path.join(LEARNER_DIR, `${userId}.json`), { force: true });
}
