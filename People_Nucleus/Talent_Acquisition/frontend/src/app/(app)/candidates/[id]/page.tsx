"use client";

/**
 * Candidate detail — the full application record, exactly as submitted.
 *
 * The EEO tab (gender, disability self-identification) and compensation are
 * deliberately walled off from the assessment: none of it reaches the AI, and
 * the page says so, because a recruiter reading a score next to a disability
 * disclosure needs to know the two never touched each other.
 */

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Mail, Phone, MapPin, Briefcase, GraduationCap, Linkedin, FileText, Download,
  Building2, Sparkles, ShieldCheck, AlertTriangle, User, Home, CalendarDays,
  Users, Wallet, Accessibility, BadgeCheck, Clock, Plane, Globe, Quote, Film,
  CheckCircle2, XCircle, CircleDashed, Loader2, Video, ArrowLeft,
} from "lucide-react";
import { Breadcrumbs } from "@/components/shared/breadcrumbs";
import { SectionCard } from "@/components/shared/section-card";
import { ScorePill } from "@/components/shared/score-ring";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { candidatesApi } from "@/lib/api";
import { ScreeningScorecard } from "@/components/candidates/screening-scorecard";
import { CultureFitTab } from "@/components/candidates/culture-fit";
import { AIInterviewTab } from "@/components/candidates/ai-interview";
import { cn } from "@/lib/utils";
import { LoadProblem } from "@/components/shared/load-problem";
import { useReturnTo, withFrom } from "@/lib/nav-context";

// Tabs a link can open directly: /candidates/<id>?tab=ai-interview
const TABS = ["all", "personal", "screening", "culture", "ai-interview", "panel", "professional",
  "application", "references", "compliance", "interviews", "comms"] as const;
// Older links and other pages' words for the same tabs.
const TAB_ALIASES: Record<string, string> = {
  assessment: "ai-interview", evaluation: "ai-interview", interview: "ai-interview",
  cq: "culture", "culture-fit": "culture", profile: "all",
};

const DASH = "—";
const show = (v: any) => (v === 0 ? "0" : v || DASH);
const pretty = (s?: string) => (s || "").replace(/_/g, " ").toLowerCase();

// Honest MS Teams invitation status — mirrors the backend rollup so a booking
// whose invite failed never reads as sent (see interviews/scheduling.py).
const INVITE_META: Record<string, { label: string; icon: any; cls: string }> = {
  sent: { label: "Invitation sent", icon: CheckCircle2, cls: "border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300" },
  sending: { label: "Sending invitation…", icon: Loader2, cls: "border-plum-500/30 bg-plum-500/5 text-plum-700 dark:text-plum-300" },
  partial: { label: "Confirmation email failed", icon: AlertTriangle, cls: "border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-300" },
  failed: { label: "Invitation failed — not sent", icon: XCircle, cls: "border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-300" },
  simulated: { label: "Simulation — no live invite sent", icon: CircleDashed, cls: "border-border bg-muted/40 text-muted-foreground" },
};

function Field({ label, value, icon: Icon, className }: {
  label: string; value?: any; icon?: any; className?: string;
}) {
  return (
    <div className={className}>
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {Icon && <Icon className="h-3 w-3" />}{label}
      </dt>
      <dd className="mt-0.5 text-sm font-medium">{show(value)}</dd>
    </div>
  );
}

const money = (n?: number, cur = "PKR") =>
  n == null ? DASH : `${cur} ${Number(n).toLocaleString()}`;

// A single labelled scheduling fact (date, time zone, duration, …).
function PanelFact({ icon: Icon, label, value }: { icon: any; label: string; value?: any }) {
  return (
    <div>
      <p className="flex items-center gap-1.5 text-xs uppercase tracking-wide text-muted-foreground">
        <Icon className="h-3.5 w-3.5" /> {label}
      </p>
      <p className="mt-0.5 text-sm font-medium">{value || DASH}</p>
    </div>
  );
}

/** Every email and SMS sent to this candidate, from the backend communication
 *  log (T_COMMS via /candidates/{id}/timeline), newest first with its status. */
