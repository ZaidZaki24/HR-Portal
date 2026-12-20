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
  Home,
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
import { isAdmin, isEmployee, isHod, isLineManager } from "@/config/nav";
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
type Note = {
  id: string; at: string; first_at?: string | null; repeats: number; title: string; who: string;
  outcome: "done" | "failed" | "needs_review" | "info"; href: string; what_to_do?: string | null;
};

const SEEN_KEY = "nucleus:bell-seen-at";
const readSeen = () => { try { return localStorage.getItem(SEEN_KEY) || ""; } catch { return ""; } };

function ago(iso?: string | null) {
  if (!iso) return "";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/**
 * The bell: the latest assistant events in plain words (GET /notifications),
 * the same sentences as the Logs, a repeated event once with a count, each
 * opening what it is about. The dot and count show only what's new since the
 * bell was last opened (remembered in this browser). It used to show the raw
 * feed: internal ids ("intv_ee87…"), "moxiv_poller", the same line repeated,
 * nothing clickable, and a dot that never cleared.
 */
function useNotifications(enabled: boolean) {
  const q = useQuery({
    queryKey: ["bell"],
    queryFn: () => api<{ items: Note[] }>("/notifications?limit=12"),
    // HR / admin only; managers and employees would only get a 403.
    enabled,
    refetchInterval: 60_000,
    retry: false,
  });
  const [seen, setSeen] = React.useState("");
  React.useEffect(() => { setSeen(readSeen()); }, []);
  const items = q.data?.items ?? [];
  const unread = items.filter((n) => (n.at || "") > seen).length;
  const markSeen = () => {
    const newest = items[0]?.at;
    if (!newest) return;
    try { localStorage.setItem(SEEN_KEY, newest); } catch { /* private mode */ }
    setSeen(newest);
  };
  return { items, unread, seen, markSeen, loading: q.isLoading };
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
  // The bell is HR / admin information (what the assistants did).
  const showBell = role !== null && !lineManager && !isEmployee(role);
  const { items: notifications, unread, seen, markSeen } = useNotifications(showBell);

  return (
    <header
      className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-white/10 px-4 text-white shadow-sm md:px-6"
      style={{ background: "linear-gradient(90deg, #5A024E 0%, #6E0A44 52%, #880939 100%)" }}
    >
      <Button variant="ghost" size="icon" className="text-white hover:bg-white/15 hover:text-white md:hidden" onClick={onOpenMobileNav} aria-label="Menu">
        <Menu className="h-5 w-5" />
      </Button>

      {/* Home — back to the Nucleus hub (the "Good afternoon" landing). */}
      <Link
        href="/hub"
        title="Nucleus home"
        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 text-sm font-medium text-white transition-colors hover:bg-white/20"
      >
        <Home className="h-4 w-4" />
        <span className="hidden sm:inline">Home</span>
      </Link>

      {/* (The header search bar was removed; ⌘K and the mobile search icon still
          open the command palette.) */}
      <div className="flex-1" />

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

        {/* Notifications: what the assistants did, in plain words */}
        {showBell && (
          <DropdownMenu onOpenChange={(open) => { if (!open) markSeen(); }}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="relative text-white hover:bg-white/15 hover:text-white"
                aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}>
                <Bell className="h-4 w-4" />
                {unread > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-white px-1 text-[10px] font-bold text-[#6E0A44] ring-2 ring-[#6E0A44]">
                    {unread > 9 ? "9+" : unread}
                  </span>
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[22rem] p-0">
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-sm font-semibold">What the assistants did</span>
                {unread > 0 ? <Badge variant="default">{unread} new</Badge> : <span className="text-xs text-muted-foreground">All caught up</span>}
              </div>
              <DropdownMenuSeparator className="my-0" />
              <div className="max-h-[60vh] overflow-y-auto py-1">
                {notifications.map((n) => {
                  const isNew = (n.at || "") > seen;
                  return (
                    <DropdownMenuItem key={n.id} asChild className="cursor-pointer px-3 py-2.5 focus:bg-muted">
                      <Link href={n.href} className="flex w-full items-start gap-2.5">
                        <span aria-hidden className={
                          "mt-1.5 h-2 w-2 shrink-0 rounded-full " +
                          (n.outcome === "failed" ? "bg-danger" : n.outcome === "needs_review" ? "bg-warning"
                            : n.outcome === "done" ? "bg-success" : "bg-muted-foreground/40")} />
                        <span className="min-w-0 flex-1">
                          <span className={"line-clamp-2 text-sm leading-snug " + (isNew ? "font-semibold" : "font-medium")}>{n.title}</span>
                          {n.what_to_do && (n.outcome === "failed" || n.outcome === "needs_review") && (
                            <span className="mt-0.5 line-clamp-2 block text-xs text-foreground/80">What to do: {n.what_to_do}</span>
                          )}
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {n.who} · {ago(n.at)}{n.repeats > 1 ? ` · happened ${n.repeats} times` : ""}
                          </span>
                        </span>
                        {isNew && <span className="sr-only">New</span>}
                      </Link>
                    </DropdownMenuItem>
                  );
                })}
                {notifications.length === 0 && (
                  <p className="px-3 py-8 text-center text-xs text-muted-foreground">Nothing yet. What the assistants do appears here.</p>
                )}
              </div>
              <DropdownMenuSeparator className="my-0" />
              <div className="flex">
                <DropdownMenuItem asChild className="flex-1 justify-center rounded-none py-2.5 text-sm">
                  <Link href={isAdmin(role) ? "/logs?who=assistant" : "/agents"}>{isAdmin(role) ? "See everything in Logs" : "Agent monitoring"}</Link>
                </DropdownMenuItem>
                {isAdmin(role) && (
                  <DropdownMenuItem asChild className="flex-1 justify-center rounded-none border-l border-border py-2.5 text-sm">
                    <Link href="/agents">Agent monitoring</Link>
                  </DropdownMenuItem>
                )}
              </div>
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
