"use client";
/**
 * Data-state primitives: counting numbers, skeletons, empty and error states.
 *
 * Every panel in this product is fed by a live API over a VPN, so "no data yet"
 * and "that failed" are normal states, not edge cases. They used to render as
 * bare text (or nothing at all), which made a slow query look like a broken
 * page. Each state here is designed, and each one keeps the tile's shape so the
 * layout does not jump when data lands.
 */
import * as React from "react";
import { AlertTriangle, RefreshCw, Inbox } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/* ── Reduced motion ─────────────────────────────────────────────────────── */

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = React.useState(false);
  React.useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const on = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/* ── Counting number ────────────────────────────────────────────────────── */

/**
 * Counts up to `value` on mount and on change.
 *
 * Driven by requestAnimationFrame rather than a CSS transition because the
 * digits themselves have to change, not just a width. Respects
 * prefers-reduced-motion by snapping straight to the final value — the number
 * is the information, the animation is only emphasis.
 */
export function CountUp({
  value,
  decimals = 0,
  duration = 900,
  format = true,
  className,
}: {
  value: number | null | undefined;
  decimals?: number;
  duration?: number;
  format?: boolean;
  className?: string;
}) {
  const target = Number.isFinite(Number(value)) ? Number(value) : 0;
  const reduced = usePrefersReducedMotion();
  const [shown, setShown] = React.useState(reduced ? target : 0);
  const fromRef = React.useRef(0);

  React.useEffect(() => {
    if (reduced) {
      setShown(target);
      return;
    }
    const from = fromRef.current;
    const delta = target - from;
    if (delta === 0) return;

    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      // easeOutExpo — fast then settling, matching --ease-out-expo elsewhere.
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      setShown(from + delta * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
      else fromRef.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration, reduced]);

  React.useEffect(() => {
    if (reduced) fromRef.current = target;
  }, [reduced, target]);

  if (value == null) return <span className={className}>—</span>;

  const n = decimals > 0 ? shown.toFixed(decimals) : Math.round(shown).toString();
  const out = format ? Number(n).toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }) : n;

  return (
    <span className={cn("tabular", className)} suppressHydrationWarning>
      {out}
    </span>
  );
}

/* ── Skeletons ──────────────────────────────────────────────────────────── */

export function SkeletonLine({ className }: { className?: string }) {
  return <div className={cn("shimmer h-3 rounded", className)} />;
}

/** Placeholder shaped like a metric tile, so nothing shifts when data lands. */
export function MetricSkeleton() {
  return (
    <div className="flex h-full flex-col justify-between gap-3">
      <div className="space-y-2.5">
        <SkeletonLine className="w-16" />
        <SkeletonLine className="h-8 w-24" />
        <SkeletonLine className="w-20" />
      </div>
      <SkeletonLine className="h-8 w-full opacity-60" />
    </div>
  );
}

export function ChartSkeleton({ height = 200 }: { height?: number }) {
  return (
    <div className="flex items-end gap-1.5" style={{ height }}>
      {/* Varied heights so a loading chart reads as a chart, not a grey block. */}
      {[38, 62, 45, 78, 55, 88, 66, 72, 50, 82, 60, 70].map((h, i) => (
        <div key={i} className="shimmer flex-1 rounded-t" style={{ height: `${h}%` }} />
      ))}
    </div>
  );
}

export function RowsSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2.5">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="shimmer h-7 w-7 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <SkeletonLine className="w-1/3" />
            <SkeletonLine className="h-2 w-1/4 opacity-70" />
          </div>
          <SkeletonLine className="h-3 w-10 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/* ── Empty ──────────────────────────────────────────────────────────────── */

export function Empty({
  title,
  hint,
  icon: Icon = Inbox,
  action,
  compact,
}: {
  title: string;
  hint?: string;
  icon?: React.ElementType;
  action?: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-lg border border-dashed border-hairline text-center",
        compact ? "gap-1.5 px-4 py-6" : "gap-2 px-6 py-10",
      )}
    >
      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon className="h-4 w-4" />
      </span>
      <p className="text-sm font-medium">{title}</p>
      {hint && <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">{hint}</p>}
      {action && <div className="mt-1.5">{action}</div>}
    </div>
  );
}

/* ── Error ──────────────────────────────────────────────────────────────── */

/**
 * A failed panel says what failed and offers a retry — it never silently shows
 * zeros, because a zero that is actually an error is worse than no number.
 */
export function ErrorState({
  message,
  onRetry,
  compact,
}: {
  message?: string;
  onRetry?: () => void;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-lg border border-danger/25 bg-danger/[0.04] text-center",
        compact ? "px-4 py-5" : "px-6 py-8",
      )}
    >
      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-danger/10 text-danger">
        <AlertTriangle className="h-4 w-4" />
      </span>
      <p className="text-sm font-medium">Couldn&apos;t load this</p>
      {message && (
        <p className="max-w-sm break-words text-xs leading-relaxed text-muted-foreground">
          {String(message).slice(0, 180)}
        </p>
      )}
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-1 h-7" onClick={onRetry}>
          <RefreshCw className="h-3 w-3" /> Retry
        </Button>
      )}
    </div>
  );
}

/* ── Live badge ─────────────────────────────────────────────────────────── */

/** The one looping animation in the product — reserved for genuinely live state. */
export function LiveDot({ className }: { className?: string }) {
  return (
    <span className={cn("relative flex h-1.5 w-1.5", className)}>
      <span className="pulse-live absolute inset-0 rounded-full text-danger" />
      <span className="relative h-1.5 w-1.5 rounded-full bg-danger" />
    </span>
  );
}

/** Subtle "data is refreshing" cue that doesn't blank the panel. */
export function UpdatingDot({ active }: { active?: boolean }) {
  if (!active) return null;
  return (
    <span className="flex items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
      <RefreshCw className="h-2.5 w-2.5 animate-spin" />
      Updating
    </span>
  );
}

/**
 * One wrapper that resolves the whole state machine for a panel.
 *
 * Keeps the ordering consistent everywhere: a hard error wins, then first load,
 * then empty, then data. Panels that hand-rolled this got the order wrong and
 * flashed "no data" during every refetch.
 */
export function Panel<T>({
  query,
  skeleton,
  empty,
  isEmpty,
  children,
}: {
  query: { data?: T; isLoading: boolean; isError: boolean; error?: unknown; refetch?: () => void };
  skeleton: React.ReactNode;
  empty?: React.ReactNode;
  isEmpty?: (d: T) => boolean;
  children: (d: T) => React.ReactNode;
}) {
  if (query.isError && query.data === undefined) {
    const msg =
      query.error instanceof Error ? query.error.message : String(query.error ?? "");
    return <ErrorState message={msg} onRetry={query.refetch} compact />;
  }
  if (query.isLoading || query.data === undefined) return <>{skeleton}</>;
  if (isEmpty?.(query.data) && empty) return <>{empty}</>;
  return <>{children(query.data)}</>;
}
