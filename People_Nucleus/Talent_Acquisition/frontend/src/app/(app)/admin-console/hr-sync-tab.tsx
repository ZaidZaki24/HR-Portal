"use client";

/**
 * Admin Console → HR data sync: the daily copy of Jazz HR data (iHRMS, opd-claim, onboarding,
 * Enable/PMS) into Nucleus.
 *
 * Shows whether the HR server is connected, the live progress of a run, every
 * copied table with its counts, the employee-directory mapping and recent runs.
 * "Check connection" lists what would be copied without copying; "Sync now"
 * runs it immediately (it also runs on its own every day).
 * Data: GET /admin/hr-sync, POST /admin/hr-sync/check, POST /admin/hr-sync/run
 * (admin only; backend app/modules/hr_sync).
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, DatabaseZap, Loader2, PlugZap, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { hrSyncApi } from "@/lib/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Skipped = { column: string; why: string };
type TableResult = {
  source: string; nucleus_table: string; kind?: string; rows?: number; added?: number; changed?: number;
  removed?: number; truncated?: boolean; error?: string | null; synced_at?: string | null;
  skipped_columns?: Skipped[]; row_key?: string[] | string;
};
type People = { mapping?: Record<string, string>; added?: number; updated?: number; marked_left?: number;
                unchanged?: number; error?: string };
type Summary = { tables?: number; failed_tables?: number; rows?: number; added?: number; changed?: number;
                 removed?: number; employees?: People | null; problems?: string[] };
type RunState = {
  state?: "running" | "finished" | "finished_with_problems" | "failed" | "stalled";
  started_at?: string; finished_at?: string | null; trigger?: string; by?: string; current?: string | null;
  tables_done?: number; tables_total?: number; rows_read?: number; error?: string | null; summary?: Summary | null;
};
type CheckDb = { database: string; ok: boolean; error?: string | null; missing?: string[];
                 tables: { source: string; rows_estimate?: number | null; columns: number; skipped_columns: Skipped[] }[] };
type Status = {
  configured: boolean; host: string | null; daily: boolean; hour_pkt: number; employee_source: string;
  sources: { database: string; tables: string[] | string }[];
  state: RunState; tables: TableResult[];
  check: { state?: "running" | "finished" | "failed"; checked_at?: string; error?: string;
           databases?: CheckDb[]; employee_mapping?: Record<string, string> | null };
  runs: (RunState & { run_id: string })[];
};

const FIELD_LABEL: Record<string, string> = {
  employee_code: "Employee number", name: "Name", first_name: "First name", last_name: "Last name",
  email: "Email", department: "Department", division: "Division", current_title: "Designation",
  level: "Grade", location: "Location", manager_code: "Line manager number", manager: "Line manager",
  manager_email: "Line manager email", joined_on: "Joining date", left_on: "Leaving date", status: "Status",
};

const n = (v?: number | null) => (v == null ? "–" : Number(v).toLocaleString());
const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : "–");

export function HrSyncTab() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["hr-sync"],
    queryFn: () => hrSyncApi.status() as Promise<Status>,
    refetchInterval: (query) => {
      const d = query.state.data as Status | undefined;
      return d?.state?.state === "running" || d?.check?.state === "running" ? 3000 : false;
    },
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["hr-sync"] });
  const errorText = (e: any) => String(e?.message || e).replace(/^\d+:\s*/, "").replace(/^\{"detail":"|"\}$/g, "");
  const check = useMutation({ mutationFn: () => hrSyncApi.check(), onSuccess: () => { toast.success("Checking the connection"); refresh(); }, onError: (e) => toast.error(errorText(e)) });
  const run = useMutation({ mutationFn: () => hrSyncApi.run(), onSuccess: () => { toast.success("Sync started"); refresh(); }, onError: (e) => toast.error(errorText(e)) });
  const [filter, setFilter] = React.useState("");

  const d = q.data;
  const running = d?.state?.state === "running";
  const checking = d?.check?.state === "running";
  const tables = (d?.tables || []).filter((t) => !filter || `${t.source} ${t.nucleus_table}`.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <h2 className="font-heading text-lg font-bold">HR data sync</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Copies Jazz HR data (iHRMS employees, opd-claim dependents, onboarding academic and employment history, Enable performance data) into Nucleus every day
            {d ? ` after ${d.hour_pkt}:00 Pakistan time` : ""}. It only reads from the HR databases and never changes them.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => check.mutate()} loading={check.isPending} disabled={!d?.configured || checking || running}>
            <PlugZap className="h-4 w-4" /> Check connection
          </Button>
          <Button onClick={() => run.mutate()} loading={run.isPending} disabled={!d?.configured || running}>
            <RefreshCw className="h-4 w-4" /> Sync now
          </Button>
        </div>
      </div>

      {q.isLoading ? <Skeleton className="h-64 w-full" /> : !d ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          The sync status couldn&apos;t be loaded. <button className="font-medium text-primary hover:underline" onClick={() => q.refetch()}>Try again</button>
        </Card>
      ) : (
        <>
          {!d.configured && <NotConnected />}
          {d.configured && <RunCard s={d.state} host={d.host} daily={d.daily} />}
          {d.check?.state && <CheckCard c={d.check} />}

          <Card className="p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-heading text-base font-bold">Copied tables</h3>
                <p className="text-xs text-muted-foreground">
                  Each HR table has its own table in Nucleus. Rows gone from HR are marked removed, never deleted.
                </p>
              </div>
              {(d.tables || []).length > 8 && (
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
                  <Input className="pl-8" placeholder="Find a table" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find a table" />
                </div>
              )}
            </div>
            {(d.tables || []).length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">Nothing copied yet. The first sync fills this list.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>HR table</TableHead>
                      <TableHead>Nucleus table</TableHead>
                      <TableHead className="text-right">Rows</TableHead>
                      <TableHead className="text-right">New</TableHead>
                      <TableHead className="text-right">Changed</TableHead>
                      <TableHead className="text-right">Removed</TableHead>
                      <TableHead>Last synced</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {tables.map((t) => (
                      <TableRow key={t.source}>
                        <TableCell className="font-medium">
                          {t.source}
                          {t.error && <p className="mt-0.5 text-xs font-normal text-danger">{t.error}</p>}
                          {t.truncated && <p className="mt-0.5 text-xs font-normal text-warning">Bigger than the row limit: only part copied</p>}
                          {!!t.skipped_columns?.length && (
                            <p className="mt-0.5 text-xs font-normal text-muted-foreground">
                              Not copied: {t.skipped_columns.map((s) => `${s.column} (${s.why})`).join(", ")}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">{t.nucleus_table}</TableCell>
                        <TableCell className="text-right tabular-nums">{n(t.rows)}</TableCell>
                        <TableCell className="text-right tabular-nums">{n(t.added)}</TableCell>
                        <TableCell className="text-right tabular-nums">{n(t.changed)}</TableCell>
                        <TableCell className="text-right tabular-nums">{n(t.removed)}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{when(t.synced_at)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Card>

          {d.runs.length > 0 && (
            <Card className="p-4 sm:p-5">
              <h3 className="font-heading text-base font-bold">Recent runs</h3>
              <ul className="mt-3 divide-y divide-border text-sm">
                {d.runs.map((r) => (
                  <li key={r.run_id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="flex items-center gap-2">
                      <StateBadge state={r.state} />
                      {when(r.started_at)} · {r.trigger === "daily" ? "daily" : `started by ${r.by}`}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {n(r.summary?.tables)} tables · {n(r.summary?.rows)} rows · {n(r.summary?.added)} new · {n(r.summary?.changed)} changed · {n(r.summary?.removed)} removed
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function StateBadge({ state }: { state?: RunState["state"] }) {
  if (state === "finished") return <Badge variant="success">Done</Badge>;
  if (state === "finished_with_problems") return <Badge variant="warning">Done, with problems</Badge>;
  if (state === "running") return <Badge>Running</Badge>;
  if (state === "stalled") return <Badge variant="warning">Stopped</Badge>;
  return <Badge variant="danger">Failed</Badge>;
}

function NotConnected() {
  return (
    <Card className="border-warning/40 p-4 sm:p-5">
      <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 text-warning" /> Not connected to the HR database yet</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>In the OpenShift console, open project <b>people-org</b> → Workloads → Secrets → <b>nucleus-secret</b> → Edit.</li>
        <li>Add <span className="font-mono">HR_SRC_HOST</span>, <span className="font-mono">HR_SRC_USER</span> and <span className="font-mono">HR_SRC_PASSWORD</span>, then save.</li>
        <li>Restart <b>nucleus-api</b> and <b>nucleus-worker</b> (Deployments → Restart rollout) so they read it.</li>
      </ol>
    </Card>
  );
}

function RunCard({ s, host, daily }: { s: RunState; host: string | null; daily: boolean }) {
  const running = s.state === "running";
  const pct = s.tables_total ? Math.round((100 * (s.tables_done || 0)) / s.tables_total) : 0;
  const people = s.summary?.employees;
  return (
    <Card className={s.state === "failed" ? "border-danger/40 p-4 sm:p-5" : "p-4 sm:p-5"} role="status" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-semibold">
          {running ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" /> : s.state === "finished"
            ? <CheckCircle2 className="h-4 w-4 text-success" /> : s.state ? <AlertTriangle className="h-4 w-4 text-warning" /> : <DatabaseZap className="h-4 w-4 text-primary" />}
          {running ? "Syncing…" : s.state === "finished" ? "Last sync finished"
            : s.state === "finished_with_problems" ? "Last sync finished, with problems"
            : s.state === "stalled" ? "The last sync stopped part-way (the server restarted). Press Sync now."
            : s.state === "failed" ? "The last sync failed" : "Connected. No sync has run yet."}
        </p>
        <span className="text-xs text-muted-foreground">HR server {host}{daily ? " · runs daily" : " · daily run switched off"}</span>
      </div>
      {s.started_at && (
        <p className="mt-0.5 text-xs text-muted-foreground">
          Started {when(s.started_at)}{s.trigger === "daily" ? " (daily)" : s.by ? ` by ${s.by}` : ""}
          {s.finished_at ? ` · finished ${when(s.finished_at)}` : ""}
        </p>
      )}
      {running && (
        <div className="mt-3 space-y-1">
          <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} /></div>
          <p className="text-xs text-muted-foreground">
            {n(s.tables_done)} of {n(s.tables_total)} tables · {n(s.rows_read)} rows read{s.current ? ` · now: ${s.current}` : ""}
          </p>
        </div>
      )}
      {s.error && <p className="mt-2 text-sm text-danger">{s.error}</p>}
      {!running && s.summary && (
        <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
          <Stat label="Tables copied" value={s.summary.tables} />
          <Stat label="Rows" value={s.summary.rows} />
          <Stat label="New rows" value={s.summary.added} />
          <Stat label="Changed rows" value={s.summary.changed} />
          <Stat label="Removed rows" value={s.summary.removed} />
          {people && !people.error && <Stat label="Employees added / updated / left" value={`${n(people.added)} / ${n(people.updated)} / ${n(people.marked_left)}`} />}
        </ul>
      )}
      {!!s.summary?.problems?.length && (
        <ul className="mt-3 list-disc space-y-0.5 pl-5 text-sm text-warning">
          {s.summary.problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      {people?.mapping && <Mapping mapping={people.mapping} title="Employee directory filled from" />}
    </Card>
  );
}

function CheckCard({ c }: { c: Status["check"] }) {
  if (c.state === "running") {
    return <Card className="p-4 text-sm"><Loader2 className="mr-2 inline h-4 w-4 motion-safe:animate-spin" />Checking the connection…</Card>;
  }
  return (
    <Card className="p-4 sm:p-5">
      <h3 className="font-heading text-base font-bold">Connection check</h3>
      <p className="text-xs text-muted-foreground">{when(c.checked_at)} · nothing was copied</p>
      {c.error && <p className="mt-2 text-sm text-danger">{c.error}</p>}
      <ul className="mt-3 space-y-2 text-sm">
        {(c.databases || []).map((db) => {
          const rows = db.tables.reduce((a, t) => a + (t.rows_estimate || 0), 0);
          return (
            <li key={db.database} className="rounded-lg border border-border p-3">
              <p className="flex items-center gap-2 font-medium">
                {db.ok ? <CheckCircle2 className="h-4 w-4 text-success" /> : <AlertTriangle className="h-4 w-4 text-danger" />}
                {db.database}
                {db.ok && <span className="font-normal text-muted-foreground">: {db.tables.length} tables, about {rows.toLocaleString()} rows</span>}
              </p>
              {db.error && <p className="mt-1 text-xs text-danger">{db.error}</p>}
              {!!db.missing?.length && <p className="mt-1 text-xs text-warning">Not found: {db.missing.join(", ")}</p>}
            </li>
          );
        })}
      </ul>
      {c.employee_mapping && <Mapping mapping={c.employee_mapping} title="The employee directory will use" />}
    </Card>
  );
}

function Mapping({ mapping, title }: { mapping: Record<string, string>; title: string }) {
  const missing = ["employee_code", "name", "email", "department", "current_title", "level"].filter((f) => !mapping[f]);
  return (
    <div className="mt-4">
      <p className="text-sm font-medium">{title}</p>
      <ul className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        {Object.entries(mapping).map(([field, col]) => (
          <li key={field} className="flex justify-between gap-2">
            <span className="text-muted-foreground">{FIELD_LABEL[field] || field}</span><span className="font-mono text-xs">{col}</span>
          </li>
        ))}
      </ul>
      {missing.length > 0 && (
        <p className="mt-2 text-xs text-warning">No column found for: {missing.map((f) => FIELD_LABEL[f]).join(", ")}.</p>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value?: number | string | null }) {
  return (
    <li className="flex justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{typeof value === "string" ? value : n(value)}</span>
    </li>
  );
}
