import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { ViewTransition } from "react";

import { ProgressRing } from "@/components/visuals/progress-ring";
import { formatPercent } from "@/lib/format";
import { measureText, monthText, stateText, type Kpi } from "@/lib/kpis";
import { cn } from "@/lib/utils";

// Active first, then those waiting, then drafts; the list below has the rest.
const ORDER: Record<string, number> = {
  active: 0,
  agreed: 0,
  submitted: 1,
  drafted: 2,
};
const SHOWN = 6;

const STATE_TONE: Record<string, string> = {
  active: "text-success bg-success-tint",
  agreed: "text-success bg-success-tint",
  submitted: "text-warning bg-warning-tint",
  drafted: "text-ink-2 bg-muted",
};

/**
 * Progress at a glance (A-82, A-83): the person's open KPIs as glass cards,
 * each with its progress ring (A-84), state in words, weight and the latest
 * month against the target. Everything is the API's, shown as sent. The full
 * list (UX-01) stays below; this is its summary, not a replacement.
 */
export function KpiCards({ kpis }: { kpis: Kpi[] }) {
  const open = kpis
    .filter((kpi) => kpi.status !== "closed")
    .sort((a, b) => (ORDER[a.status] ?? 3) - (ORDER[b.status] ?? 3));
  if (open.length === 0) return null;
  const shown = open.slice(0, SHOWN);

  return (
    <section
      aria-labelledby="glance-heading"
      data-tour="home-kpis"
      className="mb-10"
    >
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 id="glance-heading" className="title-section">
          Progress at a glance
        </h2>
        {open.length > SHOWN ? (
          <a
            href="#kpis"
            className="text-ink-2 hover:text-foreground focus-visible:ring-ring/50 rounded-sm text-sm font-semibold underline-offset-4 outline-none hover:underline focus-visible:ring-3"
          >
            All {open.length} in the list below
          </a>
        ) : null}
      </div>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((kpi, index) => {
          const version = kpi.current;
          const latest = kpi.latest_progress;
          const target = measureText(
            version.content.target,
            version.content.unit,
          );
          return (
            <li
              key={kpi.id}
              className="glass lift stagger-in group relative flex flex-col gap-4 rounded-2xl border p-4"
              style={{ "--i": index } as React.CSSProperties}
            >
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-xs font-bold",
                    STATE_TONE[kpi.status] ?? "text-ink-2 bg-muted",
                  )}
                >
                  {stateText(kpi)}
                </span>
                {version.weight_percent ? (
                  <span className="text-ink-2 bg-muted rounded-full px-2 py-0.5 text-xs font-bold tabular-nums">
                    {formatPercent(version.weight_percent)}
                  </span>
                ) : null}
                <ArrowUpRight
                  aria-hidden
                  className="text-ink-3 group-hover:text-brand-strong ml-auto size-4 transition-transform duration-200 ease-out group-hover:translate-x-0.5 group-hover:-translate-y-0.5 motion-reduce:transition-none"
                />
              </div>
              <div className="flex items-center gap-4">
                {/* Flies into the ring on the KPI's page (A-102). */}
                <ViewTransition
                  name={`kpi-ring-${kpi.id}`}
                  share="morph"
                  default="none"
                >
                  <span className="inline-flex shrink-0">
                    <ProgressRing
                      value={kpi.progress_percent}
                      size={68}
                      thickness={4.5}
                      label="Progress"
                    />
                  </span>
                </ViewTransition>
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/kpis/${kpi.id}`}
                    transitionTypes={["nav-forward"]}
                    className="focus-visible:ring-ring/50 line-clamp-2 rounded-sm leading-snug font-bold tracking-[-0.01em] outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:ring-3"
                    dir="auto"
                  >
                    {version.content.name}
                  </Link>
                  <p className="text-ink-3 mt-1 truncate text-xs" dir="auto">
                    {version.parent
                      ? version.parent.path.join(" › ")
                      : "No parent yet"}
                  </p>
                </div>
              </div>
              <p className="text-ink-2 border-border mt-auto border-t pt-3 text-xs tabular-nums">
                {latest?.actual ? (
                  <>
                    <span className="text-foreground font-bold" dir="auto">
                      {measureText(latest.actual, version.content.unit)}
                    </span>
                    {target ? <> of {target}</> : null}
                    {" · "}
                    {monthText(latest.period)}
                  </>
                ) : target ? (
                  <>Target {target} · no month recorded yet</>
                ) : (
                  "No month recorded yet"
                )}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
