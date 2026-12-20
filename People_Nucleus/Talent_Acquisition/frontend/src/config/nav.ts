import {
  LayoutDashboard,
  Briefcase,
  Users,
  Video,
  Contact,
  Workflow,
  Radar,
  Building2,
  Settings,
  Sparkles,
  type LucideIcon,
  ClipboardList,
  KanbanSquare,
  HeartHandshake,
  Store,
  Compass,
  UsersRound,
  ScrollText,
  MonitorPlay,
  UserPlus,
  DoorOpen,
  ShieldCheck,
} from "lucide-react";
import type { MyPermissions } from "@/lib/api";
import { pageAllowed } from "@/lib/permissions";

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  badge?: string;
}

export interface NavSection {
  title?: string;
  icon?: LucideIcon;
  items: NavItem[];
}

export const navSections: NavSection[] = [
  {
    icon: LayoutDashboard,
    items: [{ label: "Dashboard", href: "/dashboard", icon: LayoutDashboard }],
  },
  {
    title: "Hiring",
    icon: Briefcase,
    items: [
      { label: "Jobs to be done", href: "/talent-acquisition", icon: ClipboardList },
      { label: "Active Candidate Pipeline", href: "/pipeline", icon: KanbanSquare },
      { label: "Logs", href: "/logs", icon: ScrollText },
      { label: "Jobs", href: "/jobs", icon: Briefcase },
      { label: "Candidates", href: "/candidates", icon: Users },
      { label: "Moxiv", href: "/interviews", icon: Video },
      { label: "MS Teams Interview", href: "/teams-interviews", icon: MonitorPlay },
      { label: "Culture Quotient", href: "/culture-quotient", icon: HeartHandshake },
      { label: "CRM", href: "/crm", icon: Contact },
    ],
  },
  {
    // Employee Lifecycle — every person's own self-service, available to ALL
    // roles (an HR or admin is an employee too): the internal talent marketplace
    // (mobility, gigs, rotations), referrals for open roles, and resignation.
    title: "Employee Lifecycle",
    icon: Store,
    items: [
      { label: "Marketplace", href: "/marketplace", icon: Store },
      { label: "Opportunities", href: "/marketplace/opportunities", icon: Compass },
      { label: "Talent Pool", href: "/marketplace/talent", icon: UsersRound },
      { label: "Referral", href: "/referral", icon: UserPlus },
      { label: "Resignation", href: "/resignation", icon: DoorOpen },
    ],
  },
  {
    title: "Intelligence",
    icon: Sparkles,
    items: [
      { label: "Agent Monitoring", href: "/agents", icon: Radar },
      { label: "Automation", href: "/automation", icon: Workflow },
    ],
  },
  {
    title: "Platform",
    icon: Building2,
    items: [
      { label: "Organization", href: "/organization", icon: Building2 },
      { label: "Settings", href: "/settings", icon: Settings },
    ],
  },
  {
    // Admin-only: login/audit history + who may sign in as HR/Admin.
    title: "Admin",
    icon: ShieldCheck,
    items: [
      { label: "Admin Console", href: "/admin-console", icon: ShieldCheck },
    ],
  },
];

export const allNavItems: NavItem[] = navSections.flatMap((s) => s.items);

// ── Role-based access ────────────────────────────────────────────────────────
// Five audiences, all tenant-scoped; the API is the real boundary — hiding a tab
// here is presentation, and the server refuses routes a role may not reach.
//   Admin        — everything + the Admin Console (login/audit + manage-HR).
//   HR           — everything (the full HR view), no Admin Console.
//   Line manager / HOD — their own team's hiring tabs (scoped server-side) plus
//                  the self-service Referral + Resignation. No Jobs/Candidates/
//                  CRM and no global config tabs.
//   Employee     — the Marketplace + Referral + Resignation only.
export function isHod(role?: string | null): boolean {
  return role === "hod";
}

/** Scoped (non-HR) manager roles: line managers and HODs. */
export function isLineManager(role?: string | null): boolean {
  return role === "line_manager" || role === "hiring_manager" || role === "manager" || isHod(role);
}

