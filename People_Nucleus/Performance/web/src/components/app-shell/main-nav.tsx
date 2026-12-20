"use client";

import {
  Award,
  Banknote,
  Eye,
  LayoutList,
  MessageSquare,
  Network,
  Scale,
  Settings,
  ShieldCheck,
  Target,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { NavLink } from "@/components/app-shell/nav-link";
import { Brand } from "@/components/brand/brand";
import { activeNavId, type NavId, type NavItem } from "@/lib/nav";
import { cn } from "@/lib/utils";

const NAV_ICONS: Record<NavId, LucideIcon> = {
  my: Target,
  feedback: MessageSquare,
  team: Users,
  scorecards: LayoutList,
  ratings: Award,
  pay: Banknote,
  "pay-data": Wallet,
  organisation: Network,
  oversight: Eye,
  "reward-rules": Scale,
  settings: Settings,
  "dev-access": ShieldCheck,
};

/**
 * Desktop: the charcoal sidebar (prototype, A-79). The red rail slides to
 * the current place (180 ms, a reply to the person's own click); it is set
 * without motion on first paint and under reduced motion.
 */
export function Sidebar({
  items,
  footer,
}: {
  items: NavItem[];
  footer?: React.ReactNode;
}) {
  const active = activeNavId(usePathname());
  const listRef = useRef<HTMLUListElement>(null);
  const [rail, setRail] = useState<{ top: number; height: number } | null>(
    null,
  );
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const link = listRef.current?.querySelector<HTMLElement>(
      '[aria-current="page"]',
    );
    setRail(link ? { top: link.offsetTop, height: link.offsetHeight } : null);
  }, [active, items]);

  useLayoutEffect(() => {
    // Only animate moves after the first placement.
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <aside
      className="bg-sidebar/[0.97] dark:bg-sidebar/80 text-sidebar-foreground border-sidebar-border sticky top-0 hidden h-dvh flex-col border-r backdrop-blur-2xl backdrop-saturate-150 md:flex"
      style={{ viewTransitionName: "app-sidebar" }}
    >
      <div
        aria-hidden
        className="h-[3px] w-full shrink-0"
        style={{ backgroundImage: "var(--brand-gradient)" }}
      />
      <NavLink
        href="/"
        via="nav"
        className="focus-visible:ring-sidebar-ring mx-3 mt-4 mb-6 rounded-lg px-2 py-1.5 outline-none focus-visible:ring-2"
      >
        {/* The sign-in stage's disc lands here (A-102). */}
        <Brand onDark handoff />
      </NavLink>
      <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto px-3">
        <ul ref={listRef} className="relative flex flex-col gap-0.5">
          {rail ? (
            <span
              aria-hidden
              className={cn(
                "bg-sidebar-primary absolute left-0 w-[3px] rounded-r-full",
                ready &&
                  "transition-transform duration-[180ms] ease-(--ease-out)",
              )}
              style={{
                height: rail.height - 12,
                transform: `translateY(${rail.top + 6}px)`,
              }}
            />
          ) : null}
          {items.map((item) => {
            const Icon = NAV_ICONS[item.id];
            const current = active === item.id;
            return (
              <li key={item.id}>
                <NavLink
                  href={item.href}
                  via="nav"
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "focus-visible:ring-sidebar-ring flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors duration-150 outline-none focus-visible:ring-2",
                    current
                      ? "bg-white/[0.08] text-white"
                      : "text-sidebar-muted hover:bg-sidebar-accent hover:text-white",
                  )}
                >
                  <Icon
                    aria-hidden
                    className={cn(
                      "size-[18px] shrink-0",
                      current ? "text-sidebar-ring" : "opacity-80",
                    )}
                  />
                  {item.label}
                </NavLink>
              </li>
            );
          })}
        </ul>
      </nav>
      {footer ? (
        <div className="border-sidebar-border text-sidebar-muted border-t px-5 py-4 text-xs leading-relaxed">
          {footer}
        </div>
      ) : null}
    </aside>
  );
}

/**
 * Phone: a tab bar fixed to the bottom, 44 px tap targets, safe-area aware.
 * With more than five destinations it scrolls inside itself, never the page.
 */
export function MobileNav({ items }: { items: NavItem[] }) {
  const active = activeNavId(usePathname());
  const listRef = useRef<HTMLUListElement>(null);
  // The current tab is always in view, even when it sits past the fifth;
  // centred, so it is never half under the edge fade.
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [active]);
  return (
    <nav
      aria-label="Main"
      className="glass-strong fixed inset-x-0 bottom-0 z-20 border-t pb-[env(safe-area-inset-bottom)] md:hidden"
      style={{ viewTransitionName: "app-tabbar" }}
    >
      {/* The ends fade, so a row that scrolls looks like one. */}
      <ul
        ref={listRef}
        className="flex snap-x [scrollbar-width:none] overflow-x-auto overscroll-x-contain [mask-image:linear-gradient(to_right,transparent,#000_1rem,#000_calc(100%-1rem),transparent)]"
      >
        {items.map((item) => {
          const Icon = NAV_ICONS[item.id];
          const current = active === item.id;
          return (
            <li
              key={item.id}
              className="min-w-[4.5rem] flex-[1_0_auto] snap-start"
            >
              <NavLink
                href={item.href}
                via="nav"
                aria-current={current ? "page" : undefined}
                className={cn(
                  "focus-visible:ring-ring group flex min-h-14 flex-col items-center justify-center gap-1 px-2 text-xs leading-tight outline-none focus-visible:ring-2 focus-visible:ring-inset",
                  current ? "text-brand-strong font-semibold" : "text-ink-3",
                )}
              >
                <span
                  className={cn(
                    "flex h-7 w-12 items-center justify-center rounded-full transition-colors duration-150",
                    current && "bg-brand-tint",
                  )}
                >
                  <Icon aria-hidden className="size-5" />
                </span>
                <span className="text-center whitespace-nowrap">
                  {item.label}
                </span>
              </NavLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The current destination's name, for the top bar. */
export function CurrentPlace({ items }: { items: NavItem[] }) {
  const active = activeNavId(usePathname());
  const item = items.find((candidate) => candidate.id === active);
  if (!item) return null;
  return (
    <span className="text-ink-2 truncate text-sm font-semibold">
      {item.label}
    </span>
  );
}
