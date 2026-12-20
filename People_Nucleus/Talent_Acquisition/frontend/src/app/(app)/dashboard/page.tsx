"use client";

/**
 * HR dashboard — "Overview", from live data only (GET /ta/dashboard).
 *
 * Every number is counted from real requisitions, candidates and resignations;
 * with no data yet everything reads zero and the page says so. (It used to show
 * invented figures.) Filters: year and division. Line managers and HODs get
 * their own dashboard.
 */
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  Briefcase, ClipboardList, Clock, Hourglass, Megaphone, UserMinus, UserPlus, Users, Workflow,
} from "lucide-react";
import { getRole, taApi } from "@/lib/api";
import { isLineManager } from "@/config/nav";
import { ManagerDashboard } from "@/components/dashboard/manager-dashboard";
import { StatCard } from "@/components/shared/stat-card";
import { LoadProblem } from "@/components/shared/load-problem";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SelectFilter } from "@/components/shared/table-pager";
import { cn } from "@/lib/utils";

type Part = { label: string; value: number; hired?: number };
type Dash = {
  filters: { year: number | null; division: string; years: number[]; divisions: string[] };
  has_data: boolean;
  kpis: {
    open_requisitions: number; open_positions: number; live_jobs: number; awaiting_approval: number;
    applicants: number; in_process: number; hired: number; avg_days_to_hire: number | null; resignations: number;
  };
  stages: { key: string; label: string; value: number }[];
  open_by_division: Part[]; open_by_grade: Part[]; vacancy_types: Part[]; replacement_reasons: Part[];
  sources: Part[]; internal_external: Part[]; gender: Part[]; decisions: Part[];
  trend: { month: string; applied: number; hired: number; days_to_hire: number | null }[];
};

const C = { crimson: "#B5195A", plum: "#7E3C9E", teal: "#009A84", amber: "#C77D0E", blue: "#2F78C4", green: "#1E9E64" };
const PALETTE = [C.crimson, C.amber, C.teal, C.plum, C.blue, C.green, "#DD5A3C", "#D0589C"];

export default function DashboardPage() {
  // Line managers and HODs get their own dashboard; HR keeps the overview.
  const [role, setRole] = React.useState<string | null | undefined>(undefined);
  React.useEffect(() => { setRole(getRole()); }, []);
  if (role === undefined) return null;
  if (isLineManager(role)) return <ManagerDashboard />;
  return <HrOverview />;
}

