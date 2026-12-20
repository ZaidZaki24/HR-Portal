"use client";
/**
 * Bento layout primitives.
 *
 * The old screens were a uniform grid of same-sized white cards, which is why
 * they read as "generic dashboard": if every tile has identical weight, the eye
 * has nowhere to land and the layout carries no meaning. Here a tile's SIZE and
 * ELEVATION are the hierarchy — `span` says how much room the information
 * deserves, `tone` says how loudly it should speak.
 *
 * The grid is a 12-column bed at desktop (see `.bento` in globals.css) so tiles
 * can be 3/4/6/8/12 wide and still align; it collapses to 6 columns on tablet
 * and 1 on mobile.
 */
import * as React from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";

/* ── Grid ───────────────────────────────────────────────────────────────── */

export function Bento({
  children,
  className,
  stagger = true,
}: {
  children: React.ReactNode;
  className?: string;
  stagger?: boolean;
}) {
  // `stagger` reveals children in sequence so the page reads as one composition
  // assembling rather than a dozen unrelated things appearing at once.
  return <div className={cn("bento", stagger && "stagger", className)}>{children}</div>;
}

/** Column spans at the xl (12-col) breakpoint, with sane md (6-col) fallbacks. */
const SPAN: Record<number, string> = {
  3: "md:col-span-3 xl:col-span-3",
  4: "md:col-span-3 xl:col-span-4",
  5: "md:col-span-3 xl:col-span-5",
  6: "md:col-span-6 xl:col-span-6",
  8: "md:col-span-6 xl:col-span-8",
  9: "md:col-span-6 xl:col-span-9",
  12: "md:col-span-6 xl:col-span-12",
};

const TONE = {
  // Supporting detail — recedes.
  sunken: "surface-sunken",
  // The default case.
  default: "surface",
  // The thing you want read first.
  raised: "surface-raised",
  // Glass, for panels that float over the ambient wash.
  glass: "glass-panel",
} as const;

export type BentoTone = keyof typeof TONE;

