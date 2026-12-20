"use client";

/**
 * Marketplace — Opportunity detail.
 *
 * The centrepiece: one opportunity, and the internal population ranked against it
 * by the AI matcher. "Run AI Match" recomputes and adds the LLM rationale.
 * Every match shows exactly WHY — the skills it covers, the gaps, and the score
 * broken into its three parts — because an internal move is a conversation, not a
 * black box.
 */
import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Sparkles, ArrowLeft, Check, Handshake, Loader2, MapPin, Briefcase,
  GraduationCap, Repeat, User, ChevronRight,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ScoreRing } from "@/components/shared/score-ring";
import { marketplaceApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { LoadProblem } from "@/components/shared/load-problem";

const TYPE_META: Record<string, { label: string; icon: any }> = {
  role: { label: "Role", icon: Briefcase }, gig: { label: "Gig", icon: Sparkles },
  mentorship: { label: "Mentorship", icon: GraduationCap }, rotation: { label: "Rotation", icon: Repeat },
};
const APP_TONE: Record<string, BadgeProps["variant"]> = {
  INTERESTED: "secondary", SHORTLISTED: "default", ADVANCED: "warning",
  PLACED: "success", DECLINED: "danger",
};

export default function OpportunityDetailPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();

  const q = useQuery({
    queryKey: ["mkt-opp", id],
    queryFn: () => marketplaceApi.opportunity(id),
    refetchInterval: (query) => (query.state.error ? false : 8000),
    retry: (n, e) => !/^40[34]\b/.test(String((e as any)?.message || "")) && n < 2,
  });

  const runMatch = useMutation({
    mutationFn: () => marketplaceApi.runMatch(id, true),
    onSuccess: (r: any) => {
      toast.success(`Matched ${r.qualified} of ${r.pool} employees.`);
      qc.invalidateQueries({ queryKey: ["mkt-opp", id] });
    },
    onError: (e: any) => toast.error(e.message || "Match failed"),
  });

  const interest = useMutation({
    mutationFn: (employeeId: string) => marketplaceApi.expressInterest(id, employeeId),
    onSuccess: (d: any) => {
      const a = d?.application;
      toast.success(
        a?.scheduled ? `Invited into the ${a.job_title || "role"} pipeline — Round 1 interview scheduled.`
        : a?.pipelined ? `Invited into the ${a.job_title || "role"} pipeline at Interview Round 1.`
        : "Interest recorded.");
      qc.invalidateQueries({ queryKey: ["mkt-opp", id] });
    },
    onError: (e: any) => toast.error(e.message || "Failed"),
  });

  const decide = useMutation({
    mutationFn: ({ appId, status }: { appId: string; status: string }) =>
      marketplaceApi.decideApplication(appId, status),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["mkt-opp", id] }),
  });

  if (q.isLoading) return <div className="space-y-4"><Skeleton className="h-8 w-64" /><Skeleton className="h-40" /></div>;

  const opp = q.data?.opportunity;
  const apps: any[] = q.data?.applications ?? [];
  if (!opp) {
    return <LoadProblem error={q.error || new Error("404: empty")} what="opportunity" onRetry={() => q.refetch()}
      back={{ href: "/marketplace/opportunities", label: "Back to opportunities" }} />;
  }
  const meta = TYPE_META[opp.type] ?? TYPE_META.role;
  const Icon = meta.icon;
  const matches: any[] = opp.matches ?? [];
  const interestedIds = new Set(apps.map((a) => a.employee_id));

  return (
    <div className="space-y-5">
      <Link href="/marketplace/opportunities" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" />Opportunities
      </Link>

      {/* Header */}
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Badge variant="muted" className="gap-1"><Icon className="h-3 w-3" />{meta.label}</Badge>
              <Badge variant={opp.status === "OPEN" ? "success" : "muted"}>{opp.status}</Badge>
            </div>
            <h1 className="mt-2 text-xl font-semibold tracking-tight text-foreground">{opp.title}</h1>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
              {opp.department && <span>{opp.department}</span>}
              {opp.location && <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{opp.location}</span>}
              {opp.commitment && <span>· {opp.commitment}</span>}
            </p>
          </div>
          <Button onClick={() => runMatch.mutate()} disabled={runMatch.isPending}>
            {runMatch.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
            Run AI Match
          </Button>
        </div>

        {opp.description && <p className="mt-4 max-w-3xl text-sm leading-relaxed text-foreground/90">{opp.description}</p>}

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <SkillList title="Required skills" skills={opp.required_skills} />
          <SkillList title="Nice to have" skills={opp.nice_to_have} muted />
        </div>
        {opp.source?.startsWith?.("requisition:") && (
          <p className="mt-4 rounded-md bg-brand/5 px-3 py-2 text-xs text-muted-foreground">
            <Sparkles className="mr-1 inline h-3 w-3 text-brand" />
            Created automatically from an approved hiring requisition — internal candidates are surfaced here before the role is posted externally.
          </p>
        )}
      </Card>

      {/* Ranked matches */}
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-foreground">
          AI-ranked internal candidates{opp.match_count ? ` · ${opp.match_count} qualified` : ""}
        </h2>
        {opp.matched_at && <span className="text-xs text-muted-foreground">Matched {new Date(opp.matched_at).toLocaleString()}</span>}
      </div>

      {matches.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          No matches computed yet. Press <span className="font-medium text-foreground">Run AI Match</span> to rank your people against this opportunity.
        </Card>
      ) : (
        <div className="space-y-3">
          {matches.map((m) => (
            <MatchCard key={m.employee_id} m={m} oppId={id}
              interested={interestedIds.has(m.employee_id)}
              onInterest={() => interest.mutate(m.employee_id)}
              pending={interest.isPending} />
          ))}
        </div>
      )}

      {/* Interested / applications */}
      {apps.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-foreground">Expressions of interest · {apps.length}</h2>
          <Card className="divide-y divide-border">
            {apps.map((a) => (
              <div key={a.application_id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div className="flex items-center gap-2">
                  <User className="h-4 w-4 text-muted-foreground" />
                  <Link href={`/marketplace/talent/${a.employee_id}`} className="text-sm font-medium hover:underline">{a.employee_name}</Link>
                  <span className="text-xs text-muted-foreground">{a.employee_title}</span>
                  {a.score != null && <Badge variant="muted">{Math.round(a.score)} fit</Badge>}
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={APP_TONE[a.status] ?? "muted"}>{a.status}</Badge>
                  {a.status !== "PLACED" && a.status !== "DECLINED" && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => decide.mutate({ appId: a.application_id, status: "SHORTLISTED" })}>Shortlist</Button>
                      <Button size="sm" variant="ghost" onClick={() => decide.mutate({ appId: a.application_id, status: "DECLINED" })}>Decline</Button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </Card>
        </div>
      )}
    </div>
  );
}

function MatchCard({ m, oppId, interested, onInterest, pending }: {
  m: any; oppId: string; interested: boolean; onInterest: () => void; pending: boolean;
}) {
  const profileHref = `/marketplace/talent/${m.employee_id}?opp=${oppId}`;
  return (
    <Card className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center">
      <ScoreRing value={m.score} size={64} label="fit" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={profileHref} className="font-medium text-foreground hover:underline">{m.name}</Link>
          <span className="text-xs text-muted-foreground">{m.current_title}{m.department ? ` · ${m.department}` : ""}</span>
          {m.availability === "not_looking" && <Badge variant="muted">Not actively looking</Badge>}
          {m.availability === "curious" && <Badge variant="secondary">Curious</Badge>}
        </div>
        <p className="mt-1 text-sm text-foreground/90">{m.rationale}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {(m.matched_skills ?? []).map((s: string) => (
            <span key={s} className="inline-flex items-center gap-0.5 rounded bg-success/10 px-1.5 py-0.5 text-[11px] text-success">
              <Check className="h-2.5 w-2.5" />{s}
            </span>
          ))}
          {(m.missing_skills ?? []).map((s: string) => (
            <span key={s} className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground line-through decoration-muted-foreground/40">{s}</span>
          ))}
        </div>
        <div className={cn("mt-2.5 grid max-w-md gap-2",
          (m.weights?.aspiration ?? 20) > 0 ? "grid-cols-3" : "grid-cols-2")}>
          <Bar label="Skills" value={m.breakdown?.skills} max={m.weights?.skills ?? 65} />
          {(m.weights?.aspiration ?? 20) > 0 && (
            <Bar label="Aspiration" value={m.breakdown?.aspiration} max={m.weights?.aspiration ?? 20} />
          )}
          <Bar label="Seniority" value={m.breakdown?.seniority} max={m.weights?.seniority ?? 15} />
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:items-end">
        {interested ? (
          <Badge variant="success" className="gap-1"><Check className="h-3 w-3" />Interested</Badge>
        ) : (
          <Button size="sm" variant="outline" onClick={onInterest} disabled={pending}>
            <Handshake className="mr-1.5 h-4 w-4" />Register interest
          </Button>
        )}
        <Button size="sm" variant="ghost" asChild>
          <Link href={profileHref}>Profile<ChevronRight className="ml-0.5 h-3.5 w-3.5" /></Link>
        </Button>
      </div>
    </Card>
  );
}

function Bar({ label, value, max }: { label: string; value?: number; max: number }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, ((value ?? 0) / max) * 100)) : 0;
  return (
    <div>
      <div className="mb-0.5 flex items-center justify-between text-[10px] text-muted-foreground">
        <span>{label}</span><span className="tabular-nums">{Math.round(value ?? 0)}/{max}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", pct >= 70 ? "bg-success" : pct >= 40 ? "bg-brand" : "bg-muted-foreground/50")}
          style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function SkillList({ title, skills, muted }: { title: string; skills?: string[]; muted?: boolean }) {
  if (!skills?.length) return null;
  return (
    <div>
      <p className="label-eyebrow mb-1.5">{title}</p>
      <div className="flex flex-wrap gap-1.5">
        {skills.map((s) => (
          <span key={s} className={cn("rounded px-2 py-0.5 text-xs",
            muted ? "bg-muted text-muted-foreground" : "bg-brand/10 text-foreground")}>{s}</span>
        ))}
      </div>
    </div>
  );
}
