"use client";

/**
 * Job detail — the posting exactly as HR published it, plus the competency
 * rubric the interview scores against. Everything here is the real record from
 * the backend; nothing about a job is invented for display.
 */

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  MapPin, Users, Sparkles, Pencil, Target, Building2, ArrowRight,
  CalendarClock, Award, ListChecks, Trophy, GraduationCap, Gift, AlertTriangle,
  CheckCircle2, CircleDashed, XCircle, PauseCircle, Globe, Rss,
  Check, X, Bookmark,
} from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { SectionCard } from "@/components/shared/section-card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { jobsApi, taApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { LoadProblem } from "@/components/shared/load-problem";
import { withFrom } from "@/lib/nav-context";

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

/** Publication status — the honest answer to "is this advertised?", computed on
 * the backend by the same rule the LinkedIn feed uses (see linkedin_feed.py), so
 * a draft or failed posting can never render here as published. */
type Pub = { state: string; label: string; detail: string; live?: boolean; linkedin_last_crawl?: string };
const PUB_META: Record<string, { variant: "success" | "muted" | "danger" | "warning" | "outline"; icon: any }> = {
  published: { variant: "success", icon: CheckCircle2 },
  careers_only: { variant: "outline", icon: Globe },
  failed: { variant: "danger", icon: XCircle },
  paused: { variant: "warning", icon: PauseCircle },
  unpublished: { variant: "muted", icon: XCircle },
  draft: { variant: "muted", icon: CircleDashed },
};

function PublicationBadge({ pub }: { pub?: Pub }) {
  if (!pub) return null;
  const meta = PUB_META[pub.state] || PUB_META.draft;
  const Icon = meta.icon;
  return (
    <Badge variant={meta.variant} title={pub.detail} className="gap-1.5">
      <Icon className="h-3.5 w-3.5" /> {pub.label}
    </Badge>
  );
}

function agoFromIso(iso?: string) {
  if (!iso) return "";
  const d = new Date(iso); if (isNaN(+d)) return "";
  const mins = Math.floor((Date.now() - +d) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs > 1 ? "s" : ""} ago`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days > 1 ? "s" : ""} ago`;
}

