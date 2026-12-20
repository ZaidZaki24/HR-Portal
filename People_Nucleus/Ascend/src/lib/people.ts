import "server-only";
import { randomUUID } from "node:crypto";
import { hashPassword } from "./passwords";
import { readCollection, writeCollection } from "./store";
import type { JobRole, ProficiencyLevel, User } from "./types";
import { nucleusLinked } from "./skills/link";

/* ------------------------------------------------------------------ *
 * People and job roles
 * ------------------------------------------------------------------ */

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

/** Demo accounts. Passwords are shown on the sign-in screen for the pilot. */
function seedUsers(): User[] {
  // Linked to Nucleus: a fresh start with no password accounts. People come
  // from Nucleus and administrators from ASCEND_ADMIN_EMAILS.
  if (nucleusLinked()) return [];
  const now = new Date().toISOString();
  const make = (
    email: string,
    name: string,
    role: User["role"],
    jobRoleId: string | undefined,
    department: string,
    password: string,
  ): User => ({
    id: `user-${email.split("@")[0].replace(/[^a-z0-9]/gi, "-").toLowerCase()}`,
    email,
    name,
    role,
    jobRoleId,
    department,
    location: "Islamabad, Pakistan",
    manager: role === "admin" ? "Chief People Officer" : "Head of Talent & OD",
    avatarInitials: initials(name),
    passwordHash: hashPassword(password),
    createdAt: now,
    active: true,
  });

  return [
    make("admin@jazz.com.pk", "Platform Administrator", "admin", undefined, "Human Resources", "zaid1234"),
    make("sana.raza@jazz.com.pk", "Sana Raza", "learner", "commercial-manager", "Commercial", "learner1234"),
    make("bilal.ahmed@jazz.com.pk", "Bilal Ahmed", "learner", "product-manager", "Digital", "learner1234"),
    make("hira.malik@jazz.com.pk", "Hira Malik", "learner", "delivery-lead", "Technology", "learner1234"),
    make("omar.sheikh@jazz.com.pk", "Omar Sheikh", "learner", "commercial-manager", "Commercial", "learner1234"),
    make("ayesha.noor@jazz.com.pk", "Ayesha Noor", "learner", "cx-manager", "Customer Experience", "learner1234"),
  ];
}

/**
 * Seed job roles. This is the role-based half of the competency model: a role
 * owns the competencies expected of it and the level each is expected at, and
 * every learner in that role inherits them as their default targets.
 */
function seedRoles(): JobRole[] {
  // No fallback roles. The JazzWorld framework in roles.json is the single
  // source of truth; if it is missing that is an error to fix, not a cue to
  // invent demo roles.
  return [];
}

/* ------------------------------- Access ---------------------------- */

export const getUsers = () => readCollection<User[]>("users.json", seedUsers);

/**
 * Saves the people list and mirrors the people who changed into the skills
 * layer's people record — its stand-in for People OS during the pilot (I-02).
 * Only people whose details differ from the last save are pushed.
 */
const pushed = new Map<string, string>();
export async function saveUsers(users: User[]) {
  await writeCollection("users.json", users);
  const fingerprint = (u: User) =>
    JSON.stringify([u.email, u.name, u.jobTitle, u.department, u.location, u.managerId, u.jobRoleId, u.active, u.tenantId]);
  const changed = users.filter((u) => pushed.get(u.id) !== fingerprint(u));
  if (!changed.length) return;
  try {
    const { pushPeople } = await import("./skills/adapter");
    const withheld = await pushPeople(changed);
    for (const u of changed) if (!withheld.has(u.id)) pushed.set(u.id, fingerprint(u));
  } catch (error) {
    console.error("[people] skills layer not updated:", error instanceof Error ? error.message : error);
  }
}

/**
 * Serialises read-modify-write of the people list. Writes to the file are
 * already queued, but a sign-in stamping lastSeenAt reads, changes and saves
 * the whole list — without this it could write back a copy read before an
 * administrator's edit and undo it.
 */
