"use client";

import * as React from "react";
import { ArrowDownRight, ArrowUpRight, Info, X, type LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface StatCardProps {
  label: string;
  value: string | number;
  delta?: number;
  deltaSuffix?: string;
  icon?: LucideIcon;
  hint?: string;
  invertDelta?: boolean; // lower is better (e.g. time to hire)
  spark?: number[];
  className?: string;
  /** Hex colour for the branded icon tile. Providing this (or `explain`) opts
   *  the card into the JazzWorld dashboard look (accent bar + gradient tile). */
  tone?: string;
  /** When set, the card can flip to a brand-gradient face explaining the metric. */
  explain?: React.ReactNode;
}

export function StatCard(props: StatCardProps) {
  // Branded (dashboard-style) treatment is opt-in: only when a `tone` or an
  // `explain` is supplied. Every existing call site (neither prop) renders the
  // original compact tile untouched.
  if (props.tone || props.explain) return <BrandedStatCard {...props} />;
  return <PlainStatCard {...props} />;
}

/* ── Original compact tile (unchanged) ──────────────────────────────────────── */
function PlainStatCard({
  label, value, delta, icon: Icon, hint, invertDelta, spark, className,
}: StatCardProps) {
  const positive = delta === undefined ? undefined : invertDelta ? delta < 0 : delta > 0;
  return (
    <Card className={cn("group hover-lift relative overflow-hidden p-3.5", className)}>
      <div className="flex items-center gap-2">
        {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
        <p className="label-eyebrow truncate">{label}</p>
      </div>
      <div className="mt-1.5 flex items-end justify-between gap-2">
        <span className="metric-md text-foreground">{value}</span>
        {spark && <Sparkline data={spark} positive={positive ?? true} />}
      </div>
      <div className={cn("flex items-center gap-2", delta !== undefined || hint ? "mt-2" : "")}>
        {delta !== undefined && <DeltaBadge delta={delta} positive={positive!} />}
        {hint && <span className="truncate text-xs text-muted-foreground">{hint}</span>}
      </div>
    </Card>
  );
}

/* ── Branded, flippable tile (JazzWorld dashboard look) ─────────────────────── */
function BrandedStatCard({
  label, value, delta, icon: Icon, hint, invertDelta, spark, className,
  tone = "#880939", explain,
}: StatCardProps) {
  const [flipped, setFlipped] = React.useState(false);
  const positive = delta === undefined ? undefined : invertDelta ? delta < 0 : delta > 0;

  const front = (
    <div className="relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-border bg-card p-4 pt-[18px] shadow-sm transition-shadow hover:shadow-md">
      <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#880939] via-[#B12A5B] to-[#5A024E]" />
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
        {Icon && (
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
            style={{ background: `linear-gradient(135deg, ${tone} 0%, color-mix(in srgb, ${tone} 60%, #2b0124) 100%)` }}
          >
            <Icon className="h-[18px] w-[18px]" />
          </span>
        )}
      </div>
      <div onDoubleClick={() => explain && setFlipped(true)}>
        <div className="mt-3 flex items-end justify-between gap-2">
          <span className="text-[30px] font-extrabold leading-none tracking-tight tabular-nums text-foreground">{value}</span>
          {spark && <Sparkline data={spark} positive={positive ?? true} />}
        </div>
        <div className={cn("flex items-center gap-2", delta !== undefined || hint ? "mt-2" : "")}>
          {delta !== undefined && <DeltaBadge delta={delta} positive={positive!} />}
          {hint && <span className="truncate text-xs text-muted-foreground">{hint}</span>}
        </div>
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
  );

  if (!explain) return <div className={cn("h-full", className)}>{front}</div>;

  return (
    <div className={cn("flip h-full", flipped && "is-flipped", className)}>
      <div className="flip-inner">
        <div className="flip-face flip-front">{front}</div>
        <div className="flip-face flip-back">
          <div
            onDoubleClick={() => setFlipped(false)}
            className="flex h-full flex-col overflow-hidden rounded-2xl bg-gradient-to-br from-[#880939] via-[#7A0A42] to-[#5A024E] p-4 text-white shadow-sm"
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

function DeltaBadge({ delta, positive }: { delta: number; positive: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs font-semibold",
        positive ? "bg-success/10 text-success" : "bg-danger/10 text-danger",
      )}
    >
      {positive ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
      {Math.abs(delta)}%
    </span>
  );
}

function Sparkline({ data, positive }: { data: number[]; positive: boolean }) {
  const w = 72;
  const h = 28;
  const max = Math.max(...data);
  const min = Math.min(...data);
  const range = max - min || 1;
  const pts = data
    .map((d, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - ((d - min) / range) * h;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg width={w} height={h} className="overflow-visible" aria-hidden>
      <polyline
        points={pts}
        fill="none"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={positive ? "stroke-success" : "stroke-danger"}
      />
    </svg>
  );
}
