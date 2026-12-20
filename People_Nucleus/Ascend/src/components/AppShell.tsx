"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import clsx from "clsx";
import { JazzWorldMark, Wordmark } from "./landing/Wordmark";
import { Headphones,
  Award,
  Bell,
  BookOpen,
  Check,
  ChevronRight,
  Compass,
  GraduationCap,
  Home,
  PanelLeft,
  LogOut,
  Monitor,
  Moon,
  Route as RouteIcon,
  Search,
  Settings2,
  Sparkles,
  Sun,
  Target,
  Users,
  UserRound,
  X,
} from "lucide-react";
import { Avatar, Badge, Button, IconButton, Modal, ToastProvider } from "./ui";
import { CoachDrawer } from "./CoachDrawer";
import type { Notification } from "@/lib/types";

export interface SearchEntry {
  id: string;
  kind: "competency" | "resource" | "plan" | "page";
  title: string;
  subtitle: string;
  href: string;
}

/**
 * One job per tab: where am I today, measure me, what am I doing about it,
 * how do I stand, and what else is there. Achievements stays a route linked
 * from the profile — it is a reward surface, not a decision.
 */
const NAV = [
  { href: "/home", label: "Today", short: "Today", icon: Home, exact: true },
  { href: "/assessments", label: "Assessment", short: "Assess", icon: GraduationCap },
  { href: "/plans", label: "My Plan", short: "Plan", icon: BookOpen },
  { href: "/skills", label: "My skills", short: "Skills", icon: Target },
  { href: "/tempo", label: "Tempo", short: "Tempo", icon: Headphones },
  { href: "/explore", label: "Explore", short: "Explore", icon: Compass },
];

/** Shown to anyone the people record lists as having direct reports (v2.0 M-01). */
const TEAM_ITEM = { href: "/team", label: "My team", short: "Team", icon: Users, exact: false };

/** Where the learner is in their active journey, shown in the shell so no
 *  page is a dead end and the twelve-step journey reads as continuous. */
export interface JourneySpine {
  planId: string;
  title: string;
  week: number;
  totalWeeks: number;
  percent: number;
}

type ThemeChoice = "light" | "dark" | "system";

/* ------------------------------ Theme ------------------------------ */

