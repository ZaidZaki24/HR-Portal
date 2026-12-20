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
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Mail, Phone, MapPin, Briefcase, GraduationCap, Linkedin, FileText, Download,
  Building2, Sparkles, ShieldCheck, AlertTriangle, User, Home, CalendarDays,
  Users, Wallet, Accessibility, BadgeCheck, Clock, Plane, Globe, Quote, Film,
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

const DASH = "—";
const show = (v: any) => (v === 0 ? "0" : v || DASH);
const pretty = (s?: string) => (s || "").replace(/_/g, " ").toLowerCase();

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

export default function CandidateDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { data: c, isLoading, error } = useQuery({
    queryKey: ["candidate", id],
    queryFn: () => candidatesApi.get(id) as Promise<any>,
    retry: false,
  });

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
      <Card className="flex flex-col items-center gap-3 p-12 text-center">
        <AlertTriangle className="h-9 w-9 text-amber-400" />
        <h2 className="text-lg font-semibold">Candidate not found</h2>
        <Button variant="outline" asChild><Link href="/candidates">Back to candidates</Link></Button>
      </Card>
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
          <SectionCard title="ATS Screening"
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
          <SectionCard title="AI Interview"
            description="Schedule the interview, send the invite, and read the full report — the candidate takes it on Moxiv, everything else happens here">
            <AIInterviewTab c={c} />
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
                  <Link key={a.candidate_id} href={`/candidates/${a.candidate_id}`}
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
                          <Link href={`/evaluation/${i.interview_id}`}>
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
      <Breadcrumbs items={[
        { label: "Home", href: "/dashboard" },
        { label: "Candidates", href: "/candidates" },
        { label: c.name },
      ]} />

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
                <Link href={`/evaluation/${interviews.find((i) => i.status === "COMPLETED").interview_id}`}>
                  <Sparkles className="h-3.5 w-3.5" /> Evaluation
                </Link>
              </Button>
            )}
          </div>
        </div>
      </div>

      <Tabs defaultValue="all">
        <TabsList className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="all">Full report</TabsTrigger>
          <TabsTrigger value="personal">Personal</TabsTrigger>
          <TabsTrigger value="screening">Screening</TabsTrigger>
          <TabsTrigger value="culture">Culture Fit</TabsTrigger>
          <TabsTrigger value="ai-interview">AI Interview</TabsTrigger>
          <TabsTrigger value="professional">Professional</TabsTrigger>
          <TabsTrigger value="application">Application</TabsTrigger>
          <TabsTrigger value="references">References</TabsTrigger>
          <TabsTrigger value="compliance">Compliance & EEO</TabsTrigger>
          <TabsTrigger value="interviews">Interviews</TabsTrigger>
        </TabsList>

        {/* ── FULL REPORT: every section, open, one page ─────────────── */}
        <TabsContent value="all" className="mt-4 space-y-8">
          <section aria-label="Personal" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">Personal</h2>
            {S_personal}
          </section>
          <section aria-label="Screening" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">Screening</h2>
            {S_screening}
          </section>
          <section aria-label="Culture Fit" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">Culture Fit</h2>
            {S_culture}
          </section>
          <section aria-label="AI Interview" className="space-y-4">
            <h2 className="border-b border-border pb-2 text-base font-semibold tracking-tight">AI Interview</h2>
            {S_ai_interview}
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
      </Tabs>
    </div>
  );
}