let usersChain: Promise<unknown> = Promise.resolve();
export function lockUsers<T>(fn: () => Promise<T>): Promise<T> {
  const run = usersChain.catch(() => {}).then(fn);
  usersChain = run;
  return run;
}

/**
 * Roles and their requirements come from the skills layer (v2.0 A-41/A-42).
 * Ascend keeps no copy; the Skills console is the only place they change.
 */
export async function getJobRoles(): Promise<JobRole[]> {
  const { rolesAsJobRoles } = await import("./skills/adapter");
  return rolesAsJobRoles();
}
/** Retired with the in-house framework. */
export const saveJobRoles = async (_roles: JobRole[]) => {
  throw new Error("Roles are managed in the Skills console now.");
};
void seedRoles;

export async function findUserByEmail(email: string): Promise<User | undefined> {
  const users = await getUsers();
  const needle = email.trim().toLowerCase();
  return users.find((u) => u.email.toLowerCase() === needle);
}

export async function findUser(id: string): Promise<User | undefined> {
  return (await getUsers()).find((u) => u.id === id);
}

export function upsertUser(input: Parameters<typeof upsertUserNow>[0]) {
  return lockUsers(() => upsertUserNow(input));
}

async function upsertUserNow(input: {
  id?: string;
  email: string;
  name: string;
  role: User["role"];
  jobRoleId?: string;
  department: string;
  location?: string;
  manager?: string;
  managerId?: string;
  tenantId?: string;
  adminTenants?: string[];
  password?: string;
  active?: boolean;
}): Promise<{ ok: true; user: User } | { ok: false; error: string }> {
  const users = await getUsers();
  const email = input.email.trim().toLowerCase();
  if (!email.includes("@")) return { ok: false, error: "Enter a valid email address." };
  if (!input.name.trim()) return { ok: false, error: "Enter the person's name." };

  const clash = users.find((u) => u.email.toLowerCase() === email && u.id !== input.id);
  if (clash) return { ok: false, error: "Someone already uses that email address." };

  if (input.password && input.password.length < 8) {
    return { ok: false, error: "Set a password of at least 8 characters." };
  }
  // Learners may sign in with their email alone; administrators always need a password.
  // Signing in through Nucleus (no local login) never uses an Ascend password.
  const { localLoginEnabled } = await import("./nucleus");
  const needsPassword =
    localLoginEnabled() && (input.role === "admin" || process.env.LEARNER_EMAIL_SIGNIN !== "true");

  if (input.id) {
    const existing = users.find((u) => u.id === input.id);
    if (!existing) return { ok: false, error: "That person no longer exists." };
    if (needsPassword && !existing.passwordHash && !input.password) {
      return { ok: false, error: "Set a password of at least 8 characters so they can sign in." };
    }
    Object.assign(existing, {
      email,
      name: input.name.trim(),
      role: input.role,
      jobRoleId: input.jobRoleId || undefined,
      department: input.department,
      location: input.location ?? existing.location,
      manager: input.manager ?? existing.manager,
      managerId: input.managerId === undefined ? existing.managerId : input.managerId || undefined,
      tenantId: input.tenantId ?? existing.tenantId,
      adminTenants: input.adminTenants === undefined ? existing.adminTenants : input.adminTenants.length ? input.adminTenants : undefined,
      avatarInitials: initials(input.name),
      active: input.active ?? existing.active,
      ...(input.password ? { passwordHash: hashPassword(input.password) } : {}),
    });
    await saveUsers(users);
    return { ok: true, user: existing };
  }

  if (needsPassword && !input.password) {
    return { ok: false, error: "Set a password of at least 8 characters." };
  }

  const user: User = {
    id: `user-${randomUUID().slice(0, 8)}`,
    email,
    name: input.name.trim(),
    role: input.role,
    jobRoleId: input.jobRoleId || undefined,
    department: input.department,
    location: input.location ?? "",
    manager: input.manager ?? "",
    managerId: input.managerId || undefined,
    tenantId: input.tenantId,
    adminTenants: input.adminTenants?.length ? input.adminTenants : undefined,
    avatarInitials: initials(input.name),
    passwordHash: input.password ? hashPassword(input.password) : "",
    createdAt: new Date().toISOString(),
    active: input.active ?? true,
  };
  await saveUsers([...users, user]);
  return { ok: true, user };
}

