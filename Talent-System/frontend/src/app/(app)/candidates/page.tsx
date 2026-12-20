"use client";

import * as React from "react";
import Link from "next/link";
import {
  Users,
  Search,
  Download,
  Plus,
  MoreHorizontal,
  SlidersHorizontal,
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

const titleCase = (s: string) =>
  s.replace(/[-_]/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());

const stages = ["Applied", "Screening", "AI Interview", "Technical Review", "HR Interview", "Offer", "Hired", "Rejected"];

export default function CandidatesPage() {
  const [q, setQ] = React.useState("");
  const [stage, setStage] = React.useState("all");
  const [fReco, setFReco] = React.useState("");
  const [fRisk, setFRisk] = React.useState("");
  const [fType, setFType] = React.useState("");   // internal | external
  const [fPrior, setFPrior] = React.useState(""); // reapplied | prev-not-shortlisted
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
  const jobList = (jobRows || []).map((j: any) => ({ job_id: j.job_id, title: j.title }));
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
    const mt = !fType || (fType === "internal" ? !!c.isInternal : !c.isInternal);
    const mp = !fPrior
      || (fPrior === "reapplied" ? (c.priorApplications || 0) > 0 : !!c.prevEvalNotShortlisted);
    return mq && ms && mr && mk && mt && mp;
  });

  // Quick-filter options, derived from the loaded candidates (distinct,
  // non-empty, sorted) so the dropdowns only ever offer values that exist.
  const recoOpts = Array.from(new Set(candidates.map((c) => c.recommendation).filter(Boolean) as string[]))
    .sort()
    .map((v) => ({ value: v, label: titleCase(v) }));
  const riskOpts = Array.from(new Set(candidates.map((c) => c.riskLevel).filter(Boolean) as string[]))
    .sort()
    .map((v) => ({ value: v, label: titleCase(v) }));

  // Paginate the narrowed list (10/page). The hook re-clamps the page itself
  // whenever a filter shrinks the result, so there is nothing to reset here.
  const pg = usePagination(filtered, 10);

  const allChecked = filtered.length > 0 && filtered.every((c) => selected.has(c.id));
  const toggleAll = () =>
    setSelected(allChecked ? new Set() : new Set(filtered.map((c) => c.id)));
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
        <StatCard label="Total Candidates" value={candidates.length} icon={Users} hint="in this view" />
        <StatCard label="In AI Interview" value={candidates.filter((c) => c.stage === "AI Interview").length} hint="active sessions" />
        <StatCard label="Strong Hires" value={candidates.filter((c) => c.recommendation === "strong-hire").length} hint="AI-recommended" />
        <StatCard label="At Risk" value={candidates.filter((c) => c.riskLevel === "high").length} hint="integrity flags" />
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
          {recoOpts.length > 0 && (
            <SelectFilter label="Recommendation" value={fReco} onChange={setFReco} options={recoOpts} />
          )}
          {riskOpts.length > 0 && (
            <SelectFilter label="Risk" value={fRisk} onChange={setFRisk} options={riskOpts} />
          )}
          <SelectFilter label="Type" value={fType} onChange={setFType}
            options={[{ value: "internal", label: "Internal" }, { value: "external", label: "External" }]} />
          <SelectFilter label="History" value={fPrior} onChange={setFPrior}
            options={[{ value: "reapplied", label: "Re-applied" },
                      { value: "prev-not-shortlisted", label: "Prev. evaluated, not shortlisted" }]} />
          <Button variant="outline" size="icon"><SlidersHorizontal className="h-4 w-4" /></Button>
        </div>
        {selected.size > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-sm">
            <span className="font-medium">{selected.size} selected</span>
            <Button variant="ghost" size="sm">Advance stage</Button>
            <Button variant="ghost" size="sm">Message</Button>
            <Button variant="ghost" size="sm" className="text-danger">Reject</Button>
          </div>
        )}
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
        <Card>
          <EmptyState
            icon={Users}
            title={candidates.length === 0 ? "No candidates yet" : "No candidates match your filters"}
            description={
              candidates.length === 0
                ? "Applications arrive from LinkedIn and the careers site. Candidates appear here once they've applied to a role."
                : "Adjust your search or stage filter."
            }
          />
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
                      <Link href={`/candidates/${c.id}`} className="flex items-center gap-3">
                        <UserCell name={c.name} subtitle={c.currentCompany} avatar={c.avatar} />
                        {c.tags.includes("Top Talent") && <Star className="h-3.5 w-3.5 fill-warning text-warning" />}
                      </Link>
                      <div className="flex flex-wrap items-center gap-1.5">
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
                        <DropdownMenuItem asChild><Link href={`/candidates/${c.id}`}>View profile</Link></DropdownMenuItem>
                        <DropdownMenuItem asChild><Link href={`/candidates/${c.id}/evaluation`}>View evaluation</Link></DropdownMenuItem>
                        <DropdownMenuItem>Send message</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem>Advance stage</DropdownMenuItem>
                        <DropdownMenuItem variant="danger">Reject</DropdownMenuItem>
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