export function isEmployee(role?: string | null): boolean {
  return role === "employee";
}

export function isAdmin(role?: string | null): boolean {
  return role === "admin" || role === "super_admin";
}

/** Badge text for the signed-in role. */
export function roleLabel(role?: string | null): string {
  if (isAdmin(role)) return "Admin";
  if (isEmployee(role)) return "Employee";
  if (isHod(role)) return "HOD";
  if (isLineManager(role)) return "Line Manager";
  // HRBP and TA are HR-grade (full menu) but division-scoped server-side.
  if (role === "hrbp") return "HRBP";
  if (role === "ta") return "TA / Recruiter";
  return "HR";
}

/** Where each role lands after sign-in / when bounced off a disallowed page. */
export function homeForRole(role?: string | null): string {
  if (isEmployee(role)) return "/marketplace";
  if (isAdmin(role)) return "/admin-console";
  return "/dashboard";
}

const EMPLOYEE_HREFS = new Set<string>([
  "/marketplace", "/marketplace/opportunities", "/marketplace/talent",
  "/referral", "/resignation",
]);

// Managers get the team hiring/people tabs (scoped server-side) + Marketplace +
// their self-service, minus Jobs/Candidates/CRM and the global config tabs.
const MANAGER_HREFS = new Set<string>([
  "/dashboard", "/talent-acquisition", "/pipeline", "/logs", "/culture-quotient",
  "/interviews", "/teams-interviews",
  "/marketplace", "/marketplace/opportunities", "/marketplace/talent",
  "/referral", "/resignation",
]);

// Only an admin sees the Admin Console; hidden from everyone else.
const ADMIN_ONLY_HREFS = new Set<string>(["/admin-console"]);

/** The explicit allow-set for a scoped role (employee / manager); null means
 *  "sees everything", refined per-function below for HR vs admin. */
function hrefsForRole(role?: string | null): Set<string> | null {
  if (isEmployee(role)) return EMPLOYEE_HREFS;
  if (isLineManager(role)) return MANAGER_HREFS;
  return null; // HR and admin
}

function matchesAny(pathname: string, hrefs: Iterable<string>): boolean {
  for (const h of hrefs) {
    if (pathname === h || pathname.startsWith(h + "/")) return true;
  }
  return false;
}

/** Is a path allowed for the given role? (prefix-aware, for detail routes).
 *  With `perms` (People & permissions, from the API) a page that belongs to a
 *  feature follows what the admin set for this person; other pages keep the
 *  role's own rules. */
export function pathAllowedForRole(pathname: string, role?: string | null, perms?: MyPermissions | null): boolean {
  if (isAdmin(role)) return true; // admin is a super-user — the whole portal
  if (matchesAny(pathname, ADMIN_ONLY_HREFS)) return false;
  const byFeature = pageAllowed(pathname, perms);
  if (byFeature !== null) return byFeature;
  const allowed = hrefsForRole(role);
  if (allowed) return matchesAny(pathname, allowed);
  // HR: everything except the Admin Console (Employee Lifecycle included).
  return !matchesAny(pathname, ADMIN_ONLY_HREFS);
}

// The Employee Lifecycle pillar (internal marketplace + referrals + resignation)
// is a world of its own; everything else — Dashboard, Hiring, the controls — is
// the Talent Acquisition / admin side. A person only sees the tabs of the pillar
// they're in, so a manager in Employee Lifecycle never sees the Hiring tabs.
const LIFECYCLE_HREFS = new Set<string>([
  "/marketplace", "/marketplace/opportunities", "/marketplace/talent",
  "/referral", "/resignation",
]);
// Pages shown in every pillar (none since the Help Center was removed).
const SHARED_HREFS = new Set<string>([]);

/** Is this path in the Employee Lifecycle pillar? */
export function isLifecyclePath(pathname: string): boolean {
  return matchesAny(pathname, LIFECYCLE_HREFS);
}