/** Competency targets a learner inherits from their job role. */
export async function roleTargets(
  jobRoleId: string | undefined,
): Promise<Record<string, ProficiencyLevel>> {
  if (!jobRoleId) return {};
  const role = (await getJobRoles()).find((r) => r.id === jobRoleId);
  if (!role) return {};
  return Object.fromEntries(role.requirements.map((r) => [r.competencyId, r.targetLevel]));
}

/* --------------------------- Directory sync ------------------------- */

/**
 * Brings the people list in line with the Microsoft directory.
 *
 * New employees arrive as learners with no password — they sign in with
 * their work email. People already here keep everything the platform owns
 * (access level, job role, password, learning record); only what the
 * directory owns is refreshed: name, department, title, office, manager and
 * entity (the tenant, from the mailbox domain). Directory
 * accounts that have left are deactivated, never deleted, so their learning
 * history survives. Administrators are left exactly as they are.
 */
type DirectorySource = "msgraph" | "nucleus";
const ID_PREFIX: Record<DirectorySource, string> = { msgraph: "user-ms-", nucleus: "user-nx-" };

export function syncDirectory(people: import("./server/msgraph").DirectoryPerson[], source: DirectorySource = "msgraph") {
  return lockUsers(() => syncDirectoryNow(people, source));
}

async function syncDirectoryNow(
  people: import("./server/msgraph").DirectoryPerson[],
  source: DirectorySource = "msgraph",
): Promise<{ total: number; added: number; updated: number; deactivated: number; reactivated: number }> {
  const users = await getUsers();
  const byEmail = new Map(users.map((u) => [u.email.toLowerCase(), u]));
  const inDirectory = new Set<string>();
  const now = new Date().toISOString();
  let added = 0;
  let updated = 0;
  let deactivated = 0;
  let reactivated = 0;

  for (const person of people) {
    person.email = person.email.trim().toLowerCase();
    inDirectory.add(person.email);
    const existing = byEmail.get(person.email);
    if (existing) {
      if (existing.role === "admin") continue;
      existing.name = person.name;
      existing.department = person.department || existing.department;
      existing.jobTitle = person.jobTitle || existing.jobTitle;
      existing.location = person.location || existing.location;
      existing.avatarInitials = initials(person.name);
      existing.externalId = person.id;
      if (person.tenantId) existing.tenantId = person.tenantId;
      if (person.managerExternalId !== undefined) existing.managerId = person.managerExternalId ? `${ID_PREFIX[source]}${person.managerExternalId}` : undefined;
      if (person.managerName) existing.manager = person.managerName;
      // Linked to Nucleus, Nucleus owns everyone it lists (incl. people first
      // seen through the Microsoft Teams sync), so it can reactivate them.
      if (source === "nucleus") existing.source = "nucleus";
      if (existing.source === source && !existing.active) {
        existing.active = true;
        reactivated++;
      }
      updated++;
      continue;
    }
    const user: User = {
      id: `${ID_PREFIX[source]}${person.id}`,
      email: person.email,
      name: person.name,
      role: "learner",
      department: person.department,
      jobTitle: person.jobTitle || undefined,
      location: person.location,
      manager: person.managerName ?? "",
      managerId: person.managerExternalId ? `${ID_PREFIX[source]}${person.managerExternalId}` : undefined,
      tenantId: person.tenantId,
      avatarInitials: initials(person.name),
      passwordHash: "",
      createdAt: now,
      active: true,
      source,
      externalId: person.id,
    };
    users.push(user);
    byEmail.set(person.email, user);
    added++;
  }

  for (const user of users) {
    if (user.source === source && user.active && !inDirectory.has(user.email.toLowerCase())) {
      user.active = false;
      deactivated++;
    }
  }

  await saveUsers(users);
  return { total: people.length, added, updated, deactivated, reactivated };
}


