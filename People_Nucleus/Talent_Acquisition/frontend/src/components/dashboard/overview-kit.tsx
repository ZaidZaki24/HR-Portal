"use client";

/**
 * Building blocks shared by the HR overview and the line manager / HOD
 * dashboard, so both read as the same product: KPI tiles, titled cards,
 * horizontal bar lists, donuts and the LIVE marker.
 */
import * as React from "react";
import { Info, X } from "lucide-react";

/* ── data-accent palette (surfaces come from theme tokens) ─────────────────── */
export const C = {
  indigo: "#B5195A", violet: "#7E3C9E", purple: "#D0589C", sky: "#2F78C4",
  emerald: "#1E9E64", amber: "#C77D0E", rose: "#DD5A3C", slate: "#9A8A95",
  teal: "#009A84",
};
export const GREEN = C.emerald, AMBER = C.amber, RED = C.rose;

/* ── small shared bits ────────────────────────────────────────────────────── */
export function LiveDot() {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500/60" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
      </span>
      LIVE
    </span>
  );
}
export function Card({ title, subtitle, action, className, children, explain }: {
  title: string; subtitle?: string; action?: React.ReactNode; className?: string; children: React.ReactNode;
  /** When set, the card flips to a brand-gradient face explaining the visual. */
  explain?: React.ReactNode;
}) {
  const [flipped, setFlipped] = React.useState(false);

  if (!explain) {
    return (
      <div className={`rounded-2xl border border-border bg-card p-5 shadow-sm ${className || ""}`}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">{title}</p>
            {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
          </div>
          {action}
        </div>
        {children}
      </div>
    );
  }

  return (
    <div className={`flip h-full ${flipped ? "is-flipped" : ""} ${className || ""}`}>
      <div className="flip-inner">
        <div className="flip-face flip-front">
          <div className="flex h-full flex-col rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">{title}</p>
                {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
              </div>
              <div className="flex items-center gap-2">
                {action}
                <button type="button" onClick={() => setFlipped(true)} aria-label="What does this show?" title="What does this show?"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/10 hover:text-primary">
                  <Info className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="min-h-0 flex-1" onDoubleClick={() => setFlipped(true)}>{children}</div>
          </div>
        </div>
        <div className="flip-face flip-back">
          <div onDoubleClick={() => setFlipped(false)}
            className="flex h-full flex-col overflow-hidden rounded-2xl bg-gradient-to-br from-[#880939] via-[#7A0A42] to-[#5A024E] p-5 text-white shadow-sm">
            <div className="mb-2 flex items-start justify-between gap-3">
              <p className="text-sm font-semibold">{title}</p>
              <button type="button" onClick={() => setFlipped(false)} aria-label="Back to chart" title="Back to chart"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/30">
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

/* ── KPI card (branded + flippable) ─────────────────────────────────────────── */
export type KpiT = { label: string; value: string | number; sub?: string; icon: any; tone: string; explain?: React.ReactNode };

export function Kpi({ label, value, sub, icon: Icon, tone, explain }: KpiT) {
  const [flipped, setFlipped] = React.useState(false);
  const front = (
    <div className="relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-border bg-card p-4 pt-[18px] shadow-sm">
      <span aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#880939] via-[#B12A5B] to-[#5A024E]" />
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] font-medium text-muted-foreground">{label}</p>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
          style={{ background: `linear-gradient(135deg, ${tone} 0%, color-mix(in srgb, ${tone} 60%, #2b0124) 100%)` }}>
          <Icon className="h-[18px] w-[18px]" />
        </span>
      </div>
      <div onDoubleClick={() => explain && setFlipped(true)}>
        <p className="mt-3 text-[30px] font-extrabold leading-none tracking-tight text-foreground tabular-nums">{value}</p>
        {sub && <p className="mt-1.5 text-xs text-muted-foreground">{sub}</p>}
      </div>
      {explain && (
        <button type="button" onClick={() => setFlipped(true)} aria-label="What does this show?" title="What does this show?"
          className="absolute bottom-2.5 right-2.5 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-card/70 text-muted-foreground backdrop-blur transition-colors hover:border-primary/50 hover:bg-primary/10 hover:text-primary">
          <Info className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
  if (!explain) return <div className="h-full">{front}</div>;
  return (
    <div className={`flip h-full ${flipped ? "is-flipped" : ""}`}>
      <div className="flip-inner">
        <div className="flip-face flip-front">{front}</div>
        <div className="flip-face flip-back">
          <div onDoubleClick={() => setFlipped(false)}
            className="flex h-full flex-col overflow-hidden rounded-2xl bg-gradient-to-br from-[#880939] via-[#7A0A42] to-[#5A024E] p-4 text-white shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[13px] font-semibold leading-snug">{label}</p>
              <button type="button" onClick={() => setFlipped(false)} aria-label="Back" title="Back"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15 transition-colors hover:bg-white/30">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="mt-2 min-h-0 flex-1 overflow-auto text-[11.5px] leading-relaxed text-white/90">{explain}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── horizontal bars ──────────────────────────────────────────────────────── */
export type Bar = { label: string; value: number; color?: string };
export function HBars({ data, unit }: { data: Bar[]; unit?: string }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <div className="space-y-3">
      {data.map((d, i) => {
        const color = d.color || PALETTE[i % PALETTE.length];
        return (
          <div key={d.label} className="flex items-center gap-3">
            <span className="w-28 shrink-0 truncate text-xs text-muted-foreground" title={d.label}>{d.label}</span>
            <div className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full" style={{ width: `${Math.max(3, (d.value / max) * 100)}%`, background: color }} />
            </div>
            <span className="w-10 shrink-0 text-right text-sm font-semibold text-foreground tabular-nums">{d.value}{unit || ""}</span>
          </div>
        );
      })}
    </div>
  );
}
// JazzWorld chart order (validated for colour-blind separation): crimson,
// amber, teal, plum, coral, blue, green, pink.
export const PALETTE = [C.indigo, C.amber, C.teal, C.violet, C.rose, C.sky, "#5B9A2A", C.purple];

/* ── donut ────────────────────────────────────────────────────────────────── */
export type Seg = { label: string; value: number; color: string };
export function sum(d: Seg[]) { return d.reduce((a, s) => a + s.value, 0); }
export function Donut({ data, centerLabel, centerValue, size = 132, thickness = 20, legendBelow = false }: {
  data: Seg[]; centerLabel?: string; centerValue?: number; size?: number; thickness?: number;
  /** Stack the legend under the ring — for longer labels in narrow cards. */
  legendBelow?: boolean;
}) {
  const total = sum(data) || 1;
  const r = (size - thickness) / 2;
  const circ = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className={legendBelow ? "flex flex-col items-center gap-4" : "flex items-center gap-4"}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="hsl(var(--muted))" strokeWidth={thickness} />
          {data.map((s) => {
            const dash = (s.value / total) * circ;
            const el = (
              <circle key={s.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={s.color}
                strokeWidth={thickness} strokeDasharray={`${dash} ${circ - dash}`} strokeDashoffset={-acc} strokeLinecap="butt" />
            );
            acc += dash;
            return el;
          })}
        </g>
        {centerValue != null && (
          <text x="50%" y="47%" textAnchor="middle" className="fill-foreground" style={{ fontSize: 22, fontWeight: 700 }}>{centerValue}</text>
        )}
        {centerLabel && (
          <text x="50%" y="62%" textAnchor="middle" className="fill-muted-foreground" style={{ fontSize: 11 }}>{centerLabel}</text>
        )}
      </svg>
      <div className={legendBelow ? "w-full space-y-1.5" : "min-w-0 flex-1 space-y-1.5"}>
        {data.map((s) => (
          <div key={s.label} className="flex items-center justify-between gap-2 text-xs">
            <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
              <span className="truncate" title={s.label}>{s.label}</span>
            </span>
            <span className="shrink-0 font-semibold text-foreground tabular-nums">{Math.round((s.value / total) * 100)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}
