"use client";

import * as React from "react";
import Link from "next/link";
import {
  Users,
  Search,
  Download,
  Plus,
  MoreHorizontal,
  Star,
  MapPin,
} from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { AddCandidateDialog } from "@/components/candidates/add-candidate-dialog";
import { StatCard } from "@/components/shared/stat-card";
import { StageBadge, RiskBadge, RecommendationBadge } from "@/components/shared/status-badge";
import { ScorePill } from "@/components/shared/score-ring";
import { UserCell } from "@/components/shared/user-cell";
import { EmptyState } from "@/components/shared/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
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
import { useQuery } from "@tanstack/react-query";
import { candidatesApi, adaptCandidate, jobsApi } from "@/lib/api";
import { useUrlState, withFrom } from "@/lib/nav-context";

const titleCase = (s: string) =>
  s.replace(/[-_]/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());

const stages = ["Applied", "Screening", "AI Interview", "Technical Review", "HR Interview", "Offer", "Hired", "Rejected"];

const DECISION_LABEL: Record<string, string> = {
  HIRED: "Hired", LATER: "Consider later", REJECTED: "Not selected",
};

const SORTS = [
  { value: "recent", label: "Newest applied" },
  { value: "score", label: "Highest score" },
  { value: "stage", label: "Stage" },
  { value: "name", label: "Name A–Z" },
] as const;

// A short, stable reference for a candidate's application (from its id).
const candRef = (id: string) => (id || "").replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase();

// The single next step a recruiter should take, from the candidate's stage and
// any hiring decision already recorded.
function nextActionLabel(c: { stage?: string; decision?: string; interviewStatus?: string }): string {
  if (c.decision === "HIRED") return "Send offer";
  if (c.decision === "REJECTED") return "Send rejection";
  if (c.decision === "LATER") return "Hold in talent pool";
  const s = String(c.stage || "").toLowerCase();
  if (s.includes("reject")) return "Closed — not selected";
  if (s.includes("hired")) return "Start onboarding";
  if (s.includes("offer")) return "Send offer";
  if (s.includes("hr") || s.includes("panel") || s.includes("interview_2")) return "Decide: hire or reject";
  if (s.includes("culture")) return "Review culture fit";
  if (s.includes("ai interview") || s.includes("interview_1"))
    return c.interviewStatus === "COMPLETED" ? "Review AI result" : "Awaiting AI interview";
  if (s.includes("technical") || s.includes("shortlist")) return "Invite to interview";
  if (s.includes("screening") || s.includes("longlist")) return "Shortlist or reject";
  if (s.includes("applied")) return "Screen application";
  return "Review";
}