/* --------------------------- Nucleus people ------------------------- */

interface NxPerson {
  email: string;
  name: string | null;
  employee_code: string | null;
  title: string | null;
  department: string | null;
  division: string | null;
  grade: string | null;
  location: string | null;
  source: string;
}

const NX_PEOPLE_COLUMNS = "email, name, employee_code, title, department, division, grade, location, source";

/* ---------------------- job role from title + grade ------------------ */

interface NxRoleRow { id: string; name: string; division: string | null; job_family: string | null; grade: string | null }

const normText = (s?: string | null) =>
  (s ?? "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const normGrade = (s?: string | null) => (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

export type RoleMatch = "title+grade+division" | "title+grade" | "title" | "ambiguous" | "none" | "no-title";

/**
 * Finds a person's Nucleus role from their HR job title and grade: the role
 * whose title AND grade AND division match; failing that title + grade;
 * failing that the title alone when the taxonomy has it at one grade only.
 * Capitals, spacing and punctuation are ignored. Two or more equally good
 * candidates count as ambiguous and assign nothing.
 */
export function roleMatcher(roles: NxRoleRow[]) {
  const by3 = new Map<string, NxRoleRow[]>();
  const by2 = new Map<string, NxRoleRow[]>();
  const by1 = new Map<string, NxRoleRow[]>();
  const push = (m: Map<string, NxRoleRow[]>, k: string, r: NxRoleRow) => m.set(k, [...(m.get(k) ?? []), r]);
  for (const r of roles) {
    const t = normText(r.name);
    if (!t) continue;
    push(by3, `${t}|${normGrade(r.grade)}|${normText(r.division)}`, r);
    push(by2, `${t}|${normGrade(r.grade)}`, r);
    push(by1, t, r);
  }
  return (p: { title?: string | null; grade?: string | null; division?: string | null }): { roleId?: string; how: RoleMatch } => {
    const t = normText(p.title);
    if (!t) return { how: "no-title" };
    const g = normGrade(p.grade);
    const d = normText(p.division);
    const exact = g && d ? by3.get(`${t}|${g}|${d}`) : undefined;
    if (exact?.length === 1) return { roleId: exact[0].id, how: "title+grade+division" };
    const tg = g ? by2.get(`${t}|${g}`) : undefined;
    if (tg?.length === 1) return { roleId: tg[0].id, how: "title+grade" };
    if ((exact?.length ?? 0) > 1 || (tg?.length ?? 0) > 1) return { how: "ambiguous" };
    const titleOnly = by1.get(t);
    if (titleOnly?.length === 1) return { roleId: titleOnly[0].id, how: "title" };
    return { how: titleOnly?.length ? "ambiguous" : "none" };
  };
}

async function loadRoleMatcher() {
  const { NX, nxQuery } = await import("./server/nucleus-db");
  const roles = await nxQuery<NxRoleRow>(`SELECT id, name, division, job_family, grade FROM ${NX.role}`);
  return roleMatcher(roles);
}

/**
 * Linked to Nucleus, only Nucleus's people (and the configured admins) are
 * active: anyone else — people from the earlier Microsoft Teams sync who
 * aren't current employees, the old local "Platform Administrator" — is
 * deactivated (never deleted, so it can be undone). Returns how many.
 */
async function retireNonNucleusNow(nucleusEmails: Set<string>) {
  const admins = adminEmails();
  const users = await getUsers();
  let n = 0;
  for (const u of users) {
    const email = u.email.toLowerCase();
    if (u.active && !nucleusEmails.has(email) && !admins.has(email)) {
      u.active = false;
      n++;
    }
  }
  if (n) await saveUsers(users);
  return n;
}

/**
 * Sets each Nucleus person's job title, grade, division and — unless an
 * administrator chose their role by hand — their job role from the taxonomy.
 */
async function assignRolesNow(rows: NxPerson[]) {
  const match = await loadRoleMatcher();
  const byEmail = new Map(rows.map((r) => [r.email.trim().toLowerCase(), r]));
  const counts: Record<RoleMatch | "manual", number> = {
    "title+grade+division": 0, "title+grade": 0, title: 0, ambiguous: 0, none: 0, "no-title": 0, manual: 0,
  };
  const users = await getUsers();
  let changed = 0;
  const cleared: User[] = [];
  for (const u of users) {
    const before = JSON.stringify([u.jobTitle, u.grade, u.division, u.jobRoleId, u.jobRoleSource]);
    // A role from before the link (Ascend's own demo roles) no longer exists —
    // for anyone, listed in Nucleus or not.
    if (u.jobRoleId && !u.jobRoleId.startsWith("nx-")) {
      cleared.push({ ...u });
      u.jobRoleId = undefined;
      u.jobRoleSource = undefined;
    }
    const row = byEmail.get(u.email.toLowerCase());
    if (!row) {
      if (JSON.stringify([u.jobTitle, u.grade, u.division, u.jobRoleId, u.jobRoleSource]) !== before) changed++;
      continue;
    }
    u.jobTitle = row.title?.trim() || u.jobTitle;
    u.grade = row.grade?.trim() || undefined;
    u.division = row.division?.trim() || undefined;
    if (u.jobRoleSource === "manual") {
      counts.manual++;
    } else {
      const m = match({ title: row.title, grade: row.grade, division: row.division });
      counts[m.how]++;
      if (m.roleId) {
        u.jobRoleId = m.roleId;
        u.jobRoleSource = "nucleus";
      } else if (u.jobRoleSource === "nucleus") {
        // Their title or grade no longer matches a role: take the old one away.
        if (u.jobRoleId) cleared.push(u);
        u.jobRoleId = undefined;
        u.jobRoleSource = undefined;
      }
    }
    if (JSON.stringify([u.jobTitle, u.grade, u.division, u.jobRoleId, u.jobRoleSource]) !== before) changed++;
  }
  if (changed) await saveUsers(users);
  if (cleared.length) {
    // "No role" on a normal save means "keep what the layer has", so say it.
    const { clearPersonRole } = await import("./skills/adapter");
    for (const u of cleared) {
      await clearPersonRole(u).catch((e) => console.error("[people] role not cleared:", e instanceof Error ? e.message : e));
    }
  }
  return counts;
}

/* Who has no role in the skills database either: not asked again for a minute. */
const noLayerRole = new Map<string, number>();

/**
 * Someone with no role in Ascend whom the skills database has placed on one
 * (set in the Skills console, a cold-start load, an earlier sync): Ascend
 * takes that role on, marked as set by an administrator so the Nucleus sync
 * keeps it. Returns the updated account, or undefined if nothing changed.
 */
export async function adoptLayerRole(user: User): Promise<User | undefined> {
  if (user.jobRoleId || Date.now() - (noLayerRole.get(user.id) ?? 0) < 60_000) return undefined;
  const { dbConfigured, db } = await import("./server/pg");
  if (!dbConfigured("skills")) return undefined;
  const row = await (await db("skills")).one<{ role_id: string | null }>(
    "SELECT p.role_id FROM person p JOIN role r ON r.id = p.role_id AND r.status = 'active' WHERE p.id = $1",
    [user.id],
  );
  if (!row?.role_id) {
    noLayerRole.set(user.id, Date.now());
    return undefined;
  }
  return lockUsers(async () => {
    const users = await getUsers();
    const record = users.find((u) => u.id === user.id);
    if (!record || record.jobRoleId) return record;
    record.jobRoleId = row.role_id!;
    record.jobRoleSource = "manual";
    await saveUsers(users);
    return record;
  });
}

/** Ascend accounts with no role that the skills database has placed: adopted in one pass (Nucleus sync). */
async function adoptLayerRolesNow(): Promise<number> {
  const { dbConfigured, db } = await import("./server/pg");
  if (!dbConfigured("skills")) return 0;
  const rows = await (await db("skills")).query<{ id: string; role_id: string }>(
    "SELECT p.id, p.role_id FROM person p JOIN role r ON r.id = p.role_id AND r.status = 'active' WHERE p.role_id IS NOT NULL",
  );
  const byId = new Map(rows.map((r) => [r.id, r.role_id]));
  const users = await getUsers();
  let n = 0;
  for (const u of users) {
    const roleId = byId.get(u.id);
    if (!u.jobRoleId && roleId) {
      u.jobRoleId = roleId;
      u.jobRoleSource = "manual";
      n++;
    }
  }
  if (n) await saveUsers(users);
  return n;
}

/** An administrator chose (or cleared) this person's role: the sync leaves it alone from now on. */
export function markRoleManual(id: string) {
  return lockUsers(async () => {
    const users = await getUsers();
    const u = users.find((x) => x.id === id);
    if (!u || u.jobRoleSource === "manual") return;
    u.jobRoleSource = "manual";
    await saveUsers(users);
  });
}

function asDirectoryPerson(p: NxPerson): import("./server/msgraph").DirectoryPerson {
  const email = p.email.trim().toLowerCase();
  return {
    // Employee number when HR has one; hires from Nucleus are keyed by email.
    id: p.employee_code?.trim() || `e-${email.replace(/[^a-z0-9]+/g, "-")}`,
    name: p.name?.trim() || email.split("@")[0],
    email,
    department: p.department?.trim() || p.division?.trim() || "",
    jobTitle: p.title?.trim() || "",
    location: p.location?.trim() || "",
    company: p.source === "nucleus_hire" ? "Hired through Nucleus" : undefined,
  };
}

/**
 * Who administers Ascend. ASCEND_ADMIN_EMAILS (comma-separated) replaces this
 * list when set; otherwise these people are administrators. Each also keeps
 * their own learner side, which is where they land (the header's "Switch to
 * admin" opens the console).
 */
const DEFAULT_ADMIN_EMAILS = [
  "zaid.zaki@jazz.com.pk",
  "abduhu.khan@jazz.com.pk",
  "zeeshan.nadeem@jazz.com.pk",
  "kibria.ahmad@jazz.com.pk",
  "mahum.saad@jazz.com.pk",
];

const adminEmails = () =>
  new Set(
    (process.env.ASCEND_ADMIN_EMAILS?.trim() ? process.env.ASCEND_ADMIN_EMAILS.split(",") : DEFAULT_ADMIN_EMAILS)
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.includes("@")),
  );

