"use client";
/**
 * Workable — analytics.
 *
 * The things Workable's own reporting doesn't make easy, computed over the
 * whole 10-year history. Every panel is a SQL aggregate returning tens of
 * rows, so this page is cheap despite sitting on 1.58M records.
 */
import * as React from "react";
import { TrendingUp, Target, Clock, XCircle, Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { workableApi } from "@/lib/api";
import { cn } from "@/lib/utils";

const fmt = (n: any) => (n == null ? "—" : Number(n).toLocaleString());

function Bars({ rows, label, value, tint = "bg-primary" }: any) {
  const max = Math.max(...rows.map((r: any) => Number(r[value]) || 0), 1);
  return (
    <div className="space-y-2">
      {rows.map((r: any, i: number) => (
        <div key={i} className="flex items-center gap-3">
          <span className="w-44 shrink-0 truncate text-sm" title={String(r[label])}>
            {r[label] ?? "—"}
          </span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
            <div className={cn("h-full rounded-full", tint)}
                 style={{ width: `${((Number(r[value]) || 0) / max) * 100}%` }} />
          </div>
          <span className="w-24 text-right text-sm tabular-nums text-muted-foreground">
            {fmt(r[value])}
          </span>
        </div>
      ))}
      {!rows.length && <p className="text-sm text-muted-foreground">No data.</p>}
    </div>
  );
}

export default function WorkableAnalyticsPage() {
  const [d, setD] = React.useState<any>(null);
  const [err, setErr] = React.useState("");

  React.useEffect(() => {
    workableApi.analytics().then(setD).catch((e) => setErr(String(e.message || e)));
  }, []);

  if (err) return <Card className="p-6 text-sm">{err}</Card>;
  if (!d) return <Card className="p-6 text-sm text-muted-foreground">Computing…</Card>;

  const f = d.funnel || {};
  const steps = [
    { k: "Applied", v: f.applied },
    { k: "Interviewed", v: f.interviewed },
    { k: "Offered", v: f.offered },
    { k: "Hired", v: f.hired },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Analytics</h1>
        <p className="mt-1 text-muted-foreground">Across the full hiring history</p>
      </div>

      <Card className="p-5">
        <h2 className="flex items-center gap-2 font-medium">
          <Target className="h-4 w-4 text-primary" /> Funnel
        </h2>
        <div className="mt-5 grid gap-4 sm:grid-cols-4">
          {steps.map((s, i) => {
            const prev = i > 0 ? Number(steps[i - 1].v) : null;
            const conv = prev ? ((Number(s.v) / prev) * 100).toFixed(1) : null;
            return (
              <div key={s.k} className="rounded-xl border border-border/60 p-4">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">{s.k}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{fmt(s.v)}</p>
                {conv && (
                  <p className="text-xs text-muted-foreground">{conv}% of previous</p>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="flex items-center gap-2 font-medium">
            <Users className="h-4 w-4 text-primary" /> Source effectiveness
          </h2>
          <p className="mb-4 mt-1 text-xs text-muted-foreground">
            Ranked by hires, not applicant volume — the channel that sends the most
            people is rarely the one that produces the most hires.
          </p>
          <div className="space-y-2">
            {(d.sources || []).map((s: any) => (
              <div key={s.source} className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
                <span className="truncate text-sm">{s.source}</span>
                <div className="flex items-center gap-4 text-sm tabular-nums">
                  <span className="text-muted-foreground">{fmt(s.applicants)} applied</span>
                  <span className="font-medium text-emerald-600">{fmt(s.hired)} hired</span>
                  <span className="w-16 text-right text-muted-foreground">{s.hire_rate_pct}%</span>
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 font-medium">
            <TrendingUp className="h-4 w-4 text-primary" /> Applications by year
          </h2>
          <div className="mt-4">
            <Bars rows={d.trend || []} label="yr" value="applicants" />
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 font-medium">
            <Clock className="h-4 w-4 text-primary" /> Time to hire
          </h2>
          <p className="mb-4 mt-1 text-xs text-muted-foreground">
            Average days from application to hire, roles with 3+ hires.
          </p>
          <div className="space-y-2">
            {(d.time_to_hire || []).slice(0, 12).map((t: any, i: number) => (
              <div key={i} className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
                <span className="truncate text-sm" title={t.job_title}>{t.job_title}</span>
                <div className="flex items-center gap-4 text-sm tabular-nums text-muted-foreground">
                  <span>{fmt(t.hires)} hires</span>
                  <span className="font-medium text-foreground">{t.avg_days}d avg</span>
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 font-medium">
            <XCircle className="h-4 w-4 text-rose-500" /> Why candidates are rejected
          </h2>
          <div className="mt-4">
            <Bars rows={d.rejections || []} label="reason" value="n" tint="bg-rose-500" />
          </div>
        </Card>
      </div>
    </div>
  );
}
