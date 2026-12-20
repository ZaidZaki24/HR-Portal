"use client";

import { usePathname } from "next/navigation";
import { ViewTransition } from "react";

/**
 * Moving to another page shows which way it went (A-102): deeper pushes
 * forward with a slight zoom, back plays it in reverse, another destination
 * slides in from its side (the types come from NavLink and useNavigate,
 * `lib/transitions.ts`). A move with no type (the browser's back and
 * forward, the command palette) keeps the short crossfade and rise (A-79).
 * Keyed by the path, so a refresh or a change of query (a filter, a plan
 * year) does not animate. Reduced motion turns every kind into a fade
 * (globals.css).
 */
const ENTER = {
  "nav-forward": "nav-forward",
  "nav-back": "nav-back",
  "nav-lateral-left": "nav-lateral-left",
  "nav-lateral-right": "nav-lateral-right",
  default: "page-in",
};
const EXIT = { ...ENTER, default: "page-out" };

export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <ViewTransition key={pathname} enter={ENTER} exit={EXIT} default="none">
      <div>{children}</div>
    </ViewTransition>
  );
}

/**
 * Tabs that change only the query (Organisation's Goals / People, the
 * feedback tabs): the content slides across from the side of the tab chosen.
 */
export function TabTransition({
  tab,
  className,
  children,
}: {
  /** The tab on screen; changing it plays the slide. */
  tab: string;
  /** For the wrapper (`h-full` where the content fills its parent). */
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <ViewTransition
      key={tab}
      enter={{
        "nav-lateral-left": "nav-lateral-left",
        "nav-lateral-right": "nav-lateral-right",
        default: "none",
      }}
      exit={{
        "nav-lateral-left": "nav-lateral-left",
        "nav-lateral-right": "nav-lateral-right",
        default: "none",
      }}
      default="none"
    >
      <div className={className}>{children}</div>
    </ViewTransition>
  );
}