/** Make the configured administrators admins (creating their account if Nucleus doesn't list them). */
async function applyAdminsNow(): Promise<number> {
  const admins = adminEmails();
  if (!admins.size) return 0;
  const users = await getUsers();
  const now = new Date().toISOString();
  let changed = 0;
  for (const email of admins) {
    const user = users.find((u) => u.email.toLowerCase() === email);
    if (user) {
      if (user.role !== "admin" || !user.active) {
        user.role = "admin";
        user.active = true;
        changed++;
      }
      continue;
    }
    const name = email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    users.push({
      id: `user-nx-admin-${email.replace(/[^a-z0-9]+/g, "-")}`,
      email,
      name,
      role: "admin",
      department: "",
      location: "",
      manager: "",
      avatarInitials: initials(name),
      passwordHash: "",
      createdAt: now,
      active: true,
      source: "local",
    });
    changed++;
  }
  if (changed) await saveUsers(users);
  return changed;
}

/**
 * Everyone Nucleus says may learn here: current employees + people hired in
 * Nucleus. Adds and updates them; people who dropped off (left Jazz) are
 * deactivated, never deleted.
 */
export async function syncPeopleFromNucleus() {
  const empty = { total: 0, added: 0, updated: 0, deactivated: 0, reactivated: 0, admins: 0, roles: null as Record<string, number> | null };
  if (!nucleusLinked()) return empty;
  const { dbConfigured } = await import("./server/pg");
  const { NX, nucleusDbConfigured, nxQuery } = await import("./server/nucleus-db");
  if (!dbConfigured("skills") || !nucleusDbConfigured()) return empty;
  const rows = await nxQuery<NxPerson>(`SELECT ${NX_PEOPLE_COLUMNS} FROM ${NX.people}`);
  const people = rows.filter((r) => r.email?.includes("@")).map(asDirectoryPerson);
  const { listTenants, tenantForEmail } = await import("./skills/service");
  const tenants = await listTenants();
  for (const p of people) p.tenantId = tenantForEmail(tenants, p.email) ?? "jazz";
  // Nothing came back is a broken read, not "everyone left": change nothing.
  if (!people.length) throw new Error("Nucleus returned no people; nothing was changed.");
  const result = await syncDirectory(people, "nucleus");
  result.deactivated += await lockUsers(() => retireNonNucleusNow(new Set(people.map((p) => p.email))));
  const roles = await lockUsers(() => assignRolesNow(rows));
  const adopted = await lockUsers(adoptLayerRolesNow).catch(() => 0);
  if (roles && adopted) roles.manual = (roles.manual ?? 0) + adopted;
  const admins = await lockUsers(applyAdminsNow);
  return { ...result, roles, admins };
}

