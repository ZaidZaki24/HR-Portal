"use client";

/**
 * Pipeline overview for line managers and HODs: every role being hired for in
 * their scope, with where it is, how long it has been open, how many applied,
 * where those candidates are, and what happened last. An HOD sees it team by
 * team — one section per manager in their department. Opening a live role goes
 * to its candidate board (/pipeline?job=…).
 */
import * as React from "react";
import Link from "next/link";
import { Briefcase, ClipboardCheck, KanbanSquare, Search, Send, UserCheck, Users, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { C } from "@/components/dashboard/overview-kit";
import { StatCard } from "@/components/kpi-card";
import { EmptyState } from "@/components/shared/empty-state";
import { SelectFilter } from "@/components/shared/table-pager";
import { cn } from "@/lib/utils";
import { relTime, stageCount, toReview, useManagerSummary } from "./shared";

const INTERVIEW = ["INTERVIEW_1", "CULTURE_QUOTIENT", "INTERVIEW_2"];
const STATUS: Record<string, { label: string; color: string; open: boolean }> = {
  POSTED: { label: "Live, taking applicants", color: C.emerald, open: true },
  APPROVED: { label: "Approved, not live yet", color: C.indigo, open: true },
  PENDING_APPROVAL: { label: "Waiting for approval", color: C.amber, open: true },
  REJECTED: { label: "Not approved", color: C.rose, open: false },
};
const FILTERS = [
  { key: "open", label: "Open" },
  { key: "POSTED", label: "Live" },
  { key: "PENDING_APPROVAL", label: "Waiting for approval" },
  { key: "APPROVED", label: "Approved" },
  { key: "REJECTED", label: "Not approved" },
  { key: "all", label: "All" },
];
const DAY = 86_400_000;
const daysSince = (iso?: string | null) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / DAY)) : 0);

type Team = { key: string; name: string; title?: string; reportsTo?: string | null; roles: any[] };

