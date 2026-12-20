"use client";

/**
 * Dashboard for line managers and HODs — the first page they land on.
 *
 * One page, one picture, each visual answering a question a hiring manager asks:
 *   Summary strip        how much am I hiring, what is stuck, how fast do approvals come?
 *   Pipeline             how are candidates moving, stage to stage, and per role?
 *   Applications/week    are candidates still coming in? (area trend)
 *   Role timeline        how long has each open role taken, and where did the time go?
 *   Role mix             what kind of hiring is this? (four 100% bars, not four donuts)
 *   Managers (HOD)       who in my team is hiring what? (stacked bars, click to focus)
 *   Needs you · Lately   what should I do, and what just happened?
 * Data: /ta/manager/summary, already scoped to the viewer by the API.
 */
import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Briefcase, Clock, Timer, UserCheck, Users } from "lucide-react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { Skeleton } from "@/components/ui/skeleton";
import { SelectFilter } from "@/components/shared/table-pager";
import { C, Card, Kpi, LiveDot } from "@/components/dashboard/overview-kit";
import { useManagerSummary, relTime } from "@/components/manager/shared";
import { useNeedsYou, NeedsYouList } from "@/components/manager/needs-you";
import { taApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { vacancy } from "@/lib/vacancy";

const OPEN = new Set(["PENDING_APPROVAL", "APPROVED", "POSTED"]);
const INTERVIEW = ["INTERVIEW_1", "CULTURE_QUOTIENT", "INTERVIEW_2"];
const STATUS = [
  { key: "PENDING_APPROVAL", label: "Waiting for approval", color: C.amber },
  { key: "APPROVED", label: "Approved", color: C.indigo },
  { key: "POSTED", label: "Live", color: C.emerald },
  { key: "REJECTED", label: "Not approved", color: C.rose },
];
const MIX_COLORS = [C.indigo, C.sky, C.violet, C.teal, C.amber, C.slate];
const DAY = 86_400_000;
const days = (from?: string | null, to?: string | null) =>
  from ? Math.max(0, Math.round(((to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime()) / DAY)) : 0;
const stageN = (counts: Record<string, number>, keys: string[]) => keys.reduce((n, k) => n + Number(counts[k] || 0), 0);
const axis = {
  stroke: "hsl(var(--muted-foreground))", fontSize: 11, tickLine: false, axisLine: false,
  style: { fontVariantNumeric: "tabular-nums" as const },
};

export function ManagerDashboard() {
  const q = useManagerSummary();
  const resQ = useQuery({
    queryKey: ["ta-resignations"],
    queryFn: async () => (await taApi.listResignations()).resignations as any[],
  });
  const [who, setWho] = React.useState("all");
  const d = q.data;
  const all: any[] = d?.requisitions || [];
  const reqs = who === "all" ? all : all.filter((r) => (r.owners || []).includes(who));
  const needs = useNeedsYou(reqs, resQ.data || [], d?.me);

  if (q.isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-12 w-72" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}
        </div>
        <div className="grid gap-4 lg:grid-cols-[1.5fr,1fr]">
          <Skeleton className="h-72 rounded-2xl" /><Skeleton className="h-72 rounded-2xl" />
        </div>
      </div>
    );
  }
  if (q.isError || !d) {
    return (
      <p className="rounded-2xl border border-border p-6 text-sm text-muted-foreground">
        Your dashboard didn&apos;t load: {String((q.error as any)?.message || "the server didn't answer")}. Refresh to try again.
      </p>
    );
  }

  const hod = d.me?.role === "hod";
  const team: any[] = d.team || [];
  const stages: { key: string; label: string }[] = d.stages || [];
  const open = reqs.filter((r) => OPEN.has(r.status));
  const pending = reqs.filter((r) => r.status === "PENDING_APPROVAL");
  const totals: Record<string, number> = {};
  for (const r of reqs) for (const [k, v] of Object.entries(r.stage_counts || {})) totals[k] = (totals[k] || 0) + (v as number);
  const active = stages.filter((s) => s.key !== "REJECTED");
  const inPipeline = active.reduce((n, s) => n + (totals[s.key] || 0), 0);
  const approved = reqs.filter((r) => r.approved_at);
  const avgToApproval = approved.length
    ? Math.round(approved.reduce((n, r) => n + days(r.created_at, r.approved_at), 0) / approved.length) : null;
  const whoName = who === "all" ? null : who === d.me?.email ? "you" : team.find((m) => m.email === who)?.name;

  return (
    <div className="space-y-5">
      {/* Header + filters, laid out like the HR dashboard's filter bar */}
      <div data-tour="dash-filters" className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-3 text-xl font-semibold tracking-tight text-foreground">
            {hod ? "Team hiring" : "My hiring"} <LiveDot />
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {whoName ? `Showing ${whoName}. ` : ""}
            {d.me?.name}{d.me?.job_title ? `, ${d.me.job_title}` : ""}.{" "}
            {hod
              ? `Head of department, ${team.length} manager${team.length === 1 ? "" : "s"} in your department.`
              : `Line manager${d.me?.hod ? `. Your HOD is ${d.me.hod.name}, ${d.me.hod.job_title}.` : "."}`}
          </p>
        </div>
        {hod && (
          <SelectFilter
            label="Show" allLabel="Whole team"
            value={who === "all" ? "" : who}
            onChange={(v) => setWho(v || "all")}
            options={[
              ...(d.me?.email ? [{ value: d.me.email, label: "Only me" }] : []),
              ...team.map((m) => ({ value: m.email, label: m.name })),
            ]}
          />
        )}
      </div>

      {/* KPI summary — the same branded, flippable tiles as the HR dashboard */}
      <section data-tour="dashboard-kpis" aria-label="Summary" className="grid auto-rows-fr grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <Kpi label="Open roles" value={open.length} sub={`${reqs.length} raised in total`} icon={Briefcase} tone={C.indigo}
          explain="Roles waiting for approval, approved or live right now." />
        <Kpi label="People to hire" value={open.reduce((n, r) => n + Number(r.headcount || 1), 0)} sub="across open roles" icon={Users} tone={C.violet}
          explain="Every seat to fill across your open roles. One role can carry several headcount, so this can run above open roles." />
        <Kpi
          label="Waiting for approval" value={pending.length} icon={Clock} tone={C.amber}
          sub={pending.length ? `oldest waiting ${Math.max(...pending.map((r) => days(r.created_at)))} days` : "nothing stuck"}
          explain="Roles still with their approvers. The oldest one tells you whether to chase a sign-off."
        />
        <Kpi label="Candidates" value={inPipeline} sub={`${stageN(totals, INTERVIEW)} in interviews`} icon={UserCheck} tone={C.sky}
          explain="Candidates in your pipeline at any active stage, and how many of them are interviewing." />
        <Kpi label="Days to approval" value={avgToApproval == null ? "–" : avgToApproval} sub="average, raised to signed off" icon={Timer} tone={C.rose}
          explain="Average days from raising a requisition to its last approver signing off." />
      </section>

      {/* Pipeline · mix */}
      <section className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-[1.5fr,1fr]">
        <Card title="Pipeline" subtitle="Candidates who reached each stage, and the share who moved on from the stage before"
          explain="Your candidates by stage — how many reached each step, and the share who moved on from the stage before. A short bar mid-funnel shows where people are dropping off.">
          {inPipeline ? <PipelineView totals={totals} stages={active} reqs={reqs} /> : <Empty>No candidates yet. They appear once a role is live.</Empty>}
        </Card>
        <Card title="Role mix" subtitle="What kind of hiring this is"
          explain="The split of your open hiring: new positions, replacements, and intern or contractual roles, and why replacements are needed.">
          {reqs.length ? <RoleMix reqs={reqs} /> : <Empty>No requisitions yet.</Empty>}
        </Card>
      </section>

      {/* Timeline · applications */}
      <section className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-[1.5fr,1fr]">
        <Card title="How long each open role has taken" subtitle="From raised to today, split into waiting for approval, approved and live"
          explain="Each open role's age, from the day it was raised to today, split into time spent waiting for approval, time approved, and time live.">
          {open.length ? <RoleTimeline rows={open} /> : <Empty>No open roles.</Empty>}
        </Card>
        <Card title="Applications per week" subtitle="Last 12 weeks, across your live roles"
          explain="Applicants received each week over the last 12 weeks across your live roles — a read on how much interest your postings are drawing.">
          <ApplicationsTrend reqs={reqs} />
        </Card>
      </section>

      {/* HOD: managers · needs  /  LM: needs · lately */}
      <section className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-[1.5fr,1fr]">
        {hod ? (
          <Card title="Managers in your department" subtitle="Open roles each manager is hiring for. Click a bar to focus on them."
            explain="Open roles each of your managers is currently hiring for. Click a bar to focus the whole dashboard on that one manager.">
            <ManagersChart team={team} all={all} who={who} onPick={(e) => setWho(who === e ? "all" : e)} />
          </Card>
        ) : (
          <Lately recent={d.recent} />
        )}
        <Card title="Needs your attention" subtitle={needs.length ? `${needs.length} thing${needs.length === 1 ? "" : "s"} to do` : "You're up to date"}>
          <NeedsYouList items={needs} />
        </Card>
      </section>
      {hod && <Lately recent={d.recent} />}
    </div>
  );
}


/* ── Pipeline: tapering funnel + split by role ───────────────────────────── */
function PipelineView({ totals, stages, reqs }: { totals: Record<string, number>; stages: { key: string; label: string }[]; reqs: any[] }) {
  // Reached = in this stage or any later one.
  const reached = stages.map((s, i) => stages.slice(i).reduce((n, x) => n + (totals[x.key] || 0), 0));
  const top = Math.max(reached[0] || 0, 1);
  const shade = (i: number) => 1 - (i * 0.6) / Math.max(1, stages.length - 1);
  const roles = reqs.filter((r) => r.candidates > 0).sort((a, b) => b.candidates - a.candidates).slice(0, 4);

  return (
    <div className="grid gap-6 xl:grid-cols-[1.25fr,1fr]">
      <ol className="space-y-1.5">
        {stages.map((s, i) => {
          const v = reached[i];
          const conv = i === 0 ? null : reached[i - 1] ? Math.round((v / reached[i - 1]) * 100) : 0;
          return (
            <li key={s.key} className="grid grid-cols-[9.5rem,1fr,4.5rem] items-center gap-3" title={`${s.label}: ${v}`}>
              <span className="truncate text-xs text-muted-foreground">{s.label}</span>
              <span className="flex h-6 items-center justify-center">
                <span
                  className="h-full rounded-md"
                  style={{ width: `${v ? Math.max(4, (v / top) * 100) : 0}%`, background: C.indigo, opacity: shade(i) }}
                />
              </span>
              <span className="text-right text-xs tabular-nums">
                <b className="text-sm font-semibold text-foreground">{v}</b>
                {conv != null && <span className="ml-1.5 text-muted-foreground">{conv}%</span>}
              </span>
            </li>
          );
        })}
      </ol>
      {roles.length > 0 && (
        <div className="space-y-3 xl:border-l xl:border-border xl:pl-6">
          <p className="text-xs font-medium text-muted-foreground">By role</p>
          {roles.map((r) => (
            <div key={r.requisition_id}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
                <Link href={`/pipeline?job=${r.job_id}`} className="truncate text-foreground hover:underline">{r.job_title}</Link>
                <span className="shrink-0 font-semibold tabular-nums">{r.candidates}</span>
              </div>
              <div className="flex h-2 gap-[2px] overflow-hidden rounded-full bg-muted">
                {stages.map((s, i) => {
                  const n = Number((r.stage_counts || {})[s.key] || 0);
                  return n ? <span key={s.key} title={`${s.label}: ${n}`} style={{ flexGrow: n, background: C.indigo, opacity: shade(i) }} /> : null;
                })}
                {Number((r.stage_counts || {}).REJECTED || 0) > 0 && (
                  <span title={`Not selected: ${r.stage_counts.REJECTED}`} style={{ flexGrow: r.stage_counts.REJECTED, background: C.slate }} />
                )}
              </div>
            </div>
          ))}
          <p className="text-[11px] text-muted-foreground">Darker is further along. Grey is not selected.</p>
        </div>
      )}
    </div>
  );
}

/* ── Applications per week (area) ─────────────────────────────────────────── */
function ApplicationsTrend({ reqs }: { reqs: any[] }) {
  const data = React.useMemo(() => {
    const now = new Date();
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
    return Array.from({ length: 12 }, (_, i) => {
      const d = new Date(monday); d.setDate(monday.getDate() - (11 - i) * 7);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const n = reqs.reduce((s, r) => s + Number((r.applied_weeks || {})[key] || 0), 0);
      return { week: d.toLocaleDateString(undefined, { day: "numeric", month: "short" }), Applications: n };
    });
  }, [reqs]);
  const total = data.reduce((s, x) => s + x.Applications, 0);
  if (!total) return <Empty>No applications in the last 12 weeks.</Empty>;
  return (
    <div>
      <p className="mb-2 text-sm text-muted-foreground">
        <b className="text-2xl font-semibold tabular-nums text-foreground">{total}</b> in 12 weeks,{" "}
        <b className="font-semibold text-foreground">{data[11].Applications}</b> this week
      </p>
      <ResponsiveContainer width="100%" height={190}>
        <AreaChart data={data} margin={{ left: -24, right: 8, top: 6, bottom: 0 }}>
          <defs>
            <linearGradient id="mgr-apps" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={C.sky} stopOpacity={0.3} />
              <stop offset="100%" stopColor={C.sky} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="hsl(var(--border))" strokeOpacity={0.6} vertical={false} />
          <XAxis dataKey="week" {...axis} interval={2} dy={6} />
          <YAxis {...axis} allowDecimals={false} width={40} />
          <Tooltip content={<Tip />} cursor={{ stroke: "hsl(var(--border))" }} />
          <Area type="monotone" dataKey="Applications" stroke={C.sky} strokeWidth={2} fill="url(#mgr-apps)" activeDot={{ r: 4 }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ── How long each open role has taken (timeline) ─────────────────────────── */
function RoleTimeline({ rows }: { rows: any[] }) {
  const items = rows
    .map((r) => {
      const age = days(r.created_at);
      const waiting = days(r.created_at, r.approved_at || null);
      const approvedFor = r.approved_at ? days(r.approved_at, r.posted_at || null) : 0;
      const liveFor = r.posted_at ? days(r.posted_at) : 0;
      return { r, age, waiting, approvedFor, liveFor };
    })
    .sort((a, b) => b.age - a.age)
    .slice(0, 7);
  const span = Math.max(14, ...items.map((i) => i.age));
  const seg = (n: number) => `${(n / span) * 100}%`;

  return (
    <div>
      <ul className="space-y-2.5">
        {items.map(({ r, age, waiting, approvedFor, liveFor }) => (
          <li key={r.requisition_id} className="grid grid-cols-[8.5rem,1fr,3rem] items-center gap-3">
            <Link href={`/talent-acquisition/${r.requisition_id}`} className="truncate text-xs text-foreground hover:underline" title={r.job_title}>
              {r.job_title}
            </Link>
            <span className="relative flex h-3.5 justify-end rounded-full bg-muted" title={`Raised ${age} days ago`}>
              {/* Anchored to today on the right, so every bar ends at "now". */}
              <span className="flex h-full gap-[2px]" style={{ width: seg(Math.max(age, 0.6)) }}>
                {waiting > 0 || !r.approved_at ? (
                  <span className="h-full rounded-l-full" style={{ flexGrow: Math.max(waiting, 0.6), background: C.amber }} title={`Waiting for approval: ${waiting} days`} />
                ) : null}
                {r.approved_at && (approvedFor > 0 || !r.posted_at) ? (
                  <span className="h-full" style={{ flexGrow: Math.max(approvedFor, 0.6), background: C.indigo }} title={`Approved, not yet live: ${approvedFor} days`} />
                ) : null}
                {r.posted_at ? (
                  <span className="h-full rounded-r-full" style={{ flexGrow: Math.max(liveFor, 0.6), background: C.emerald }} title={`Live: ${liveFor} days`} />
                ) : null}
              </span>
            </span>
            <span className="text-right text-xs tabular-nums text-muted-foreground"><b className="text-sm font-semibold text-foreground">{age}</b>d</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pl-[9.25rem] text-[11px] text-muted-foreground">
        <span>{span} days ago</span>
        <span className="flex flex-wrap gap-3">
          <Key color={C.amber}>Waiting for approval</Key>
          <Key color={C.indigo}>Approved</Key>
          <Key color={C.emerald}>Live</Key>
        </span>
        <span>today</span>
      </div>
    </div>
  );
}

/* ── Role mix: four 100% bars instead of four donuts ──────────────────────── */
function RoleMix({ reqs }: { reqs: any[] }) {
  const group = (get: (r: any) => string | undefined) => {
    const m = new Map<string, number>();
    for (const r of reqs) { const k = (get(r) || "").trim() || "Not set"; m.set(k, (m.get(k) || 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([label, value], i) => ({ label, value, color: MIX_COLORS[i % MIX_COLORS.length] }));
  };
  const rows = [
    { title: "Status", parts: STATUS.map((s) => ({ label: s.label, color: s.color, value: reqs.filter((r) => r.status === s.key).length })).filter((p) => p.value) },
    { title: "Type of vacancy", parts: group((r) => vacancy(r).typeLabel) },
    // Only replacements have a reason; new positions aren't counted here.
    { title: "Reason for replacement", parts: group((r) => vacancy(r).reasonLabel || undefined)
        .filter((p) => p.label !== "Not set") },
    { title: "Work type", parts: group((r) => r.worktype) },
  ];
  return (
    <div className="space-y-4">
      {rows.filter((row) => row.parts.length > 0).map((row) => {
        const total = row.parts.reduce((s, p) => s + p.value, 0) || 1;
        return (
          <div key={row.title}>
            <p className="mb-1.5 text-xs font-medium text-foreground">{row.title}</p>
            <div className="flex h-3 gap-[2px] overflow-hidden rounded-full">
              {row.parts.map((p) => (
                <span key={p.label} style={{ flexGrow: p.value, background: p.color }} title={`${p.label}: ${p.value} (${Math.round((p.value / total) * 100)}%)`} />
              ))}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              {row.parts.map((p) => (
                <Key key={p.label} color={p.color}>{p.label} <b className="font-semibold text-foreground">{p.value}</b></Key>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ── HOD: managers, stacked by status ─────────────────────────────────────── */
function ManagersChart({ team, all, who, onPick }: { team: any[]; all: any[]; who: string; onPick: (email: string) => void }) {
  const rows = team.map((m) => {
    const mine = all.filter((r) => (r.owners || []).includes(m.email));
    const by = (k: string) => mine.filter((r) => r.status === k).length;
    return {
      name: m.name, email: m.email,
      "Waiting for approval": by("PENDING_APPROVAL"), Approved: by("APPROVED"), Live: by("POSTED"),
      candidates: mine.reduce((n, r) => n + Number(r.candidates || 0), 0),
    };
  });
  const busy = rows.filter((r) => r["Waiting for approval"] + r.Approved + r.Live > 0);
  const idle = rows.length - busy.length;
  if (!busy.length) {
    return <Empty>None of the {rows.length} managers in your department has an open role.</Empty>;
  }
  return (
    <div>
      <ResponsiveContainer width="100%" height={Math.max(120, busy.length * 38 + 48)}>
        <BarChart data={busy} layout="vertical" margin={{ left: 0, right: 16, top: 4, bottom: 0 }} barCategoryGap={8}>
          <CartesianGrid stroke="hsl(var(--border))" strokeOpacity={0.6} horizontal={false} />
          <XAxis type="number" {...axis} allowDecimals={false} />
          <YAxis type="category" dataKey="name" {...axis} width={130} />
          <Tooltip content={<Tip />} cursor={{ fill: "hsl(var(--muted))", opacity: 0.5 }} />
          <Legend
            iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11, paddingTop: 4 }}
            formatter={(v: string) => <span style={{ color: "hsl(var(--muted-foreground))" }}>{v}</span>}
          />
          {[["Waiting for approval", C.amber], ["Approved", C.indigo], ["Live", C.emerald]].map(([k, color], i, arr) => (
            <Bar
              key={k} dataKey={k} stackId="s" fill={color} maxBarSize={18}
              radius={i === arr.length - 1 ? [0, 4, 4, 0] : 0}
              cursor="pointer"
              onClick={(row: any) => onPick(row.email)}
              fillOpacity={who === "all" ? 1 : undefined}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
      {idle > 0 && <p className="mt-2 text-xs text-muted-foreground">{idle} other manager{idle === 1 ? "" : "s"} in your department ha{idle === 1 ? "s" : "ve"} no open role.</p>}
    </div>
  );
}

/* ── Recent activity ──────────────────────────────────────────────────────── */
function Lately({ recent }: { recent: any[] }) {
  return (
    <Card
      title="Lately"
      subtitle="Who did what on these roles"
      action={<Link href="/logs" className="text-xs font-medium text-primary hover:underline">All logs</Link>}
    >
      {recent.length ? (
        <ul className="-mx-5 -mb-5 divide-y divide-border border-t border-border">
          {recent.slice(0, 5).map((l: any) => (
            <li key={l.sk} className="grid grid-cols-[6rem,1fr] gap-3 px-5 py-2.5 text-sm">
              <time className="pt-px text-xs text-muted-foreground" dateTime={l.at}>{relTime(l.at)}</time>
              <p className="min-w-0 text-foreground">
                <span className="font-medium">{l.actor_name}</span>{" "}
                <span className="text-muted-foreground">({l.actor_role_label})</span>{" "}
                {l.message.charAt(0).toLowerCase() + l.message.slice(1)}
                {l.job_title && <span className="text-muted-foreground">, {l.job_title}</span>}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>Nothing has happened on these roles yet.</Empty>
      )}
    </Card>
  );
}

/* ── small bits ───────────────────────────────────────────────────────────── */
function Tip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-md">
      {label && <p className="mb-1 font-medium text-foreground">{label}</p>}
      {payload.map((p: any) => (
        <p key={p.dataKey} className="flex items-center gap-2 text-muted-foreground">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color || p.fill }} />
          {p.name}<b className="ml-auto pl-3 font-semibold tabular-nums text-foreground">{p.value}</b>
        </p>
      ))}
    </div>
  );
}

function Key({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden />{children}
    </span>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className={cn("py-8 text-center text-sm text-muted-foreground")}>{children}</p>;
}