/** The link back to the other area, for roles that can reach both: on
 *  Marketplace / Referral / Resignation it leads back to hiring, and on the
 *  hiring pages it leads to Employee Lifecycle. Null when the role has only
 *  one area (an employee). */
export function otherArea(role: string | null | undefined, pathname: string, perms?: MyPermissions | null):
  { area: "hiring" | "lifecycle"; label: string; fallback: string } | null {
  const allowed = hrefsForRole(role);
  // With People & permissions, "reachable" means any page there this person may open.
  const reachable = (hrefs: Set<string>) => (perms
    ? [...hrefs].some((h) => pathAllowedForRole(h, role, perms))
    : !allowed || [...hrefs].some((h) => allowed.has(h)));
  if (isLifecyclePath(pathname)) {
    const hiring = new Set(navSections.flatMap((s) => s.items.map((i) => i.href))
      .filter((h) => !LIFECYCLE_HREFS.has(h) && !SHARED_HREFS.has(h)));
    const first = [...hiring].find((h) => pathAllowedForRole(h, role, perms)) || "/dashboard";
    return reachable(hiring) ? { area: "hiring", label: "Back to Hiring", fallback: first } : null;
  }
  return reachable(LIFECYCLE_HREFS) ? { area: "lifecycle", label: "Employee Lifecycle", fallback: "/marketplace" } : null;
}

/** Nav sections for the role, optionally scoped to the pillar of `pathname`
 *  (used by the sidebar / mobile nav). Pass no pathname (e.g. the command
 *  palette) to get every tab the role can reach, across pillars. */
export function navSectionsForRole(role?: string | null, pathname?: string | null,
                                   perms?: MyPermissions | null): NavSection[] {
  // 1) Role gating — what this role can access at all.
  let sections: NavSection[];
  if (isAdmin(role)) {
    sections = navSections; // super-user: the whole portal, incl. the Admin Console
  } else if (perms && !perms.all) {
    // People & permissions: every tab the admin lets this person use — which
    // can be more than their role's usual tabs (Jobs for one manager) or less.
    sections = navSections.map((s) => ({
      ...s,
      items: s.items
        .filter((it) => pathAllowedForRole(it.href, role, perms))
        .map((it) => (isLineManager(role) && it.href === "/talent-acquisition"
          ? { ...it, label: "Requisitions" } : it)),
    }));
  } else if (isAdmin(role)) {
    sections = navSections; // super-user: the whole portal, incl. the Admin Console
  } else {
    const allowed = hrefsForRole(role);
    if (!allowed) {
      // HR — full nav minus the Admin Console (Employee Lifecycle included).
      sections = navSections.map((s) => ({
        ...s,
        items: s.items.filter((it) => !ADMIN_ONLY_HREFS.has(it.href)),
      }));
    } else {
      // Employee / manager — only the allowed hrefs; a manager's Talent
      // Acquisition page is their list of requisitions.
      sections = navSections.map((s) => ({
        ...s,
        items: s.items
          .filter((it) => allowed.has(it.href))
          .map((it) => (isLineManager(role) && it.href === "/talent-acquisition"
            ? { ...it, label: "Requisitions" } : it)),
      }));
    }
  }
  // 2) Pillar scoping — show only the current pillar's tabs (Help in both).
  if (pathname != null) {
    const lifecycle = isLifecyclePath(pathname);
    sections = sections.map((s) => ({
      ...s,
      items: s.items.filter((it) =>
        SHARED_HREFS.has(it.href) ? true : LIFECYCLE_HREFS.has(it.href) === lifecycle),
    }));
  }
  return sections.filter((s) => s.items.length > 0);
}

/** The first hiring (Talent Acquisition) page this person may open, or null.
 *  An employee given hiring features gets the Talent Acquisition tile. */
export function firstHiringPage(role?: string | null, perms?: MyPermissions | null): string | null {
  const hiring = navSections.flatMap((s) => s.items.map((i) => i.href))
    .filter((h) => !LIFECYCLE_HREFS.has(h) && !ADMIN_ONLY_HREFS.has(h));
  return hiring.find((h) => pathAllowedForRole(h, role, perms)) || null;
}