/**
 * ASCEND_ADMIN_EMAILS, applied when someone signs in (Nucleus-linked or not):
 * a listed person becomes an administrator, their account created if Ascend
 * doesn't have one yet. Everyone else is returned unchanged.
 */
export async function ensureConfiguredAdmin(email: string): Promise<User | undefined> {
  const needle = email.trim().toLowerCase();
  if (!adminEmails().has(needle)) return findUserByEmail(needle);
  return lockUsers(async () => {
    await applyAdminsNow();
    return (await getUsers()).find((u) => u.email.toLowerCase() === needle);
  });
}

/**
 * A person arriving through the Nucleus hand-off whom Ascend doesn't know yet:
 * look them up in Nucleus and create their account if Nucleus lists them (or
 * they are a configured administrator). Undefined when Nucleus doesn't.
 */
export async function provisionFromNucleus(email: string): Promise<User | undefined> {
  if (!nucleusLinked()) return undefined;
  const needle = email.trim().toLowerCase();
  const { dbConfigured } = await import("./server/pg");
  const { NX, nucleusDbConfigured, nxOne } = await import("./server/nucleus-db");
  if (!dbConfigured("skills") || !nucleusDbConfigured()) return undefined;
  const row = await nxOne<NxPerson>(`SELECT ${NX_PEOPLE_COLUMNS} FROM ${NX.people} WHERE email = $1`, [needle]);
  if (!row && !adminEmails().has(needle)) return undefined;
  return lockUsers(async () => {
    const users = await getUsers();
    let user = users.find((u) => u.email.toLowerCase() === needle);
    if (!user && row) {
      const p = asDirectoryPerson(row);
      const { listTenants, tenantForEmail } = await import("./skills/service");
      user = {
        id: `${ID_PREFIX.nucleus}${p.id}`,
        email: p.email,
        name: p.name,
        role: "learner",
        department: p.department,
        jobTitle: p.jobTitle || undefined,
        location: p.location,
        manager: "",
        tenantId: tenantForEmail(await listTenants(), p.email) ?? "jazz",
        avatarInitials: initials(p.name),
        passwordHash: "",
        createdAt: new Date().toISOString(),
        active: true,
        source: "nucleus",
        externalId: p.id,
      };
      users.push(user);
      await saveUsers(users);
    }
    if (row) await assignRolesNow([row]);
    await applyAdminsNow();
    return (await getUsers()).find((u) => u.email.toLowerCase() === needle);
  });
}
