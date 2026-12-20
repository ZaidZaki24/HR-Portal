"use client";

import * as React from "react";
import Link from "next/link";
import { Sparkles, Search, GitCompare, Trophy, TrendingUp } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { RecommendationBadge } from "@/components/shared/status-badge";
import { ScorePill } from "@/components/shared/score-ring";
import { UserCell } from "@/components/shared/user-cell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { usePagination, TablePager, SelectFilter } from "@/components/shared/table-pager";
import { candidates } from "@/lib/data/candidates";

export default function EvaluationPage() {
  const evaluated = candidates.filter((c) => c.overallScore !== undefined).sort((a, b) => (b.overallScore ?? 0) - (a.overallScore ?? 0));
  const [q, setQ] = React.useState("");
  const [fRec, setFRec] = React.useState("");
  const [fRole, setFRole] = React.useState("");
  const [fRisk, setFRisk] = React.useState("");
  const [sel, setSel] = React.useState<Set<string>>(new Set());

  const filtered = evaluated.filter((c) =>
    (!fRec || c.recommendation === fRec) &&
    (!fRole || c.jobTitle === fRole) &&
    (!fRisk || c.riskLevel === fRisk) &&
    `${c.name} ${c.jobTitle}`.toLowerCase().includes(q.toLowerCase()));
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const recOpts = Array.from(new Set(evaluated.map((c) => c.recommendation).filter((v): v is NonNullable<typeof v> => Boolean(v))))
    .sort().map((v) => ({ value: v, label: v.replace(/-/g, " ") }));
  const roleOpts = Array.from(new Set(evaluated.map((c) => c.jobTitle).filter(Boolean))).sort();
  const riskOpts = Array.from(new Set(evaluated.map((c) => c.riskLevel).filter((v): v is NonNullable<typeof v> => Boolean(v))))
    .sort().map((v) => ({ value: v, label: `${v[0].toUpperCase()}${v.slice(1)} risk` }));
  const pg = usePagination(filtered, 10);

  const avg = Math.round(evaluated.reduce((s, c) => s + (c.overallScore ?? 0), 0) / evaluated.length);

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Evaluation"
        description="Evidence-based scoring turns interview responses into defensible hiring recommendations."
        breadcrumbs={[{ label: "Home", href: "/dashboard" }, { label: "AI Evaluation" }]}
        icon={<Sparkles className="h-5 w-5" />}
        actions={
          <Button disabled={sel.size < 2} asChild={sel.size >= 2}>
            {sel.size >= 2 ? (
              <Link href={`/evaluation/compare?ids=${Array.from(sel).join(",")}`}><GitCompare className="h-4 w-4" /> Compare ({sel.size})</Link>
            ) : (
              <span><GitCompare className="h-4 w-4" /> Compare</span>
            )}
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Evaluated" value={evaluated.length} icon={Sparkles} hint="candidates scored" />
        <StatCard label="Avg. Score" value={avg} icon={TrendingUp} hint="across pool" />
        <StatCard label="Strong Hires" value={evaluated.filter((c) => c.recommendation === "strong-hire").length} icon={Trophy} hint="top tier" />
        <StatCard label="Above Threshold" value={evaluated.filter((c) => (c.overallScore ?? 0) >= 70).length} hint="passed bar" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64 max-w-full">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input placeholder="Search evaluations…" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9" />
          </div>
          <SelectFilter label="Recommendation" value={fRec} onChange={setFRec} options={recOpts} />
          <SelectFilter label="Role" value={fRole} onChange={setFRole} options={roleOpts} />
          <SelectFilter label="Risk" value={fRisk} onChange={setFRisk} options={riskOpts} />
        </div>
        <p className="hidden text-sm text-muted-foreground sm:block">Select 2+ candidates to compare</p>
      </div>

      <Card className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-10"></TableHead>
              <TableHead>Rank</TableHead>
              <TableHead>Candidate</TableHead>
              <TableHead className="hidden md:table-cell">Role</TableHead>
              <TableHead>Score</TableHead>
              <TableHead className="hidden lg:table-cell">Percentile</TableHead>
              <TableHead className="hidden xl:table-cell">Recommendation</TableHead>
              <TableHead className="text-right">Report</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pg.pageItems.map((c, i) => {
              const rank = pg.from + i;
              return (
              <TableRow key={c.id}>
                <TableCell><Checkbox checked={sel.has(c.id)} onCheckedChange={() => toggle(c.id)} /></TableCell>
                <TableCell>
                  <span className={`flex h-6 w-6 items-center justify-center rounded-md text-xs font-bold ${rank === 1 ? "bg-warning/15 text-[hsl(var(--warning))]" : "bg-muted text-muted-foreground"}`}>{rank}</span>
                </TableCell>
                <TableCell><UserCell name={c.name} subtitle={c.currentCompany} avatar={c.avatar} /></TableCell>
                <TableCell className="hidden text-sm text-muted-foreground md:table-cell">{c.jobTitle}</TableCell>
                <TableCell><ScorePill value={c.overallScore!} /></TableCell>
                <TableCell className="hidden lg:table-cell">
                  <Badge variant="muted" className="tabular">{c.percentile}th</Badge>
                </TableCell>
                <TableCell className="hidden xl:table-cell"><RecommendationBadge rec={c.recommendation!} /></TableCell>
                <TableCell className="text-right">
                  <Button size="sm" variant="outline" asChild><Link href={`/evaluation/${c.id}`}>View</Link></Button>
                </TableCell>
              </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <div className="px-4 pb-4">
          <TablePager page={pg.page} totalPages={pg.totalPages} total={pg.total} from={pg.from} to={pg.to} onPage={pg.setPage} unit="evaluations" />
        </div>
      </Card>
    </div>
  );
}