export function BentoCard({
  span = 4,
  tone = "default",
  title,
  eyebrow,
  description,
  action,
  href,
  icon: Icon,
  accent,
  className,
  bodyClassName,
  interactive,
  children,
}: {
  span?: 3 | 4 | 5 | 6 | 8 | 9 | 12;
  tone?: BentoTone;
  title?: React.ReactNode;
  eyebrow?: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  href?: string;
  icon?: React.ElementType;
  /** Semantic accent for the icon chip — matches the data, never decorative. */
  accent?: "brand" | "success" | "warning" | "danger" | "info" | "ai";
  className?: string;
  bodyClassName?: string;
  interactive?: boolean;
  children?: React.ReactNode;
}) {
  const clickable = Boolean(href) || interactive;

  // A linked card can't be an <a> itself: its action slot and body routinely
  // hold their own links/buttons, and <a> inside <a> is invalid HTML (hydration
  // error). Instead a full-bleed link sits underneath; content floats above it
  // but lets clicks fall through, except on its own interactive elements.
  const layer = href
    ? "relative z-[1] pointer-events-none [&_a]:pointer-events-auto [&_button]:pointer-events-auto [&_input]:pointer-events-auto [&_select]:pointer-events-auto [&_textarea]:pointer-events-auto [&_[role=button]]:pointer-events-auto"
    : undefined;

  const inner = (
    <>
      {(title || eyebrow || action || Icon) && (
        <header className={cn("flex items-start justify-between gap-3 px-4 pt-3.5", layer)}>
          <div className="flex min-w-0 items-start gap-2.5">
            {Icon && (
              <span
                className={cn(
                  "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md",
                  accent === "brand" && "bg-brand/10 text-brand",
                  accent === "success" && "bg-success/10 text-success",
                  accent === "warning" && "bg-warning/10 text-warning",
                  accent === "danger" && "bg-danger/10 text-danger",
                  accent === "info" && "bg-info/10 text-info",
                  accent === "ai" && "bg-ai/10 text-ai",
                  !accent && "bg-muted text-muted-foreground",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
              </span>
            )}
            <div className="min-w-0">
              {eyebrow && <p className="label-eyebrow">{eyebrow}</p>}
              {title && <h2 className="truncate leading-tight">{title}</h2>}
              {description && (
                <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{description}</p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {action}
            {href && (
              <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground transition-transform duration-200 ease-out-expo group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-foreground" />
            )}
          </div>
        </header>
      )}
      <div className={cn("px-4 pb-4", title || eyebrow ? "pt-3" : "pt-4", layer, bodyClassName)}>
        {children}
      </div>
    </>
  );

  const classes = cn(
    "group relative flex flex-col overflow-hidden",
    TONE[tone],
    clickable && "hover-lift press cursor-pointer",
    SPAN[span],
    className,
  );

  if (href) {
    const label = typeof title === "string" ? title : eyebrow;
    return (
      <div className={classes}>
        <Link
          href={href}
          aria-label={label}
          className="absolute inset-0 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        {inner}
      </div>
    );
  }
  return <div className={classes}>{inner}</div>;
}

/* ── Metric tile ────────────────────────────────────────────────────────── */

/**
 * A single number, given room to dominate its own label.
 *
 * The point of the type scale here is that the VALUE is the content and
 * everything else is annotation — the old stat cards set label, value and delta
 * at nearly the same weight, so nothing was actually emphasised.
 */
export function Metric({
  label,
  value,
  unit,
  delta,
  deltaLabel,
  invertDelta,
  hint,
  size = "lg",
  accent,
  spark,
  className,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  delta?: number | null;
  deltaLabel?: string;
  /** For metrics where down is good (time-to-hire, drop-off). */
  invertDelta?: boolean;
  hint?: string;
  size?: "md" | "lg" | "xl";
  accent?: "brand" | "success" | "warning" | "danger" | "info" | "ai";
  spark?: number[];
  className?: string;
}) {
  const good = delta == null ? null : invertDelta ? delta < 0 : delta > 0;

  return (
    <div className={cn("flex h-full flex-col justify-between gap-3", className)}>
      <div>
        <p className="label-eyebrow">{label}</p>
        <div className="mt-1.5 flex items-baseline gap-1.5">
          <span
            className={cn(
              size === "xl" && "metric-xl",
              size === "lg" && "metric-lg",
              size === "md" && "metric-md",
              accent === "brand" && "text-brand",
              accent === "success" && "text-success",
              accent === "warning" && "text-warning",
              accent === "danger" && "text-danger",
              accent === "info" && "text-info",
              accent === "ai" && "text-ai",
            )}
          >
            {value}
          </span>
          {unit && (
            <span className="text-sm font-medium text-muted-foreground">{unit}</span>
          )}
        </div>
        {(delta != null || hint) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            {delta != null && (
              <span
                className={cn(
                  "font-medium tabular",
                  good === null && "text-muted-foreground",
                  good === true && "text-success",
                  good === false && "text-danger",
                )}
              >
                {delta > 0 ? "+" : ""}
                {delta}
                {deltaLabel ? ` ${deltaLabel}` : "%"}
              </span>
            )}
            {hint && <span className="text-muted-foreground">{hint}</span>}
          </div>
        )}
      </div>
      {spark && spark.length > 1 && <Sparkline data={spark} accent={accent} />}
    </div>
  );
}

/* ── Sparkline ──────────────────────────────────────────────────────────── */

/**
 * Inline trend, drawn as raw SVG rather than through a chart library.
 *
 * A Recharts instance per tile is a lot of DOM and a lot of JS for ~40 points,
 * and its default chrome (axes, grid, tooltip) is exactly the generic look we
 * are trying to get away from. A path is cheaper and cleaner.
 */
export function Sparkline({
  data,
  accent,
  height = 32,
  className,
}: {
  data: number[];
  accent?: "brand" | "success" | "warning" | "danger" | "info" | "ai";
  height?: number;
  className?: string;
}) {
  const stroke =
    accent === "success" ? "var(--success)"
    : accent === "warning" ? "var(--warning)"
    : accent === "danger" ? "var(--danger)"
    : accent === "info" ? "var(--info)"
    : accent === "ai" ? "var(--ai)"
    : accent === "brand" ? "var(--brand)"
    : "var(--muted-foreground)";

  const { line, area } = React.useMemo(() => {
    const W = 100;
    const H = 30;
    const min = Math.min(...data);
    const max = Math.max(...data);
    const range = max - min || 1;
    const pts = data.map((v, i) => {
      const x = (i / Math.max(1, data.length - 1)) * W;
      const y = H - ((v - min) / range) * (H - 3) - 1.5;
      return [x, y] as const;
    });
    const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
    return { line: d, area: `${d} L${W},${H} L0,${H} Z` };
  }, [data]);

  const id = React.useId();

  return (
    <svg
      viewBox="0 0 100 30"
      preserveAspectRatio="none"
      style={{ height }}
      className={cn("w-full overflow-visible", className)}
      aria-hidden
    >
      <defs>
        <linearGradient id={`sp-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={`hsl(${stroke} / 0.22)`} />
          <stop offset="100%" stopColor={`hsl(${stroke} / 0)`} />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#sp-${id})`} />
      <path
        d={line}
        fill="none"
        stroke={`hsl(${stroke})`}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/* ── Progress bar ───────────────────────────────────────────────────────── */

export function Bar({
  value,
  max = 100,
  accent = "info",
  label,
  right,
  className,
}: {
  value: number;
  max?: number;
  accent?: "brand" | "success" | "warning" | "danger" | "info" | "ai";
  label?: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
}) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={className}>
      {(label || right) && (
        <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
          <span className="min-w-0 truncate text-muted-foreground">{label}</span>
          <span className="shrink-0 font-medium tabular">{right}</span>
        </div>
      )}
      <div className="microbar">
        <span
          style={{ width: `${pct}%` }}
          className={cn(
            accent === "brand" && "bg-brand",
            accent === "success" && "bg-success",
            accent === "warning" && "bg-warning",
            accent === "danger" && "bg-danger",
            accent === "info" && "bg-info",
            accent === "ai" && "bg-ai",
          )}
        />
      </div>
    </div>
  );
}
