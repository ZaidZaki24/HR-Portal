"use client";

/**
 * StatCard — the shared, branded KPI tile used across the app (dashboard,
 * talent acquisition, pipeline, culture quotient, agents…).
 *
 * It carries the JazzWorld look: a crimson→plum accent bar along the top, a
 * gradient icon tile in the metric's tone, a bold figure, and — when an
 * `explain` is given — an "i" button (or a double-click on the figure) that
 * flips the card to a brand-gradient back face explaining what the number means.
 * The 3D-flip CSS lives in globals.css (`.flip` / `.flip-inner` / `.flip-*`).
 */
import * as React from "react";
import { Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type StatCardProps = {
  label: string;
  value: React.ReactNode;
  hint?: string;
  icon: any;
  /** Hex colour for the icon tile gradient (e.g. "#B5195A"). */
  tone: string;
  /** When set, the card can flip to reveal this explanation. */
  explain?: React.ReactNode;
  className?: string;
};

/* ──────────────────────────────────────────────────────────────────────────
 * ChartCard — the shared flippable panel for visuals (charts) on any tab.
 * Front: a titled card with an optional `right` slot (for swap toggles) and an
 * "i" button; double-clicking the chart body flips it. Back: a brand-gradient
 * face explaining what the visual depicts. Mirrors the dashboard's chart cards.
 * ────────────────────────────────────────────────────────────────────────── */
export function ChartCard({ title, subtitle, children, right, explain, className }: {
  title: string; subtitle?: string; children: React.ReactNode; right?: React.ReactNode; explain?: React.ReactNode; className?: string;
}) {
  const [flipped, setFlipped] = React.useState(false);

  if (!explain) {
    return (
      <div className={cn("rounded-2xl border border-border bg-card p-5 shadow-sm", className)}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-foreground">{title}</p>
            {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
          </div>
          {right}
        </div>
        {children}
      </div>
    );
  }

  return (
    <div className={cn("flip h-full", flipped && "is-flipped", className)}>
      <div className="flip-inner">
        <div className="flip-face flip-front">
          <div className="flex h-full flex-col rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-foreground">{title}</p>
                {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
              </div>
              <div className="flex items-center gap-2">
                {right}
                <ChartInfoButton onClick={() => setFlipped(true)} />
              </div>
            </div>
            <div className="min-h-0 flex-1" onDoubleClick={() => setFlipped(true)}>{children}</div>
          </div>
        </div>
        <div className="flip-face flip-back">
          <div
            onDoubleClick={() => setFlipped(false)}
            className="flex h-full flex-col overflow-hidden rounded-2xl bg-gradient-to-br from-[#880939] via-[#7A0A42] to-[#5A024E] p-5 text-white shadow-sm"
          >
            <div className="mb-2 flex items-start justify-between gap-3">
              <p className="text-sm font-semibold">{title}</p>
              <button
                type="button"
                onClick={() => setFlipped(false)}
                aria-label="Back to chart"
                title="Back to chart"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="min-h-0 flex-1 overflow-auto text-[13px] leading-relaxed text-white/90">{explain}</p>
            <p className="mt-3 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-white/55">
              <Info className="h-3 w-3" /> Click to flip back
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function ChartInfoButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="What does this show?"
      title="What does this show?"
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
    >
      <Info className="h-3.5 w-3.5" />
    </button>
  );
}

export function StatCard({ label, value, hint, icon: Icon, tone, explain, className }: StatCardProps) {
  const [flipped, setFlipped] = React.useState(false);

  return (
    <div className={cn("flip h-full", flipped && "is-flipped", className)}>
      <div className="flip-inner">
        {/* ── Front ───────────────────────────────────────────────────────── */}
        <div className="flip-face flip-front">
          <div className="relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-border bg-card p-5 pt-[22px] shadow-sm transition-shadow hover:shadow-md">
            <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#880939] via-[#B12A5B] to-[#5A024E]" />
            <div className="flex items-start justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
                style={{ background: `linear-gradient(135deg, ${tone} 0%, color-mix(in srgb, ${tone} 60%, #2b0124) 100%)` }}
              >
                <Icon className="h-5 w-5" />
              </span>
            </div>
            <div onDoubleClick={() => explain && setFlipped(true)}>
              <div className="mt-3 text-3xl font-bold tabular-nums text-foreground">{value}</div>
              {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
            </div>
            {explain && (
              <button
                type="button"
                onClick={() => setFlipped(true)}
                aria-label="What does this show?"
                title="What does this show?"
                className="absolute bottom-2.5 right-2.5 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-card/70 text-muted-foreground backdrop-blur transition-colors hover:border-primary/50 hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                <Info className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        {/* ── Back (brand gradient) ───────────────────────────────────────── */}
        <div className="flip-face flip-back">
          <div
            onDoubleClick={() => setFlipped(false)}
            className="flex h-full flex-col overflow-hidden rounded-2xl bg-gradient-to-br from-[#880939] via-[#7A0A42] to-[#5A024E] p-5 text-white shadow-sm"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-[12px] font-semibold uppercase leading-snug tracking-wide">{label}</p>
              <button
                type="button"
                onClick={() => setFlipped(false)}
                aria-label="Back"
                title="Back"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15 transition-colors hover:bg-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="mt-2 min-h-0 flex-1 overflow-auto text-[12px] leading-relaxed text-white/90">{explain}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
