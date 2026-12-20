/**
 * The app's destinations and who sees each one in the navigation.
 *
 * Hiding a destination is a convenience, not security: the backend decides
 * what each person may read or change, and every screen shows only what the
 * API returns. Few destinations (BRD section 3: dense and quiet).
 */

export type NavId =
  | "my"
  | "feedback"
  | "team"
  | "scorecards"
  | "ratings"
  | "pay"
  | "pay-data"
  | "organisation"
  | "oversight"
  | "reward-rules"
  | "settings"
  | "dev-access";

export type NavItem = {
  id: NavId;
  label: string;
  href: string;
  /** Roles that see this destination; undefined means everyone. */
  roles?: readonly string[];
  /** Shown only while dev sign-in is on. */
  devOnly?: boolean;
  /** Shown only where `GET /me` says so (Scorecards, A-240). */
  when?: "has_scorecards";
};

/** What the navigation reads from `GET /me`. */
export type NavPerson = {
  roles: readonly string[];
  has_scorecards: boolean;
};

export const NAV_ITEMS: readonly NavItem[] = [
  { id: "my", label: "My performance", href: "/" },
  // Plan R2-2A: asks, requests, feedback given and the upward pulse (section 6).
  { id: "feedback", label: "Feedback", href: "/feedback" },
  {
    id: "team",
    label: "Team",
    href: "/team",
    // People whose goals the person can see beyond their own (section 12).
    roles: ["line_manager", "hrbp", "unit_cxo", "group_ceo", "cpo"],
  },
  {
    id: "scorecards",
    label: "Scorecards",
    href: "/scorecards",
    // A-240: once a scorecard the person may see (A-239: along the reporting
    // chain) exists in any plan year, so the backend says. The page itself
    // stays open to the scope, where a CEO or CXO starts their first card.
    when: "has_scorecards",
  },
  // Plan R3-2A (A-200): everyone, since each rated person reflects on the
  // how and sees their own rating once released; what else each sees is the
  // backend's (section 12).
  { id: "ratings", label: "Ratings", href: "/ratings" },
  // Plan R3-1B (A-177): everyone, since each person sees their own pay once
  // the CPO releases it; what each sees is the backend's (section 12).
  { id: "pay", label: "Pay", href: "/pay" },
  {
    id: "pay-data",
    label: "Pay data",
    href: "/pay-data",
    // Plan R3-1C (A-168, A-172): the benchmark and commission lists are read
    // by Rewards, the CPO and the Group CEO.
    roles: ["rewards", "cpo", "group_ceo"],
  },
  // The organisation graph (A-78): everyone, each seeing only their own scope.
  { id: "organisation", label: "Organisation", href: "/organisation" },
  {
    id: "oversight",
    label: "Oversight",
    href: "/oversight",
    // Plan 3C: break-glass (R-08), AI acceptance (R-09), audit log (A-28).
    // The same list as OVERSIGHT_TOOLS in oversight.ts (tested there).
    roles: ["hrbp", "compliance", "cpo", "group_ceo", "people_committee"],
  },
  {
    id: "reward-rules",
    label: "Reward rules",
    href: "/reward-rules",
    // Plan R3-1A (A-164): the plan-year rules, their approvals and the
    // calculation checks; what each role sees is the backend's (A-155).
    roles: ["rewards", "cpo", "group_ceo", "people_committee", "finance"],
  },
  // Agent off switch (R-07) and run-time settings.
  { id: "settings", label: "Settings", href: "/settings", roles: ["cpo"] },
  {
    id: "dev-access",
    label: "Access check",
    href: "/dev/access",
    devOnly: true,
  },
];

export function navFor(person: NavPerson, devTools: boolean): NavItem[] {
  return NAV_ITEMS.filter(
    (item) =>
      (!item.devOnly || devTools) &&
      (!item.roles || item.roles.some((role) => person.roles.includes(role))) &&
      (!item.when || person[item.when]),
  );
}

export function canSee(
  id: NavId,
  person: NavPerson,
  devTools: boolean,
): boolean {
  return navFor(person, devTools).some((item) => item.id === id);
}

/** The active destination for a path: exact for "/", prefix for the rest. */
export function activeNavId(pathname: string): NavId | undefined {
  // A KPI's own pages belong to My performance.
  if (pathname === "/kpis" || pathname.startsWith("/kpis/")) return "my";
  // So does a check-in (plan R2-2B): it is a row in the same list.
  if (pathname.startsWith("/check-ins/")) return "my";
  // The cascade view is the organisation graph's list form (A-78).
  if (pathname.startsWith("/cascade/")) return "organisation";
  const match = NAV_ITEMS.filter((item) =>
    item.href === "/"
      ? pathname === "/"
      : pathname === item.href || pathname.startsWith(`${item.href}/`),
  );
  return match[0]?.id;
}

/** Plain-English role names for display. Never expands NI or ER (CLAUDE.md). */
export const ROLE_LABELS: Record<string, string> = {
  employee: "Employee",
  line_manager: "Line manager",
  skip_level: "Skip-level manager",
  hod: "Head of department",
  hrbp: "HRBP",
  rewards: "Rewards",
  finance: "Finance",
  group_cfo: "Group CFO",
  unit_cxo: "Unit CXO",
  group_ceo: "Group CEO",
  cpo: "CPO",
  people_committee: "People Committee",
  compliance: "Compliance",
};

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role;
}
