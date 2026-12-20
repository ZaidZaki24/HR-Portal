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
  LifeBuoy,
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
      { label: "Talent Acquisition", href: "/talent-acquisition", icon: ClipboardList },
      { label: "Pipeline", href: "/pipeline", icon: KanbanSquare },
      { label: "Logs", href: "/logs", icon: ScrollText },
      { label: "Culture Quotient", href: "/culture-quotient", icon: HeartHandshake },
      { label: "Jobs", href: "/jobs", icon: Briefcase },
      { label: "Candidates", href: "/candidates", icon: Users },
      { label: "Moxiv", href: "/interviews", icon: Video },
      { label: "MS Teams Interview", href: "/teams-interviews", icon: MonitorPlay },
      { label: "CRM", href: "/crm", icon: Contact },
    ],
  },
  {
    // Internal Talent Marketplace — hire from within first. A distinct section
    // from Hiring: Hiring fills a role from the outside market, the Marketplace
    // fills it (or a gig, a mentorship, a rotation) from our own people.
    title: "Marketplace",
    icon: Store,
    items: [
      { label: "Overview", href: "/marketplace", icon: Store },
      { label: "Opportunities", href: "/marketplace/opportunities", icon: Compass },
      { label: "Talent Pool", href: "/marketplace/talent", icon: UsersRound },
    ],
  },
  {
    // Self-service for an employee or a manager: refer someone for an open role,
    // or file their own resignation. Hidden from the HR/Admin view.
    title: "My Workspace",
    icon: UserPlus,
    items: [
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
      { label: "Help Center", href: "/help", icon: LifeBuoy },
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
  "/referral", "/resignation", "/help",
]);

// Managers get the team hiring/people tabs (scoped server-side) + Marketplace +
// their self-service, minus Jobs/Candidates/CRM and the global config tabs.
const MANAGER_HREFS = new Set<string>([
  "/dashboard", "/talent-acquisition", "/pipeline", "/logs", "/culture-quotient",
  "/interviews", "/teams-interviews",
  "/marketplace", "/marketplace/opportunities", "/marketplace/talent",
  "/referral", "/resignation", "/help",
]);

// Items only an employee/manager sees — hidden from the HR/Admin view.
const WORKSPACE_HREFS = new Set<string>(["/referral", "/resignation"]);
// Items only an admin sees.
const ADMIN_ONLY_HREFS = new Set<string>(["/admin-console"]);

// The Admin view is a maintenance / controls console, NOT an operational HR
// screen: Logs + the Intelligence (agents/automation) and Platform
// (organization/settings/help) controls + the Admin Console. No Dashboard, no
// Hiring operations (beyond Logs), no Marketplace.
const ADMIN_HREFS = new Set<string>([
  "/logs",
  "/agents", "/automation",
  "/organization", "/settings", "/help",
  "/admin-console",
]);

/** The explicit allow-set for scoped roles, or null for HR ("see all"). */
function hrefsForRole(role?: string | null): Set<string> | null {
  if (isEmployee(role)) return EMPLOYEE_HREFS;
  if (isLineManager(role)) return MANAGER_HREFS;
  if (isAdmin(role)) return ADMIN_HREFS;
  return null;
}

function matchesAny(pathname: string, hrefs: Iterable<string>): boolean {
  for (const h of hrefs) {
    if (pathname === h || pathname.startsWith(h + "/")) return true;
  }
  return false;
}

/** Is a path allowed for the given role? (prefix-aware, for detail routes). */
export function pathAllowedForRole(pathname: string, role?: string | null): boolean {
  const allowed = hrefsForRole(role);
  if (allowed) return matchesAny(pathname, allowed);
  // HR: everything, except the Admin Console and the employee/manager-only
  // My-Workspace pages.
  if (matchesAny(pathname, ADMIN_ONLY_HREFS)) return false;
  if (matchesAny(pathname, WORKSPACE_HREFS)) return false;
  return true;
}

/** Nav sections tailored to the role (used by the sidebar, mobile nav, palette). */
export function navSectionsForRole(role?: string | null): NavSection[] {
  const allowed = hrefsForRole(role);
  if (!allowed) {
    // HR — full nav minus My-Workspace and the Admin Console.
    return navSections
      .map((s) => ({
        ...s,
        items: s.items.filter((it) => !WORKSPACE_HREFS.has(it.href) && !ADMIN_ONLY_HREFS.has(it.href)),
      }))
      .filter((s) => s.items.length > 0);
  }
  // Employee / manager / admin — only the allowed hrefs; a manager's Talent
  // Acquisition page is their list of requisitions.
  return navSections
    .map((s) => ({
      ...s,
      items: s.items
        .filter((it) => allowed.has(it.href))
        .map((it) => (isLineManager(role) && it.href === "/talent-acquisition"
          ? { ...it, label: "Requisitions" } : it)),
    }))
    .filter((s) => s.items.length > 0);
}
