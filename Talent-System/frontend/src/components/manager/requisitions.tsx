"use client";

/**
 * Requisitions, for line managers and HODs: every role they raised (an HOD:
 * their team's too), each with where it is on its way to a hire. Filter by
 * where it is, search by title, and — for an HOD — narrow to one manager.
 *
 * Laid out like HR's Talent Acquisition page: the action on the right, the
 * same branded KPI tiles, then tabs and filters over the list.
 */
import * as React from "react";
import Link from "next/link";
import { ClipboardList, Clock, Plus, Search, Send, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StatCard } from "@/components/kpi-card";
import { EmptyState } from "@/components/shared/empty-state";
import { SelectFilter, TablePager, usePagination } from "@/components/shared/table-pager";
import { RequisitionRow, useManagerSummary } from "./shared";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "PENDING_APPROVAL", label: "Waiting for approval" },
  { key: "APPROVED", label: "Approved" },
  { key: "POSTED", label: "Live" },
  { key: "REJECTED", label: "Not approved" },
];

export function ManagerRequisitions() {
  const q = useManagerSummary();
  const [status, setStatus] = React.useState("all");
  const [who, setWho] = React.useState("all");
  const [text, setText] = React.useState("");

  const d = q.data;
  const hod = d?.me?.role === "hod";
  const all: any[] = d?.requisitions || [];
  const byWho = who === "all" ? all : all.filter((r) => (r.owners || []).includes(who));
  const needle = text.trim().toLowerCase();
  const rows = byWho.filter((r) =>
    (status === "all" || r.status === status) &&
    (!needle || [r.job_title, r.location, r.department, r.hiring_manager].some((v) => (v || "").toLowerCase().includes(needle))));
  const pg = usePagination(rows, 10);

  const pending = byWho.filter((r) => r.status === "PENDING_APPROVAL").length;
  const live = byWho.filter((r) => r.status === "POSTED").length;
  const applicants = byWho.reduce((n, r) => n + Number(r.candidates || 0), 0);

  return (
    <div className="space-y-6">
      {/* ── Action bar ───────────────────────────────────────────────────── */}
      <div className="flex justify-end">
        <Button asChild size="lg">
          <Link href="/talent-acquisition/new"><Plus className="h-4 w-4" /> Raise a requisition</Link>
        </Button>
      </div>

      {/* ── KPIs ─────────────────────────────────────────────────────────── */}
      <div className="grid auto-rows-fr grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Requisitions" value={byWho.length} hint="all time" icon={ClipboardList} tone="#B5195A"
          explain={hod ? "Every requisition you and the managers in your department have raised." : "Every requisition you have raised."} />
        <StatCard label="Waiting for approval" value={pending} hint="with approvers" icon={Clock} tone="#C77D0E"
          explain="Requisitions still waiting on their approval chain before they can be posted." />
        <StatCard label="Live" value={live} hint="taking applicants" icon={Send} tone="#1E9E64"
          explain="Requisitions published and open — actively receiving applicants." />
        <StatCard label="Applicants" value={applicants} hint="across your roles" icon={Users} tone="#7E3C9E"
          explain="Total applicants received across your live roles." />
      </div>

      {/* ── Tabs + filters ───────────────────────────────────────────────── */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs value={status} onValueChange={setStatus}>
          <TabsList className="h-auto flex-wrap">
            {FILTERS.map((f) => {
              const n = f.key === "all" ? byWho.length : byWho.filter((r) => r.status === f.key).length;
              return <TabsTrigger key={f.key} value={f.key}>{f.label} ({n})</TabsTrigger>;
            })}
          </TabsList>
        </Tabs>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {hod && (
            <SelectFilter
              label="Show" allLabel="Everyone in your team"
              value={who === "all" ? "" : who}
              onChange={(v) => setWho(v || "all")}
              options={[
                ...(d?.me?.email ? [{ value: d.me.email, label: "Only you" }] : []),
                ...(d?.team || []).map((m: any) => ({ value: m.email, label: m.name })),
              ]}
            />
          )}
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search by title or place" className="pl-9" aria-label="Search requisitions" />
          </div>
        </div>
      </div>

      {q.isLoading ? (
        <div className="space-y-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-32 rounded-2xl" />)}</div>
      ) : q.isError ? (
        <div className="rounded-2xl border border-border bg-card shadow-sm">
          <EmptyState icon={ClipboardList} title="Your requisitions didn't load"
            description={`${String((q.error as any)?.message || "The server didn't answer")}. Refresh to try again.`} />
        </div>
      ) : rows.length ? (
        <div className="space-y-4">
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            {pg.pageItems.map((r) => <RequisitionRow key={r.requisition_id} r={r} showOwner={hod} />)}
          </ul>
          <TablePager page={pg.page} totalPages={pg.totalPages} total={pg.total} from={pg.from} to={pg.to}
            onPage={pg.setPage} unit="requisitions" />
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-card shadow-sm">
          {all.length ? (
            <EmptyState icon={Search} title="No requisitions match" description="Choose another filter or clear the search." />
          ) : (
            <EmptyState
              icon={ClipboardList}
              title="No requisitions yet"
              description="Raise one and it shows up here, with each step from approval to interviews."
              action={<Button asChild variant="outline"><Link href="/talent-acquisition/new">Raise a requisition</Link></Button>}
            />
          )}
        </div>
      )}
    </div>
  );
}
