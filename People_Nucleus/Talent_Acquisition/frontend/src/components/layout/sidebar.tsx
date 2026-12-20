"use client";
/**
 * Single-column navigation.
 *
 * One clean list of grouped sections — the current route is highlighted inline,
 * so there is never a second floating panel to reconcile it against. Expanded it
 * shows labelled groups (~248px); collapsed it becomes a 68px icon rail with
 * tooltips. `collapsed`/`onToggle` come from AppShell's persisted preference.
 */
import * as React from "react";
import { Logo } from "./logo";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PanelLeftClose, PanelLeft, ArrowLeft, ArrowRight } from "lucide-react";
import { navSectionsForRole, otherArea, type NavItem } from "@/config/nav";
import { lastPlace } from "@/lib/nav-context";
import { getRole } from "@/lib/api";
import { useMyPermissions } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Badge } from "@/components/ui/badge";

export function Sidebar({
  collapsed,
  onToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
}) {
  const pathname = usePathname();

  // Role decides which sections show. HR sees all; a line manager sees a subset.
  const [role, setRole] = React.useState<string | null>(null);
  React.useEffect(() => { setRole(getRole()); }, [pathname]);
  // Scoped to the current pillar: the Employee Lifecycle area hides the Hiring
  // tabs, and vice-versa. The hub (logo) switches between pillars.
  // People & permissions: what an admin lets this person use shapes the menu.
  const { data: perms } = useMyPermissions();
  const sections = React.useMemo(() => navSectionsForRole(role, pathname, perms), [role, pathname, perms]);
  // The way to the other area (hiring <-> Employee Lifecycle), so the menu
  // never strands anyone: on Resignation it offers "Back to Talent Acquisition".
  const other = React.useMemo(() => (role ? otherArea(role, pathname, perms) : null), [role, pathname, perms]);

  const isActive = React.useCallback(
    (href: string) => pathname === href || pathname.startsWith(href + "/"),
    [pathname],
  );

  return (
    <aside
      className={cn(
        "sticky top-0 z-30 hidden h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar md:flex",
        collapsed ? "w-[68px]" : "w-[248px]",
      )}
    >
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      {/* The logo mark stays visible even when collapsed (just the circular JW
          mark, stacked above the expand toggle). */}
      <div className={cn(
        "flex h-16 shrink-0 items-center border-b border-sidebar-border",
        collapsed ? "flex-col justify-center gap-1 px-0" : "justify-between px-4",
      )}>
        <Link href="/hub" aria-label="Nucleus home" className={cn(collapsed && "leading-none")}>
          <Logo size={collapsed ? 28 : 30} showWordmark={!collapsed} onDark />
        </Link>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              onClick={onToggle}
              className={cn("text-sidebar-foreground/70 hover:bg-white/10 hover:text-white", collapsed ? "h-6 w-6" : "h-8 w-8")}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              {collapsed ? <PanelLeft className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">{collapsed ? "Expand" : "Collapse"}</TooltipContent>
        </Tooltip>
      </div>

      {/* ── Nav ────────────────────────────────────────────────────────────── */}
      <nav className={cn("flex-1 overflow-y-auto py-4 no-scrollbar", collapsed ? "px-2" : "px-3")}>
        {other?.area === "hiring" && <AreaLink other={other} collapsed={collapsed} />}
        {sections.map((section, i) => (
          <div
            key={section.title ?? i}
            className={cn(i > 0 && (collapsed ? "mt-2 border-t border-sidebar-border pt-2" : "mt-5"))}
          >
            {!collapsed && section.title && (
              <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-sidebar-foreground/55">{section.title}</p>
            )}
            <div className="space-y-0.5">
              {section.items.map((item) =>
                collapsed ? (
                  <IconLink key={item.href} item={item} active={isActive(item.href)} />
                ) : (
                  <NavLink key={item.href} item={item} active={isActive(item.href)} />
                ),
              )}
            </div>
          </div>
        ))}
        {other?.area === "lifecycle" && (
          <div className={cn(collapsed ? "mt-2 border-t border-sidebar-border pt-2" : "mt-5")}>
            <AreaLink other={other} collapsed={collapsed} />
          </div>
        )}
      </nav>
    </aside>
  );
}

/* ── Link to the other area, back to the last page seen there ─────────────── */
function AreaLink({ other, collapsed }: { other: NonNullable<ReturnType<typeof otherArea>>; collapsed: boolean }) {
  const [href, setHref] = React.useState(other.fallback);
  React.useEffect(() => { setHref(lastPlace(other.area, other.fallback)); }, [other.area, other.fallback]);
  const back = other.area === "hiring";
  const Icon = back ? ArrowLeft : ArrowRight;
  const link = (
    <Link href={href} aria-label={collapsed ? other.label : undefined}
      onMouseEnter={() => setHref(lastPlace(other.area, other.fallback))}
      onFocus={() => setHref(lastPlace(other.area, other.fallback))}
      className={cn(
        "flex items-center gap-2.5 rounded-lg text-[13px] font-semibold transition-colors",
        back ? "mb-4 border border-white/15 bg-white/[0.06] text-white hover:bg-white/[0.12]"
          : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-white",
        collapsed ? "h-10 w-10 justify-center" : "px-2.5 py-2",
      )}>
      <Icon className="h-4 w-4 shrink-0" aria-hidden />
      {!collapsed && <span className="truncate">{other.label}</span>}
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{other.label}</TooltipContent>
    </Tooltip>
  );
}

/* ── Expanded row ─────────────────────────────────────────────────────────── */
function NavLink({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors duration-150",
        active
          ? "bg-sidebar-accent text-white"
          : "text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-white",
      )}
    >
      {active && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-white" />}
      <Icon className={cn(
        "h-4 w-4 shrink-0 transition-colors",
        active ? "text-white" : "text-sidebar-foreground/70 group-hover:text-white",
      )} />
      <span className="flex-1 truncate">{item.label}</span>
      {item.badge && (
        <Badge variant={active ? "default" : "muted"} className="px-1.5 py-0 text-[10px]">
          {item.badge}
        </Badge>
      )}
    </Link>
  );
}

/* ── Collapsed row (icon only) ────────────────────────────────────────────── */
function IconLink({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = item.icon;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href={item.href}
          aria-label={item.label}
          aria-current={active ? "page" : undefined}
          className={cn(
            "relative flex h-10 w-10 items-center justify-center rounded-lg transition-colors duration-150",
            active
              ? "bg-sidebar-accent text-white"
              : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-white",
          )}
        >
          {active && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-white" />}
          <Icon className="h-[18px] w-[18px]" />
        </Link>
      </TooltipTrigger>
      <TooltipContent side="right">{item.label}</TooltipContent>
    </Tooltip>
  );
}
