"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";
import {
  parseTheme,
  resolvedTheme,
  themeCookie,
  toggledTheme,
  type ThemeChoice,
} from "@/lib/theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";

function currentChoice(): ThemeChoice {
  return parseTheme(document.documentElement.dataset.theme);
}

/** Tells every toggle on the page what is now on screen. */
const THEME_EVENT = "pe-theme-change";

function apply(next: "light" | "dark") {
  document.documentElement.dataset.theme = next;
  document.cookie = themeCookie(next);
  window.dispatchEvent(new CustomEvent(THEME_EVENT));
}

/**
 * Flip between light and dark, remembering the choice. Switching is a rare,
 * deliberate act, so the new theme spreads out from `origin` as a circle
 * (View Transitions); with reduced motion, or without browser support, it
 * simply changes.
 */
export function flipTheme(origin?: { x: number; y: number }) {
  const next = toggledTheme(
    currentChoice(),
    window.matchMedia(DARK_QUERY).matches,
  );
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce || !document.startViewTransition) {
    apply(next);
    return;
  }
  const x = origin?.x ?? window.innerWidth / 2;
  const y = origin?.y ?? window.innerHeight / 2;
  const radius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );
  const transition = document.startViewTransition(() => apply(next));
  transition.ready
    .then(() => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${radius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration: 520,
          easing: "cubic-bezier(0.77, 0, 0.175, 1)",
          pseudoElement: "::view-transition-new(root)",
        },
      );
    })
    .catch(() => {});
}

/**
 * Light or dark (A-79). The choice is a cookie the server reads, so the next
 * page renders in it straight away.
 */
export function ThemeToggle({
  className,
  onDark = false,
}: {
  className?: string;
  onDark?: boolean;
}) {
  // Rendered as "light" on the server; corrected after mount.
  const [shown, setShown] = useState<"light" | "dark">("light");

  useEffect(() => {
    const media = window.matchMedia(DARK_QUERY);
    const sync = () => setShown(resolvedTheme(currentChoice(), media.matches));
    sync();
    media.addEventListener("change", sync);
    window.addEventListener(THEME_EVENT, sync);
    return () => {
      media.removeEventListener("change", sync);
      window.removeEventListener(THEME_EVENT, sync);
    };
  }, []);

  function toggle(event: React.MouseEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    flipTheme({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  }

  const label =
    shown === "dark" ? "Switch to light theme" : "Switch to dark theme";
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      title={label}
      data-testid="theme-toggle"
      className={cn(
        "focus-visible:ring-ring/50 inline-flex size-11 items-center justify-center rounded-full border transition-[background-color,border-color,transform] duration-150 ease-out outline-none focus-visible:ring-3 active:scale-[0.96] md:size-9",
        onDark
          ? "border-sidebar-border text-sidebar-foreground hover:bg-sidebar-accent"
          : "border-border bg-card text-ink-2 hover:bg-accent hover:text-foreground",
        className,
      )}
    >
      {shown === "dark" ? (
        <Sun aria-hidden className="size-4" />
      ) : (
        <Moon aria-hidden className="size-4" />
      )}
    </button>
  );
}