function HrOverview() {
  const [year, setYear] = React.useState("");
  const [division, setDivision] = React.useState("");
  const q = useQuery({
    queryKey: ["hr-dashboard", year, division],
    queryFn: () => taApi.hrDashboard({ year, division }) as Promise<Dash>,
    refetchInterval: 60_000,
  });
  const d = q.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Overview</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">Live hiring figures, counted from real requisitions and candidates.</p>
        </div>
        <div data-tour="dash-filters" className="flex flex-wrap items-center gap-2">
          <SelectFilter label="Year" value={year} onChange={setYear} allLabel="All years"
            options={(d?.filters.years || []).map((y) => ({ value: String(y), label: String(y) }))} />
          <SelectFilter label="Division" value={division} onChange={setDivision} allLabel="All divisions"
            options={d?.filters.divisions || []} />
        </div>
      </div>

      {q.isLoading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-28" />)}</div>
          <Skeleton className="h-64 w-full" />
        </div>
      ) : q.error || !d ? (
        <LoadProblem error={q.error || new Error("500: empty")} what="dashboard" onRetry={() => q.refetch()} back={{ href: "/talent-acquisition", label: "Open requisitions" }} />
      ) : (
        <>
          {!d.has_data && (
            <Card className="flex flex-col items-start gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-semibold">No hiring data yet</p>
                <p className="text-sm text-muted-foreground">These figures fill in as requisitions are raised and people apply. Nothing here is made up.</p>
              </div>
              <Button asChild><Link href="/talent-acquisition/new">Raise a requisition</Link></Button>
            </Card>
          )}

          <section data-tour="dashboard-kpis" className="grid auto-rows-fr grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <StatCard label="Open requisitions" value={d.kpis.open_requisitions} icon={ClipboardList} tone={C.crimson}
              explain="Requisitions raised and not yet filled or closed: waiting for approval, approved, or live." />
            <StatCard label="Open positions" value={d.kpis.open_positions} icon={Users} tone={C.plum}
              explain="People to hire across the open requisitions. One requisition can be for several people." />
            <StatCard label="Live jobs" value={d.kpis.live_jobs} icon={Megaphone} tone={C.teal}
              explain="Jobs published on the careers page and LinkedIn." />
            <StatCard label="Applicants" value={d.kpis.applicants} icon={Briefcase} tone={C.blue}
              explain={`Everyone who applied${year ? ` in ${year}` : ""}${division ? ` to ${division} roles` : ""}. ${d.kpis.in_process} are moving through the stages.`} />
            <StatCard label="Hired" value={d.kpis.hired} icon={UserPlus} tone={C.green}
              explain="Candidates with a Hired decision." />
            <StatCard label="Avg. days to hire" value={d.kpis.avg_days_to_hire ?? "—"} icon={Clock} tone={C.amber}
              explain="From the day a hired person applied to the Hired decision. Shows a dash until the first hire." />
          </section>

          <div className="grid gap-3 sm:grid-cols-2">
            <MiniFact icon={Hourglass} label="Waiting for approval" value={d.kpis.awaiting_approval} href="/talent-acquisition?tab=approvals" />
            <MiniFact icon={UserMinus} label={`Resignations${year ? ` in ${year}` : ""}`} value={d.kpis.resignations} href="/talent-acquisition?tab=resignations" />
          </div>

          <section data-tour="dash-breakdown" className="grid gap-4 lg:grid-cols-3">
            <Panel title="Where applicants are" sub="Current stage of every applicant" className="lg:col-span-2">
              <Funnel stages={d.stages} />
            </Panel>
            <Panel title="Hiring decisions" sub="Recorded on candidates">
              <Bars parts={d.decisions} empty="No decisions recorded yet." />
            </Panel>
          </section>

          <section data-tour="dash-composition" className="grid gap-4 lg:grid-cols-3">
            <Panel title="Open roles by division"><Bars parts={d.open_by_division} empty="No open roles." /></Panel>
            <Panel title="Open roles by grade"><Bars parts={d.open_by_grade} empty="No open roles." /></Panel>
            <Panel title="Type of vacancy" sub="Open roles">
              <Bars parts={d.vacancy_types} empty="No open roles." />
              {d.replacement_reasons.length > 0 && (
                <div className="mt-4 border-t border-border pt-3">
                  <p className="mb-2 text-xs font-medium text-muted-foreground">Reason for replacement</p>
                  <Bars parts={d.replacement_reasons} />
                </div>
              )}
            </Panel>
          </section>

          <section data-tour="dash-source" className="grid gap-4 lg:grid-cols-3">
            <Panel title="Where applicants come from" sub="And how many of them were hired" className="lg:col-span-2">
              <Bars parts={d.sources} showHired empty="No applicants yet." />
            </Panel>
            <Panel title="Applicants">
              <p className="mb-2 text-xs font-medium text-muted-foreground">Internal or external</p>
              <Bars parts={d.internal_external} empty="No applicants yet." />
              {d.gender.length > 0 && (
                <div className="mt-4 border-t border-border pt-3">
                  <p className="mb-2 text-xs font-medium text-muted-foreground">Gender (self-declared, never used in scoring)</p>
                  <Bars parts={d.gender} />
                </div>
              )}
            </Panel>
          </section>

          <Panel title="Month by month" sub="Applications, hires and average days to hire">
            <Trend rows={d.trend} />
          </Panel>
        </>
      )}
    </div>
  );
}