export function PipelineRoles() {
  const q = useManagerSummary();
  const [status, setStatus] = React.useState("open");
  const [text, setText] = React.useState("");
  const [team, setTeam] = React.useState("all");

  if (q.isLoading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-36 rounded-2xl" />)}
        </div>
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    );
  }
  if (q.isError || !q.data) {
    return (
      <div className="rounded-2xl border border-border bg-card shadow-sm">
        <EmptyState icon={KanbanSquare} title="The pipeline didn't load"
          description={`${String((q.error as any)?.message || "The server didn't answer")}. Refresh to try again.`} />
      </div>
    );
  }

  const d = q.data;
  const hod = d.me?.role === "hod";
  const all: any[] = d.requisitions || [];
  const needle = text.trim().toLowerCase();
  const visible = all.filter((r) =>
    (status === "all" || (status === "open" ? STATUS[r.status]?.open : r.status === status)) &&
    (!needle || [r.job_title, r.location, r.department, r.hiring_manager].some((v) => (v || "").toLowerCase().includes(needle))));

  // HOD: one group per manager in the department (their own roles first).
  let teams: Team[] = [];
  let quiet: any[] = [];
  if (hod) {
    const members: any[] = d.team || [];
    const byEmail = new Map<string, Team>();
    const mine: Team = { key: d.me.email, name: "Your own roles", title: d.me.job_title, roles: [] };
    byEmail.set(d.me.email, mine);
    for (const m of members) byEmail.set(m.email, { key: m.email, name: m.name, title: m.job_title, reportsTo: m.reports_to, roles: [] });
    const other: Team = { key: "_other", name: "Others in your department", roles: [] };
    for (const r of visible) {
      const owner = (r.owners || []).find((e: string) => byEmail.has(e) && e !== d.me.email) || ((r.owners || []).includes(d.me.email) ? d.me.email : null);
      (owner ? byEmail.get(owner)! : other).roles.push(r);
    }
    teams = [mine, ...members.map((m) => byEmail.get(m.email)!), other];
    if (team !== "all") teams = teams.filter((t) => t.key === team);
    quiet = teams.filter((t) => !t.roles.length && t.key !== "_other" && t.key !== d.me.email);
    teams = teams.filter((t) => t.roles.length).sort((a, b) => openCount(b.roles) - openCount(a.roles));
  }

  const totals = summarise(visible);

  return (
    <div className="space-y-6">
      {/* Totals for what's shown — the same branded tiles as HR's pages */}
      <div className="grid auto-rows-fr grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Roles" value={totals.roles} hint="in this view" icon={Briefcase} tone="#B5195A"
          explain={hod ? "Roles being hired for across your department, for the filters chosen." : "Roles you're hiring for, for the filters chosen."} />
        <StatCard label="Live" value={totals.live} hint="taking applicants" icon={Send} tone="#1E9E64"
          explain="Roles published and open to applicants right now." />
        <StatCard label="People to hire" value={totals.positions} hint="across open roles" icon={Users} tone="#7E3C9E"
          explain="Every seat to fill across the open roles shown. One role can carry several headcount." />
        <StatCard label="Applicants" value={totals.applicants} hint="all stages" icon={UserCheck} tone="#2F78C4"
          explain="Everyone who has applied to the roles shown." />
        <StatCard label="Waiting for review" value={totals.review} hint="applied or longlisted" icon={ClipboardCheck} tone="#C77D0E"
          explain="Applicants who have not been shortlisted or turned down yet. Open a role's board to review them." />
        <StatCard label="In interviews" value={totals.interviews} hint="any interview round" icon={Video} tone="#009A84"
          explain="Candidates in a first interview, the Culture Quotient or a second interview." />
      </div>

      {/* Tabs + filters */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs value={status} onValueChange={setStatus}>
          <TabsList className="h-auto flex-wrap">
            {FILTERS.map((f) => {
              const n = f.key === "all" ? all.length : f.key === "open" ? all.filter((r) => STATUS[r.status]?.open).length : all.filter((r) => r.status === f.key).length;
              return <TabsTrigger key={f.key} value={f.key}>{f.label} ({n})</TabsTrigger>;
            })}
          </TabsList>
        </Tabs>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {hod && (
            <SelectFilter
              label="Team" allLabel="All teams"
              value={team === "all" ? "" : team}
              onChange={(v) => setTeam(v || "all")}
              options={[
                { value: d.me.email, label: "Your own roles" },
                ...(d.team || []).map((m: any) => ({ value: m.email, label: `${m.name}'s team` })),
              ]}
            />
          )}
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search by role or place" className="pl-9" aria-label="Search roles" />
          </div>
        </div>
      </div>

      {!visible.length ? (
        <div className="rounded-2xl border border-border bg-card shadow-sm">
          {all.length ? (
            <EmptyState icon={Search} title="No roles match" description="Choose another filter or clear the search." />
          ) : (
            <EmptyState
              icon={KanbanSquare}
              title="No live roles yet"
              description="Raise a requisition; once it is approved and live, its applicants flow into the pipeline."
              action={<Button asChild variant="outline"><Link href="/talent-acquisition">Go to Requisitions</Link></Button>}
            />
          )}
        </div>
      ) : hod ? (
        <div className="space-y-6">
          {teams.map((t) => <TeamSection key={t.key} team={t} />)}
          {quiet.length > 0 && (
            <p className="text-sm text-muted-foreground">
              No open hiring in {quiet.length === 1 ? "this team" : `${quiet.length} teams`}:{" "}
              {quiet.map((t) => t.name).join(", ")}.
            </p>
          )}
        </div>
      ) : (
        <RolesTable rows={visible} />
      )}
    </div>
  );
}

