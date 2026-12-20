"use client";

/**
 * Marketplace — Employee talent profile.
 *
 * The "where could I go next?" view for one person: their declared and AI-inferred
 * skills, aspirations, the opportunities that fit them today (with the option to
 * register interest), and an AI-mapped career path — the roles one step up and the
 * exact skills they'd need to close to get there.
 */
import * as React from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft, Sparkles, Handshake, TrendingUp, Check, X, Compass, Loader2, Target,
  Layers, TrendingUp as Trend, Gauge, Briefcase,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ScoreRing } from "@/components/shared/score-ring";
import { marketplaceApi } from "@/lib/api";
import { cn } from "@/lib/utils";
import { LoadProblem } from "@/components/shared/load-problem";

const AVAIL: Record<string, { label: string; tone: BadgeProps["variant"] }> = {
  open: { label: "Open to move", tone: "success" },
  curious: { label: "Curious", tone: "secondary" },
  not_looking: { label: "Not looking", tone: "muted" },
};

function verdictFor(score: number) {
  if (score >= 75) return { label: "Strong fit", tone: "success" as const };
  if (score >= 60) return { label: "Promising fit", tone: "default" as const };
  if (score >= 40) return { label: "Stretch — worth a look", tone: "warning" as const };
  return { label: "Weak fit", tone: "muted" as const };
}

