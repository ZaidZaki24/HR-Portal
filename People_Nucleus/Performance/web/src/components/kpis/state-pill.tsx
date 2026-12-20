"use client";

import { useEffect, useRef } from "react";

import { useReducedMotion } from "@/lib/use-reduced-motion";
import { cn } from "@/lib/utils";

/** The state's colour; the state is always written too. */
const STATE_PILL: Record<string, string> = {
  active: "bg-success-tint text-success",
  agreed: "bg-success-tint text-success",
  submitted: "bg-warning-tint text-warning",
  drafted: "bg-muted text-ink-2",
  closed: "bg-muted text-ink-3",
};

/**
 * A KPI's state, as a written label (CLAUDE.md section 11). When the state
 * changes in front of the person (they pressed Submit or Agree and the page
 * refreshed), it is sealed (A-102): the new label wipes in over the logo's
 * gradient, which settles into the state's own colour, and one light passes
 * across the header (`.seal-sweep` inside the nearest `[data-seal]`). Never
 * on page load: only a change seen while the page is open.
 */
export function StatePill({
  status,
  label,
}: {
  status: string;
  label: string;
}) {
  const pill = useRef<HTMLSpanElement>(null);
  const underlay = useRef<HTMLSpanElement>(null);
  const seen = useRef(status);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (seen.current === status) return;
    seen.current = status;
    const node = pill.current;
    if (!node) return;
    if (reduced) {
      node.animate([{ opacity: 0.4 }, { opacity: 1 }], {
        duration: 150,
        easing: "ease-out",
      });
      return;
    }
    const ease = getComputedStyle(node).getPropertyValue("--ease-out").trim();
    node.animate(
      [
        { clipPath: "inset(0 100% 0 0 round 9999px)" },
        { clipPath: "inset(0 0 0 0 round 9999px)" },
      ],
      { duration: 450, easing: ease || "ease-out" },
    );
    underlay.current?.animate(
      [{ opacity: 1 }, { opacity: 1, offset: 0.45 }, { opacity: 0 }],
      {
        duration: 900,
        easing: "ease-out",
      },
    );
    const sweep = node
      .closest("[data-seal]")
      ?.querySelector<HTMLElement>(".seal-sweep");
    if (sweep) {
      sweep.dataset.play = "false";
      void sweep.offsetWidth; // restart the light if it is still passing
      sweep.dataset.play = "true";
    }
  }, [status, reduced]);

  return (
    <span
      ref={pill}
      className={cn(
        "relative isolate overflow-hidden rounded-full px-2.5 py-0.5 text-xs font-bold",
        STATE_PILL[status] ?? "bg-muted text-ink-2",
      )}
      data-testid="kpi-state"
    >
      <span
        ref={underlay}
        aria-hidden
        className="absolute inset-0 -z-10 opacity-0"
        style={{ backgroundImage: "var(--brand-gradient)" }}
      />
      {label}
    </span>
  );
}
