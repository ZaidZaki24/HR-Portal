"use client";

/**
 * Job detail — the posting exactly as HR published it, plus the competency
 * rubric the interview scores against. Everything here is the real record from
 * the backend; nothing about a job is invented for display.
 */

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  MapPin, Users, Sparkles, Pencil, Target, Building2, ArrowRight,
  CalendarClock, Award, ListChecks, Trophy, GraduationCap, Gift, AlertTriangle,
} from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { jobsApi } from "@/lib/api";

function BulletCard({ title, icon: Icon, items, description }: {
  title: string; icon: any; items?: string[]; description?: string;
}) {
  if (!items?.length) return null;
  return (
    <SectionCard title={title} description={description}>
      <ul className="space-y-2.5">
        {items.map((item, i) => (
          <li key={i} className="flex gap-2.5">
            <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/70" />
            <span className="text-sm leading-relaxed text-muted-foreground">{item}</span>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

export default function JobDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data: job, isLoading, error } = useQuery({
    queryKey: ["job", id],
    queryFn: () => jobsApi.get(id) as Promise<any>,
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error || !job?.job_id) {
    return (
      <Card className="flex flex-col items-center gap-3 p-12 text-center">
        <AlertTriangle className="h-9 w-9 text-amber-400" />
        <h2 className="text-lg font-semibold">Job not found</h2>
        <p className="text-sm text-muted-foreground">
          This job doesn&apos;t exist, or it belongs to another organization.
        </p>
        <Button variant="outline" asChild><Link href="/jobs">Back to jobs</Link></Button>
      </Card>
    );
  }

  const comps: any[] = job.competencies || [];
  const totalWeight = comps.reduce((s, c) => s + (Number(c.weightage) || 0), 0);
  const isOpen = (job.status || "OPEN").toUpperCase() === "OPEN";

  // A closing date that's already passed is worth flagging — the role is still
  // OPEN in the record but candidates shouldn't be applying.
  const closed = job.last_date_to_apply
    ? new Date(job.last_date_to_apply) < new Date(new Date().toDateString())
    : false;

  return (
    <div className="space-y-6 pb-10">
      <Breadcrumbs items={[
        { label: "Home", href: "/dashboard" },
        { label: "Jobs", href: "/jobs" },
        { label: job.title },
      ]} />

      {/* Header */}
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-6 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{job.title}</h1>
            <Badge variant={isOpen ? "success" : "muted"}>{job.status || "OPEN"}</Badge>
            {job.grade_level && <Badge variant="outline">Grade {job.grade_level}</Badge>}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-muted-foreground">
            {job.department && (
              <span className="flex items-center gap-1.5"><Building2 className="h-3.5 w-3.5" />{job.department}</span>
            )}
            {job.location && (
              <span className="flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5" />{job.location}</span>
            )}
            {job.work_model && <Badge variant="muted" className="capitalize">{job.work_model}</Badge>}
            {job.experience_level && (
              <span className="flex items-center gap-1.5"><Award className="h-3.5 w-3.5" />{job.experience_level}</span>
            )}
            {job.last_date_to_apply && (
              <span className={`flex items-center gap-1.5 ${closed ? "text-amber-500" : ""}`}>
                <CalendarClock className="h-3.5 w-3.5" />
                {closed ? "Closed " : "Apply by "}{job.last_date_to_apply}
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" asChild>
            <Link href={`/candidates?job=${job.job_id}`}><Users className="h-4 w-4" /> Candidates</Link>
          </Button>
          <Button asChild>
            <Link href={`/jobs/${job.job_id}/competencies`}><Pencil className="h-4 w-4" /> Edit</Link>
          </Button>
        </div>
      </div>

      {comps.length === 0 && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <div>
            <p className="text-sm font-medium">No competency framework</p>
            <p className="text-xs text-muted-foreground">
              The evaluator scores only against competencies. Without them this role&apos;s
              interviews can&apos;t produce a competency score.{" "}
              <Link href={`/jobs/${job.job_id}/competencies`} className="text-primary underline">Add them now</Link>.
            </p>
          </div>
        </div>
      )}

      {/* stat row */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {([
          ["Responsibilities", job.key_responsibilities?.length ?? 0],
          ["Requirements", job.requirements?.length ?? 0],
          ["Competencies", comps.length],
          ["Questions", job.total_questions ?? "—"],
        ] as [string, any][]).map(([l, v]) => (
          <Card key={l} className="p-4">
            <p className="text-sm text-muted-foreground">{l}</p>
            <p className="tabular mt-1 text-2xl font-semibold">{v}</p>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Tabs defaultValue="posting">
            <TabsList className="w-full justify-start overflow-x-auto">
              <TabsTrigger value="posting">Posting</TabsTrigger>
              <TabsTrigger value="competencies">Competencies</TabsTrigger>
              <TabsTrigger value="skills">Skills</TabsTrigger>
            </TabsList>

            <TabsContent value="posting" className="space-y-5">
              {job.description && (
                <SectionCard title="Job Description" description="Authored by HR — not AI-generated">
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                    {job.description}
                  </p>
                </SectionCard>
              )}
              <BulletCard
                title="Key Responsibilities" icon={ListChecks}
                items={job.key_responsibilities}
                description="What this person owns — the interview builds scenarios from these"
              />
              <BulletCard
                title="Key Deliverables" icon={Trophy}
                items={job.key_deliverables}
                description="What success looks like in the role"
              />
              <BulletCard
                title="Requirements" icon={Target}
                items={job.requirements}
                description="Cross-checked against every candidate's CV"
              />
              <BulletCard
                title="Experience & Educational Requirements" icon={GraduationCap}
                items={job.experience_education}
              />
              {job.benefits && (
                <SectionCard title="Benefits" description="Shown to candidates — not used for scoring">
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                    {job.benefits}
                  </p>
                </SectionCard>
              )}
            </TabsContent>

            <TabsContent value="competencies">
              <SectionCard
                title="Competency Framework"
                description="The only yardstick the evaluator scores against"
                actions={
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/jobs/${job.job_id}/competencies`}><Target className="h-4 w-4" /> Edit</Link>
                  </Button>
                }
              >
                {comps.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    No competencies defined yet.
                  </p>
                ) : (
                  <div className="space-y-5">
                    {comps.map((c) => (
                      <div key={c.competency_id} className="space-y-1.5">
                        <div className="flex items-center gap-4">
                          <span className="flex-1 text-sm font-medium">{c.competency}</span>
                          <Badge variant="muted">weight {c.weightage}</Badge>
                          <Badge variant="outline">pass {c.pass_threshold}</Badge>
                        </div>
                        <Progress
                          value={totalWeight ? (Number(c.weightage) / totalWeight) * 100 : 0}
                          className="h-1.5"
                        />
                        {c.rubric && (
                          <p className="text-xs leading-relaxed text-muted-foreground">{c.rubric}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>
            </TabsContent>

            <TabsContent value="skills">
              <div className="grid gap-5 sm:grid-cols-2">
                <SectionCard title="Required Skills" description="Probed hard in the interview">
                  <div className="flex flex-wrap gap-2">
                    {(job.required_skills || []).length
                      ? job.required_skills.map((s: string) => <Badge key={s} variant="secondary">{s}</Badge>)
                      : <p className="text-xs text-muted-foreground">None listed.</p>}
                  </div>
                </SectionCard>
                <SectionCard title="Preferred Skills">
                  <div className="flex flex-wrap gap-2">
                    {(job.preferred_skills || []).length
                      ? job.preferred_skills.map((s: string) => <Badge key={s} variant="outline">{s}</Badge>)
                      : <p className="text-xs text-muted-foreground">None listed.</p>}
                  </div>
                </SectionCard>
              </div>
            </TabsContent>
          </Tabs>
        </div>

        {/* Rail */}
        <div className="space-y-5">
          <SectionCard title="Details">
            <dl className="space-y-2.5 text-sm">
              {([
                ["Grade level", job.grade_level],
                ["Location", job.location],
                ["Last date to apply", job.last_date_to_apply],
                ["Experience", job.experience_level],
                ["Domain", job.technical_domain],
                ["Hiring manager", job.hiring_manager],
                ["Created", (job.created_at || "").slice(0, 10)],
              ] as [string, string][]).filter(([, v]) => v).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="shrink-0 text-muted-foreground">{k}</dt>
                  <dd className="text-right font-medium">{v}</dd>
                </div>
              ))}
            </dl>
          </SectionCard>

          <div className="rounded-xl border border-secondary/20 bg-secondary/5 p-4">
            <div className="flex items-start gap-2.5">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-secondary" />
              <div>
                <p className="text-sm font-medium">AI configuration</p>
                <p className="text-xs text-muted-foreground">
                  {job.total_questions} questions in{" "}
                  {job.language === "ur-PK" ? "Urdu" : "English"}. Q1 introduces;
                  the rest are scenarios generated from this JD and each candidate&apos;s own CV,
                  calibrated to {job.experience_level || "their experience"}.
                </p>
              </div>
            </div>
          </div>

          <SectionCard title="Configuration">
            {([
              ["Competencies", `/jobs/${job.job_id}/competencies`],
              ["Pipeline", `/jobs/${job.job_id}/pipeline`],
            ] as [string, string][]).map(([l, href]) => (
              <Link key={l} href={href}
                className="flex items-center justify-between rounded-lg px-2 py-2 text-sm hover:bg-muted">
                <span>{l}</span><ArrowRight className="h-4 w-4 text-muted-foreground" />
              </Link>
            ))}
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
