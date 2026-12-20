"use client";

import Link from "next/link";
import { useParams, notFound } from "next/navigation";
import { ArrowLeft, Radio, FileText, Sparkles, ShieldCheck, Clock, Globe } from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { SectionCard } from "@/components/shared/section-card";
import { ScoreRing } from "@/components/shared/score-ring";
import { InterviewStatusBadge } from "@/components/shared/status-badge";
import { UserCell } from "@/components/shared/user-cell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { sessionById } from "@/lib/data/interviews";

export default function InterviewSessionPage() {
  const { id } = useParams<{ id: string }>();
  const s = sessionById(id);
  if (!s) return notFound();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Breadcrumbs items={[{ label: "Home", href: "/dashboard" }, { label: "Interviews", href: "/interviews" }, { label: s.candidateName }]} />
        <Button variant="ghost" size="sm" asChild><Link href="/interviews"><ArrowLeft className="h-4 w-4" /> Back</Link></Button>
      </div>

      <Card className="p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-4">
            <UserCell name={s.candidateName} subtitle={s.jobTitle} size="lg" />
            <InterviewStatusBadge status={s.status} />
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
            <span className="flex items-center gap-1.5"><Clock className="h-4 w-4" />{new Date(s.scheduledAt).toLocaleString()}</span>
            <span className="flex items-center gap-1.5"><Globe className="h-4 w-4" />{s.language}</span>
            <span>{s.duration} min</span>
          </div>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <SectionCard title="Session Summary">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {[["Progress", `${s.progress}%`], ["Integrity", s.integrityScore ?? "—"], ["Score", s.overallScore ?? "—"], ["Flags", s.flags]].map(([k, v]) => (
                <div key={k as string} className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">{k}</p><p className="tabular mt-1 text-xl font-semibold">{v}</p></div>
              ))}
            </div>
          </SectionCard>
          <div className="grid gap-3 sm:grid-cols-2">
            {s.status === "live" && <Button asChild><Link href={`/interviews/${s.id}/monitor`}><Radio className="h-4 w-4" /> Live monitor</Link></Button>}
            <Button variant="outline" asChild><Link href={`/interviews/${s.id}/transcript`}><FileText className="h-4 w-4" /> Transcript</Link></Button>
            {s.overallScore && <Button variant="outline" asChild><Link href={`/evaluation/${s.candidateId}`}><Sparkles className="h-4 w-4" /> Evaluation</Link></Button>}
            <Button variant="outline" asChild><Link href={`/integrity/${s.id}`}><ShieldCheck className="h-4 w-4" /> Integrity report</Link></Button>
          </div>
        </div>
        <div className="space-y-6">
          {s.overallScore && (
            <Card className="p-5 text-center">
              <p className="mb-3 text-sm font-medium text-muted-foreground">Overall Score</p>
              <div className="flex justify-center"><ScoreRing value={s.overallScore} size={110} strokeWidth={9} /></div>
            </Card>
          )}
          <SectionCard title="Candidate"><Button variant="outline" className="w-full" asChild><Link href={`/candidates/${s.candidateId}`}>View full profile</Link></Button></SectionCard>
        </div>
      </div>
    </div>
  );
}
