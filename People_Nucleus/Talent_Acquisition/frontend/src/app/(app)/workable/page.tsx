"use client";
/**
 * Workable — overview.
 *
 * Entry point for 10 years of hiring history now living in AI_Hiring. Every
 * number is a SQL aggregate, not a client-side count: there are 1.58M
 * candidate rows and none of them belong in a browser.
 */
import * as React from "react";
import Link from "next/link";
import {
  Users, Briefcase, UserCheck, XCircle, Calendar, ArrowRight,
  BarChart3, Sparkles, Activity, Gem,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { workableApi } from "@/lib/api";
import { cn } from "@/lib/utils";

const fmt = (n: any) => (n == null ? "—" : Number(n).toLocaleString());
const day = (d: any) => (d ? String(d).slice(0, 10) : "—");

export default function WorkableOverviewPage() {
  const [o, setO] = React.useState<any>(null);
  const [err, setErr] = React.useState("");
  const [pipeline, setPipeline] = React.useState<any[]>([]);

  React.useEffect(() => {
    workableApi.overview().then(setO).catch((e) => setErr(String(e.message || e)));
    workableApi.pipeline().then((r: any) => setPipeline(r || [])).catch(() => {});
  }, []);

  if (err) {
    return (
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-6">
        <p className="font-medium">Workable data isn&apos;t available</p>
        <p className="mt-1 text-sm text-muted-foreground">
          The read model lives in AI_Hiring, reached over the corporate VPN. {err}
        </p>
      </div>
    );
  }

  const tiles = [
    { icon: Users, label: "Candidates", value: o?.candidates, href: "/workable/candidates",
      sub: o ? `${day(o.earliest)} → ${day(o.latest)}` : "" },
    { icon: Briefcase, label: "Jobs", value: o?.jobs, href: "/workable/jobs" },
    { icon: UserCheck, label: "Hired", value: o?.hired, href: "/workable/candidates?hired=1",
      tone: "text-emerald-500" },
    { icon: XCircle, label: "Disqualified", value: o?.disqualified, tone: "text-rose-500",
      href: "/workable/candidates?disqualified=1" },
    { icon: Calendar, label: "Events", value: o?.events, href: "/workable/events" },
    { icon: Users, label: "Recruiters", value: o?.members, href: "/workable/members" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Workable</h1>
        <p className="mt-1 text-muted-foreground">
          {o ? `${fmt(o.candidates)} candidates across ${fmt(o.jobs)} jobs` : "Loading…"}
          {o?.earliest && ` · ${day(o.earliest).slice(0, 4)} to ${day(o.latest).slice(0, 4)}`}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href}>
            <Card className="group h-full p-5 transition-colors hover:border-primary/40">
              <div className="flex items-start justify-between">
                <t.icon className={cn("h-5 w-5", t.tone ?? "text-muted-foreground")} />
                <ArrowRight className="h-4 w-4 -translate-x-1 text-muted-foreground opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" />
              </div>
              <p className="mt-3 text-3xl font-semibold tabular-nums">{fmt(t.value)}</p>
              <p className="text-sm text-muted-foreground">{t.label}</p>
              {t.sub && <p className="mt-1 text-xs text-muted-foreground/70">{t.sub}</p>}
            </Card>
          </Link>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="flex items-center gap-2 font-medium">
            <Activity className="h-4 w-4 text-primary" /> Pipeline
          </h2>
          <div className="mt-4 space-y-2">
            {pipeline.slice(0, 8).map((s: any) => {
              const max = Math.max(...pipeline.map((x: any) => x.n), 1);
              return (
                <div key={`${s.stage}-${s.stage_kind}`} className="flex items-center gap-3">
                  <span className="w-36 shrink-0 truncate text-sm">{s.stage}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary"
                         style={{ width: `${(s.n / max) * 100}%` }} />
                  </div>
                  <span className="w-20 text-right text-sm tabular-nums text-muted-foreground">
                    {fmt(s.n)}
                  </span>
                </div>
              );
            })}
            {!pipeline.length && <p className="text-sm text-muted-foreground">Loading…</p>}
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="font-medium">Go deeper</h2>
          <div className="mt-4 space-y-2">
            {[
              { href: "/workable/analytics", icon: BarChart3, t: "Analytics",
                d: "Funnel, source effectiveness, time-to-hire, rejections" },
              { href: "/workable/talent", icon: Gem, t: "Talent pool",
                d: "Silver medallists, repeat applicants, sourcing search" },
              { href: "/workable/insights", icon: Sparkles, t: "AI vs outcome",
                d: "Does the Moxiv score predict the real hiring decision?" },
              { href: "/workable/sync", icon: Activity, t: "Sync health",
                d: "Extraction status, watermarks, blocked endpoints" },
            ].map((l) => (
              <Link key={l.href} href={l.href}
                    className="flex items-start gap-3 rounded-xl border border-border/60 p-3 transition-colors hover:border-primary/40">
                <l.icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-medium">{l.t}</p>
                  <p className="text-xs text-muted-foreground">{l.d}</p>
                </div>
              </Link>
            ))}
          </div>
        </Card>
      </div>

      {o?.interviews_ai != null && (
        <Card className="p-5">
          <h2 className="font-medium">Moxiv AI interviews in the same database</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {fmt(o.interviews_ai)} interviews, {fmt(o.results_ai)} scored — joinable to the
            Workable history by candidate, which is what neither system can do alone.
          </p>
        </Card>
      )}
    </div>
  );
}