function TeamSection({ team }: { team: Team }) {
  const s = summarise(team.roles);
  return (
    <section aria-label={team.name} className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">
            {team.key.startsWith("_") || team.name === "Your own roles" ? team.name : `${team.name}'s team`}
          </h2>
          {(team.title || team.reportsTo) && (
            <p className="text-xs text-muted-foreground">
              {team.title}{team.reportsTo ? `, reports to ${team.reportsTo}` : ""}
            </p>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          <b className="font-semibold text-foreground">{s.open}</b> open, <b className="font-semibold text-foreground">{s.applicants}</b> applicants,{" "}
          <b className="font-semibold text-foreground">{s.interviews}</b> in interviews
        </p>
      </div>
      <RolesTable rows={team.roles} />
    </section>
  );
}

function RolesTable({ rows }: { rows: any[] }) {
  const sorted = [...rows].sort((a, b) =>
    Number(!!STATUS[b.status]?.open) - Number(!!STATUS[a.status]?.open) || b.candidates - a.candidates);
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-sm">
      <table className="w-full min-w-[920px] text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted-foreground">
            <th className="px-5 py-3 font-medium">Role</th>
            <th className="px-3 py-3 font-medium">Status</th>
            <th className="px-3 py-3 text-right font-medium">Open for</th>
            <th className="px-3 py-3 text-right font-medium">To hire</th>
            <th className="px-3 py-3 text-right font-medium">Applicants</th>
            <th className="w-40 px-3 py-3 font-medium">Where they are</th>
            <th className="px-3 py-3 text-right font-medium">To review</th>
            <th className="px-3 py-3 text-right font-medium">Interviews</th>
            <th className="px-3 py-3 font-medium">Last update</th>
            <th className="px-5 py-3"><span className="sr-only">Open</span></th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const st = STATUS[r.status] || { label: r.status, color: C.slate, open: false };
            const review = toReview(r);
            const href = r.job_id ? `/pipeline?job=${r.job_id}` : `/talent-acquisition/${r.requisition_id}`;
            return (
              <tr key={r.requisition_id} className="border-b border-border align-top last:border-b-0 hover:bg-muted/40">
                <td className="max-w-[16rem] px-5 py-3">
                  <Link href={href} className="font-medium text-foreground hover:text-primary hover:underline">{r.job_title}</Link>
                  <p className="truncate text-xs text-muted-foreground">
                    {[r.location, r.grade, r.department].filter(Boolean).join(", ") || "Details not set"}
                  </p>
                </td>
                <td className="px-3 py-3">
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-foreground">
                    <span className="h-2 w-2 rounded-full" style={{ background: st.color }} aria-hidden />{st.label}
                  </span>
                  {r.status === "PENDING_APPROVAL" && r.approvals_total > 0 && (
                    <p className="text-xs text-muted-foreground">{r.approvals_done} of {r.approvals_total} signed off</p>
                  )}
                </td>
                <td className="px-3 py-3 text-right tabular-nums">{st.open ? `${daysSince(r.created_at)}d` : "–"}</td>
                <td className="px-3 py-3 text-right tabular-nums">{r.headcount || 1}</td>
                <td className="px-3 py-3 text-right font-semibold tabular-nums">{r.job_id ? r.candidates : "–"}</td>
                <td className="px-3 py-3"><StageBar r={r} /></td>
                <td className={cn("px-3 py-3 text-right tabular-nums", review ? "font-semibold text-[hsl(var(--warning))]" : "text-muted-foreground")}>{r.job_id ? review : "–"}</td>
                <td className="px-3 py-3 text-right tabular-nums">{r.job_id ? stageCount(r, INTERVIEW) : "–"}</td>
                <td className="max-w-[14rem] px-3 py-3 text-xs">
                  {r.last_activity ? (
                    <>
                      <p className="truncate text-foreground" title={r.last_activity.message}>{r.last_activity.message}</p>
                      <p className="text-muted-foreground">{r.last_activity.actor_name}, {relTime(r.last_activity.at)}</p>
                    </>
                  ) : <span className="text-muted-foreground">Raised {relTime(r.created_at)}</span>}
                </td>
                <td className="whitespace-nowrap px-5 py-3 text-right">
                  <Link href={href} className="text-xs font-semibold text-primary hover:underline">
                    {r.job_id ? "Open board" : "View requisition"}
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Candidates for one role by stage: one hue, darker further along; grey not selected. */
function StageBar({ r }: { r: any }) {
  if (!r.job_id || !r.candidates) return <span className="text-xs text-muted-foreground">{r.job_id ? "No applicants yet" : "Not live yet"}</span>;
  const order = ["APPLIED", "LONGLIST", "SHORTLIST", "INTERVIEW_1", "CULTURE_QUOTIENT", "INTERVIEW_2"];
  const counts = r.stage_counts || {};
  return (
    <div className="flex h-2.5 w-36 gap-[2px] overflow-hidden rounded-full bg-muted" role="img"
      aria-label={order.map((k) => `${k.toLowerCase().replace("_", " ")} ${counts[k] || 0}`).join(", ")}>
      {order.map((k, i) => counts[k] ? (
        <span key={k} title={`${k.replace("_", " ").toLowerCase()}: ${counts[k]}`}
          style={{ flexGrow: counts[k], background: C.indigo, opacity: 0.3 + (0.7 * i) / (order.length - 1) }} />
      ) : null)}
      {counts.REJECTED ? <span title={`not selected: ${counts.REJECTED}`} style={{ flexGrow: counts.REJECTED, background: C.slate }} /> : null}
    </div>
  );
}

function openCount(rows: any[]) {
  return rows.filter((r) => STATUS[r.status]?.open).length;
}

function summarise(rows: any[]) {
  const open = rows.filter((r) => STATUS[r.status]?.open);
  return {
    roles: rows.length,
    open: open.length,
    live: rows.filter((r) => r.status === "POSTED").length,
    positions: open.reduce((n, r) => n + Number(r.headcount || 1), 0),
    applicants: rows.reduce((n, r) => n + Number(r.candidates || 0), 0),
    review: rows.reduce((n, r) => n + (r.job_id ? toReview(r) : 0), 0),
    interviews: rows.reduce((n, r) => n + stageCount(r, INTERVIEW), 0),
  };
}
