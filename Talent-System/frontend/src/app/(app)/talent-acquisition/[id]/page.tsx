"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ClipboardList, CheckCircle2, XCircle, Clock, ExternalLink, Users, Send, Rocket, KanbanSquare,
  Sparkles, Check, Handshake, ArrowRight, ArrowLeft, Wand2, Building2, MapPin, Layers, User, FileText,
  ShieldCheck, UsersRound,
} from "lucide-react";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { taApi, marketplaceApi } from "@/lib/api";

const statusTone: Record<string, BadgeProps["variant"]> = {
  PENDING_APPROVAL: "warning", APPROVED: "secondary", POSTED: "success", REJECTED: "danger",
};
const apprIcon: Record<string, React.ReactNode> = {
  APPROVED: <CheckCircle2 className="h-4 w-4 text-success" />,
  REJECTED: <XCircle className="h-4 w-4 text-red-500" />,
  PENDING: <Clock className="h-4 w-4 text-muted-foreground" />,
};

const cap = (v?: string) => (v || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

// Deterministic avatar (inline gradient so Tailwind can't purge it).
function avatarStyle(name: string): React.CSSProperties {
  let h = 0;
  for (const c of name || "?") h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  return { background: `linear-gradient(135deg, hsl(${hue} 68% 55%), hsl(${(hue + 38) % 360} 66% 47%))` };
}
function avatarInitials(name: string) {
  return (name || "?").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

function HeroChip({ icon: Icon, children }: { icon: any; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-foreground">
      <Icon className="h-3.5 w-3.5 text-muted-foreground" />{children}
    </span>
  );
}

function LifecycleStepper({ req }: { req: any }) {
  const steps = ["Raise", "Approval", "Posting"];
  const rejected = req.status === "REJECTED";
  const reached = req.status === "POSTED" ? 3 : req.status === "APPROVED" ? 2 : 1;
  return (
    <ol className="flex items-center gap-1">
      {steps.map((label, i) => {
        const done = i < reached;
        const active = i === reached && !rejected && req.status !== "POSTED";
        const failed = rejected && i === 1;
        return (
          <React.Fragment key={label}>
            <li className="flex shrink-0 items-center gap-2.5">
              <span className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors",
                failed ? "bg-danger text-white"
                  : done ? "bg-success text-white"
                  : active ? "bg-primary text-white ring-4 ring-primary/15"
                  : "bg-muted text-muted-foreground")}>
                {failed ? <XCircle className="h-4 w-4" /> : done ? <Check className="h-4 w-4" /> : i + 1}
              </span>
              <span className={cn("text-sm font-medium",
                done || active || failed ? "text-foreground" : "text-muted-foreground")}>
                {label}
              </span>
            </li>
            {i < steps.length - 1 && (
              <span className={cn("mx-2 h-0.5 flex-1 rounded-full", i < reached ? "bg-success" : "bg-border")} />
            )}
          </React.Fragment>
        );
      })}
    </ol>
  );
}

