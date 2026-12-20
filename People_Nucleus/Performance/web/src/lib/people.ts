/**
 * Display helpers for people and roles. Pure functions: the backend decides
 * who has which role; these only order, group and describe what it returns.
 */

import { roleLabel } from "./nav";

/** Most senior first, so a person's headline role is the first match. */
const ROLE_ORDER = [
  "group_ceo",
  "cpo",
  "people_committee",
  "group_cfo",
  "unit_cxo",
  "finance",
  "rewards",
  "hrbp",
  "compliance",
  "hod",
  "skip_level",
  "line_manager",
  "employee",
] as const;

/**
 * What each role adds, in plain words, from BRD section 12 as built in plan
 * 1B (backend/app/platform/access_policy.py). Shown beside the role so
 * people can check the rules without reading code.
 */
export const ROLE_DESCRIPTIONS: Record<string, string> = {
  employee: "Own goals; the JazzWorld scorecard and their unit's scorecard.",
  line_manager:
    "Goals of everyone below them; agrees their direct reports' KPIs; gives team KPIs to their line.",
  skip_level: "Same goals as a line manager; no extra agreeing rights.",
  hod: "Every L5, and L4s named later: approves the ratings of their department (A-315).",
  hrbp: "Goals and scorecards of the units they cover.",
  unit_cxo:
    "Goals of their whole unit; enters the unit's scorecard; gives team KPIs across the unit.",
  group_ceo:
    "Everyone's goals and every scorecard; enters the JazzWorld scorecard.",
  cpo: "Everyone's goals and every scorecard; run-time settings.",
  rewards: "Every scorecard.",
  finance: "Every scorecard.",
  group_cfo:
    "Every scorecard; locks each scorecard's results at year-end and approves restatements.",
  people_committee: "Every scorecard.",
  compliance: "No extra goals or scorecards in release 1.",
};

export function describeRole(role: string): string {
  return ROLE_DESCRIPTIONS[role] ?? "";
}

/** Roles from most to least senior; unknown roles keep their place at the end. */
export function sortRoles(roles: readonly string[]): string[] {
  const rank = (role: string) => {
    const i = (ROLE_ORDER as readonly string[]).indexOf(role);
    return i === -1 ? ROLE_ORDER.length : i;
  };
  return [...roles].sort((a, b) => rank(a) - rank(b));
}

/** The one role to show next to a name. */
export function headlineRole(roles: readonly string[]): string {
  return roleLabel(sortRoles(roles)[0] ?? "employee");
}

/** Everything but "Employee", which everyone is; "Employee" when that is all. */
export function roleSummary(roles: readonly string[]): string {
  const extra = sortRoles(roles).filter((role) => role !== "employee");
  return extra.length ? extra.map(roleLabel).join(", ") : roleLabel("employee");
}

export const PERSON_GROUPS = [
  {
    id: "leadership",
    label: "Leadership",
    roles: ["group_ceo", "cpo", "unit_cxo", "people_committee"],
  },
  {
    id: "hr-finance",
    label: "HR, Finance and Compliance",
    roles: ["hrbp", "rewards", "finance", "compliance"],
  },
  { id: "managers", label: "Managers", roles: ["line_manager", "skip_level"] },
  { id: "employees", label: "Employees", roles: ["employee"] },
] as const;

export type PersonGroupId = (typeof PERSON_GROUPS)[number]["id"];

/** The first group whose roles the person has. */
export function personGroup(roles: readonly string[]): PersonGroupId {
  const group = PERSON_GROUPS.find((g) =>
    g.roles.some((role) => roles.includes(role)),
  );
  return group?.id ?? "employees";
}

/**
 * Up to two letters for an avatar. Takes the first letter of the first and
 * last words, so it works for Urdu script and very long names alike.
 */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  const first = Array.from(words[0])[0] ?? "";
  const last = words.length > 1 ? (Array.from(words.at(-1)!)[0] ?? "") : "";
  return (first + last).toLocaleUpperCase();
}

type Searchable = {
  person_ref: string;
  display_name: string;
  unit_ref: string;
  unit_name?: string;
  roles: readonly string[];
};

/** Case-insensitive match on name, person, unit or any role name. */
export function matchesPerson(person: Searchable, query: string): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return true;
  const haystack = [
    person.display_name,
    person.person_ref,
    person.unit_ref,
    person.unit_name ?? "",
    ...person.roles.map(roleLabel),
  ]
    .join(" ")
    .toLocaleLowerCase();
  return q.split(/\s+/).every((part) => haystack.includes(part));
}