export default function JobDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data: job, isLoading, error, refetch } = useQuery({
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
      <LoadProblem error={error || new Error("404: empty")} what="job" onRetry={() => refetch()}
        back={{ href: "/jobs", label: "Back to jobs" }} />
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
            <Badge variant={isOpen ? "success" : "muted"} title="Requisition status">{job.status || "OPEN"}</Badge>
            <PublicationBadge pub={job.publication} />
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
              <TabsTrigger value="posting">Job Advertisement</TabsTrigger>
              <TabsTrigger value="decision">Hiring Decision</TabsTrigger>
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

            <TabsContent value="decision">
              <HiringDecisionTab jobId={job.job_id} jobTitle={job.title} />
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
          {job.publication && (
            <SectionCard title="Publication" description="Where candidates can find this role">
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <PublicationBadge pub={job.publication} />
                </div>
                <p className="text-sm leading-relaxed text-muted-foreground">{job.publication.detail}</p>
                {job.publication.live && (
                  <div className="flex items-start gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
                    <Rss className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/70" />
                    <span>
                      {job.publication.linkedin_last_crawl
                        ? <>LinkedIn last fetched the job feed <span className="font-medium text-foreground">{agoFromIso(job.publication.linkedin_last_crawl)}</span>. New and changed roles appear at the next crawl.</>
                        : <>LinkedIn pulls the job feed on a schedule — this role will appear at the next crawl. No crawl has been recorded yet.</>}
                    </span>
                  </div>
                )}
              </div>
            </SectionCard>
          )}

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
              ["Pipeline", `/pipeline?job=${job.job_id}`],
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

/* ── Hiring Decision tab ─────────────────────────────────────────────────────
 * Everyone interviewed for this role in one place, with ATS / AI / panel scores
 * side by side, so a hiring manager can decide: Hire, Not selected, or keep for
 * later. The choice is a tag on the candidate (not a stage move) and shows on
 * their pipeline card. */
const DECISIONS = [
  { key: "HIRED", label: "Hire", icon: Check, dot: "bg-emerald-500",
    active: "border-emerald-600 bg-emerald-600 text-white",
    tag: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300", tagLabel: "Hired" },
  { key: "LATER", label: "Consider later", icon: Bookmark, dot: "bg-amber-500",
    active: "border-amber-500 bg-amber-500 text-white",
    tag: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300", tagLabel: "Consider later" },
  { key: "REJECTED", label: "Not selected", icon: X, dot: "bg-rose-500",
    active: "border-rose-600 bg-rose-600 text-white",
    tag: "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300", tagLabel: "Not selected" },
] as const;

const DECISION_STAGE_LABEL: Record<string, string> = {
  SHORTLIST: "Shortlist", INTERVIEW_1: "Moxiv", CULTURE_QUOTIENT: "Culture Quotient",
  INTERVIEW_2: "Panel Interview", OFFER: "Offer", HIRED: "Hired", REJECTED: "Not selected",
};
const dInitials = (n?: string) => (n || "?").split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase();
const recWords = (s?: string) => (s || "").replace(/_/g, " ").toLowerCase();

function DecisionScore({ label, value, rec }: { label: string; value?: number | null; rec?: string }) {
  return (
    <div className="min-w-[76px]">
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="text-sm font-semibold tabular-nums">
        {value == null ? <span className="text-muted-foreground">—</span> : Math.round(value)}
        {value != null && rec && <span className="ml-1 text-[11px] font-normal capitalize text-muted-foreground">{recWords(rec)}</span>}
      </p>
    </div>
  );
}

function HiringDecisionTab({ jobId, jobTitle }: { jobId: string; jobTitle?: string }) {
  const qc = useQueryClient();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["job-decisions", jobId],
    queryFn: () => taApi.jobDecisions(jobId) as Promise<any>,
  });
  const decide = useMutation({
    mutationFn: ({ cid, decision }: { cid: string; decision: string | null }) => taApi.setDecision(cid, decision),
    onMutate: async ({ cid, decision }) => {
      await qc.cancelQueries({ queryKey: ["job-decisions", jobId] });
      const prev = qc.getQueryData<any>(["job-decisions", jobId]);
      if (prev) qc.setQueryData(["job-decisions", jobId], {
        ...prev,
        candidates: prev.candidates.map((c: any) => c.candidate_id === cid ? { ...c, hiring_decision: decision } : c),
      });
      return { prev };
    },
    onError: (e: any, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["job-decisions", jobId], ctx.prev);
      toast.error(String(e?.message || e).replace(/^\d+:\s*/, ""));
    },
    onSuccess: (_d, v) => {
      const d = DECISIONS.find((x) => x.key === v.decision);
      toast.success(d ? `Marked ${d.tagLabel.toLowerCase()}.` : "Decision cleared.");
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["job-decisions", jobId] });
      qc.invalidateQueries({ queryKey: ["ta-pipeline"] });
    },
  });

  if (isLoading) return <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28 w-full rounded-xl" />)}</div>;
  if (isError) return (
    <div className="flex flex-col items-center gap-3 py-10 text-sm text-muted-foreground">
      <p>Couldn&apos;t load the interviewed candidates.</p>
      <Button size="sm" variant="outline" onClick={() => refetch()}>Retry</Button>
    </div>
  );

  const people: any[] = data?.candidates || [];
  if (!people.length) {
    return (
      <SectionCard title="Hiring decision"
        description="Everyone interviewed for this role, side by side, so you can decide who to hire, reject, or keep for later.">
        <p className="py-8 text-center text-sm text-muted-foreground">
          No one has been interviewed for this role yet. Candidates appear here once they reach the AI interview or the panel.
        </p>
      </SectionCard>
    );
  }
  const counts = DECISIONS.map((d) => ({ ...d, n: people.filter((p) => p.hiring_decision === d.key).length }));

  return (
    <SectionCard title="Hiring decision"
      description="Everyone interviewed for this role, side by side. Decide who to hire, reject, or keep for later — your choice shows as a tag on their pipeline card.">
      <div className="mb-4 flex flex-wrap gap-2">
        <Badge variant="muted">{people.length} interviewed</Badge>
        {counts.filter((c) => c.n > 0).map((c) => (
          <Badge key={c.key} variant="outline" className="gap-1.5">
            <span className={cn("h-1.5 w-1.5 rounded-full", c.dot)} />{c.tagLabel} {c.n}
          </Badge>
        ))}
      </div>
      <div className="space-y-3">
        {people.map((p) => {
          const busy = decide.isPending && decide.variables?.cid === p.candidate_id;
          const current = DECISIONS.find((x) => x.key === p.hiring_decision);
          return (
            <div key={p.candidate_id} className="rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{dInitials(p.name)}</span>
                  <div className="min-w-0">
                    <Link href={withFrom(`/candidates/${p.candidate_id}`, `/jobs/${jobId}`, jobTitle || "the job")} className="font-medium hover:text-primary">{p.name}</Link>
                    <p className="truncate text-xs text-muted-foreground">
                      {[p.current_title, DECISION_STAGE_LABEL[p.stage] || p.stage].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                </div>
                {current && (
                  <span className={cn("inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold", current.tag)}>
                    {current.tagLabel}
                  </span>
                )}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border pt-3">
                <DecisionScore label="ATS fit" value={p.ats_fit} />
                <DecisionScore label="AI interview" value={p.ai_score} rec={p.ai_recommendation} />
                <DecisionScore label="Panel" value={p.panel_score} rec={p.panel_recommendation} />
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {DECISIONS.map((d) => {
                  const on = p.hiring_decision === d.key;
                  const Icon = d.icon;
                  return (
                    <button key={d.key} disabled={busy} type="button"
                      onClick={() => decide.mutate({ cid: p.candidate_id, decision: on ? null : d.key })}
                      className={cn("inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50",
                        on ? d.active : "border-border text-muted-foreground hover:bg-muted hover:text-foreground")}>
                      <Icon className="h-3.5 w-3.5" /> {d.label}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </SectionCard>
  );
}
