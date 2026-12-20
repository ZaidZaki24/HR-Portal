import Link from "next/link";
import { ArrowUpRight, Activity, CheckCircle2, AlertTriangle, XCircle } from "lucide-react";
import { type AgentActivity, relativeTime, entityHref } from "@/lib/agents";
import { cn } from "@/lib/utils";

/* Per-level visual language for the timeline node. */
const LEVEL = {
  info: { icon: Activity, tile: "bg-sky-500/12 text-sky-600 dark:text-sky-400", ring: "ring-sky-500/25" },
  success: { icon: CheckCircle2, tile: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400", ring: "ring-emerald-500/25" },
  warning: { icon: AlertTriangle, tile: "bg-amber-500/12 text-amber-600 dark:text-amber-400", ring: "ring-amber-500/25" },
  error: { icon: XCircle, tile: "bg-rose-500/12 text-rose-600 dark:text-rose-400", ring: "ring-rose-500/25" },
} as const;

/**
 * Shared feed of agent actions (used by the list and detail pages).
 *
 * A compact, scroll-contained timeline: each action is a coloured node on a
 * connecting rail, so a long stream reads at a glance without stretching the
 * page. New rows float in; the newest node breathes with a soft brand glow.
 */
export function ActivityFeed({
  items,
  emptyHint,
}: {
  items: AgentActivity[];
  emptyHint: string;
}) {
  if (!items.length) {
    return <div className="px-5 py-10 text-center text-sm text-muted-foreground">{emptyHint}</div>;
  }
  return (
    <div className="no-scrollbar max-h-[420px] overflow-y-auto px-3 py-2">
      <ol className="relative">
        {items.map((e, i) => {
          const href = entityHref(e.entity);
          const cfg = LEVEL[(e.level as keyof typeof LEVEL)] ?? LEVEL.info;
          const Icon = cfg.icon;
          const last = i === items.length - 1;
          return (
            <li key={e.pk + e.ts} className="activity-row group relative flex gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-muted/50">
              {/* Timeline rail: coloured node + connector to the next item. */}
              <div className="relative flex flex-col items-center">
                <span
                  className={cn(
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-full ring-2",
                    cfg.tile,
                    cfg.ring,
                    i === 0 && "activity-pulse",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                </span>
                {!last && <span className="mt-0.5 w-px flex-1 bg-border" />}
              </div>

              <div className="min-w-0 flex-1 pb-2.5">
                <p className="text-[13px] leading-snug text-foreground">{e.message}</p>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                  <span className="rounded-full bg-muted px-1.5 py-0.5 font-medium uppercase tracking-wide">{e.action}</span>
                  <span className="tabular-nums">{relativeTime(e.at)}</span>
                  {href && (
                    <Link href={href} className="inline-flex items-center gap-0.5 font-medium text-primary hover:underline">
                      {e.entity?.label || "open"} <ArrowUpRight className="h-3 w-3" />
                    </Link>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
