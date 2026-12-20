"use client";

import * as React from "react";
import Link from "next/link";
import {
  Search,
  Bell,
  Menu,
  LogOut,
  User,
  Settings,
  LifeBuoy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "./theme-toggle";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { AlexMascot } from "@/components/alex/alex-mascot";
import { Badge } from "@/components/ui/badge";
import { isHod, isLineManager } from "@/config/nav";
import { initials } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { api, signOut, getRole } from "@/lib/api";
import { useSession } from "@/hooks/use-session";

/**
 * Notifications are derived from real agent activity.
 *
 * This dropdown used to hold four invented events ("Amelia Foster completed her
 * interview", "Lucas Bergström accepted the offer") with a permanent red dot and
 * a hardcoded "4 new" badge. It always looked like there was something to read
 * and there never was — which trains people to ignore the bell entirely.
 *
 * The org switcher was likewise three fictional companies. There is exactly one
 * tenant, so it now shows that tenant and nothing else.
 */
function useNotifications(enabled: boolean) {
  const q = useQuery({
    queryKey: ["agents-activity"],
    queryFn: () => api<{ activity: any[] }>("/agents/activity"),
    // The agent feed is HR-only; managers would only get a 403 every minute.
    enabled,
    refetchInterval: 60_000,
    retry: false,
  });
  const items = (q.data?.activity ?? []).slice(0, 6).map((a: any) => ({
    title: String(a.message ?? "Agent action"),
    meta: [
      String(a.agent_id ?? "").replace("agent_", ""),
      a.at ? new Date(a.at).toLocaleString(undefined,
        { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" }) : "",
    ].filter(Boolean).join(" · "),
    tone: a.level === "error" ? ("danger" as const)
        : a.level === "warning" ? ("warning" as const)
        : ("default" as const),
  }));
  return { items, loading: q.isLoading };
}

export function Topbar({
  onOpenCommand,
  onOpenMobileNav,
}: {
  onOpenCommand: () => void;
  onOpenMobileNav: () => void;
}) {
  const session = useSession();

  // Role straight from the login token (same source the nav uses) so the badge
  // and the menu can never disagree.
  const [role, setRole] = React.useState<string | null>(null);
  React.useEffect(() => { setRole(getRole()); }, []);
  const lineManager = isLineManager(role);
  const { items: notifications } = useNotifications(role !== null && !lineManager);

  return (
    <header
      className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-white/10 px-4 text-white shadow-sm md:px-6"
      style={{ background: "linear-gradient(90deg, #5A024E 0%, #6E0A44 52%, #880939 100%)" }}
    >
      <Button variant="ghost" size="icon" className="text-white hover:bg-white/15 hover:text-white md:hidden" onClick={onOpenMobileNav} aria-label="Menu">
        <Menu className="h-5 w-5" />
      </Button>

      {/* Search — centered in the middle of the bar */}
      <div className="flex flex-1 justify-center px-2">
        <button
          onClick={onOpenCommand}
          className="group hidden h-9 w-full max-w-xl items-center gap-2 rounded-lg border border-white/25 bg-white/10 px-3 text-sm text-white/80 backdrop-blur transition-colors hover:bg-white/20 sm:flex"
        >
          <Search className="h-4 w-4" />
          <span>Search or ask AI…</span>
          <kbd className="ml-auto rounded border border-white/25 bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white/80">⌘K</kbd>
        </button>
      </div>

      {/* Right cluster */}
      <div className="flex items-center gap-1">
        {lineManager && (
          <span className="mr-1 hidden rounded-full border border-white/25 bg-white/10 px-2.5 py-1 text-xs font-medium text-white md:inline">
            {isHod(role) ? "Head of department" : "Line manager"}
          </span>
        )}
        <Button variant="ghost" size="icon" className="text-white hover:bg-white/15 hover:text-white sm:hidden" onClick={onOpenCommand} aria-label="Search">
          <Search className="h-4 w-4" />
        </Button>

        {/* Replay the guided walkthrough at any time */}
        <button
          onClick={() => window.dispatchEvent(new CustomEvent("alex:start-tour"))}
          className="hidden h-9 items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 text-sm font-medium text-white transition-colors hover:bg-white/20 sm:inline-flex"
          title="Start the guided walkthrough"
        >
          <span className="relative -my-1 inline-block h-5 w-5"><AlexMascot size={20} /></span>
          Guided tour
        </button>
        <Button variant="ghost" size="icon" className="text-white hover:bg-white/15 hover:text-white sm:hidden"
          onClick={() => window.dispatchEvent(new CustomEvent("alex:start-tour"))} aria-label="Guided tour">
          <span className="relative inline-block h-5 w-5"><AlexMascot size={20} /></span>
        </Button>

        <ThemeToggle className="text-white hover:bg-white/15 hover:text-white" />

        {/* Notifications */}
        {!lineManager && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="relative text-white hover:bg-white/15 hover:text-white" aria-label="Notifications">
                <Bell className="h-4 w-4" />
                {notifications.length > 0 && (
                  <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-white ring-2 ring-[#6E0A44]" />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-80">
              <div className="flex items-center justify-between px-2 py-1.5">
                <span className="text-sm font-semibold">Activity</span>
                {notifications.length > 0 && (
                  <Badge variant="muted">{notifications.length}</Badge>
                )}
              </div>
              <DropdownMenuSeparator />
              {notifications.map((n, i) => (
                <DropdownMenuItem key={i} className="flex-col items-start gap-0.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <span
                      className={
                        "mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full " +
                        (n.tone === "danger" ? "bg-danger" : n.tone === "warning" ? "bg-warning" : "bg-ai")
                      }
                    />
                    <span className="line-clamp-2 text-sm font-medium leading-snug">{n.title}</span>
                  </div>
                  <span className="pl-3.5 text-xs text-muted-foreground">{n.meta}</span>
                </DropdownMenuItem>
              ))}
              {notifications.length === 0 && (
                <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                  No agent activity yet.
                </p>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild className="justify-center text-sm">
                <Link href="/agents">View agent monitoring</Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {/* Profile */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="ml-1 rounded-full ring-1 ring-white/30 hover:bg-white/15" aria-label="Profile">
              <Avatar className="h-8 w-8">
                <AvatarFallback className="bg-white/15 text-white">{session.initials}</AvatarFallback>
              </Avatar>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <div className="flex items-center gap-2.5 px-2 py-2">
              <Avatar className="h-9 w-9">
                <AvatarFallback>{session.initials}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">
                  {session.hasName ? session.displayName : session.role || "Signed in"}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {session.email || session.claims?.sub || ""}
                </p>
              </div>
            </div>
            <DropdownMenuSeparator />
            {!lineManager && (
              <>
                <DropdownMenuItem asChild><Link href="/profile"><User className="h-4 w-4" /> Profile</Link></DropdownMenuItem>
                <DropdownMenuItem asChild><Link href="/settings"><Settings className="h-4 w-4" /> Settings</Link></DropdownMenuItem>
                <DropdownMenuItem asChild><Link href="/help"><LifeBuoy className="h-4 w-4" /> Help Center</Link></DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem variant="danger" asChild><Link href="/login" onClick={signOut}><LogOut className="h-4 w-4" /> Sign out</Link></DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