function CommunicationLogs({ candidateId }: { candidateId: string }) {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["candidate-comms", candidateId],
    queryFn: () => candidatesApi.timeline(candidateId) as Promise<any[]>,
  });
  if (isLoading) return <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 w-full rounded-lg" />)}</div>;
  if (isError) return (
    <div className="flex flex-col items-center gap-3 py-10 text-sm text-muted-foreground">
      <p>Couldn&apos;t load the communication log.</p>
      <Button size="sm" variant="outline" onClick={() => refetch()}>Retry</Button>
    </div>
  );
  const logs = data || [];
  return (
    <SectionCard title="Communication Logs"
      description="Every email and SMS sent to this candidate, newest first, with its delivery status.">
      {logs.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">
          No messages have been sent to this candidate yet. Interview invites, status updates and the offer
          message are recorded here automatically once sent.
        </p>
      ) : (
        <ol className="space-y-3">
          {logs.map((m: any, i: number) => {
            const email = m.channel === "email";
            const failed = String(m.status || "").toUpperCase() === "FAILED";
            const Icon = email ? Mail : Phone;
            return (
              <li key={i} className="flex gap-3 rounded-lg border border-border p-3">
                <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                  email ? "bg-primary/10 text-primary" : "bg-secondary/10 text-secondary")}>
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium capitalize">{email ? "Email" : (m.channel || "Message")}</span>
                    <Badge variant="muted" className="text-[10px] capitalize">{m.direction || "outbound"}</Badge>
                    <Badge variant={failed ? "danger" : "success"} className="gap-1 text-[10px]">
                      {failed ? <XCircle className="h-3 w-3" /> : <CheckCircle2 className="h-3 w-3" />}
                      {failed ? "Failed" : "Sent"}
                    </Badge>
                    <span className="ml-auto text-xs text-muted-foreground">{m.ts ? new Date(m.ts).toLocaleString() : ""}</span>
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-muted-foreground">{m.body}</p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </SectionCard>
  );
}

export default function CandidateDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: c, isLoading, error, refetch } = useQuery({
    queryKey: ["candidate", id],
    queryFn: () => candidatesApi.get(id) as Promise<any>,
    retry: false,
  });
  // Where this profile was opened from ("Back to AI Engineer candidates"),
  // else the candidates list. Links onward carry this page as their way back.
  const back = useReturnTo({ href: "/candidates", label: "candidates" });
  const [self, setSelf] = React.useState(`/candidates/${id}`);
  React.useEffect(() => { setSelf(window.location.pathname + window.location.search); }, [id]);
  // The tab comes from the address so a link (or a fresh tab) opens the right one.
  const [tab, setTab] = React.useState("all");
  const searchParams = useSearchParams();
  // Re-read on every ?tab change, not just on mount, so navigating to a new tab on
  // the SAME candidate (e.g. the guided tour, or an in-app deep link) switches it.
  React.useEffect(() => {
    const raw = searchParams.get("tab") || "";
    const t = TAB_ALIASES[raw] || raw;
    if ((TABS as readonly string[]).includes(t)) setTab(t);
  }, [searchParams]);
  const changeTab = (t: string) => {
    setTab(t);
    const url = new URL(window.location.href);
    if (t === "all") url.searchParams.delete("tab"); else url.searchParams.set("tab", t);
    router.replace(url.pathname + url.search, { scroll: false });
    setSelf(url.pathname + url.search);
  };

  if (isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-8 w-64" /><Skeleton className="h-32 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }
  if (error || !c?.candidate_id) {
    return (
      <LoadProblem error={error || new Error("404: empty")} what="candidate" onRetry={() => refetch()}
        back={{ href: back.href, label: `Back to ${back.label}` }} />
    );
  }

  const sal = c.salary || {};
  const eeo = c.eeo || {};
  const rel = c.jazz_relatives || {};
  const work: any[] = c.work_experience || [];
  const interviews: any[] = c.interviews || [];
  const initials = `${c.first_name?.[0] || ""}${c.last_name?.[0] || ""}` || "?";

  // Each section once, shown on its own tab and all together on "Full report".
  const S_personal = (
    <>
          <SectionCard title="Personal Details">
            <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="First name" value={c.first_name} icon={User} />
              <Field label="Last name" value={c.last_name} icon={User} />
              <Field label="CNIC number" value={c.cnic} icon={BadgeCheck} />
              <Field label="Date of birth" value={c.date_of_birth} icon={CalendarDays} />
              <Field label="Gender" value={<span className="capitalize">{pretty(c.gender)}</span>} icon={User} />
              <Field label="Applicant type" value={<span className="capitalize">{pretty(c.applicant_type)}</span>} icon={Globe} />
            </dl>
          </SectionCard>

          <SectionCard title="Contact">
            <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Phone country code" value={c.phone_country_code} icon={Phone} />
              <Field label="Mobile phone number" value={c.mobile_phone} icon={Phone} />
              <Field label="Email address" value={c.email} icon={Mail} />
              <Field label="Location" value={c.location} icon={MapPin} />
              <Field label="Permanent address" value={c.permanent_address} icon={Home}
                className="sm:col-span-2 lg:col-span-3" />
            </dl>
          </SectionCard>

          <SectionCard title="Documents">
            <div className="flex flex-wrap gap-2">
              {c.photo_url ? (
                <Button variant="outline" size="sm" asChild>
                  <a href={c.photo_url} target="_blank" rel="noreferrer"><User className="h-3.5 w-3.5" /> Photo</a>
                </Button>
              ) : <Badge variant="muted">No photo uploaded</Badge>}
              {c.resume_url ? (
                <Button variant="outline" size="sm" asChild>
                  <a href={c.resume_url} target="_blank" rel="noreferrer"><FileText className="h-3.5 w-3.5" /> Résumé</a>
                </Button>
              ) : <Badge variant="muted">No résumé uploaded</Badge>}
              {c.cnic_image_url ? (
                <Button variant="outline" size="sm" asChild>
                  <a href={c.cnic_image_url} target="_blank" rel="noreferrer"><BadgeCheck className="h-3.5 w-3.5" /> CNIC scan</a>
                </Button>
              ) : <Badge variant="muted">No CNIC scan</Badge>}
            </div>
            {c.cnic_image_url && (
              <p className="mt-2 text-[11px] text-muted-foreground">
                Used to face-match the candidate against their ID at the interview&apos;s identity step.
              </p>
            )}
          </SectionCard>
    </>
  );
  const S_screening = (
    <>
          <SectionCard title="ATS Profile"
            description="The uploaded résumé scored against the job description by the Screening Agent">
            <ScreeningScorecard card={c.screening_scorecard} />
          </SectionCard>
    </>
  );
  const S_culture = (
    <>
          <SectionCard title="Culture Quotient"
            description="Schedule the cultural-fit assessment, send the invite, and view the returned profile">
            <CultureFitTab c={c} />
          </SectionCard>
    </>
  );
  const S_ai_interview = (
    <>
          <SectionCard title="Moxiv"
            description="Schedule the interview, send the invite, and read the full report — the candidate takes it on Moxiv, everything else happens here">
            <AIInterviewTab c={c} />
          </SectionCard>
    </>
  );
  const panel: any = c.panel_interview;
  const S_panel = (
    <>
          <SectionCard title="Panel Interview"
            description="The human panel interview over Microsoft Teams — auto-scheduled on entry and scored automatically from the meeting transcript by the Interview Agent.">
            {!panel ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                This candidate hasn&apos;t reached the Panel Interview stage yet.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Users className="h-4 w-4 text-muted-foreground" />
                    <p className="text-sm font-medium">{panel.interviewer_name || "Interview panel"}</p>
                    <Badge variant="muted" className="capitalize">{pretty(panel.status)}</Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    {panel.overall_score != null && <ScorePill value={panel.overall_score} />}
                    {/* Only offer a Join button for a real (live) Teams meeting — a
                        failed or simulated invite has no working link to open. */}
                    {panel.join_url && panel.invite?.live && !panel.evaluated && (
                      <Button size="sm" variant="outline" asChild>
                        <a href={panel.join_url} target="_blank" rel="noreferrer"><Video className="h-3.5 w-3.5" /> Join Teams</a>
                      </Button>
                    )}
                    {panel.evaluated && (
                      <Button size="sm" variant="outline" asChild>
                        <Link href={withFrom(panel.report_url, self, `${c.name}'s profile`)}><Film className="h-3.5 w-3.5" /> Full report</Link>
                      </Button>
                    )}
                  </div>
                </div>

                {/* Invitation status — the honest answer to "did the Teams invite
                    actually go out?", never inferred from the record being saved. */}
                {panel.invite && (() => {
                  const meta = INVITE_META[panel.invite.status] || INVITE_META.simulated;
                  const Icon = meta.icon;
                  return (
                    <div className={cn("flex items-start gap-2.5 rounded-lg border p-3", meta.cls)}>
                      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", panel.invite.status === "sending" && "animate-spin")} />
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{meta.label}</p>
                        {panel.invite.message && <p className="mt-0.5 text-xs opacity-90">{panel.invite.message}</p>}
                      </div>
                    </div>
                  );
                })()}

                {/* Scheduling details: when, time zone, duration, participants, link. */}
                {panel.scheduled_at ? (
                  <div className="grid gap-x-4 gap-y-3 rounded-lg border border-border p-3 sm:grid-cols-2">
                    <PanelFact icon={CalendarDays} label="Date & time"
                      value={panel.when_label || new Date(panel.scheduled_at).toLocaleString()} />
                    <PanelFact icon={Globe} label="Time zone" value={panel.timezone || "PKT (UTC+5)"} />
                    <PanelFact icon={Clock} label="Duration"
                      value={panel.minutes ? `${panel.minutes} minutes` : DASH} />
                    <PanelFact icon={Video} label="Meeting"
                      value={panel.invite?.live
                        ? "Microsoft Teams (live)"
                        : panel.invite?.status === "failed"
                          ? "Not created — invite failed"
                          : "Microsoft Teams (simulated)"} />
                    {panel.participants?.length > 0 && (
                      <div className="sm:col-span-2">
                        <p className="flex items-center gap-1.5 text-xs uppercase tracking-wide text-muted-foreground">
                          <Users className="h-3.5 w-3.5" /> Participants
                        </p>
                        <ul className="mt-1.5 space-y-1">
                          {panel.participants.map((p: any, i: number) => (
                            <li key={i} className="flex flex-wrap items-center gap-x-2 text-sm">
                              <span className="font-medium">{p.name}</span>
                              {p.email && <span className="text-xs text-muted-foreground">{p.email}</span>}
                              <Badge variant="outline" className="text-[10px]">{p.role}</Badge>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
                    Waiting for the candidate to pick a slot — the invitation is sent once they choose a time.
                  </p>
                )}

                {panel.evaluated ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {panel.recommendation && (
                      <div className="rounded-lg border border-border p-3 sm:col-span-2">
                        <p className="text-xs uppercase tracking-wide text-muted-foreground">Recommendation</p>
                        <p className="mt-1 text-sm font-semibold capitalize">
                          {pretty(panel.recommendation)}
                          {panel.recommendation_confidence ? ` · ${pretty(panel.recommendation_confidence)} confidence` : ""}
                        </p>
                      </div>
                    )}
                    {panel.strengths?.length > 0 && (
                      <div className="rounded-lg border border-border p-3">
                        <p className="text-xs uppercase tracking-wide text-muted-foreground">Strengths</p>
                        <ul className="mt-2 list-disc space-y-1 pl-4 text-sm">
                          {panel.strengths.map((s: string, i: number) => <li key={i}>{s}</li>)}
                        </ul>
                      </div>
                    )}
                    {panel.weaknesses?.length > 0 && (
                      <div className="rounded-lg border border-border p-3">
                        <p className="text-xs uppercase tracking-wide text-muted-foreground">Areas to probe</p>
                        <ul className="mt-2 list-disc space-y-1 pl-4 text-sm">
                          {panel.weaknesses.map((s: string, i: number) => <li key={i}>{s}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {panel.has_transcript
                      ? "The transcript has been received — the Interview Agent is scoring it now; the result will appear here shortly."
                      : "No evaluation yet. Once the Teams meeting is held with transcription on, the Interview Agent pulls the transcript and scores it automatically — the result appears here, no manual step."}
                  </p>
                )}
              </div>
            )}
          </SectionCard>
    </>
  );
  const S_professional = (
    <>
          <SectionCard title="Summary">
            <dl className="mb-4 grid gap-5 sm:grid-cols-3">
              <Field label="Headline" value={c.headline} icon={Sparkles} className="sm:col-span-3" />
              <Field label="Highest academic degree" value={c.highest_degree} icon={GraduationCap}
                className="sm:col-span-2" />
              <Field label="Total professional experience"
                value={c.total_experience_years ? `${c.total_experience_years} years` : DASH}
                icon={Briefcase} />
            </dl>
            {c.summary && (
              <p className="whitespace-pre-wrap border-t border-border pt-4 text-sm leading-relaxed text-muted-foreground">
                {c.summary}
              </p>
            )}
          </SectionCard>

          <SectionCard title="Work Experience" description={`${work.length} position${work.length === 1 ? "" : "s"}`}>
            {work.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">None provided.</p>
            ) : (
              <div className="space-y-5">
                {work.map((w, i) => (
                  <div key={i} className="relative border-l-2 border-border pl-4">
                    <span className="absolute -left-[5px] top-1.5 h-2 w-2 rounded-full bg-primary" />
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-sm font-semibold">{w.designation}</p>
                      <span className="text-xs text-muted-foreground">
                        {w.from} – {w.is_current ? "Present" : w.to || DASH}
                      </span>
                    </div>
                    <div className="flex items-center text-xs text-muted-foreground">
                      {w.company}{w.location ? ` · ${w.location}` : ""}
                      {w.is_current && <Badge variant="success" className="ml-2 text-[10px]">Current</Badge>}
                    </div>
                    {w.description && (
                      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{w.description}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </SectionCard>

          {c.cover_letter && (
            <SectionCard title="Cover Letter">
              <div className="flex gap-3">
                <Quote className="mt-0.5 h-4 w-4 shrink-0 text-primary/60" />
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                  {c.cover_letter}
                </p>
              </div>
            </SectionCard>
          )}
    </>
  );
  const S_application = (
    <>
          <SectionCard title="Availability">
            <dl className="grid gap-5 sm:grid-cols-3">
              <Field label="Notice period" value={c.notice_period} icon={Clock} />
              <Field label="Open to relocation" icon={Plane}
                value={<Badge variant={c.open_to_relocation ? "success" : "muted"}>
                  {c.open_to_relocation ? "Yes" : "No"}
                </Badge>} />
              <Field label="Source" value={c.source} icon={Globe} />
            </dl>
          </SectionCard>

          <SectionCard
            title="Current Compensation"
            description="Gross = basic + house rent + utility allowance"
          >
            <dl className="grid gap-5 sm:grid-cols-4">
              <Field label="Basic salary" value={money(sal.basic, sal.currency)} />
              <Field label="House rent" value={money(sal.house_rent, sal.currency)} />
              <Field label="Utility allowance" value={money(sal.utility_allowance, sal.currency)} />
              <div className="rounded-lg bg-muted/50 p-2.5">
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Wallet className="h-3 w-3" /> Gross monthly (before tax)
                </dt>
                <dd className="mt-0.5 text-sm font-bold">
                  {money(sal.gross_monthly_before_tax, sal.currency)}
                </dd>
              </div>
            </dl>
            {c.other_benefits && (
              <div className="mt-4 border-t border-border pt-4">
                <p className="mb-1 text-xs text-muted-foreground">Other benefits & allowances</p>
                <p className="text-sm leading-relaxed text-muted-foreground">{c.other_benefits}</p>
              </div>
            )}
            <p className="mt-3 text-[11px] text-muted-foreground">
              Compensation is never shown to the AI and plays no part in any score.
            </p>
          </SectionCard>

          {(c.applications || []).length > 1 && (
            <SectionCard title="Application History" description="Same person (matched by CNIC), across roles">
              {c.previously_evaluated_not_shortlisted && (
                <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-300/50 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>This candidate was evaluated for an earlier role but was not shortlisted. Review their history before proceeding.</span>
                </div>
              )}
              <div className="space-y-2">
                {c.applications.map((a: any) => (
                  <Link key={a.candidate_id} href={withFrom(`/candidates/${a.candidate_id}`, back.href, back.label)}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm hover:bg-muted ${
                      a.candidate_id === c.candidate_id ? "border-primary/40 bg-primary/[0.04]" : "border-border"}`}>
                    <span>{a.job_title || DASH}{a.candidate_id === c.candidate_id && <span className="ml-1.5 text-xs text-muted-foreground">(this application)</span>}</span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      {a.applied_at}
                      {a.shortlisted
                        ? <Badge variant="success">Shortlisted</Badge>
                        : <Badge variant="muted">Not shortlisted</Badge>}
                      <Badge variant="muted">{pretty(a.status)}</Badge>
                    </span>
                  </Link>
                ))}
              </div>
            </SectionCard>
          )}
    </>
  );
  const S_references = (
    <>
          <div className="grid gap-4 lg:grid-cols-2">
            {[c.reference_1, c.reference_2].map((r: any, i) => (
              <SectionCard key={i} title={`Reference ${i + 1}`}>
                {!r?.name ? (
                  <p className="py-4 text-sm text-muted-foreground">Not provided.</p>
                ) : (
                  <dl className="grid gap-4 sm:grid-cols-2">
                    <Field label="Name" value={r.name} icon={User} />
                    <Field label="Relationship" value={r.relationship} icon={Users} />
                    <Field label="Mobile phone number"
                      value={`${r.phone_country_code || ""} ${r.mobile_phone || ""}`.trim() || DASH}
                      icon={Phone} />
                    <Field label="Email address" value={r.email} icon={Mail} />
                    {(r.company || r.designation) && (
                      <Field label="Company & designation"
                        value={[r.designation, r.company].filter(Boolean).join(" · ")}
                        icon={Building2} className="sm:col-span-2" />
                    )}
                  </dl>
                )}
              </SectionCard>
            ))}
          </div>
    </>
  );
  const S_compliance = (
    <>
          <div className="flex items-start gap-2.5 rounded-xl border border-plum-500/25 bg-plum-500/5 p-4">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-plum-400" />
            <div>
              <p className="text-sm font-medium">This information never reaches the AI</p>
              <p className="text-xs text-muted-foreground">
                Disability status, gender and relative declarations are stored on the application
                record only. The interview and evaluation see just the assessment profile
                (skills, projects, experience) — they cannot influence any score.
              </p>
            </div>
          </div>

          <SectionCard title="Jazz Employment History">
            <dl className="grid gap-5 sm:grid-cols-2">
              <Field label="Previously employed by Jazz?" icon={Building2}
                value={<Badge variant={c.previously_employed_by_jazz ? "secondary" : "muted"}>
                  {c.previously_employed_by_jazz ? "Yes" : "No"}
                </Badge>} />
              <Field label="Close relatives working at Jazz?" icon={Users}
                value={<Badge variant={rel.has_relatives ? "warning" : "muted"}>
                  {rel.has_relatives ? "Yes" : "No"}
                </Badge>} />
            </dl>
            {rel.has_relatives && (rel.relatives || []).length > 0 && (
              <div className="mt-4 space-y-2 border-t border-border pt-4">
                <p className="text-xs text-muted-foreground">Declared relatives</p>
                {rel.relatives.map((p: any, i: number) => (
                  <div key={i} className="rounded-lg border border-border p-3">
                    <dl className="grid gap-3 sm:grid-cols-3">
                      <Field label="Full name" value={p.name} />
                      <Field label="Designation" value={p.designation} />
                      <Field label="Relationship" value={p.relationship} />
                    </dl>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Voluntary Self-Identification"
            description="Provided voluntarily — does not affect the application"
          >
            <dl className="grid gap-5 sm:grid-cols-2">
              <Field label="Identifies as a person with a disability" icon={Accessibility}
                value={<span className="capitalize">{pretty(eeo.identifies_as_disabled) || DASH}</span>} />
              {eeo.identifies_as_disabled === "YES" && (
                <Field label="Type of disability" value={eeo.disability_type} icon={Accessibility} />
              )}
              <Field label="Reasonable accommodations requested"
                value={eeo.accommodations_requested || "None requested"}
                icon={Accessibility} className="sm:col-span-2" />
            </dl>
            {(eeo.cnic_scan_url || eeo.impairment_confirmation_url) && (
              <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
                {eeo.cnic_scan_url && (
                  <Button variant="outline" size="sm" asChild>
                    <a href={eeo.cnic_scan_url} target="_blank" rel="noreferrer">
                      <FileText className="h-3.5 w-3.5" /> CNIC scan
                    </a>
                  </Button>
                )}
                {eeo.impairment_confirmation_url && (
                  <Button variant="outline" size="sm" asChild>
                    <a href={eeo.impairment_confirmation_url} target="_blank" rel="noreferrer">
                      <FileText className="h-3.5 w-3.5" /> Impairment confirmation
                    </a>
                  </Button>
                )}
              </div>
            )}
          </SectionCard>
    </>
  );
  const S_interviews = (
    <>
          <SectionCard title="Interviews" description={`${interviews.length} session${interviews.length === 1 ? "" : "s"}`}>
            {interviews.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                This candidate hasn&apos;t started an interview yet.
              </p>
            ) : (
              <div className="space-y-2">
                {interviews.map((i) => (
                  <div key={i.interview_id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                    <div>
                      <p className="text-sm font-medium">{i.job_title}</p>
                      <p className="text-xs text-muted-foreground">
                        {i.answered}/{i.total_questions} answered ·{" "}
                        {i.started_at ? new Date(i.started_at).toLocaleString() : DASH}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant="muted" className="capitalize">{pretty(i.status)}</Badge>
                      {i.overall_score != null && <ScorePill value={i.overall_score} />}
                      {i.status === "COMPLETED" && (
                        <Button size="sm" variant="outline" asChild>
                          <Link href={withFrom(`/evaluation/${i.interview_id}`, self, `${c.name}'s profile`)}>
                            {i.has_recording && <Film className="h-3.5 w-3.5" />} Report
                          </Link>
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
    </>
  );

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Breadcrumbs items={[
          { label: "Home", href: "/dashboard" },
          { label: back.href.startsWith("/candidates") ? "Candidates" : back.label.replace(/^./, (ch) => ch.toUpperCase()), href: back.href },
          { label: c.name },
        ]} />
        <Link href={back.href} className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Back to {back.label}
        </Link>
      </div>

      {/* header */}
      <div className="flex flex-col gap-5 rounded-xl border border-border bg-card p-6 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex gap-4">
          <Avatar className="h-16 w-16">
            {c.photo_url && <AvatarImage src={c.photo_url} alt={c.name} />}
            <AvatarFallback>{initials.toUpperCase()}</AvatarFallback>
          </Avatar>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight">{c.name}</h1>
              {(() => {
                const internal = c.is_internal === true || c.applicant_type === "INTERNAL"
                  || c.source === "Internal Marketplace";
                return (
                  <Badge variant={internal ? "default" : "outline"}>
                    {internal ? "Internal" : "External"}
                  </Badge>
                );
              })()}
              {c.previously_employed_by_jazz && (
                <Badge variant="secondary" className="gap-1">
                  <BadgeCheck className="h-3 w-3" /> Ex-Jazz
                </Badge>
              )}
              {c.previously_evaluated_not_shortlisted && (
                <Badge variant="warning" className="gap-1"
                  title="Evaluated for an earlier role but not shortlisted">
                  <AlertTriangle className="h-3 w-3" /> Prev. evaluated
                </Badge>
              )}
            </div>
            {c.headline && <p className="text-sm text-muted-foreground">{c.headline}</p>}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <span className="flex items-center gap-1.5"><Mail className="h-3.5 w-3.5" />{show(c.email)}</span>
              <span className="flex items-center gap-1.5"><Phone className="h-3.5 w-3.5" />{show(c.phone)}</span>
              <span className="flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5" />{show(c.location)}</span>
              {c.linkedin && (
                <a href={`https://${c.linkedin}`} target="_blank" rel="noreferrer"
                  className="flex items-center gap-1.5 text-primary hover:underline">
                  <Linkedin className="h-3.5 w-3.5" />LinkedIn
                </a>
              )}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <Badge variant="muted">Applied for {c.job?.title || DASH}</Badge>
          {c.screening_scorecard?.status === "scored" && (
            <Badge variant={c.screening_score >= 60 ? "success" : c.screening_score >= 45 ? "warning" : "danger"}>
              Fit {Math.round(c.screening_score)}/100 · {c.screening_scorecard.band_label}
            </Badge>
          )}
          <div className="flex gap-2">
            {c.resume_url && (
              <Button variant="outline" size="sm" asChild>
                <a href={c.resume_url} target="_blank" rel="noreferrer">
                  <Download className="h-3.5 w-3.5" /> Résumé
                </a>
              </Button>
            )}
            {interviews.some((i) => i.status === "COMPLETED") && (
              <Button size="sm" asChild>
                <Link href={withFrom(`/evaluation/${interviews.find((i) => i.status === "COMPLETED").interview_id}`, self, `${c.name}'s profile`)}>
                  <Sparkles className="h-3.5 w-3.5" /> Evaluation
                </Link>
              </Button>
            )}
          </div>
        </div>
      </div>

      <Tabs value={tab} onValueChange={changeTab}>
        <TabsList className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="all">Full report</TabsTrigger>
          <TabsTrigger value="personal">Personal</TabsTrigger>
          <TabsTrigger value="screening">ATS Profile</TabsTrigger>
          <TabsTrigger value="culture">Culture Fit</TabsTrigger>
          <TabsTrigger value="ai-interview">Moxiv</TabsTrigger>
          <TabsTrigger value="panel">Panel Interview</TabsTrigger>
          <TabsTrigger value="professional">Professional</TabsTrigger>
          <TabsTrigger value="application">Application</TabsTrigger>
          <TabsTrigger value="references">References</TabsTrigger>
          <TabsTrigger value="compliance">Compliance & EEO</TabsTrigger>
          <TabsTrigger value="interviews">Interviews</TabsTrigger>
          <TabsTrigger value="comms">Communication Logs</TabsTrigger>
        </TabsList>

        {/* ── FULL REPORT: every section, open, one page ─────────────── */}
        <TabsContent value="all" className="mt-4 space-y-8">
          <section aria-label="Personal" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">Personal</h2>
            {S_personal}
          </section>
          <section aria-label="ATS Profile" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">ATS Profile</h2>
            {S_screening}
          </section>
          <section aria-label="Culture Fit" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">Culture Fit</h2>
            {S_culture}
          </section>
          <section aria-label="Moxiv" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">Moxiv</h2>
            {S_ai_interview}
          </section>
          <section aria-label="Panel Interview" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">Panel Interview</h2>
            {S_panel}
          </section>
          <section aria-label="Professional" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">Professional</h2>
            {S_professional}
          </section>
          <section aria-label="Application" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">Application</h2>
            {S_application}
          </section>
          <section aria-label="References" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">References</h2>
            {S_references}
          </section>
          <section aria-label="Compliance & EEO" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">Compliance & EEO</h2>
            {S_compliance}
          </section>
          <section aria-label="Interviews" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">Interviews</h2>
            {S_interviews}
          </section>
        </TabsContent>

        {/* ── PERSONAL ─────────────────────────────────────────────────── */}
        <TabsContent value="personal" className="mt-4 space-y-4">
          {S_personal}
        </TabsContent>

        {/* ── SCREENING (ATS) ──────────────────────────────────────────── */}
        <TabsContent value="screening" className="mt-4 space-y-4">
          {S_screening}
        </TabsContent>

        {/* ── CULTURE FIT (Culture Quotient) ───────────────────────────── */}
        <TabsContent value="culture" className="mt-4 space-y-4">
          {S_culture}
        </TabsContent>

        {/* ── AI INTERVIEW (Moxiv) ─────────────────────────────────────── */}
        <TabsContent value="ai-interview" className="mt-4 space-y-4">
          {S_ai_interview}
        </TabsContent>

        {/* ── PANEL INTERVIEW (MS Teams) ───────────────────────────────── */}
        <TabsContent value="panel" className="mt-4 space-y-4">
          {S_panel}
        </TabsContent>

        {/* ── PROFESSIONAL ─────────────────────────────────────────────── */}
        <TabsContent value="professional" className="mt-4 space-y-4">
          {S_professional}
        </TabsContent>

        {/* ── APPLICATION ──────────────────────────────────────────────── */}
        <TabsContent value="application" className="mt-4 space-y-4">
          {S_application}
        </TabsContent>

        {/* ── REFERENCES ───────────────────────────────────────────────── */}
        <TabsContent value="references" className="mt-4">
          {S_references}
        </TabsContent>

        {/* ── COMPLIANCE & EEO ─────────────────────────────────────────── */}
        <TabsContent value="compliance" className="mt-4 space-y-4">
          {S_compliance}
        </TabsContent>

        {/* ── INTERVIEWS ───────────────────────────────────────────────── */}
        <TabsContent value="interviews" className="mt-4">
          {S_interviews}
        </TabsContent>

        {/* ── COMMUNICATION LOGS ───────────────────────────────────────── */}
        <TabsContent value="comms" className="mt-4">
          <CommunicationLogs candidateId={id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
