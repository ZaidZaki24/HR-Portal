import { headlineRole } from "./people";
import type { NavItem } from "./nav";
import type { DevPerson } from "./session-state";

/**
 * The command palette's entries (Ctrl+K; A-79). Everything offered is either
 * a destination this person's role already has, or something the API
 * returned for them; the palette never widens what anyone may open.
 */

export type PaletteGroup =
  "Go to" | "Act as" | "Your KPIs" | "People" | "Appearance";

export const GROUP_ORDER: readonly PaletteGroup[] = [
  "Go to",
  "Act as",
  "Your KPIs",
  "People",
  "Appearance",
];

export type PaletteEntry = {
  id: string;
  group: PaletteGroup;
  label: string;
  hint?: string;
  /** Where choosing it goes; or an action the palette carries out. */
  href?: string;
  action?: { kind: "act-as"; personRef: string } | { kind: "theme" };
  keywords?: string;
};

/** The destinations and actions every signed-in person gets for their role. */
export function baseEntries(
  items: NavItem[],
  devPeople: DevPerson[] | null,
  me: string,
): PaletteEntry[] {
  const entries: PaletteEntry[] = items.map((item) => ({
    id: `nav-${item.id}`,
    group: "Go to",
    label: item.label,
    href: item.href,
  }));
  const extras: PaletteEntry[] = [
    {
      id: "add-kpi",
      group: "Go to",
      label: "Add a KPI",
      href: "/kpis/new",
      keywords: "new goal draft",
    },
    {
      id: "give-feedback",
      group: "Go to",
      label: "Give feedback",
      href: "/feedback/new",
    },
    {
      id: "ask-feedback",
      group: "Go to",
      label: "Ask for feedback",
      href: "/feedback/requests/new",
    },
    {
      id: "notifications",
      group: "Go to",
      label: "Notifications",
      href: "/notifications",
      keywords: "inbox messages",
    },
  ];
  if (items.some((item) => item.id === "team")) {
    extras.splice(1, 0, {
      id: "book-check-in",
      group: "Go to",
      label: "Book a check-in",
      href: "/check-ins/new",
      keywords: "meeting teams",
    });
  }
  entries.push(...extras);
  for (const person of devPeople ?? []) {
    if (person.person_ref === me) continue;
    entries.push({
      id: `act-${person.person_ref}`,
      group: "Act as",
      label: `Act as ${person.display_name}`,
      hint: headlineRole(person.roles),
      action: { kind: "act-as", personRef: person.person_ref },
      keywords: person.unit_name ?? "",
    });
  }
  entries.push({
    id: "theme",
    group: "Appearance",
    label: "Switch between light and dark",
    action: { kind: "theme" },
    keywords: "theme dark light mode appearance",
  });
  return entries;
}

function score(entry: PaletteEntry, tokens: string[]): number {
  const label = entry.label.toLowerCase();
  const rest = `${entry.hint ?? ""} ${entry.keywords ?? ""}`.toLowerCase();
  let total = 0;
  for (const token of tokens) {
    if (label.startsWith(token)) total += 4;
    else if (label.split(/\s+/).some((word) => word.startsWith(token)))
      total += 3;
    else if (label.includes(token)) total += 2;
    else if (rest.includes(token)) total += 1;
    else return 0;
  }
  return total;
}

/**
 * Entries matching every word typed, in the palette's group order, best
 * match first within a group. With nothing typed, the destinations only.
 */
export function filterEntries(
  entries: PaletteEntry[],
  query: string,
): PaletteEntry[] {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return entries.filter(
      (entry) => entry.group === "Go to" || entry.group === "Your KPIs",
    );
  }
  const scored = entries
    .map((entry) => ({ entry, score: score(entry, tokens) }))
    .filter((item) => item.score > 0);
  return GROUP_ORDER.flatMap((group) =>
    scored
      .filter((item) => item.entry.group === group)
      .sort((a, b) => b.score - a.score)
      .map((item) => item.entry),
  );
}