function MiniFact({ icon: Icon, label, value, href }: { icon: any; label: string; value: number; href: string }) {
  return (
    <Link href={href} className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3 transition-colors hover:border-primary/40">
      <span className="flex items-center gap-2 text-sm text-muted-foreground"><Icon className="h-4 w-4" aria-hidden /> {label}</span>
      <span className="font-heading text-xl font-bold tabular-nums">{value}</span>
    </Link>
  );
}

function Panel({ title, sub, className, children }: { title: string; sub?: string; className?: string; children: React.ReactNode }) {
  return (
    <Card className={cn("p-4 sm:p-5", className)}>
      <h2 className="font-heading text-base font-bold">{title}</h2>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
      <div className="mt-4">{children}</div>
    </Card>
  );
}

function Bars({ parts, showHired, empty }: { parts: Part[]; showHired?: boolean; empty?: string }) {
  if (!parts.length) return <p className="py-4 text-center text-sm text-muted-foreground">{empty || "Nothing yet."}</p>;
  const max = Math.max(...parts.map((p) => p.value), 1);
  return (
    <ul className="space-y-2.5">
      {parts.map((p, i) => (
        <li key={p.label}>
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="truncate">{p.label}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              <b className="text-foreground">{p.value}</b>{showHired ? ` · ${p.hired || 0} hired` : ""}
            </span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full rounded-full" style={{ width: `${(p.value / max) * 100}%`, background: PALETTE[i % PALETTE.length] }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Funnel({ stages }: { stages: Dash["stages"] }) {
  const total = stages.reduce((n, s) => n + s.value, 0);
  if (!total) return <p className="py-6 text-center text-sm text-muted-foreground">No applicants yet.</p>;
  const max = Math.max(...stages.map((s) => s.value), 1);
  return (
    <ul className="space-y-2">
      {stages.map((s) => (
        <li key={s.key} className="grid grid-cols-[9rem,1fr,3rem] items-center gap-3 text-sm sm:grid-cols-[12rem,1fr,3rem]">
          <span className="truncate text-muted-foreground">{s.label}</span>
          <div className="h-5 overflow-hidden rounded-md bg-muted" aria-hidden>
            <div className={cn("h-full rounded-md", s.key === "REJECTED" ? "bg-muted-foreground/40" : s.key === "HIRED" ? "bg-success" : "bg-primary")}
              style={{ width: `${(s.value / max) * 100}%` }} />
          </div>
          <span className="text-right font-semibold tabular-nums">{s.value}</span>
        </li>
      ))}
    </ul>
  );
}

function Trend({ rows }: { rows: Dash["trend"] }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">No applications yet.</p>;
  const max = Math.max(...rows.map((r) => Math.max(r.applied, r.hired)), 1);
  const label = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString(undefined, { month: "short", year: "2-digit" });
  return (
    <div className="overflow-x-auto">
      <div className="flex min-w-max items-end gap-3" style={{ height: 180 }}>
        {rows.map((r) => (
          <div key={r.month} className="flex w-14 flex-col items-center gap-1">
            <div className="flex h-36 items-end gap-1" title={`${label(r.month)}: ${r.applied} applied, ${r.hired} hired${r.days_to_hire != null ? `, ${r.days_to_hire} days to hire` : ""}`}>
              <div className="w-4 rounded-t bg-primary" style={{ height: `${(r.applied / max) * 100}%` }} />
              <div className="w-4 rounded-t bg-success" style={{ height: `${(r.hired / max) * 100}%` }} />
            </div>
            <span className="text-[11px] text-muted-foreground">{label(r.month)}</span>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-primary" /> Applied</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-success" /> Hired</span>
        <span className="flex items-center gap-1.5"><Workflow className="h-3 w-3" aria-hidden /> Hover a month for days to hire</span>
      </div>
    </div>
  );
}
