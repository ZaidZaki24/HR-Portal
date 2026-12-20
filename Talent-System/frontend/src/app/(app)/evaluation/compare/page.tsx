"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { GitCompare, ArrowLeft, Crown, Check, X } from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { SectionCard } from "@/components/shared/section-card";
import { ScoreRing, ScorePill } from "@/components/shared/score-ring";
import { RecommendationBadge } from "@/components/shared/status-badge";
import { UserCell } from "@/components/shared/user-cell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { RadarComparison } from "@/components/charts";
import { candidateById, candidates as allCandidates } from "@/lib/data/candidates";
import { cn } from "@/lib/utils";

const palette = ["chart-1", "chart-3", "chart-5", "chart-6"];

function CompareInner() {
  const params = useSearchParams();
  const ids = (params.get("ids") ?? "").split(",").filter(Boolean);
  const picked = (ids.length ? ids.map(candidateById).filter(Boolean) : allCandidates.filter((c) => c.overallScore).slice(0, 3)) as NonNullable<ReturnType<typeof candidateById>>[];

  const compNames = picked[0]?.competencies?.map((c) => c.name) ?? [];
  const radarData = compNames.map((name) => {
    const row: any = { subject: name.length > 14 ? name.slice(0, 12) + "…" : name };
    picked.forEach((c, i) => {
      row[`c${i}`] = c.competencies?.find((x) => x.name === name)?.score ?? 0;
    });
    return row;
  });

  const winner = [...picked].sort((a, b) => (b.overallScore ?? 0) - (a.overallScore ?? 0))[0];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Breadcrumbs items={[{ label: "Home", href: "/dashboard" }, { label: "AI Evaluation", href: "/evaluation" }, { label: "Compare" }]} />
        <Button variant="ghost" size="sm" asChild><Link href="/evaluation"><ArrowLeft className="h-4 w-4" /> Back</Link></Button>
      </div>

      <div className="flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-card text-primary"><GitCompare className="h-5 w-5" /></div>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Compare Candidates</h1>
          <p className="text-sm text-muted-foreground">Side-by-side evaluation across {picked.length} candidates</p>
        </div>
      </div>

      {/* Candidate columns */}
      <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${picked.length}, minmax(0,1fr))` }}>
        {picked.map((c, i) => (
          <Card key={c.id} className={cn("relative p-5 text-center", c.id === winner.id && "ring-2 ring-primary")}>
            {c.id === winner.id && (
              <Badge variant="default" className="absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 gap-1"><Crown className="h-3 w-3" /> Top match</Badge>
            )}
            <div className="flex flex-col items-center gap-3">
              <UserCell name={c.name} subtitle={c.currentCompany} avatar={c.avatar} size="lg" className="flex-col text-center [&>div]:text-center" />
              <ScoreRing value={c.overallScore ?? 0} size={80} strokeWidth={7} />
              <RecommendationBadge rec={c.recommendation!} />
              <span className="h-2 w-full rounded-full" style={{ background: `hsl(var(--${palette[i]}))` }} />
            </div>
          </Card>
        ))}
      </div>

      <SectionCard title="Competency Radar Overlay">
        <RadarComparison
          data={radarData}
          series={picked.map((c, i) => ({ key: `c${i}`, color: palette[i], label: c.name.split(" ")[0] }))}
          height={360}
        />
      </SectionCard>

      {/* Decision matrix */}
      <SectionCard title="Decision Matrix" description="Competency-by-competency comparison" noPadding>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">Competency</th>
                {picked.map((c) => <th key={c.id} className="px-5 py-3 text-center text-xs font-semibold">{c.name.split(" ")[0]}</th>)}
              </tr>
            </thead>
            <tbody>
              {compNames.map((name) => {
                const scores = picked.map((c) => c.competencies?.find((x) => x.name === name)?.score ?? 0);
                const best = Math.max(...scores);
                return (
                  <tr key={name} className="border-b border-border last:border-0 hover:bg-muted/40">
                    <td className="px-5 py-3 font-medium">{name}</td>
                    {scores.map((s, i) => (
                      <td key={i} className="px-5 py-3 text-center">
                        <span className="inline-flex items-center gap-1.5">
                          <ScorePill value={s} />
                          {s === best && <Check className="h-3.5 w-3.5 text-success" />}
                        </span>
                      </td>
                    ))}
                  </tr>
                );
              })}
              <tr className="bg-muted/40 font-semibold">
                <td className="px-5 py-3">Overall</td>
                {picked.map((c) => <td key={c.id} className="px-5 py-3 text-center"><ScorePill value={c.overallScore ?? 0} /></td>)}
              </tr>
              <tr className="border-t border-border">
                <td className="px-5 py-3 text-muted-foreground">Integrity</td>
                {picked.map((c) => (
                  <td key={c.id} className="px-5 py-3 text-center">
                    {(c.integrityScore ?? 0) >= 90 ? <Check className="mx-auto h-4 w-4 text-success" /> : <span className="tabular text-xs">{c.integrityScore}</span>}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-5 py-3 text-muted-foreground">Experience</td>
                {picked.map((c) => <td key={c.id} className="px-5 py-3 text-center tabular">{c.experienceYears} yrs</td>)}
              </tr>
            </tbody>
          </table>
        </div>
      </SectionCard>

      <div className="flex justify-end gap-2">
        <Button variant="outline">Export comparison</Button>
        <Button><Crown className="h-4 w-4" /> Advance {winner.name.split(" ")[0]}</Button>
      </div>
    </div>
  );
}

export default function ComparePage() {
  return (
    <React.Suspense fallback={<div className="p-10 text-center text-sm text-muted-foreground">Loading comparison…</div>}>
      <CompareInner />
    </React.Suspense>
  );
}