function useTheme() {
  // Dark is the default, so that is the honest initial state — not "system".
  const [choice, setChoice] = useState<ThemeChoice>("dark");

  useEffect(() => {
    const stored = window.localStorage.getItem("ascend-theme");
    if (stored === "light" || stored === "dark" || stored === "system") setChoice(stored);
    // The head script stamps the theme before first paint, but a page React
    // renders on the client (a not-found, for one) never runs it.
    const root = document.documentElement;
    if (stored !== "system" && !root.dataset.theme) root.dataset.theme = stored === "light" ? "light" : "dark";
  }, []);

  const apply = (next: ThemeChoice) => {
    setChoice(next);
    // "system" is stored rather than cleared: an empty key now means "no
    // choice yet", which resolves to dark, so clearing it would silently
    // turn a deliberate "follow my OS" back into dark on the next load.
    window.localStorage.setItem("ascend-theme", next);
    if (next === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = next;
  };

  return { choice, apply };
}

/* --------------------------- Global search ------------------------- */

function GlobalSearch({
  entries,
  open,
  onClose,
}: {
  entries: SearchEntry[];
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery("");
      setCursor(0);
    }
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries.filter((e) => e.kind === "page" || e.kind === "competency").slice(0, 7);
    return entries
      .filter(
        (e) => e.title.toLowerCase().includes(q) || e.subtitle.toLowerCase().includes(q),
      )
      .slice(0, 12);
  }, [entries, query]);

  const go = (entry: SearchEntry) => {
    onClose();
    router.push(entry.href);
  };

  return (
    <Modal open={open} onClose={onClose} title="Search" description="Competencies, learning, journeys and pages.">
      <div>
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle" />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setCursor((c) => Math.min(results.length - 1, c + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              } else if (e.key === "Enter" && results[cursor]) {
                e.preventDefault();
                go(results[cursor]);
              }
            }}
            placeholder="Search competencies, courses, journeys…"
            aria-label="Search"
            className="h-11 w-full rounded-lg bg-surface pl-9 pr-3 text-body outline-none shadow-[inset_0_0_0_1px_var(--line-strong)] focus:shadow-[inset_0_0_0_1.5px_var(--brand)]"
          />
        </div>

        <ul className="mt-3 space-y-0.5">
          {results.length === 0 ? (
            <li className="px-2 py-8 text-center text-support text-muted">
              Nothing matches “{query}”. Try a competency or a topic.
            </li>
          ) : (
            results.map((entry, i) => (
              <li key={`${entry.kind}-${entry.id}`}>
                <button
                  onMouseEnter={() => setCursor(i)}
                  onClick={() => go(entry)}
                  className={clsx(
                    "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors",
                    i === cursor ? "bg-sunken" : "hover:bg-sunken",
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-support font-medium text-fg">
                      {entry.title}
                    </span>
                    <span className="block truncate text-label text-muted">{entry.subtitle}</span>
                  </span>
                  <Badge tone="outline" size="sm">
                    {entry.kind}
                  </Badge>
                  <ChevronRight size={14} className="shrink-0 text-subtle" />
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </Modal>
  );
}

/* -------------------------- Notifications -------------------------- */

function NotificationsPanel({
  items,
  open,
  onClose,
  onDismiss,
}: {
  items: Notification[];
  open: boolean;
  onClose: () => void;
  onDismiss: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener("mousedown", handler);
    return () => window.removeEventListener("mousedown", handler);
  }, [open, onClose]);

  if (!open) return null;

  const tone = (kind: Notification["kind"]) =>
    kind === "overdue" ? "danger" : kind === "adaptation" ? "ai" : kind === "deadline" ? "warning" : "outline";

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Notifications"
      className="anim-modal absolute right-0 top-[calc(100%+8px)] z-50 w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-2xl bg-elevated shadow-[inset_0_0_0_1px_var(--rule),var(--shadow-lg)]"
    >
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-support font-semibold">Notifications</h2>
        <span className="tnum text-label text-subtle">{items.length}</span>
      </div>
      {items.length === 0 ? (
        <p className="px-4 py-10 text-center text-support text-muted">
          Nothing needs your attention. Deadlines and coach updates appear here.
        </p>
      ) : (
        <ul className="scroll-y max-h-[380px] divide-y divide-rule-soft">
          {items.map((item) => (
            <li key={item.id} className="group relative">
              <Link
                href={item.href}
                onClick={onClose}
                className="block px-4 py-3 transition-colors hover:bg-sunken"
              >
                <div className="flex items-start gap-2.5">
                  <Badge tone={tone(item.kind)} size="sm" className="mt-0.5">
                    {item.kind}
                  </Badge>
                  <div className="min-w-0 flex-1 pr-5">
                    <p className="text-support font-medium text-fg">{item.title}</p>
                    <p className="mt-0.5 line-clamp-2 text-support leading-relaxed text-muted">
                      {item.body}
                    </p>
                  </div>
                </div>
              </Link>
              <button
                onClick={() => onDismiss(item.id)}
                aria-label={`Dismiss ${item.title}`}
                className="absolute right-2.5 top-3 rounded p-1 text-subtle opacity-0 transition-opacity hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
              >
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ------------------------------ Profile ---------------------------- */

function ProfileMenu({
  name,
  role,
  initials,
  isAdmin,
  themeChoice,
  onTheme,
}: {
  name: string;
  role: string;
  initials: string;
  isAdmin: boolean;
  themeChoice: ThemeChoice;
  onTheme: (choice: ThemeChoice) => void;
}) {
  const [signingOut, setSigningOut] = useState(false);

  const signOut = async () => {
    setSigningOut(true);
    // Signing out returns to the Nucleus hub (still signed in there).
    const res = await fetch("/api/auth", { method: "DELETE" }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    window.location.href = typeof data.redirect === "string" ? data.redirect : "/";
  };

  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", handler);
    return () => window.removeEventListener("mousedown", handler);
  }, [open]);

  const themes: { value: ThemeChoice; label: string; icon: typeof Sun }[] = [
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
    { value: "system", label: "System", icon: Monitor },
  ];

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account and settings"
        className="flex items-center gap-2 rounded-full p-0.5 transition-colors hover:bg-sunken"
      >
        <Avatar initials={initials} size={30} />
      </button>

      {open ? (
        <div
          role="menu"
          className="anim-modal absolute right-0 top-[calc(100%+8px)] z-50 w-60 overflow-hidden rounded-2xl bg-elevated shadow-[inset_0_0_0_1px_var(--rule),var(--shadow-lg)]"
        >
          <div className="flex items-center gap-3 border-b border-line p-3.5">
            <Avatar initials={initials} size={38} />
            <div className="min-w-0">
              <p className="truncate text-support font-medium">{name}</p>
              <p className="truncate text-label text-muted">{role}</p>
            </div>
          </div>

          <div className="p-1.5">
            <Link
              href="/profile"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-support text-fg transition-colors hover:bg-sunken"
            >
              <UserRound size={14.5} className="text-muted" /> My profile
            </Link>
            {isAdmin ? (
              <Link
                href="/admin"
                role="menuitem"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-support text-fg transition-colors hover:bg-sunken"
              >
                <Settings2 size={14.5} className="text-muted" /> Admin console
              </Link>
            ) : null}
          </div>

          <div className="border-t border-line p-1.5">
            <p className="px-2.5 pb-1.5 pt-1 text-label font-semibold uppercase tracking-[0.045em] text-subtle">
              Appearance
            </p>
            <div className="flex gap-1 px-1.5 pb-1.5">
              {themes.map((theme) => {
                const Icon = theme.icon;
                const on = themeChoice === theme.value;
                return (
                  <button
                    key={theme.value}
                    role="menuitemradio"
                    aria-checked={on}
                    onClick={() => onTheme(theme.value)}
                    className={clsx(
                      "flex flex-1 flex-col items-center gap-1 rounded-md py-2 text-label transition-colors",
                      on ? "bg-brand-soft text-brand" : "text-muted hover:bg-sunken hover:text-fg",
                    )}
                  >
                    <Icon size={14} />
                    {theme.label}
                    {on ? <Check size={9} className="absolute opacity-0" /> : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-line p-1.5">
            <button
              role="menuitem"
              onClick={() => void signOut()}
              disabled={signingOut}
              className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-support text-muted transition-colors hover:bg-sunken disabled:opacity-50"
            >
              <LogOut size={14.5} /> {signingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------ Shell ------------------------------ */

export function AppShell({
  children,
  learner,
  notifications,
  searchEntries,
  coachAvailable,
  journey,
}: {
  children: React.ReactNode;
  learner: { name: string; initials: string; role: string; isAdmin: boolean; isManager?: boolean };
  notifications: Notification[];
  searchEntries: SearchEntry[];
  coachAvailable: boolean;
  journey?: JourneySpine;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { choice, apply } = useTheme();
  const [searchOpen, setSearchOpen] = useState(false);
  // Remembered, because a sidebar that springs back open on every navigation
  // is worse than one that never collapsed.
  const [railed, setRailed] = useState(false);
  useEffect(() => {
    setRailed(localStorage.getItem("ascend-nav-railed") === "1");
  }, []);
  const toggleRail = () => {
    setRailed((was) => {
      const next = !was;
      try {
        localStorage.setItem("ascend-nav-railed", next ? "1" : "0");
      } catch {
        /* private mode — the preference just does not persist */
      }
      return next;
    });
  };
  const [notifOpen, setNotifOpen] = useState(false);
  const [coachOpen, setCoachOpen] = useState(false);
  const [dismissed, setDismissed] = useState<string[]>([]);

  const visibleNotifications = notifications.filter((n) => !dismissed.includes(n.id));

  // The learning player and SCORM reader take the full frame: chrome would
  // compete with the content the learner is meant to be concentrating on.
  const immersive = pathname.startsWith("/learn/") || pathname.startsWith("/scorm/");

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const dismiss = async (id: string) => {
    setDismissed((d) => [...d, id]);
    await fetch("/api/library", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "dismiss-notification", notificationId: id }),
    }).catch(() => {});
    router.refresh();
  };

  const nav = learner.isManager ? [...NAV.slice(0, 4), TEAM_ITEM, ...NAV.slice(4)] : NAV;
  const isActive = (item: (typeof NAV)[number]) =>
    item.exact ? pathname === item.href : pathname.startsWith(item.href);

  return (
    <ToastProvider>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[90] focus:rounded-md focus:bg-brand focus:px-4 focus:py-2 focus:text-support focus:font-medium focus:text-onbrand"
      >
        Skip to content
      </a>

      {/* The canvas. Content sits on it in sheets that visibly float, so the
          hierarchy is carried by depth rather than by a grid of hairlines. */}
      <div className={clsx("flex min-h-screen", !immersive && "lg:gap-4 lg:p-4")}>
        {/* ----------------------- Sidebar (lg+) -------------------- */}
        <aside
          className={clsx(
            "sticky hidden shrink-0 flex-col transition-[width] duration-200 lg:flex",
            railed ? "w-[76px]" : "w-[252px]",
            immersive
              ? "top-0 h-screen border-r border-line bg-surface"
              : "panel top-4 h-[calc(100vh-2rem)]",
          )}
        >
          {/* The same wordmark as the opening screen, at the same weight and
              tracking. One object shrinking into the corner, not a logo
              swapped for a different one. Collapsed, the wordmark goes and
              the toggle centres — there is no abbreviation of ASCEND that
              reads as anything. */}
          <div
            className={clsx(
              "flex items-center pb-6 pt-6",
              railed ? "flex-col justify-center gap-3 px-2" : "justify-between px-5",
            )}
          >
            {!railed ? (
              <Link
                href="/home"
                aria-label="Ascend — home"
                className="transition-opacity hover:opacity-70"
              >
                <Wordmark className="text-heading" />
              </Link>
            ) : (
              <Link href="/home" aria-label="Ascend — home" className="transition-opacity hover:opacity-70">
                <JazzWorldMark className="h-9 w-9" />
              </Link>
            )}
            <button
              type="button"
              onClick={toggleRail}
              aria-label={railed ? "Expand navigation" : "Collapse navigation"}
              aria-expanded={!railed}
              title={railed ? "Expand navigation" : "Collapse navigation"}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-subtle transition-colors hover:bg-sunken hover:text-fg"
            >
              <PanelLeft size={17} className={clsx("transition-transform", railed && "rotate-180")} />
            </button>
          </div>

          <nav aria-label="Main" className="scroll-y flex-1 px-3">
            <ul className="space-y-1">
              {nav.map((item) => {
                const active = isActive(item);
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      // The label is the accessible name when it is visible;
                      // collapsed, the title carries it for pointer users and
                      // aria-label for everyone else.
                      title={railed ? item.label : undefined}
                      aria-label={railed ? item.label : undefined}
                      className={clsx(
                        "flex items-center rounded-pill py-2.5 text-support transition-colors duration-150",
                        railed ? "justify-center px-0" : "gap-3 px-3.5",
                        active
                          ? "bg-brand font-semibold text-onbrand shadow-sm"
                          : "font-medium text-muted hover:bg-sunken hover:text-fg",
                      )}
                    >
                      <Icon size={17} strokeWidth={active ? 2.2 : 1.9} />
                      {!railed ? item.label : null}
                    </Link>
                  </li>
                );
              })}
            </ul>

          </nav>

          {/* The coach sits at the foot of the rail, under the navigation
              rather than inside it: it is a companion to whatever page you
              are on, not another destination in the list. */}
          <div className="mt-auto p-3">
            {!railed ? <p className="eyebrow mb-2 px-1.5">Your coach</p> : null}
            <Link
              href="/coach"
              aria-disabled={!coachAvailable}
              title={railed ? "Ask about my plan" : undefined}
              aria-label={railed ? "Ask about my plan" : undefined}
              className={clsx(
                "flex items-center rounded-pill py-2.5 text-support font-semibold transition-colors",
                railed ? "justify-center px-0" : "gap-2.5 px-3.5",
                pathname.startsWith("/coach")
                  ? "bg-ai text-white shadow-sm"
                  : "bg-ai-soft text-ai hover:bg-ai-soft-hover",
                !coachAvailable && "opacity-55",
              )}
            >
              <Sparkles size={15} aria-hidden />
              {!railed ? "Ask about my plan" : null}
            </Link>
          </div>
        </aside>

        {/* ------------------------- Main ---------------------------- */}
        <div className="flex min-w-0 flex-1 flex-col">
          {!immersive ? (
            <header className="sticky top-0 z-40 mb-1 bg-canvas/85 px-4 pb-2 pt-4 backdrop-blur-xl sm:px-6 lg:px-0 lg:pt-0">
              <div className="flex h-12 items-center gap-2">
                <Link href="/home" aria-label="Ascend — home" className="lg:hidden">
                  <Wordmark className="text-body" />
                </Link>

                {/* Everything sits right, with nothing competing for the middle. */}
                <div className="ml-auto flex items-center gap-0.5 md:gap-1">
                  <Link
                    href="/coach"
                    title={
                      coachAvailable
                        ? "Ask your learning coach"
                        : "Your coach is unavailable until an API key is set"
                    }
                    className={clsx(
                      "hidden h-9.5 items-center gap-1.5 rounded-pill px-3.5 text-support font-semibold text-ai transition-colors hover:bg-ai-soft sm:inline-flex",
                      !coachAvailable && "opacity-55",
                    )}
                  >
                    <Sparkles size={15} aria-hidden />
                    Coach
                  </Link>
                  <IconButton
                    label="Ask your learning coach"
                    onClick={() => setCoachOpen(true)}
                    className="text-ai hover:bg-ai-soft sm:hidden"
                  >
                    <Sparkles size={17} />
                  </IconButton>

                  {learner.isAdmin ? (
                    <Link
                      href="/admin"
                      className="mr-1 inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-support font-semibold text-fg transition-colors hover:bg-surface"
                    >
                      <Settings2 size={15} aria-hidden /> Switch to admin
                    </Link>
                  ) : null}

                  {/* Home — back to the Nucleus hub (the "Good afternoon" landing). */}
                  <a
                    href="https://nucleus-people-org.apps.ocpv2.jazz.com.pk/hub"
                    title="Nucleus home"
                    className="mr-1 inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-support font-semibold text-fg transition-colors hover:bg-surface"
                  >
                    <Home size={15} aria-hidden /> Home
                  </a>

                  <div className="relative">
                    <IconButton
                      label="Notifications"
                      badge={visibleNotifications.length}
                      onClick={() => setNotifOpen((o) => !o)}
                    >
                      <Bell size={17} />
                    </IconButton>
                    <NotificationsPanel
                      items={visibleNotifications}
                      open={notifOpen}
                      onClose={() => setNotifOpen(false)}
                      onDismiss={dismiss}
                    />
                  </div>

                  <div className="ml-1">
                    <ProfileMenu
                      name={learner.name}
                      role={learner.role}
                      initials={learner.initials}
                      isAdmin={learner.isAdmin}
                      themeChoice={choice}
                      onTheme={apply}
                    />
                  </div>
                </div>
              </div>
            </header>
          ) : null}

          <main
            id="main"
            className={clsx(
              "min-w-0 flex-1",
              immersive ? "" : "w-full px-4 pb-24 pt-1 sm:px-6 lg:px-0 lg:pb-4",
            )}
          >
            {children}
          </main>
        </div>
      </div>

      {/* ---------------------- Mobile nav bar --------------------- */}
      {!immersive ? (
        <nav
          aria-label="Main"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
        >
          <ul className="mx-auto flex max-w-lg items-stretch px-1">
            {(learner.isManager ? [...NAV.slice(0, 4), TEAM_ITEM, NAV[4]] : NAV).slice(0, 6).map((item) => {
              const active = isActive(item);
              const Icon = item.icon;
              return (
                // min-w-0 matters: without it a flex item is sized by its label,
                // and five long labels push the whole page wider than the phone.
                <li key={item.href} className="min-w-0 flex-1">
                  <Link
                    href={item.href}
                    aria-label={item.label}
                    aria-current={active ? "page" : undefined}
                    className={clsx(
                      "flex min-h-[56px] flex-col items-center gap-1 px-1 py-2 text-label font-semibold transition-colors",
                      active ? "text-brand-strong" : "text-subtle",
                    )}
                  >
                    <span
                      className={clsx(
                        "flex h-7 w-12 items-center justify-center rounded-pill transition-colors",
                        active && "bg-brand-soft",
                      )}
                    >
                      <Icon size={18} strokeWidth={active ? 2.3 : 1.9} />
                    </span>
                    <span className="w-full truncate text-center">{item.short}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      ) : null}

      <GlobalSearch entries={searchEntries} open={searchOpen} onClose={() => setSearchOpen(false)} />
      <CoachDrawer
        open={coachOpen}
        onClose={() => setCoachOpen(false)}
        available={coachAvailable}
        pathname={pathname}
      />
    </ToastProvider>
  );
}