export default function CandidatesPage() {
  // Filters, sort and page live in the address, so coming back from a
  // candidate (by the page's link or the browser's Back) shows the same list.
  const [f, setF] = useUrlState({ q: "", stage: "all", job: "", reco: "", risk: "", decision: "", sort: "recent", page: "1" });
  const { q, stage, reco: fReco, risk: fRisk, job: fJob, decision: fDecision, sort } = f;
  const setQ = (v: string) => setF({ q: v, page: "1" });
  const setStage = (v: string) => setF({ stage: v, page: "1" });
  const setFReco = (v: string) => setF({ reco: v, page: "1" });
  const setFRisk = (v: string) => setF({ risk: v, page: "1" });
  const setFJob = (v: string) => setF({ job: v, page: "1" });
  const setFDecision = (v: string) => setF({ decision: v, page: "1" });
  const setSort = (v: string) => setF({ sort: v });
  const [selected, setSelected] = React.useState<Set<string>>(new Set());

  // Real candidates only. No sample-data fallback — inventing 700 applicants
  // when the table is empty makes a real record impossible to find, and rows
  // that don't exist in Dynamo 404 the moment you click them.
  // The raw job list is kept as well as the id->title map, because the add
  // dialog needs to offer the roles by name.
  const { data: jobRows } = useQuery({
    queryKey: ["jobs-raw"],
    queryFn: async () => (await jobsApi.list()) as any[],
  });
  const jobList = (jobRows || []).map((j: any) => ({ job_id: j.job_id, title: j.title, location: j.location }));
  const jobTitles = Object.fromEntries(
    (jobRows || []).map((j: any) => [j.job_id, j.title])) as Record<string, string>;

  const { data: liveCandidates, isLoading, error, refetch } = useQuery({
    queryKey: ["candidates", jobRows],
    queryFn: async () =>
      ((await candidatesApi.list()) as any[]).map((c) => adaptCandidate(c, jobTitles || {})),
  });
  const candidates = liveCandidates || [];

  const filtered = candidates.filter((c) => {
    const mq = `${c.name} ${c.title} ${c.currentCompany} ${c.jobTitle} ${c.skills.join(" ")}`.toLowerCase().includes(q.toLowerCase());
    const ms = stage === "all" || c.stage === stage;
    const mr = !fReco || String(c.recommendation || "") === fReco;
    const mk = !fRisk || String(c.riskLevel || "") === fRisk;
    const mj = !fJob || c.jobId === fJob;
    const md = !fDecision || String(c.decision || "") === fDecision;
    return mq && ms && mr && mk && mj && md;
  });

  // Sorted view of the filtered list — the pager and table read this, and the
  // active sort is shown in the toolbar so the order is never a mystery.
  const sorted = React.useMemo(() => {
    const rows = [...filtered];
    rows.sort((a, b) => {
      if (sort === "score") return (b.overallScore ?? -1) - (a.overallScore ?? -1);
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "stage") return String(a.stage).localeCompare(String(b.stage));
      return (b.appliedAt || "").localeCompare(a.appliedAt || ""); // recent (default)
    });
    return rows;
  }, [filtered, sort]);

  // Empty-state helpers: tell "this job has no applicants" apart from
  // "filters hid everyone", so each gets the right message.
  const jobHasNoApplicants = !!fJob && candidates.length > 0 && candidates.every((c) => c.jobId !== fJob);
  const anyFilterActive = !!q || stage !== "all" || !!fReco || !!fRisk || !!fJob || !!fDecision;
  const clearFilters = () => setF({ q: "", stage: "all", reco: "", risk: "", job: "", decision: "", page: "1" });

  // Quick-filter options, derived from the loaded candidates (distinct,
  // non-empty, sorted) so the dropdowns only ever offer values that exist.
  const recoOpts = Array.from(new Set(candidates.map((c) => c.recommendation).filter(Boolean) as string[]))
    .sort()
    .map((v) => ({ value: v, label: titleCase(v) }));
  const riskOpts = Array.from(new Set(candidates.map((c) => c.riskLevel).filter(Boolean) as string[]))
    .sort()
    .map((v) => ({ value: v, label: titleCase(v) }));
  // Role filter: only roles that at least one loaded candidate belongs to, so the
  // dropdown never lists empty, stale or leftover test jobs (same rule as the
  // reco/risk filters above). The full job list stays for the Add-candidate dialog.
  const jobMeta = Object.fromEntries(jobList.map((j) => [j.job_id, j])) as
    Record<string, { job_id: string; title: string; location?: string }>;
  const roleOpts = Array.from(new Set(candidates.map((c) => c.jobId).filter(Boolean) as string[]))
    .map((id) => jobMeta[id])
    .filter(Boolean)
    .map((j) => ({ value: j.job_id, label: j.location ? `${j.title} · ${j.location}` : j.title }))
    .sort((a, b) => a.label.localeCompare(b.label));
  // Decision filter: only the decisions that have actually been recorded.
  const decisionOpts = (["HIRED", "LATER", "REJECTED"] as const)
    .filter((d) => candidates.some((c) => c.decision === d))
    .map((d) => ({ value: d, label: DECISION_LABEL[d] }));

  // Paginate the sorted list (10/page). The hook re-clamps the page itself
  // whenever a filter shrinks the result, so there is nothing to reset here.
  const pg = usePagination(sorted, 10, { page: Math.max(1, Number(f.page) || 1), setPage: (p) => setF({ page: String(p) }) });

  // Where a candidate link was opened from, so their profile can offer
  // "Back to AI Engineer candidates" with these same filters.
  const listQuery = new URLSearchParams(Object.entries(f).filter(([k, v]) =>
    v && v !== ({ stage: "all", sort: "recent", page: "1" } as Record<string, string>)[k])).toString();
  const listHref = listQuery ? `/candidates?${listQuery}` : "/candidates";
  const listLabel = fJob && jobMeta[fJob] ? `${jobMeta[fJob].title} candidates` : "candidates";
  const profileHref = (id: string, extra = "") => withFrom(`/candidates/${id}${extra}`, listHref, listLabel);

  const allChecked = sorted.length > 0 && sorted.every((c) => selected.has(c.id));
  const toggleAll = () =>
    setSelected(allChecked ? new Set() : new Set(sorted.map((c) => c.id)));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Candidates"
        description="Every candidate as a durable record — search, screen and advance your talent pool."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "Candidates" }]}
        icon={<Users className="h-5 w-5" />}
        actions={
          <>
            <Button variant="outline" size="sm" className="h-9">
              <Download className="h-3.5 w-3.5" /> Export
            </Button>
            <AddCandidateDialog jobs={jobList} onCreated={() => refetch()} />
          </>
        }
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Total Candidates" value={filtered.length} icon={Users} hint="in this view" />
        <StatCard label="In AI Interview" value={filtered.filter((c) => c.stage === "AI Interview").length} hint="active sessions" />
        <StatCard label="Strong Hires" value={filtered.filter((c) => c.recommendation === "strong-hire").length} hint="AI-recommended" />
        <StatCard label="At Risk" value={filtered.filter((c) => c.riskLevel === "high").length} hint="integrity flags" />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative w-full max-w-xs">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input placeholder="Search candidates, skills…" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
          </div>
          <Select value={stage} onValueChange={setStage}>
            <SelectTrigger className="w-[160px]"><SelectValue placeholder="Stage" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All stages</SelectItem>
              {stages.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
            </SelectContent>
          </Select>
          {roleOpts.length > 0 && (
            <SelectFilter label="Role" value={fJob} onChange={setFJob} options={roleOpts} />
          )}
          {recoOpts.length > 0 && (
            <SelectFilter label="Recommendation" value={fReco} onChange={setFReco} options={recoOpts} />
          )}
          {riskOpts.length > 0 && (
            <SelectFilter label="Risk" value={fRisk} onChange={setFRisk} options={riskOpts} />
          )}
          {decisionOpts.length > 0 && (
            <SelectFilter label="Decision" value={fDecision} onChange={setFDecision} options={decisionOpts} />
          )}
          {anyFilterActive && (
            <Button variant="ghost" size="sm" onClick={clearFilters}>Clear filters</Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          {selected.size > 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-sm">
              <span className="font-medium">{selected.size} selected</span>
              <Button variant="ghost" size="sm">Advance stage</Button>
              <Button variant="ghost" size="sm">Message</Button>
              <Button variant="ghost" size="sm" className="text-danger">Reject</Button>
            </div>
          )}
          {/* Sort — the active order is always visible, so the list is never a mystery. */}
          <Select value={sort} onValueChange={setSort}>
            <SelectTrigger className="w-[170px]">
              <span className="text-xs text-muted-foreground">Sort:&nbsp;</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {isLoading ? (
        <Card className="space-y-3 p-5">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 w-full" />)}
        </Card>
      ) : error ? (
        <Card className="flex flex-col items-center gap-3 p-12 text-center">
          <Users className="h-8 w-8 text-amber-400" />
          <p className="text-sm font-medium">Couldn&apos;t load candidates</p>
          <p className="max-w-md text-xs text-muted-foreground">
            {String((error as any)?.message || error)}
          </p>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 pb-8">
          <EmptyState
            icon={Users}
            title={
              candidates.length === 0 ? "No candidates yet"
                : jobHasNoApplicants ? "No applications received for this job"
                : "No applications match the selected filters"
            }
            description={
              candidates.length === 0
                ? "Applications arrive from LinkedIn and the careers site. Candidates appear here once they've applied to a role."
                : jobHasNoApplicants
                  ? "When candidates apply to this role they'll appear here. Pick another role above to see its applicants."
                  : "Try different filters, or clear them to see everyone."
            }
          />
          {candidates.length > 0 && !jobHasNoApplicants && anyFilterActive && (
            <Button size="sm" variant="outline" onClick={clearFilters}>Clear filters</Button>
          )}
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-10"><Checkbox checked={allChecked} onCheckedChange={toggleAll} /></TableHead>
                <TableHead>Candidate</TableHead>
                <TableHead className="hidden lg:table-cell">Role</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead className="hidden sm:table-cell">Next action</TableHead>
                <TableHead className="hidden md:table-cell">Match</TableHead>
                <TableHead className="hidden xl:table-cell">Score</TableHead>
                <TableHead className="hidden xl:table-cell">Recommendation</TableHead>
                <TableHead>Risk</TableHead>
                <TableHead className="w-10"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pg.pageItems.map((c) => (
                <TableRow key={c.id} className="group">
                  <TableCell><Checkbox checked={selected.has(c.id)} onCheckedChange={() => toggle(c.id)} /></TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-1.5">
                      <Link href={profileHref(c.id)} className="flex items-center gap-3">
                        <UserCell name={c.name} subtitle={c.currentCompany} avatar={c.avatar} />
                        {c.tags.includes("Top Talent") && <Star className="h-3.5 w-3.5 fill-warning text-warning" />}
                      </Link>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] tabular-nums text-muted-foreground" title="Candidate reference">#{candRef(c.id)}</span>
                        <Badge variant={c.isInternal ? "secondary" : "muted"}>
                          {c.isInternal ? "Internal" : "External"}
                        </Badge>
                        {c.prevEvalNotShortlisted ? (
                          <Badge variant="warning" title="Evaluated on an earlier role but not shortlisted">
                            Prev. evaluated
                          </Badge>
                        ) : (c.priorApplications || 0) > 0 ? (
                          <Badge variant="muted" title={`${c.priorApplications} earlier application(s)`}>
                            Re-applied
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    <p className="text-sm">{c.jobTitle}</p>
                    <p className="flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="h-3 w-3" />{c.location}</p>
                  </TableCell>
                  <TableCell><StageBadge stage={c.stage} /></TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <span className="text-sm text-foreground">{nextActionLabel(c)}</span>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {typeof c.jobMatch === "number" ? (
                      <div className="w-24">
                        <div className="mb-1 flex justify-between text-xs">
                          <span className="text-muted-foreground">Job match</span>
                          <span className="tabular font-medium">{c.jobMatch}%</span>
                        </div>
                        <Progress value={c.jobMatch} className="h-1.5" />
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">Not screened</span>
                    )}
                  </TableCell>
                  <TableCell className="hidden xl:table-cell">{c.overallScore ? <ScorePill value={c.overallScore} /> : <span className="text-xs text-muted-foreground">—</span>}</TableCell>
                  <TableCell className="hidden xl:table-cell">
                    {c.recommendation
                      ? <RecommendationBadge rec={c.recommendation} />
                      : <span className="text-xs text-muted-foreground">
                          {c.interviewStatus === "COMPLETED" ? "Evaluating" : "Not interviewed"}
                        </span>}
                  </TableCell>
                  {/* Risk only when integrity was actually measured. Every row
                      used to read "Low risk" because the value was hardcoded. */}
                  <TableCell>
                    {c.riskLevel
                      ? <RiskBadge level={c.riskLevel} />
                      : <span className="text-xs text-muted-foreground">—</span>}
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon-sm"><MoreHorizontal className="h-4 w-4" /></Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem asChild><Link href={profileHref(c.id)}>View profile</Link></DropdownMenuItem>
                        {/* The assessment lives on the profile's AI Interview tab, which
                            also says when it isn't finished. (This used to link to a page
                            that doesn't exist.) */}
                        <DropdownMenuItem asChild>
                          <Link href={profileHref(c.id, "?tab=ai-interview")}>
                            View assessment
                          </Link>
                        </DropdownMenuItem>
                        {c.jobId && (
                          <>
                            <DropdownMenuSeparator />
                            {/* Stage moves and rejections happen on the pipeline board. */}
                            <DropdownMenuItem asChild><Link href={`/pipeline?job=${c.jobId}`}>Move stage or reject on the board</Link></DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="px-4 pb-3">
            <TablePager
              page={pg.page}
              totalPages={pg.totalPages}
              total={pg.total}
              from={pg.from}
              to={pg.to}
              onPage={pg.setPage}
              unit="candidates"
            />
          </div>
        </Card>
      )}
    </div>
  );
}
