"use client";

import Link from "next/link";
import { JazzWorldMark, Wordmark } from "@/components/landing/Wordmark";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import clsx from "clsx";
import {
  BarChart3,
  BookMarked,
  Boxes,
  GraduationCap,
  Headphones,
  LayoutDashboard,
  Menu,
  PanelLeft,
  Moon,
  Radar,
  Sun,
  Target,
  Users,
  X,
} from "lucide-react";
import { Avatar, Badge, ToastProvider } from "@/components/ui";

/** Same key the learner shell writes, so a preference set either side sticks. */
function useTheme() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const stored = window.localStorage.getItem("ascend-theme");
    // Same rule as the head script: no choice yet means dark; "system"
    // follows the OS.
    setDark(
      stored === "system"
        ? window.matchMedia("(prefers-color-scheme: dark)").matches
        : stored !== "light",
    );
    const root = document.documentElement;
    if (stored !== "system" && !root.dataset.theme) root.dataset.theme = stored === "light" ? "light" : "dark";
  }, []);

  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    window.localStorage.setItem("ascend-theme", next ? "dark" : "light");
  };

  return { dark, toggle };
}

const NAV = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard, exact: true },
  { href: "/admin/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/admin/people", label: "People", icon: Users },
  { href: "/admin/skills", label: "Skills", icon: Target },
  { href: "/admin/framework", label: "Content library", icon: BookMarked },
  { href: "/admin/discovery", label: "Content discovery", icon: Radar },
  { href: "/admin/assessments", label: "Assessment bank", icon: GraduationCap },
  { href: "/admin/scorm", label: "SCORM packages", icon: Boxes },
  { href: "/admin/tempo", label: "Tempo audio", icon: Headphones },
];

export function AdminShell({
  children,
  name,
  initials,
}: {
  children: React.ReactNode;
  name: string;
  initials: string;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const { dark, toggle } = useTheme();

  const isActive = (item: (typeof NAV)[number]) =>
    item.exact ? pathname === item.href : pathname.startsWith(item.href);

  const signOut = async () => {
    // Signing out returns to the Nucleus hub (still signed in there).
    const res = await fetch("/api/auth", { method: "DELETE" }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    window.location.href = typeof data.redirect === "string" ? data.redirect : "/";
  };

  // Same rail as the learner side: wordmark and toggle at the top, pill
  // navigation, the collapse preference shared through the same key so it
  // survives switching between the two consoles.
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

  const navList = (collapsed: boolean) => (
    <nav aria-label="Administration" className="scroll-y flex-1 px-3">
      <ul className="space-y-1">
        {NAV.map((item) => {
          const active = isActive(item);
          const Icon = item.icon;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={() => setOpen(false)}
                aria-current={active ? "page" : undefined}
                title={collapsed ? item.label : undefined}
                aria-label={collapsed ? item.label : undefined}
                className={clsx(
                  "flex items-center rounded-pill py-2.5 text-support transition-colors duration-150",
                  collapsed ? "justify-center px-0" : "gap-3 px-3.5",
                  active
                    ? "bg-brand font-semibold text-onbrand shadow-sm"
                    : "font-medium text-muted hover:bg-sunken hover:text-fg",
                )}
              >
                <Icon size={17} strokeWidth={active ? 2.2 : 1.9} className="shrink-0" />
                {!collapsed ? <span className="truncate">{item.label}</span> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );

  return (
    <ToastProvider>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[90] focus:rounded-md focus:bg-brand focus:px-4 focus:py-2 focus:text-support focus:font-medium focus:text-onbrand"
      >
        Skip to content
      </a>

      <div className="flex min-h-screen bg-canvas lg:gap-4 lg:p-4">
        {/* ----------------------- Sidebar (lg+) -------------------- */}
        <aside
          className={clsx(
            "panel sticky top-4 hidden h-[calc(100vh-2rem)] shrink-0 flex-col transition-[width] duration-200 lg:flex",
            railed ? "w-[76px]" : "w-[252px]",
          )}
        >
          <div
            className={clsx(
              "flex items-center pb-6 pt-6",
              railed ? "flex-col justify-center gap-3 px-2" : "justify-between px-5",
            )}
          >
            {!railed ? (
              <Link
                href="/admin"
                aria-label="Ascend — admin console"
                className="transition-opacity hover:opacity-70"
              >
                <Wordmark className="text-heading" />
              </Link>
            ) : (
              <Link href="/admin" aria-label="Ascend — admin console" className="transition-opacity hover:opacity-70">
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

          {navList(railed)}

        </aside>

        {/* --------------------------- Main ------------------------- */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-40 mb-1 bg-canvas/85 px-4 pb-2 pt-4 backdrop-blur-xl sm:px-6 lg:px-0 lg:pt-0">
            <div className="flex h-12 items-center gap-2">
              <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                className="-ml-1 cursor-pointer rounded-full p-2 text-muted hover:bg-sunken hover:text-fg lg:hidden"
                aria-label={open ? "Close menu" : "Open menu"}
              >
                {open ? <X size={18} /> : <Menu size={18} />}
              </button>

              <Link href="/admin" aria-label="Ascend — admin console" className="lg:hidden">
                <Wordmark className="text-body" />
              </Link>

              <div className="ml-auto flex items-center gap-1 md:gap-1.5">
                <Badge tone="ai" className="hidden sm:inline-flex">
                  Admin console
                </Badge>
                <Link
                  href="/home"
                  className="rounded-full border border-line px-3 py-1.5 text-support font-semibold text-fg transition-colors hover:bg-surface"
                >
                  Switch to learner view
                </Link>
                <button
                  type="button"
                  onClick={toggle}
                  className="cursor-pointer rounded-full p-2 text-muted transition-colors hover:bg-surface hover:text-fg"
                  aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
                >
                  {dark ? <Sun size={16} /> : <Moon size={16} />}
                </button>
                <div className="ml-1 flex items-center gap-2">
                  <Avatar initials={initials} size={30} />
                  <div className="hidden leading-tight sm:block">
                    <p className="text-support font-semibold">{name}</p>
                    <button
                      type="button"
                      onClick={signOut}
                      className="text-label text-muted underline-offset-2 hover:text-fg hover:underline"
                    >
                      Sign out
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </header>

          {open ? (
            <div className="fixed inset-0 z-50 lg:hidden">
              <div
                className="absolute inset-0 bg-[var(--overlay)]"
                onClick={() => setOpen(false)}
                aria-hidden
              />
              <div className="anim-drawer absolute inset-y-0 left-0 flex w-72 flex-col overflow-y-auto bg-surface pt-6">
                <div className="px-5 pb-6">
                  <Wordmark className="text-heading" />
                </div>
                {navList(false)}
              </div>
            </div>
          ) : null}

          <main id="main" className="min-w-0 flex-1 px-4 pb-16 sm:px-6 lg:px-0">
            {children}
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
