"use client";

/**
 * The evaluation tab: everything a recruiter needs to make the call on one
 * candidate, from one API call (/results/{id}/report).
 *
 * Nothing here is a bare number — every score carries the AI's reasoning and a
 * transcript quote that proves it, because a score a recruiter can't justify to
 * a hiring manager is worthless.
 */

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft, Sparkles, CheckCircle2, AlertTriangle, ShieldCheck, ShieldAlert,
  Quote, FileText, Video, TrendingUp, Target, XCircle, HelpCircle,
  MessageSquare, Download, Scale,
} from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { SectionCard } from "@/components/shared/section-card";
import { ScoreRing } from "@/components/shared/score-ring";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { RadarComparison } from "@/components/charts";
import { resultsApi } from "@/lib/api";
import { LoadProblem } from "@/components/shared/load-problem";
import { useReturnTo } from "@/lib/nav-context";
import { cn } from "@/lib/utils";

// ── presentation helpers ───────────────────────────────────────────────────
const DIMENSION_LABELS: Record<string, string> = {
  technical_depth: "Technical Depth",
  correctness: "Correctness",
  reasoning: "Reasoning",
  communication: "Communication",
  confidence: "Confidence",
  problem_solving: "Problem Solving",
};

const RECO_STYLE: Record<string, string> = {
  STRONG_HIRE: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  SHORTLIST: "bg-plum-500/15 text-plum-400 border-plum-500/30",
  REVIEW: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  WEAK_FIT: "bg-orange-500/15 text-orange-400 border-orange-500/30",
  REJECT: "bg-rose-500/15 text-rose-400 border-rose-500/30",
};

const VERDICT_STYLE: Record<string, string> = {
  STRONG: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  SOLID: "bg-plum-500/15 text-plum-400 border-plum-500/30",
  PARTIAL: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  WEAK: "bg-orange-500/15 text-orange-400 border-orange-500/30",
  NO_ANSWER: "bg-rose-500/15 text-rose-400 border-rose-500/30",
  VERIFIED: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  PARTIALLY_VERIFIED: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  UNVERIFIED: "bg-slate-500/15 text-slate-400 border-slate-500/30",
  CONTRADICTED: "bg-rose-500/15 text-rose-400 border-rose-500/30",
};

const scoreTone = (v: number) =>
  v >= 80 ? "text-emerald-400" : v >= 65 ? "text-plum-400" : v >= 50 ? "text-amber-400" : "text-rose-400";

const pretty = (s: string) => (s || "").replace(/_/g, " ");

function Evidence({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <figure className="mt-2 flex gap-2 rounded-lg border-l-2 border-primary/50 bg-muted/40 p-2.5">
      <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary/70" />
      <blockquote className="text-xs italic leading-relaxed text-muted-foreground">{children}</blockquote>
    </figure>
  );
}