export default function EmployeeProfilePage() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const oppId = search.get("opp") || "";       // requisition-scoped match context
  const reqId = search.get("req") || "";       // where to go "back" to
  const qc = useQueryClient();

  const profileQ = useQuery({
    queryKey: ["mkt-employee", id],
    queryFn: () => marketplaceApi.employee(id),
    retry: (n, e) => !/^40[34]\b/.test(String((e as any)?.message || "")) && n < 2,
  });
  const recQ = useQuery({
    queryKey: ["mkt-recs", id],
    queryFn: () => marketplaceApi.recommendations(id),
  });
  // When opened from a role/requisition, load the full match analysis for it.
  const matchQ = useQuery({
    queryKey: ["mkt-match", oppId, id],
    queryFn: () => marketplaceApi.candidateMatch(oppId, id),
    enabled: !!oppId,
  });

  const interest = useMutation({
    mutationFn: (opportunityId: string) => marketplaceApi.expressInterest(opportunityId, id),
    onSuccess: (d: any) => {
      const a = d?.application;
      toast.success(
        a?.scheduled ? `Invited into the ${a.job_title || "role"} pipeline — Round 1 interview scheduled.`
        : a?.pipelined ? `Invited into the ${a.job_title || "role"} pipeline at Interview Round 1.`
        : "Interest registered.");
      qc.invalidateQueries({ queryKey: ["mkt-employee", id] });
      if (oppId) qc.invalidateQueries({ queryKey: ["mkt-match", oppId, id] });
    },
    onError: (e: any) => toast.error(e.message || "Failed"),
  });

  if (profileQ.isLoading) return <div className="space-y-4"><Skeleton className="h-8 w-64" /><Skeleton className="h-40" /></div>;
  const emp = profileQ.data?.employee;
  if (!emp) {
    return <LoadProblem error={profileQ.error || new Error("404: empty")} what="employee profile" onRetry={() => profileQ.refetch()}
      back={{ href: "/marketplace/talent", label: "Back to the talent pool" }} />;
  }

  const applications: any[] = profileQ.data?.applications ?? [];
  const appliedTo = new Set(applications.map((a) => a.opportunity_id));
  const recs: any[] = recQ.data?.recommendations ?? [];
  const path: any[] = recQ.data?.career_path ?? [];
  const a = AVAIL[emp.availability || "open"] ?? AVAIL.open;

  const backHref = reqId ? `/talent-acquisition/${reqId}` : "/marketplace/talent";
  const backLabel = reqId ? "Back to requisition" : "Talent pool";

  return (
    <div className="space-y-5">
      <Link href={backHref} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" />{backLabel}
      </Link>

      {/* Requisition-scoped match analysis (only when opened from a role) */}
      {oppId && (
        matchQ.isLoading
          ? <Skeleton className="h-72" />
          : matchQ.data
            ? <MatchHero data={matchQ.data} onInvite={() => interest.mutate(oppId)}
                invited={appliedTo.has(oppId)} pending={interest.isPending} />
            : null
      )}

      {/* Profile header */}
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">{emp.name}</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">{emp.current_title}{emp.department ? ` · ${emp.department}` : ""}{emp.location ? ` · ${emp.location}` : ""}</p>
          </div>
          <Badge variant={a.tone}>{a.label}</Badge>
        </div>
        {emp.bio && <p className="mt-3 max-w-2xl text-sm text-foreground/90">{emp.bio}</p>}

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <p className="label-eyebrow mb-1.5">Skills</p>
            <div className="flex flex-wrap gap-1.5">
              {(emp.skills || []).map((s: string) => (
                <span key={s} className="rounded bg-brand/10 px-2 py-0.5 text-xs text-foreground">{s}</span>
              ))}
              {(emp.inferred_skills || []).map((s: string) => (
                <span key={s} className="inline-flex items-center gap-0.5 rounded border border-dashed border-border px-2 py-0.5 text-xs text-muted-foreground" title="Inferred by the Skills Inference Agent">
                  <Sparkles className="h-2.5 w-2.5" />{s}
                </span>
              ))}
            </div>
          </div>
          <div>
            <p className="label-eyebrow mb-1.5">Aspires to</p>
            <div className="flex flex-wrap gap-1.5">
              {(emp.aspirations || []).length
                ? emp.aspirations.map((s: string) => (
                  <span key={s} className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground"><Target className="h-3 w-3" />{s}</span>))
                : <span className="text-xs text-muted-foreground">Not specified</span>}
            </div>
          </div>
        </div>
      </Card>

      {/* Recommended opportunities */}
      <div className="flex items-center gap-2">
        <Compass className="h-4 w-4 text-brand" />
        <h2 className="text-sm font-semibold text-foreground">Recommended opportunities</h2>
      </div>
      {recQ.isLoading ? (
        <Skeleton className="h-32" />
      ) : recs.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">No open opportunities match this profile yet.</Card>
      ) : (
        <div className="space-y-3">
          {recs.map((r) => (
            <Card key={r.opportunity_id} className="flex items-center gap-4 p-4">
              <ScoreRing value={r.score} size={56} label="fit" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/marketplace/opportunities/${r.opportunity_id}`} className="font-medium text-foreground hover:underline">{r.title}</Link>
                  <Badge variant="muted">{r.type}</Badge>
                  {r.department && <span className="text-xs text-muted-foreground">{r.department}</span>}
                </div>
                <p className="mt-1 text-sm text-foreground/90">{r.rationale}</p>
                {r.missing_skills?.length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">To close: {r.missing_skills.join(", ")}</p>
                )}
              </div>
              {appliedTo.has(r.opportunity_id) ? (
                <Badge variant="success" className="gap-1"><Check className="h-3 w-3" />Interested</Badge>
              ) : (
                <Button size="sm" variant="outline" onClick={() => interest.mutate(r.opportunity_id)} disabled={interest.isPending}>
                  {interest.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Handshake className="mr-1.5 h-4 w-4" />}
                  Register interest
                </Button>
              )}
            </Card>
          ))}
        </div>
      )}

      {/* Career path */}
      {path.length > 0 && (
        <>
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-brand" />
            <h2 className="text-sm font-semibold text-foreground">Career path</h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {path.map((p) => (
              <Card key={p.role} className="p-4">
                <div className="flex items-center justify-between">
                  <p className="font-medium text-foreground">{p.role}</p>
                  <Badge variant={p.step === "upward" ? "warning" : "secondary"}>{p.step === "upward" ? "Step up" : "Lateral"}</Badge>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">{p.department} · {p.coverage}% of the skills already covered</p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-brand" style={{ width: `${p.coverage}%` }} />
                </div>
                {p.skill_gaps?.length > 0 && (
                  <div className="mt-2.5">
                    <p className="label-eyebrow mb-1">Skills to develop</p>
                    <div className="flex flex-wrap gap-1">
                      {p.skill_gaps.map((s: string) => (
                        <span key={s} className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{s}</span>
                      ))}
                    </div>
                  </div>
                )}
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* ── Requisition-scoped match analysis (ATS-style, for internal candidates) ── */
function MatchHero({ data, onInvite, invited, pending }: {
  data: any; onInvite: () => void; invited: boolean; pending: boolean;
}) {
  const opp = data.opportunity || {};
  const m = data.match || {};
  const sk = data.skills || {};
  const sen = data.seniority || {};
  const asp = data.aspiration || {};
  const emp = data.employee || {};
  const v = verdictFor(m.score || 0);

  return (
    <Card className="overflow-hidden">
      <div className="border-b border-border bg-muted/30 px-5 py-3">
        <p className="label-eyebrow">Match analysis for this role</p>
        <div className="mt-0.5 flex flex-wrap items-center gap-2">
          <Briefcase className="h-4 w-4 text-brand" />
          <span className="font-semibold text-foreground">{opp.title}</span>
          {opp.type && <Badge variant="muted">{opp.type}</Badge>}
          {opp.department && <span className="text-xs text-muted-foreground">{opp.department}</span>}
        </div>
      </div>

      <div className="grid gap-5 p-5 md:grid-cols-[auto,1fr]">
        {/* Score + verdict */}
        <div className="flex flex-row items-center gap-4 md:flex-col md:items-center md:gap-2">
          <ScoreRing value={m.score || 0} size={92} label="overall fit" animate />
          <Badge variant={v.tone}>{v.label}</Badge>
        </div>

        {/* Breakdown + rationale */}
        <div className="min-w-0 space-y-4">
          {m.rationale && (
            <p className="text-sm leading-relaxed text-foreground/90">
              <Sparkles className="mr-1 inline h-3.5 w-3.5 text-brand" />{m.rationale}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <DimBar icon={Layers} label="Skills" value={m.breakdown?.skills} max={65}
              note={`${sk.required_covered}/${sk.required_total} required covered`} />
            <DimBar icon={Target} label="Aspiration" value={m.breakdown?.aspiration} max={20}
              note={asp.aligned?.length ? "Aligns with goals" : "No direct overlap"} />
            <DimBar icon={Gauge} label="Seniority" value={m.breakdown?.seniority} max={15}
              note={sen.verdict} />
          </div>
        </div>
      </div>

      {/* Skill-by-skill fit */}
      <div className="grid gap-5 border-t border-border p-5 md:grid-cols-2">
        <div>
          <p className="label-eyebrow mb-2">Required skills · {sk.required_covered}/{sk.required_total} covered</p>
          <ul className="space-y-1.5">
            {(sk.required || []).map((r: any) => <SkillRow key={r.skill} row={r} />)}
            {(!sk.required || sk.required.length === 0) && (
              <li className="text-sm text-muted-foreground">No explicit required skills on this role.</li>
            )}
          </ul>
          {(sk.nice_to_have || []).length > 0 && (
            <>
              <p className="label-eyebrow mb-2 mt-4">Nice to have</p>
              <ul className="space-y-1.5">
                {sk.nice_to_have.map((r: any) => <SkillRow key={r.skill} row={r} />)}
              </ul>
            </>
          )}
        </div>

        <div className="space-y-4">
          {/* Seniority side-by-side */}
          <div>
            <p className="label-eyebrow mb-2">Seniority</p>
            <div className="flex items-center gap-2 text-sm">
              <span className="rounded bg-muted px-2 py-1 text-muted-foreground">{sen.employee_label}</span>
              <ArrowLeft className="h-3.5 w-3.5 rotate-180 text-muted-foreground" />
              <span className="rounded bg-brand/10 px-2 py-1 font-medium text-foreground">{sen.role_label}</span>
              <span className="text-xs text-muted-foreground">· {sen.verdict}</span>
            </div>
          </div>

          {/* Aspiration alignment */}
          <div>
            <p className="label-eyebrow mb-2">Aspiration alignment</p>
            {asp.aligned?.length ? (
              <div className="flex flex-wrap gap-1.5">
                {asp.aligned.map((a: string) => (
                  <span key={a} className="inline-flex items-center gap-1 rounded bg-success/10 px-2 py-0.5 text-xs text-success">
                    <Check className="h-3 w-3" />{a}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {asp.all?.length ? `Aspires to ${asp.all.join(", ")} — no direct overlap with this role.` : "No aspirations on file."}
              </p>
            )}
          </div>

          {/* Extra strengths */}
          {(sk.extra_strengths || []).length > 0 && (
            <div>
              <p className="label-eyebrow mb-2">Also brings (beyond the role's asks)</p>
              <div className="flex flex-wrap gap-1.5">
                {sk.extra_strengths.map((s: string) => (
                  <span key={s} className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">{s}</span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Action */}
      <div className="flex items-center justify-between gap-3 border-t border-border bg-muted/20 px-5 py-3">
        <span className="text-xs text-muted-foreground">
          {emp.current_title}{emp.department ? ` · ${emp.department}` : ""}{emp.location ? ` · ${emp.location}` : ""}
        </span>
        {invited ? (
          <Badge variant="success" className="gap-1"><Check className="h-3 w-3" />Invited internally</Badge>
        ) : (
          <Button size="sm" onClick={onInvite} disabled={pending}>
            {pending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Handshake className="mr-1.5 h-4 w-4" />}
            Invite internally
          </Button>
        )}
      </div>
    </Card>
  );
}

function DimBar({ icon: Icon, label, value, max, note }: {
  icon: any; label: string; value?: number; max: number; note?: string;
}) {
  const pct = Math.max(0, Math.min(100, ((value ?? 0) / max) * 100));
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-center justify-between text-xs">
        <span className="inline-flex items-center gap-1 font-medium text-foreground"><Icon className="h-3.5 w-3.5 text-muted-foreground" />{label}</span>
        <span className="tabular-nums text-muted-foreground">{Math.round(value ?? 0)}/{max}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", pct >= 70 ? "bg-success" : pct >= 40 ? "bg-brand" : "bg-muted-foreground/50")}
          style={{ width: `${pct}%` }} />
      </div>
      {note && <p className="mt-1.5 text-[11px] text-muted-foreground">{note}</p>}
    </div>
  );
}

function SkillRow({ row }: { row: any }) {
  return (
    <li className="flex items-center justify-between gap-2 text-sm">
      <span className="inline-flex items-center gap-1.5">
        {row.has
          ? <Check className="h-3.5 w-3.5 shrink-0 text-success" />
          : <X className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50" />}
        <span className={cn(row.has ? "text-foreground" : "text-muted-foreground line-through decoration-muted-foreground/40")}>{row.skill}</span>
      </span>
      {row.has && row.source === "inferred" && (
        <span className="inline-flex items-center gap-0.5 text-[10px] text-muted-foreground" title="Inferred by the Skills Inference Agent">
          <Sparkles className="h-2.5 w-2.5" />inferred
        </span>
      )}
      {!row.has && <span className="text-[11px] text-muted-foreground">gap</span>}
    </li>
  );
}
