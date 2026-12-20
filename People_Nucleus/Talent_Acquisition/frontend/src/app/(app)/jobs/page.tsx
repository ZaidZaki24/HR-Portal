"use client";

import * as React from "react";
import Link from "next/link";
import {
  Briefcase,
  Plus,
  Search,
  LayoutList,
  Kanban,
  Calendar as CalendarIcon,
  MoreHorizontal,
  MapPin,
  Users,
  SlidersHorizontal,
  Download,
} from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { AddCandidateDialog } from "@/components/candidates/add-candidate-dialog";
import { StatCard } from "@/components/shared/stat-card";
import { JobStatusBadge } from "@/components/shared/status-badge";
import { useJobs, JOBS_QUERY_KEY } from "@/hooks/use-jobs";
import { useSession } from "@/hooks/use-session";
import { isAdmin } from "@/config/nav";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { usePagination, TablePager, SelectFilter } from "@/components/shared/table-pager";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Skeleton } from "@/components/ui/skeleton";
import { UserCell } from "@/components/shared/user-cell";
import { cn, formatCompact } from "@/lib/utils";
import type { JobStatus, Job } from "@/lib/types";
import { jobsApi, adaptJob } from "@/lib/api";

type View = "list" | "kanban" | "calendar";

export default function JobsPage() {
  const [view, setView] = React.useState<View>("list");
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState<string>("all");
  const [dept, setDept] = React.useState<string>("all");
  const [fWorkModel, setFWorkModel] = React.useState("");
  const [fLocation, setFLocation] = React.useState("");

  // Real jobs only. No sample-data fallback: showing invented roles when the
  // API is empty (or broken) makes a created job look missing and a failure
  // look like success.
  // Shared hook: one queryFn per cache key. See hooks/use-jobs.ts for why.
  const { data: liveJobs, isLoading, error } = useJobs();
  const jobs: Job[] = liveJobs || [];
  const jobOptions = (liveJobs || []).map((j) => ({ job_id: j.id, title: j.title }));

  // What ten years of Workable history holds for each of these roles. A newly
  // created "Data Scientist" shows 0 applicants while 3,097 sit in the archive;
  // showing only the former makes an active pipeline look dead.
  const { data: archive } = useQuery({
    queryKey: ["role-archive", jobs.map((j) => j.title).join("|")],
    enabled: jobs.length > 0,
    queryFn: async () =>
      (await api("/workable/match-roles", {
        method: "POST",
        body: { titles: Array.from(new Set(jobs.map((j) => j.title))) },
      })) as Record<string, any>,
  });

  const departments = Array.from(new Set(jobs.map((j) => j.department).filter(Boolean)));
  // Quick-filter options for the list view — distinct, non-empty, sorted.
  const workModelOpts = Array.from(new Set(jobs.map((j) => j.workModel).filter(Boolean) as string[])).sort();
  const locationOpts = Array.from(new Set(jobs.map((j) => j.location).filter(Boolean))).sort();

  const filtered = jobs.filter((j) => {
    const matchQ = `${j.title} ${j.department} ${j.domain} ${j.location}`.toLowerCase().includes(q.toLowerCase());
    const matchS = status === "all" || j.status === status;
    const matchD = dept === "all" || j.department === dept;
    const matchW = !fWorkModel || j.workModel === fWorkModel;
    const matchL = !fLocation || j.location === fLocation;
    return matchQ && matchS && matchD && matchW && matchL;
  });

  // Paginate the narrowed list for the table ("list") view, 10/page. Kanban
  // and calendar stay whole — they group, they don't scroll a single long list.
  const pg = usePagination(filtered, 10);

  const totalApplicants = jobs.reduce((s, j) => s + j.applicants, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Jobs"
        description="Create, configure and track every open requisition across your organization."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Jobs" }]}
        icon={<Briefcase className="h-5 w-5" />}
        actions={
          <>
            <Button variant="outline"><Download className="h-4 w-4" /> Export</Button>
            <Button asChild>
              <Link href="/jobs/new"><Plus className="h-4 w-4" /> Create job</Link>
            </Button>
            <AddCandidateDialog jobs={jobOptions} />
          </>
        }
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Open Roles" value={jobs.filter((j) => j.status === "open").length} icon={Briefcase} hint="actively hiring" />
        <StatCard label="Total Applicants" value={formatCompact(totalApplicants)} icon={Users} hint="across all roles" />
        <StatCard label="In Interview" value={jobs.reduce((s, j) => s + j.interviewed, 0)} hint="candidates interviewed" />
        <StatCard label="Shortlisted" value={jobs.reduce((s, j) => s + j.shortlisted, 0)} hint="awaiting decision" />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative w-full max-w-xs">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input placeholder="Search jobs…" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
          </div>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-[130px]"><SelectValue placeholder="Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="open">Open</SelectItem>
              <SelectItem value="paused">Paused</SelectItem>
              <SelectItem value="draft">Draft</SelectItem>
              <SelectItem value="filled">Filled</SelectItem>
            </SelectContent>
          </Select>
          <Select value={dept} onValueChange={setDept}>
            <SelectTrigger className="hidden w-[150px] sm:flex"><SelectValue placeholder="Department" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All departments</SelectItem>
              {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
            </SelectContent>
          </Select>
          {workModelOpts.length > 0 && (
            <SelectFilter label="Work model" value={fWorkModel} onChange={setFWorkModel} options={workModelOpts} />
          )}
          {locationOpts.length > 0 && (
            <SelectFilter label="Location" value={fLocation} onChange={setFLocation} options={locationOpts} />
          )}
          <Button variant="outline" size="icon" className="hidden sm:flex"><SlidersHorizontal className="h-4 w-4" /></Button>
        </div>

        <div className="flex items-center rounded-lg border border-border bg-card p-0.5">
          {([["list", LayoutList], ["kanban", Kanban], ["calendar", CalendarIcon]] as const).map(([v, Icon]) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium capitalize transition-colors",
                view === v ? "bg-muted text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4" /> <span className="hidden sm:inline">{v}</span>
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <Card className="space-y-3 p-5">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 w-full" />)}
        </Card>
      ) : error ? (
        <Card className="flex flex-col items-center gap-3 p-12 text-center">
          <Briefcase className="h-8 w-8 text-amber-400" />
          <p className="text-sm font-medium">Couldn&apos;t load jobs</p>
          <p className="max-w-md text-xs text-muted-foreground">
            {String((error as any)?.message || error)}
          </p>
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon={Briefcase}
            title={jobs.length === 0 ? "No jobs yet" : "No jobs match your filters"}
            description={
              jobs.length === 0
                ? "Create your first requisition — the posting you write is what the AI builds each interview from."
                : "Try adjusting your search or filters."
            }
            action={<Button asChild><Link href="/jobs/new"><Plus className="h-4 w-4" /> Create job</Link></Button>}
          />
        </Card>
      ) : view === "list" ? (
        <>
          <ListView jobs={pg.pageItems} archive={archive} />
          <TablePager
            page={pg.page}
            totalPages={pg.totalPages}
            total={pg.total}
            from={pg.from}
            to={pg.to}
            onPage={pg.setPage}
            unit="jobs"
          />
        </>
      ) : view === "kanban" ? (
        <KanbanView jobs={filtered} />
      ) : (
        <CalendarView jobs={filtered} />
      )}
    </div>
  );
}

// Owner shown on the hiring list — a readable name, even from an email.
const jobOwnerName = (o?: string) =>
  !o ? "Unassigned" : o.includes("@")
    ? o.split("@")[0].replace(/[._]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
    : o;

// The one thing waiting on a role, from its counts, so the list says what to do next.
function jobAction(j: Job): { label: string; tone: "primary" | "muted" | "default" } {
  if (j.status !== "open") return { label: "—", tone: "muted" };
  if (!j.applicants) return { label: "Waiting for applicants", tone: "muted" };
  if (j.shortlisted > 0) return { label: "Review shortlist", tone: "primary" };
  if (j.interviewed > 0) return { label: "Review interviews", tone: "primary" };
  return { label: "Screen applicants", tone: "primary" };
}

function ListView({ jobs: rows, archive }: { jobs: Job[]; archive?: Record<string, any> }) {
  const qc = useQueryClient();
  const { claims } = useSession();
  const admin = isAdmin(claims?.role);

  // Stop accepting applications: close the role (drops it from LinkedIn + the
  // careers site, keeps all applicant records). Reversible.
  const closeRole = async (id?: string, title?: string) => {
    if (!id) return;
    if (!window.confirm(`Stop accepting applications for "${title ?? "this role"}"? It will be closed and removed from LinkedIn and the careers site. You can reopen it later.`)) return;
    try {
      await jobsApi.update(id, { status: "CLOSED" });
      qc.invalidateQueries({ queryKey: JOBS_QUERY_KEY });
    } catch (e: any) {
      window.alert(String(e?.message || e).replace(/^\d+:\s*/, ""));
    }
  };

  // Permanently delete a role (admin-only). The API refuses if it has applicants.
  const deleteRole = async (id?: string, title?: string) => {
    if (!id) return;
    if (!window.confirm(`Permanently delete "${title ?? "this role"}"? This can't be undone. (Jobs that already have applicants can't be deleted — close them instead.)`)) return;
    try {
      await jobsApi.remove(id);
      qc.invalidateQueries({ queryKey: JOBS_QUERY_KEY });
    } catch (e: any) {
      window.alert(String(e?.message || e).replace(/^\d+:\s*/, ""));
    }
  };

  return (
    <Card className="overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Role</TableHead>
            <TableHead className="hidden md:table-cell">Location</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="hidden lg:table-cell">Owner</TableHead>
            <TableHead className="hidden lg:table-cell text-right">Interviewed</TableHead>
            <TableHead className="hidden lg:table-cell text-right">Shortlisted</TableHead>
            <TableHead className="hidden xl:table-cell text-right">In archive</TableHead>
            <TableHead className="text-right">Applicants</TableHead>
            <TableHead className="hidden sm:table-cell">Action</TableHead>
            <TableHead className="w-10"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((j, i) => {
            /*
             * A row is only navigable if it actually has an id.
             *
             * Every href here was built as `/jobs/${j.id}`, and `key` was j.id
             * alone. When a job came back without a job_id that produced two
             * faults at once: React saw a null key (the "unique key prop"
             * warning, because a null key reads as a missing one), and the row
             * linked to /jobs/undefined — a dead page. The key now always
             * resolves, and an id-less row renders as plain text rather than a
             * link that cannot work.
             */
            const openable = Boolean(j.id);
            const meta = [j.department, j.domain].filter(Boolean).join(" · ");
            const titleBlock = (
              <>
                <p className="font-medium text-foreground group-hover:text-primary">{j.title}</p>
                {meta && <p className="text-xs text-muted-foreground">{meta}</p>}
              </>
            );
            return (
              <TableRow key={j.id || `job-row-${i}`} className={cn("group", openable && "cursor-pointer")}>
                <TableCell>
                  {openable ? (
                    <Link href={`/jobs/${j.id}`} className="block">{titleBlock}</Link>
                  ) : (
                    <div className="block">{titleBlock}</div>
                  )}
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <MapPin className="h-3.5 w-3.5" /> {j.location}
                  </span>
                  <Badge variant="outline" className="mt-1">{j.workModel}</Badge>
                </TableCell>
                <TableCell><JobStatusBadge status={j.status} /></TableCell>
                <TableCell className="hidden lg:table-cell text-sm text-muted-foreground">
                  {jobOwnerName(j.hiringManager)}
                </TableCell>
                <TableCell className="hidden lg:table-cell text-right tabular text-muted-foreground">
                  {j.interviewed || "—"}
                </TableCell>
                <TableCell className="hidden lg:table-cell text-right tabular text-muted-foreground">
                  {j.shortlisted || "—"}
                </TableCell>
                <TableCell className="hidden xl:table-cell text-right">
                  <ArchiveCell info={archive?.[j.title]} title={j.title} />
                </TableCell>
                <TableCell className="text-right tabular font-semibold">{j.applicants}</TableCell>
                <TableCell className="hidden sm:table-cell">
                  {(() => {
                    const a = jobAction(j);
                    return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium",
                      a.tone === "primary" ? "bg-primary/5 text-primary"
                        : a.tone === "muted" ? "bg-muted text-muted-foreground"
                        : "text-muted-foreground")}>{a.label}</span>;
                  })()}
                </TableCell>
                <TableCell>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" onClick={(e) => e.stopPropagation()}>
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {openable ? (
                        <>
                          <DropdownMenuItem asChild><Link href={`/jobs/${j.id}`}>View details</Link></DropdownMenuItem>
                          <DropdownMenuItem asChild><Link href={`/pipeline?job=${j.id}`}>View candidates</Link></DropdownMenuItem>
                          <DropdownMenuItem asChild><Link href={`/jobs/${j.id}/competencies`}>Edit competencies</Link></DropdownMenuItem>
                        </>
                      ) : (
                        <DropdownMenuItem disabled>No job id on this record</DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="danger" disabled={!openable}
                        onClick={() => closeRole(j.id, j.title)}>Close role (stop applications)</DropdownMenuItem>
                      {admin && (
                        <DropdownMenuItem variant="danger" disabled={!openable}
                          onClick={() => deleteRole(j.id, j.title)}>Delete role</DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}

const kanbanCols: { status: JobStatus; label: string }[] = [
  { status: "draft", label: "Draft" },
  { status: "open", label: "Open" },
  { status: "paused", label: "Paused" },
  { status: "filled", label: "Filled" },
];

function KanbanView({ jobs: rows }: { jobs: Job[] }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {kanbanCols.map((col) => {
        const items = rows.filter((j) => j.status === col.status);
        return (
          <div key={col.status} className="rounded-xl bg-muted/40 p-3">
            <div className="mb-3 flex items-center justify-between px-1">
              <span className="text-sm font-semibold">{col.label}</span>
              <Badge variant="muted">{items.length}</Badge>
            </div>
            <div className="space-y-2.5">
              {items.map((j) => (
                <Link key={j.id || `kanban-${j.title}`} href={j.id ? `/jobs/${j.id}` : "#"}>
                  <Card className="p-3.5 transition-all hover:-translate-y-0.5 hover:shadow-md">
                    <p className="text-sm font-medium">{j.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{j.department}</p>
                    <div className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <MapPin className="h-3 w-3" /> {j.location}
                    </div>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Users className="h-3 w-3" /> {j.applicants} applicants
                      </span>
                      <span className="tabular text-xs font-semibold text-primary">{j.shortlisted} shortlisted</span>
                    </div>
                  </Card>
                </Link>
              ))}
              {items.length === 0 && <p className="px-1 py-6 text-center text-xs text-muted-foreground">No jobs</p>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function CalendarView({ jobs: rows }: { jobs: Job[] }) {
  const days = Array.from({ length: 35 }, (_, i) => i - 2); // offset grid
  const monthLabel = "July 2026";
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between px-1">
        <h3 className="text-sm font-semibold">{monthLabel}</h3>
        <span className="text-xs text-muted-foreground">Requisition creation dates</span>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-muted-foreground">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d} className="pb-1">{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((d) => {
          const valid = d >= 1 && d <= 31;
          const dayJobs = rows.filter((j) => new Date(j.createdAt).getDate() === d && new Date(j.createdAt).getMonth() === 6);
          return (
            <div key={d} className={cn("min-h-[84px] rounded-lg border border-border p-1.5", !valid && "bg-muted/30 opacity-40")}>
              {valid && <span className="text-xs text-muted-foreground">{d}</span>}
              <div className="mt-1 space-y-1">
                {dayJobs.map((j) => (
                  <Link key={j.id || `cal-${j.title}`} href={j.id ? `/jobs/${j.id}` : "#"} className="block truncate rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/20">
                    {j.title}
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/**
 * Past applicants for this role, from the Workable archive.
 *
 * Matching is on title — exact where possible, otherwise on the core role with
 * seniority words dropped, since a live "Senior Backend Engineer" has years of
 * "Backend Engineer" history behind it. The match type is shown, because a
 * fuzzy count presented as exact would be quietly misleading.
 */
function ArchiveCell({ info, title }: { info?: any; title: string }) {
  if (!info) return <span className="text-xs text-muted-foreground">—</span>;
  const q = new URLSearchParams({ job_title: title }).toString();
  return (
    <Link href={`/workable/candidates?${q}`} className="group/a inline-block text-right">
      <span className="tabular text-sm font-medium group-hover/a:underline">
        {Number(info.archive_applicants).toLocaleString()}
      </span>
      <span className="block text-[11px] text-muted-foreground">
        {Number(info.archive_reachable).toLocaleString()} re-approachable
        {info.match === "similar" && " · similar roles"}
      </span>
    </Link>
  );
}