export default function EvaluationReportPage() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["report", id],
    queryFn: () => resultsApi.report(id) as Promise<any>,
    retry: false,
  });
  // Where "back" goes: the page that opened this one (?from=), else the
  // candidate this report belongs to, else the candidates list.
  const from = useReturnTo({ href: "", label: "" });

  if (isLoading) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  const candId = data?.candidate?.candidate_id;
  const back = from.href
    ? { href: from.href, label: `Back to ${from.label}` }
    : candId ? { href: `/candidates/${candId}`, label: "Back to the candidate" }
    : { href: "/candidates", label: "Back to candidates" };

  if (error || !data?.result) {
    return (
      <div className="p-6">
        <LoadProblem error={error || new Error("404: empty")} what="assessment report" onRetry={() => refetch()} back={back}
          notFoundText={{
            title: "This assessment has no report yet",
            body: "Either the candidate hasn't finished the interview, or it is still being scored (this takes a few minutes after it ends). The candidate's AI Interview tab shows where it stands.",
          }} />
      </div>
    );
  }

  const r = data.result;
  const cand = data.candidate || {};
  const job = data.job || {};
  const integ = data.integrity || {};
  const bd = r.score_breakdown || {};
  const cv = r.cv_authenticity || {};
  const dims: Record<string, any> = r.dimension_scores || {};
  const comps: Record<string, any> = r.competency_scores || {};
  const weights = data.weights || {};

  const radar = Object.entries(dims).map(([k, v]: any) => ({
    subject: DIMENSION_LABELS[k] ?? k,
    score: v?.score ?? 0,
  }));

  const integrityScore = integ.integrity_score ?? r.integrity_score;
  const flagLevel = integ.flag_level ?? r.integrity_flag_level ?? "UNKNOWN";
  const cheated = flagLevel === "HIGH" || flagLevel === "MEDIUM";
  const events: any[] = integ.events || [];
  const counts: Record<string, number> = integ.event_counts || {};

  return (
    <div className="space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Breadcrumbs
          items={[
            { label: "Candidates", href: "/candidates" },
            ...(cand.candidate_id ? [{ label: cand.name || "Candidate", href: `/candidates/${cand.candidate_id}` }] : []),
            { label: "Assessment report" },
          ]}
        />
        <Link href={back.href} className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden /> {back.label}
        </Link>
      </div>

      {/* ── headline ─────────────────────────────────────────────────────── */}
      <div data-tour="eval-report">
      <SectionCard>
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center">
          <div className="flex items-center gap-5">
            <ScoreRing value={r.overall_score ?? 0} size={104} label="Final" />
            <div className="space-y-1.5">
              <h1 className="text-2xl font-semibold tracking-tight">{cand.name || "Candidate"}</h1>
              <p className="text-sm text-muted-foreground">
                {job.title || "—"} · {cand.cnic ? `CNIC ${cand.cnic}` : ""}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Badge variant="outline" className={cn("border font-semibold", RECO_STYLE[r.recommendation])}>
                  {pretty(r.recommendation)}
                </Badge>
                <Badge variant="outline" className="text-xs">
                  {r.recommendation_confidence} confidence
                </Badge>
                {integrityScore != null && (
                  <Badge
                    variant="outline"
                    className={cn(
                      "border text-xs",
                      cheated
                        ? "border-rose-500/30 bg-rose-500/10 text-rose-400"
                        : "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
                    )}
                  >
                    {cheated ? <ShieldAlert className="mr-1 h-3 w-3" /> : <ShieldCheck className="mr-1 h-3 w-3" />}
                    Integrity {integrityScore} · {flagLevel} risk
                  </Badge>
                )}
              </div>
            </div>
          </div>

          {/* how the final score was built — the recruiter can audit the math */}
          <div className="flex-1 space-y-2.5 lg:max-w-md lg:border-l lg:border-border lg:pl-6">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Scale className="h-3.5 w-3.5" /> How this score was calculated
            </div>
            {[
              { k: "competencies", label: "Competencies (JD rubric)", w: weights.competencies },
              { k: "dimensions", label: "Dimensions (6 axes)", w: weights.dimensions },
              { k: "cv_authenticity", label: "CV authenticity", w: weights.cv_authenticity },
            ].map((row) => {
              const cell = bd[row.k] || {};
              return (
                <div key={row.k} className="space-y-1">
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="text-muted-foreground">
                      {row.label} <span className="opacity-60">· {row.w}%</span>
                    </span>
                    <span className={cn("font-mono font-semibold", scoreTone(cell.score ?? 0))}>
                      {cell.score ?? 0}
                    </span>
                  </div>
                  <Progress value={cell.score ?? 0} className="h-1" />
                </div>
              );
            })}
            <div className="flex items-baseline justify-between border-t border-border pt-2 text-sm">
              <span className="font-medium">Final score</span>
              <span className="font-mono text-lg font-bold">{r.overall_score}</span>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Integrity is scored separately and never changes this number — it only limits
              how far a flagged candidate can auto-advance.
            </p>
          </div>
        </div>

        {!!(r.gates_applied?.length) && (
          <div className="mt-5 space-y-1.5 rounded-lg border border-amber-500/25 bg-amber-500/5 p-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-400">
              <AlertTriangle className="h-3.5 w-3.5" /> Rules applied to this recommendation
            </div>
            {r.gates_applied.map((g: string, i: number) => (
              <p key={i} className="text-xs text-muted-foreground">· {g}</p>
            ))}
          </div>
        )}
      </SectionCard>
      </div>

      <Tabs defaultValue="summary">
        <TabsList>
          <TabsTrigger value="summary" data-tour="eval-tab-summary">Summary</TabsTrigger>
          <TabsTrigger value="scores" data-tour="eval-tab-scores">Score breakdown</TabsTrigger>
          <TabsTrigger value="behaviour" data-tour="eval-tab-behaviour">Behaviour</TabsTrigger>
          <TabsTrigger value="responses" data-tour="eval-tab-responses">Answer analysis</TabsTrigger>
          <TabsTrigger value="cv" data-tour="eval-tab-cv">CV verification</TabsTrigger>
          <TabsTrigger value="integrity" data-tour="eval-tab-integrity">Integrity</TabsTrigger>
          <TabsTrigger value="transcript" data-tour="eval-tab-transcript">Transcript</TabsTrigger>
          <TabsTrigger value="recording">Recording</TabsTrigger>
        </TabsList>

        {/* ── SUMMARY ────────────────────────────────────────────────────── */}
        <TabsContent value="summary" data-tour="eval-summary" className="mt-4 space-y-4">
          {r.interview_summary && (
            <SectionCard title="What happened in this interview" description="A factual recap of the session">
              <p className="text-sm leading-relaxed text-muted-foreground">{r.interview_summary}</p>
            </SectionCard>
          )}

          <SectionCard title="Overall assessment" description="AI evaluator's verdict on this candidate">
            <div className="flex gap-3">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <p className="text-sm leading-relaxed text-muted-foreground">{r.evaluator_summary}</p>
            </div>
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Strengths" description="Each one proved by what they actually said">
              <div className="space-y-4">
                {(r.strengths || []).map((s: any, i: number) => (
                  <div key={i}>
                    <div className="flex gap-2">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                      <p className="text-sm font-medium">{s.point}</p>
                    </div>
                    <Evidence>{s.evidence}</Evidence>
                  </div>
                ))}
              </div>
            </SectionCard>

            <SectionCard title="Weaknesses" description="And what each would cost the team">
              <div className="space-y-4">
                {(r.weaknesses || []).map((w: any, i: number) => (
                  <div key={i}>
                    <div className="flex gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                      <p className="text-sm font-medium">{w.point}</p>
                    </div>
                    {w.impact && (
                      <p className="ml-6 mt-1 text-xs text-amber-400/80">Impact: {w.impact}</p>
                    )}
                    <Evidence>{w.evidence}</Evidence>
                  </div>
                ))}
              </div>
            </SectionCard>
          </div>

          {!!(r.department_value?.best_fit_area) && (
            <SectionCard title="Where this person adds value" description="Best-fit placement, argued from their answers">
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <Target className="h-4 w-4 text-primary" />
                  <span className="text-sm font-semibold">{r.department_value.best_fit_area}</span>
                </div>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {r.department_value.value_description}
                </p>
                <Evidence>{r.department_value.evidence}</Evidence>
                {!!(r.department_value.ramp_up_needed?.length) && (
                  <div className="pt-1">
                    <p className="mb-1.5 text-xs font-medium text-muted-foreground">Would need to ramp up on:</p>
                    <div className="flex flex-wrap gap-1.5">
                      {r.department_value.ramp_up_needed.map((x: string, i: number) => (
                        <Badge key={i} variant="secondary" className="text-xs font-normal">{x}</Badge>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </SectionCard>
          )}

          {!!(r.improvements?.length) && (
            <SectionCard title="How they could improve" description="Actionable, specific to this person">
              <div className="space-y-4">
                {r.improvements.map((im: any, i: number) => (
                  <div key={i}>
                    <div className="flex gap-2">
                      <TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-plum-400" />
                      <div>
                        <p className="text-sm font-medium">{im.area}</p>
                        <p className="mt-0.5 text-sm text-muted-foreground">{im.recommendation}</p>
                      </div>
                    </div>
                    <Evidence>{im.evidence}</Evidence>
                  </div>
                ))}
              </div>
            </SectionCard>
          )}

          {!!(r.risk_flags?.length) && (
            <SectionCard title="Risk flags">
              <div className="space-y-2">
                {r.risk_flags.map((f: string, i: number) => (
                  <div key={i} className="flex gap-2 rounded-lg border border-rose-500/25 bg-rose-500/5 p-2.5">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                    <p className="text-xs text-muted-foreground">{f}</p>
                  </div>
                ))}
              </div>
            </SectionCard>
          )}
        </TabsContent>

        {/* ── SCORES ─────────────────────────────────────────────────────── */}
        <TabsContent value="scores" data-tour="eval-scores" className="mt-4 space-y-4">
          <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
            <SectionCard title="The six dimensions" description="Every score with the AI's reasoning and its proof"
              explain="Each of the six scoring dimensions with the AI's score, its reasoning, and a direct quote as proof — plus what worked and what didn't for that dimension.">
              <div className="space-y-5">
                {Object.entries(dims).map(([key, d]: any) => (
                  <div key={key} className="border-b border-border pb-5 last:border-0 last:pb-0">
                    <div className="mb-1.5 flex items-baseline justify-between">
                      <span className="text-sm font-semibold">{DIMENSION_LABELS[key] ?? key}</span>
                      <span className={cn("font-mono text-lg font-bold", scoreTone(d.score))}>{d.score}</span>
                    </div>
                    <Progress value={d.score} className="h-1.5" />
                    <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">{d.description}</p>
                    <Evidence>{d.evidence}</Evidence>

                    {(d.what_worked?.length || d.what_didnt?.length) ? (
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        {!!d.what_worked?.length && (
                          <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-2.5">
                            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-400">
                              What worked
                            </p>
                            {d.what_worked.map((x: string, i: number) => (
                              <p key={i} className="text-xs leading-relaxed text-muted-foreground">· {x}</p>
                            ))}
                          </div>
                        )}
                        {!!d.what_didnt?.length && (
                          <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 p-2.5">
                            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-rose-400">
                              What didn&apos;t
                            </p>
                            {d.what_didnt.map((x: string, i: number) => (
                              <p key={i} className="text-xs leading-relaxed text-muted-foreground">· {x}</p>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </SectionCard>

            <div className="space-y-4">
              <SectionCard title="Dimension profile"
                explain="A radar of the six scoring dimensions at a glance — the further each spoke reaches, the stronger the candidate scored there. Same data as the list beside it, shaped so strengths and gaps pop out instantly.">
                <RadarComparison data={radar} series={[{ key: "score", color: "hsl(var(--primary))", label: "Score" }]} height={280} />
              </SectionCard>
            </div>
          </div>

          <SectionCard
            title="Competencies"
            description="Scored only against the rubric HR defined for this role"
            explain="The role-specific competencies HR defined, each scored against its own pass threshold and weighting. Anything below threshold is flagged, with the evidence the score was based on."
          >
            <div className="space-y-5">
              {Object.entries(comps).map(([cid, c]: any) => {
                const failed = c.score < (c.pass_threshold ?? 50);
                return (
                  <div key={cid} className="border-b border-border pb-5 last:border-0 last:pb-0">
                    <div className="mb-1.5 flex items-baseline justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold">{c.competency || cid}</span>
                        <Badge variant="secondary" className="text-[10px] font-normal">
                          weight {c.weightage}
                        </Badge>
                        {failed && (
                          <Badge variant="outline" className="border-rose-500/30 bg-rose-500/10 text-[10px] text-rose-400">
                            below threshold {c.pass_threshold}
                          </Badge>
                        )}
                      </div>
                      <span className={cn("font-mono text-lg font-bold", scoreTone(c.score))}>{c.score}</span>
                    </div>
                    <Progress value={c.score} className="h-1.5" />
                    <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">{c.reason}</p>
                    <Evidence>{c.evidence_ref}</Evidence>
                  </div>
                );
              })}
            </div>
          </SectionCard>
        </TabsContent>

        {/* ── BEHAVIOUR ──────────────────────────────────────────────────── */}
        <TabsContent value="behaviour" data-tour="eval-behaviour" className="mt-4 space-y-4">
          {(() => {
            const b = r.behavioural_assessment || {};
            const traits: [string, string][] = [
              ["engagement", "Engagement"], ["composure", "Composure"],
              ["professionalism", "Professionalism"], ["honesty", "Honesty"],
              ["coachability", "Coachability"],
            ];
            const ratingCls: Record<string, string> = {
              HIGH: "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
              MEDIUM: "border-amber-500/30 bg-amber-500/10 text-amber-400",
              LOW: "border-rose-500/30 bg-rose-500/10 text-rose-400",
            };
            return (
              <>
                {b.summary && (
                  <SectionCard title="How they conducted themselves" description="Behaviour in the room — separate from what they knew">
                    <p className="text-sm leading-relaxed text-muted-foreground">{b.summary}</p>
                  </SectionCard>
                )}
                <SectionCard title="Behavioural signals" description="Each rating backed by what they actually said">
                  <div className="space-y-4">
                    {traits.map(([key, label]) => {
                      const t = b[key] || {};
                      return (
                        <div key={key} className="border-b border-border pb-4 last:border-0 last:pb-0">
                          <div className="flex items-center gap-2.5">
                            <span className="text-sm font-semibold">{label}</span>
                            <Badge variant="outline" className={cn("border text-[10px]", ratingCls[t.rating] || "")}>
                              {t.rating || "—"}
                            </Badge>
                          </div>
                          {t.note && <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{t.note}</p>}
                          <Evidence>{t.evidence}</Evidence>
                        </div>
                      );
                    })}
                  </div>
                </SectionCard>
              </>
            );
          })()}
        </TabsContent>

        {/* ── RESPONSES ──────────────────────────────────────────────────── */}
        <TabsContent value="responses" data-tour="eval-responses" className="mt-4">
          <SectionCard
            title="Answer-by-answer analysis"
            description="How the AI read each individual response"
          >
            {(r.per_response || []).length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No per-answer analysis was produced for this interview.
              </p>
            ) : (
              <div className="space-y-4">
                {r.per_response.map((p: any) => (
                  <Card key={p.question_number} className="p-4">
                    <div className="mb-2 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                          {p.question_number}
                        </span>
                        <p className="text-sm font-medium leading-relaxed">{p.question}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Badge variant="outline" className={cn("border text-[10px]", VERDICT_STYLE[p.verdict])}>
                          {pretty(p.verdict)}
                        </Badge>
                        <span className={cn("font-mono text-sm font-bold", scoreTone(p.score))}>{p.score}</span>
                      </div>
                    </div>
                    <p className="ml-9 text-sm leading-relaxed text-muted-foreground">{p.analysis}</p>
                    <div className="ml-9"><Evidence>{p.quote}</Evidence></div>
                    {p.red_flag && (
                      <div className="ml-9 mt-2 flex gap-2 rounded-lg border border-rose-500/25 bg-rose-500/5 p-2.5">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                        <p className="text-xs text-muted-foreground">{p.red_flag}</p>
                      </div>
                    )}
                  </Card>
                ))}
              </div>
            )}
          </SectionCard>
        </TabsContent>

        {/* ── CV VERIFICATION ────────────────────────────────────────────── */}
        <TabsContent value="cv" data-tour="eval-cv" className="mt-4 space-y-4">
          <SectionCard
            title="Does the candidate actually know their own CV?"
            description="The questions were built from their CV, so their answers are the evidence"
          >
            <div className="mb-4 flex items-center gap-4">
              <ScoreRing value={cv.score ?? 0} size={80} label="CV" />
              <div className="space-y-1.5">
                <Badge variant="outline" className={cn("border font-semibold", VERDICT_STYLE[cv.verdict])}>
                  {pretty(cv.verdict)}
                </Badge>
                <p className="text-xs text-muted-foreground">
                  Worth {weights.cv_authenticity}% of the final score
                </p>
              </div>
            </div>
            <p className="text-sm leading-relaxed text-muted-foreground">{cv.description}</p>
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-3">
            <SectionCard title="Verified" description="Backed by lived detail">
              <div className="space-y-3">
                {(cv.verified_claims || []).length === 0 && (
                  <p className="text-xs text-muted-foreground">None.</p>
                )}
                {(cv.verified_claims || []).map((c: any, i: number) => (
                  <div key={i}>
                    <div className="flex gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <p className="text-xs font-medium">{c.claim}</p>
                    </div>
                    <Evidence>{c.evidence}</Evidence>
                  </div>
                ))}
              </div>
            </SectionCard>

            <SectionCard title="Unverified" description="Untested — not an accusation">
              <div className="space-y-3">
                {(cv.unverified_claims || []).length === 0 && (
                  <p className="text-xs text-muted-foreground">None.</p>
                )}
                {(cv.unverified_claims || []).map((c: any, i: number) => (
                  <div key={i}>
                    <div className="flex gap-2">
                      <HelpCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                      <p className="text-xs font-medium">{c.claim}</p>
                    </div>
                    <p className="ml-5.5 mt-1 text-xs text-muted-foreground">{c.reason}</p>
                  </div>
                ))}
              </div>
            </SectionCard>

            <SectionCard title="Contradicted" description="Conflicts with their own answers">
              <div className="space-y-3">
                {(cv.contradicted_claims || []).length === 0 && (
                  <p className="text-xs text-muted-foreground">None.</p>
                )}
                {(cv.contradicted_claims || []).map((c: any, i: number) => (
                  <div key={i}>
                    <div className="flex gap-2">
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                      <p className="text-xs font-medium">{c.claim}</p>
                    </div>
                    <Evidence>{c.evidence}</Evidence>
                  </div>
                ))}
              </div>
            </SectionCard>
          </div>
        </TabsContent>

        {/* ── INTEGRITY ──────────────────────────────────────────────────── */}
        <TabsContent value="integrity" data-tour="eval-integrity" className="mt-4 space-y-4">
          <SectionCard
            title="Was this a cheating case?"
            description="Scored separately from ability — it flags, it never auto-rejects"
          >
            <div className="flex flex-wrap items-center gap-6">
              <ScoreRing value={integrityScore ?? 100} size={88} label="Integrity" />
              <div className="space-y-2">
                <Badge
                  variant="outline"
                  className={cn(
                    "border font-semibold",
                    flagLevel === "HIGH"
                      ? "border-rose-500/30 bg-rose-500/10 text-rose-400"
                      : flagLevel === "MEDIUM"
                        ? "border-amber-500/30 bg-amber-500/10 text-amber-400"
                        : "border-emerald-500/30 bg-emerald-500/10 text-emerald-400",
                  )}
                >
                  {flagLevel} risk
                </Badge>
                <p className="max-w-lg text-sm text-muted-foreground">
                  {flagLevel === "LOW" || !events.length
                    ? "No meaningful integrity signals were raised during this interview."
                    : `${events.length} signal${events.length === 1 ? "" : "s"} were raised. Review the timeline below before deciding — these are flags, not proof.`}
                </p>
                <p className="text-xs text-muted-foreground">
                  Identity check: <span className="font-medium">{integ.liveness || "—"}</span>
                </p>
              </div>
            </div>
          </SectionCard>

          {!!Object.keys(counts).length && (
            <SectionCard title="What was detected">
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {Object.entries(counts).map(([type, n]) => (
                  <div key={type} className="flex items-center justify-between rounded-lg border border-border p-2.5">
                    <span className="text-xs capitalize">{pretty(type)}</span>
                    <Badge variant="secondary" className="font-mono text-xs">{n}×</Badge>
                  </div>
                ))}
              </div>
            </SectionCard>
          )}

          {!!events.length && (
            <SectionCard title="Timeline" description="Every signal, timestamped">
              <div className="space-y-1.5">
                {events.map((e: any, i: number) => (
                  <div key={i} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {new Date(e.ts).toLocaleTimeString()}
                    </span>
                    <span className="flex-1 text-xs capitalize">{pretty(e.type)}</span>
                    <Badge variant="outline" className="text-[10px]">−{e.weight}</Badge>
                  </div>
                ))}
              </div>
            </SectionCard>
          )}
        </TabsContent>

        {/* ── TRANSCRIPT ─────────────────────────────────────────────────── */}
        <TabsContent value="transcript" data-tour="eval-transcript" className="mt-4">
          <SectionCard
            title="Full transcript"
            description={`${(data.history || []).length} questions · ${r.language || "en-US"}`}
            actions={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const blob = new Blob([data.transcript || ""], { type: "text/plain" });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = `transcript-${cand.name || id}.txt`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
              >
                <Download className="mr-2 h-3.5 w-3.5" /> Download
              </Button>
            }
          >
            {(data.history || []).length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">No transcript recorded.</p>
            ) : (
              <div className="space-y-5">
                {data.history.map((h: any, i: number) => (
                  <div key={i} className="space-y-2.5">
                    <div className="flex gap-2.5">
                      <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                          Interviewer · Q{i + 1}
                        </p>
                        <p className="mt-0.5 text-sm leading-relaxed">{h.question}</p>
                      </div>
                    </div>
                    <div className="flex gap-2.5">
                      <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          {cand.name || "Candidate"}
                        </p>
                        <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
                          {h.answer || <span className="italic">No answer recorded.</span>}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </TabsContent>

        {/* ── RECORDING ──────────────────────────────────────────────────── */}
        <TabsContent value="recording" className="mt-4">
          <SectionCard
            title="Interview recording"
            description="The candidate's camera and mic for the full session"
          >
            {data.recording_url ? (
              <video
                src={data.recording_url}
                controls
                className="w-full rounded-xl border border-border bg-black"
                style={{ maxHeight: "70vh" }}
              />
            ) : (
              <div className="flex flex-col items-center gap-2 py-12 text-center">
                <Video className="h-8 w-8 text-muted-foreground" />
                <p className="text-sm font-medium">No recording available</p>
                <p className="max-w-md text-xs text-muted-foreground">
                  Either the candidate blocked camera access, or the recording is still being
                  stitched together by the worker. It appears here once processing finishes.
                </p>
              </div>
            )}
          </SectionCard>
        </TabsContent>
      </Tabs>

      <p className="pb-2 text-center text-[11px] text-muted-foreground">
        <FileText className="mr-1 inline h-3 w-3" />
        Evaluated {r.evaluated_at ? new Date(r.evaluated_at).toLocaleString() : "—"} · rubric {r.rubric_version} · model {r.evaluation_version}
      </p>
    </div>
  );
}