export default function RequisitionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({
    queryKey: ["ta-requisition", id],
    queryFn: () => taApi.getRequisition(id),
    refetchInterval: 5000,
  });
  const r = q.data as any;
  const qc = useQueryClient();
  const approveM = useMutation({
    mutationFn: () => taApi.approveRequisition(id),
    onSuccess: () => { toast.success("Approved — the Job Posting Agent is publishing the role."); qc.invalidateQueries({ queryKey: ["ta-requisition", id] }); },
    onError: (e: any) => toast.error(String(e.message || e)),
  });
  const regenerateM = useMutation({
    mutationFn: () => taApi.regenerateJd(id),
    onSuccess: () => { toast.success("JD regenerated."); qc.invalidateQueries({ queryKey: ["ta-requisition", id] }); },
    onError: (e: any) => toast.error(String(e.message || e)),
  });

  if (q.isLoading) return <div className="p-8 text-sm text-muted-foreground">Loading…</div>;
  if (!r) return <div className="p-8 text-sm text-muted-foreground">Requisition not found.</div>;

  const pending = r.status === "PENDING_APPROVAL";
  const posted = r.status === "POSTED";
  // Reason repeats hiring type when identical — only show the chip when it adds info.
  const showReason = r.reason_for_hiring && cap(r.reason_for_hiring) !== cap(r.hiring_type);

  return (
    <div className="space-y-6">
      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="bg-gradient-to-br from-primary/[0.07] via-card to-card p-6">
          <Link href="/talent-acquisition" className="mb-4 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> Talent Acquisition
          </Link>
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div className="min-w-0">
              <div className="flex items-center gap-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <ClipboardList className="h-6 w-6" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="text-2xl font-semibold tracking-tight text-foreground">{r.job_title}</h1>
                    <Badge variant={statusTone[r.status] || "muted"}>{cap(r.status)}</Badge>
                  </div>
                  <p className="mt-0.5 text-sm text-muted-foreground">{[r.department, r.division].filter(Boolean).join(" · ") || "—"}</p>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {r.location && <HeroChip icon={MapPin}>{r.location}</HeroChip>}
                {r.grade && <HeroChip icon={Layers}>{r.grade}</HeroChip>}
                {r.worktype && <HeroChip icon={Clock}>{cap(r.worktype)}</HeroChip>}
                {r.headcount ? <HeroChip icon={Users}>{r.headcount} headcount</HeroChip> : null}
                {r.hiring_type && <HeroChip icon={Building2}>{cap(r.hiring_type)}</HeroChip>}
                {showReason && <HeroChip icon={ClipboardList}>{cap(r.reason_for_hiring)}</HeroChip>}
                {r.hiring_manager && <HeroChip icon={User}><span className="text-muted-foreground">HM</span>&nbsp;{r.hiring_manager}</HeroChip>}
                {r.requisition_owner && <HeroChip icon={User}><span className="text-muted-foreground">TA</span>&nbsp;{r.requisition_owner}</HeroChip>}
                {Array.isArray(r.interviewers) && r.interviewers.length > 0 && (
                  <HeroChip icon={Users}><span className="text-muted-foreground">Panel</span>&nbsp;{r.interviewers.join(", ")}</HeroChip>
                )}
                {r.plan_date && <HeroChip icon={Clock}><span className="text-muted-foreground">Plan</span>&nbsp;{r.plan_date}</HeroChip>}
                {r.last_date_to_apply && <HeroChip icon={Clock}><span className="text-muted-foreground">Apply by</span>&nbsp;{r.last_date_to_apply}</HeroChip>}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <ApprovalsDialog req={r} reqId={id} />
              <InternalCandidatesDialog req={r} />
              {pending && (
                <>
                  <Button onClick={() => regenerateM.mutate()} disabled={regenerateM.isPending}>
                    <Wand2 className="h-4 w-4" /> {regenerateM.isPending ? "Regenerating…" : "Regenerate JD"}
                  </Button>
                  <Button data-tour="req-approve" onClick={() => approveM.mutate()} disabled={approveM.isPending}>
                    <CheckCircle2 className="h-4 w-4" /> {approveM.isPending ? "Approving…" : "Approve requisition & JD"}
                  </Button>
                </>
              )}
              {posted && (
                <>
                  {r.job_id && (
                    <Button asChild>
                      <Link href={`/pipeline?job=${r.job_id}`}><KanbanSquare className="h-4 w-4" /> Pipeline</Link>
                    </Button>
                  )}
                  {r.apply_url && (
                    <Button asChild>
                      <a href={r.apply_url} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /> Apply page</a>
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
        <div className="border-t border-border px-6 py-4">
          <LifecycleStepper req={r} />
        </div>
      </section>

      {/* Job description — the main content of the page. Auto-generated at raise,
          approved together with the requisition in the single Approval stage.
          Live posting details and applicants live behind the Apply page /
          Pipeline buttons in the hero. */}
      <JobDetailsForm req={r} />
    </div>
  );
}

/* ── Approvals dialog (triggered from the hero) ───────────────────────────── */
function ApprovalsDialog({ req, reqId }: { req: any; reqId: string }) {
  const [open, setOpen] = React.useState(false);
  const approvers: any[] = req.approvers || [];
  const resend = async () => { await taApi.resendApprovals(reqId); toast.success("Approval emails re-sent"); };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <ShieldCheck className="h-4 w-4" /> Approvals
          {approvers.length > 0 && (
            <span className="ml-1.5 inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-white/25 px-1.5 text-xs font-semibold text-white">
              {approvers.length}
            </span>
          )}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-primary" /> Approvals</DialogTitle>
          <DialogDescription>POCs must sign off before this role is posted.</DialogDescription>
        </DialogHeader>
        <ul className="space-y-2.5">
          {approvers.map((a: any) => (
            <li key={a.email} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
              {apprIcon[a.status] || apprIcon.PENDING}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-foreground">{a.email}</div>
                <div className="text-xs capitalize text-muted-foreground">{String(a.status || "pending").toLowerCase()}</div>
              </div>
              <Badge variant={a.status === "APPROVED" ? "success" : a.status === "REJECTED" ? "danger" : "muted"}>
                {cap(a.status || "PENDING")}
              </Badge>
            </li>
          ))}
          {approvers.length === 0 && (
            <li className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
              No approvers configured.
            </li>
          )}
        </ul>
        {req.status === "PENDING_APPROVAL" && (
          <Button variant="outline" size="sm" className="w-full" onClick={resend}>
            <Send className="h-3.5 w-3.5" /> Resend approval emails
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ── Internal candidates dialog (triggered from the hero) ─────────────────── */
function InternalCandidatesDialog({ req }: { req: any }) {
  const [open, setOpen] = React.useState(false);
  const qc = useQueryClient();
  const it = req.internal_talent || {};
  const oppId: string | undefined = it.opportunity_id;
  const matches: any[] = it.matches || [];
  const count = it.match_count ?? matches.length;
  const [invited, setInvited] = React.useState<Set<string>>(new Set());

  const interest = useMutation({
    mutationFn: (employeeId: string) => marketplaceApi.expressInterest(oppId!, employeeId),
    onSuccess: (d: any, employeeId) => {
      setInvited((s) => new Set(s).add(employeeId));
      const a = d?.application;
      toast.success(
        a?.scheduled ? `Invited into the ${a.job_title || "role"} pipeline — Round 1 interview scheduled.`
        : a?.pipelined ? `Invited into the ${a.job_title || "role"} pipeline at Interview Round 1.`
        : "Invited — recorded as an internal candidate (the role isn't posted yet, so there's no pipeline to enter).");
      qc.invalidateQueries({ queryKey: ["ta-requisition", req.requisition_id] });
    },
    onError: (e: any) => toast.error(String(e.message || e)),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button data-tour="req-internal">
          <UsersRound className="h-4 w-4" /> Internal candidates
          {count > 0 && (
            <span className="ml-1.5 inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-white/25 px-1.5 text-xs font-semibold text-white">
              {count}
            </span>
          )}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-primary" /> Internal candidates</DialogTitle>
          <DialogDescription>
            <b className="text-foreground">{count}</b> internal {count === 1 ? "person" : "people"}
          </DialogDescription>
        </DialogHeader>

        {matches.length === 0 ? (
          <div className="flex items-start gap-3 rounded-xl border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
            <Users className="mt-0.5 h-4 w-4 shrink-0" />
            <span>No strong internal matches yet — a good candidate for external posting. Refreshes automatically as employee profiles update.</span>
          </div>
        ) : (
          <div className="-mr-2 max-h-[65vh] space-y-3 overflow-y-auto pr-2">
            {matches.map((m: any) => {
              const done = invited.has(m.employee_id);
              const detail = `/marketplace/talent/${m.employee_id}?opp=${oppId}&req=${req.requisition_id}`;
              return (
                <div key={m.employee_id} className="rounded-2xl border border-border bg-card p-4 transition-colors hover:border-primary/30">
                  <div className="flex items-start gap-3.5">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white shadow-sm"
                      style={avatarStyle(m.name || "")}>
                      {avatarInitials(m.name || "")}
                    </div>
                    <div className="min-w-0 flex-1">
                      <Link href={detail} className="block truncate text-[15px] font-semibold text-foreground hover:underline">{m.name}</Link>
                      <p className="truncate text-xs text-muted-foreground">
                        {m.current_title}{m.department ? ` · ${m.department}` : ""}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-2xl font-semibold tabular-nums text-foreground">{Math.round(m.score)}%</div>
                      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">match</div>
                    </div>
                  </div>
                  <div className="mt-3 rounded-xl border border-border bg-gradient-to-br from-emerald-500/10 via-plum-500/10 to-jazz-500/10 p-3">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <Wand2 className="h-3.5 w-3.5 text-plum-500" /> AI insight
                      <span className="ml-auto font-normal text-muted-foreground">{(m.matched_skills || []).length} skills matched</span>
                    </div>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{m.rationale}</p>
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <Link href={detail} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                      View full profile <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                    {done ? (
                      <Badge variant="success" className="shrink-0 gap-1"><Check className="h-3 w-3" />Invited</Badge>
                    ) : (
                      <Button size="sm" variant="outline" className="shrink-0"
                        onClick={() => interest.mutate(m.employee_id)}
                        disabled={interest.isPending || !oppId}>
                        <Handshake className="mr-1.5 h-3.5 w-3.5" />Invite
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {oppId && matches.length > 0 && (
          <Button variant="ghost" size="sm" className="w-full" asChild>
            <Link href={`/marketplace/opportunities/${oppId}`}>Open in Marketplace <ArrowRight className="ml-1 h-3.5 w-3.5" /></Link>
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

function JobDetailsForm({ req }: { req: any }) {
  const jd = req.jd || {};
  const pending = req.status === "PENDING_APPROVAL";
  const posted = req.status === "POSTED" || req.post_requested || req.jd_status === "APPROVED";

  // Rare: JD generation failed at raise — the hero's "Regenerate JD" button recovers it.
  if (!req.jd) {
    return (
      <section data-tour="req-jd" className="rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Rocket className="h-4 w-4 animate-pulse text-primary" />
          The AI is writing the Job Description from the brief — use <span className="font-medium text-foreground">Regenerate JD</span> above if it doesn&apos;t appear.
        </div>
      </section>
    );
  }

  return (
    <section data-tour="req-jd" className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 bg-gradient-to-r from-primary/[0.06] to-transparent px-6 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <FileText className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-foreground">Job description</div>
            <div className="text-xs text-muted-foreground">{req.job_title}</div>
          </div>
        </div>
        {pending ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
            <Wand2 className="h-3.5 w-3.5" /> AI draft · awaiting approval
          </span>
        ) : posted ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5" /> Approved &amp; live
          </span>
        ) : null}
      </div>
      <div className="p-6 sm:p-8">
        <JdPreview jd={jd} />
      </div>
    </section>
  );
}

function JdPreview({ jd }: { jd: any }) {
  const intro: string[] = jd.intro || [];
  return (
    <article data-tour="req-jd-ready" className="space-y-8 text-[15px] leading-relaxed text-foreground/85">
      <header className="border-b border-border pb-6">
        <h3 className="text-3xl font-bold tracking-tight text-foreground">
          {jd.title}{jd.grade ? <span className="text-2xl font-normal text-muted-foreground"> · {jd.grade}</span> : ""}
        </h3>
        <p className="mt-1.5 text-sm text-muted-foreground">{[jd.location, jd.company].filter(Boolean).join(" · ")}</p>
        {jd.tagline && <p className="mt-4 text-xl font-semibold text-primary">{String(jd.tagline).replace(/\*\*/g, "")}</p>}
      </header>
      {intro.length > 0 && (
        <div className="grid gap-x-12 gap-y-4 md:grid-cols-2">
          {intro.map((p: string, i: number) => <p key={i}>{p}</p>)}
        </div>
      )}
      <JdList title="What you'll own" items={jd.what_you_own} />
      <JdList title="What success looks like" items={jd.success_looks_like} />
      <JdList title="You may be a strong fit if you" items={jd.strong_fit_if} />
      {jd.why_jazz && (
        <section>
          <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-primary">Why JazzWorld</h4>
          <p>{jd.why_jazz}</p>
        </section>
      )}
      {jd.apply_by && (
        <p className="border-t border-border pt-4 text-sm text-muted-foreground">
          Apply by <span className="font-semibold text-foreground">{jd.apply_by}</span>
        </p>
      )}
    </article>
  );
}

function JdList({ title, items }: { title: string; items?: string[] }) {
  if (!items || !items.length) return null;
  return (
    <section>
      <h4 className="mb-3.5 text-xs font-semibold uppercase tracking-wider text-primary">{title}</h4>
      <ul className="grid gap-x-12 gap-y-3 md:grid-cols-2">
        {items.map((x, i) => (
          <li key={i} className="flex gap-3">
            <span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
            <span>{x}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
