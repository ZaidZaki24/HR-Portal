"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ClipboardList, CheckCircle2, XCircle, Clock, ExternalLink, Users, Send, Rocket, KanbanSquare,
  Sparkles, Check, Handshake, ArrowRight, ArrowLeft, Wand2, Building2, MapPin, Layers, User, FileText,
  ShieldCheck, UsersRound, Linkedin, PauseCircle, PlayCircle, CalendarClock,
} from "lucide-react";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InterviewerPicker, type Person } from "@/components/manager/interviewer-picker";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { vacancy } from "@/lib/vacancy";
import { LoadProblem } from "@/components/shared/load-problem";
import { taApi, marketplaceApi, getRole } from "@/lib/api";

const statusTone: Record<string, BadgeProps["variant"]> = {
  PENDING_APPROVAL: "warning", PENDING_HRBP: "warning", APPROVED: "secondary", POSTED: "success", REJECTED: "danger",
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

/** One labelled fact about the role: "Type of vacancy: Replacement". The
 *  review found bare tags ("1 Headcount", "Resignation") unreadable. */
function Fact({ icon: Icon, label, children }: { icon: any; label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="break-words text-sm font-medium text-foreground">{children}</dd>
      </div>
    </div>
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

/* Stage 2 of the HM→HRBP flow: the division HRBP adds the interview panel, picks
   internal vs external, sets the application window, and posts. Their submit is the
   gate (no separate approval). Shown only while the requisition is PENDING_HRBP. */
function HrbpCompletionCard({ req, reqId, canComplete }: { req: any; reqId: string; canComplete: boolean }) {
  if (!canComplete) {
    return (
      <section className="rounded-2xl border border-amber-300/60 bg-amber-50/60 p-5 text-sm dark:bg-amber-950/20">
        <p className="font-medium text-foreground">Waiting for the HRBP</p>
        <p className="mt-1 text-muted-foreground">
          This requisition was sent to the {req.division || "division"} HRBP to add the interview
          panel, choose internal or external, set the application window, and post it.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-primary/30 bg-primary/[0.04] p-6">
      <div className="flex items-center gap-2">
        <UsersRound className="h-5 w-5 text-primary" />
        <h2 className="text-lg font-semibold text-foreground">Complete &amp; post this requisition</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        A hiring manager raised this. Review the details and JD below — Alex will ask you for the
        interview panel, whether it&apos;s internal or external, and the application window, then post it.
      </p>
      <div className="mt-4">
        <HrbpCompletionChat reqId={reqId} />
      </div>
    </section>
  );
}

/* The HRBP completion as a conversational Alex chat (same pattern as the requisition
   chat): Alex asks the panel → internal/external → application window; on ready it
   posts via /hrbp-complete. */
function HrbpCompletionChat({ reqId }: { reqId: string }) {
  const qc = useQueryClient();
  type Msg = { role: "alex" | "user"; text: string; options?: string[] };
  const [msgs, setMsgs] = React.useState<Msg[]>([]);
  const [slots, setSlots] = React.useState<any>({});
  const [askField, setAskField] = React.useState<string>();
  const [input, setInput] = React.useState("");
  const [panel, setPanel] = React.useState<Person[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const started = React.useRef(false);

  const runTurn = React.useCallback(async (history: Msg[], nextSlots: any) => {
    setBusy(true);
    try {
      const apiMsgs = history.map((m) => ({ role: m.role === "alex" ? "assistant" : "user", content: m.text }));
      const r: any = await taApi.hrbpChat(reqId, apiMsgs, nextSlots);
      setSlots(r.slots || {});
      setAskField(r.ready ? undefined : r.ask?.field);
      setMsgs([...history, { role: "alex", text: r.say, options: r.ask?.options }]);
      if (r.ready) {
        await taApi.hrbpComplete(reqId, {
          interviewers: r.slots?.interviewers,
          posting_type: r.slots?.posting_type,
          last_date_to_apply: r.slots?.last_date_to_apply,
        });
        setDone(true);
        toast.success(r.slots?.posting_type === "internal"
          ? "Posted to the internal jobs section."
          : "Posted — publishing to the internal jobs section, LinkedIn and careers.");
        qc.invalidateQueries({ queryKey: ["ta-requisition", reqId] });
      }
    } catch (e: any) {
      toast.error(String(e.message || e));
    } finally {
      setBusy(false);
    }
  }, [reqId, qc]);

  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    void runTurn([], {});
  }, [runTurn]);

  const send = (text: string) => {
    const t = text.trim();
    if (!t || busy || done) return;
    const history: Msg[] = [...msgs, { role: "user", text: t }];
    setMsgs(history);
    setInput("");
    void runTurn(history, slots);
  };

  return (
    <div className="space-y-3">
      <div className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
        {msgs.map((m, i) => (
          <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
            <div className={cn("max-w-[85%] rounded-2xl px-3.5 py-2 text-sm",
              m.role === "user" ? "bg-primary text-primary-foreground" : "border border-border bg-card")}>
              {m.text}
              {!!m.options?.length && i === msgs.length - 1 && !done && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {m.options.map((o) => (
                    <button key={o} type="button" disabled={busy} onClick={() => send(o)}
                      className="rounded-lg border border-border bg-background px-2.5 py-1 text-xs transition-colors hover:bg-muted">
                      {o}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && <p className="text-xs text-muted-foreground">Alex is thinking…</p>}
      </div>

      {askField === "interviewers" && !done && (
        <div className="rounded-xl border border-border bg-card p-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Users className="h-3.5 w-3.5" /> Search the directory and pick the interview panel.
          </p>
          <InterviewerPicker value={panel} onChange={setPanel} />
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xs text-muted-foreground">{panel.length} selected</span>
            <Button disabled={panel.length === 0 || busy}
              onClick={() => { const v = panel.map((p) => p.email).join(", "); setPanel([]); send(v); }}>
              <Send className="h-4 w-4" /> Share with Alex
            </Button>
          </div>
        </div>
      )}

      {!done && (
        <form onSubmit={(e) => { e.preventDefault(); send(input); }}
          className="flex items-center gap-2 rounded-xl border border-border bg-card p-1.5 pl-3">
          <input value={input} onChange={(e) => setInput(e.target.value)} disabled={busy}
            placeholder={askField === "last_date_to_apply" ? "e.g. 2026-02-15" : "Message Alex…"}
            className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none placeholder:text-muted-foreground" />
          <Button type="submit" disabled={busy || !input.trim()}><Send className="h-4 w-4" /></Button>
        </form>
      )}
    </div>
  );
}

/* "Extend application timeline" — a calendar + time picker (datetime-local) in a
   dialog that updates the job's application deadline so more candidates can apply. */
function ExtendDeadlineDialog({ reqId, jobId, current }: { reqId: string; jobId: string; current: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const [value, setValue] = React.useState((current || "").slice(0, 16));
  React.useEffect(() => { if (open) setValue((current || "").slice(0, 16)); }, [open, current]);
  const m = useMutation({
    mutationFn: () => taApi.extendJobDeadline(jobId, value),
    onSuccess: () => {
      toast.success("Application deadline updated.");
      qc.invalidateQueries({ queryKey: ["ta-requisition", reqId] });
      setOpen(false);
    },
    onError: (e: any) => toast.error(String(e.message || e)),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline"><CalendarClock className="h-4 w-4" /> Extend application timeline</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Extend application timeline</DialogTitle>
          <DialogDescription>
            Pick the new date and time until which this job should accept applications.
            {current ? ` Current deadline: ${current}.` : " No deadline is set yet."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => m.mutate()} disabled={!value || m.isPending}>
              {m.isPending ? "Saving…" : "Save new deadline"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function RequisitionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({
    queryKey: ["ta-requisition", id],
    queryFn: () => taApi.getRequisition(id),
    // Keep it live, but stop asking once the requisition turns out not to exist.
    refetchInterval: (query) => (query.state.error ? false : 5000),
    retry: (n, e) => !/^40[34]\b/.test(String((e as any)?.message || "")) && n < 2,
  });
  const r = q.data as any;
  const qc = useQueryClient();
  const [role, setRole] = React.useState<string>("");
  React.useEffect(() => { setRole(getRole() || ""); }, []);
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
  const pauseM = useMutation({
    mutationFn: (paused: boolean) => taApi.pauseJob(r.job_id, paused),
    onSuccess: (_d, paused) => {
      toast.success(paused
        ? "Hiring paused — applications are closed and it's off the LinkedIn feed."
        : "Hiring resumed — the job is open to applications again.");
      qc.invalidateQueries({ queryKey: ["ta-requisition", id] });
    },
    onError: (e: any) => toast.error(String(e.message || e)),
  });
  const linkedinM = useMutation({
    mutationFn: (excluded: boolean) => taApi.setJobLinkedin(r.job_id, excluded),
    onSuccess: (_d, excluded) => {
      toast.success(excluded
        ? "Removed from the LinkedIn feed — LinkedIn drops it on its next crawl."
        : "Added back to the LinkedIn feed.");
      qc.invalidateQueries({ queryKey: ["ta-requisition", id] });
    },
    onError: (e: any) => toast.error(String(e.message || e)),
  });

  if (q.isLoading) return <div className="p-8 text-sm text-muted-foreground">Loading…</div>;
  if (!r) {
    return <LoadProblem error={q.error || new Error("404: empty")} what="requisition" onRetry={() => q.refetch()}
      back={{ href: "/talent-acquisition", label: "Back to requisitions" }} />;
  }

  const pending = r.status === "PENDING_APPROVAL";
  const posted = r.status === "POSTED";
  const needsHrbp = r.status === "PENDING_HRBP";
  const canComplete = ["hrbp", "hr", "admin", "super_admin", "tenant_admin"].includes(role);
  const v = vacancy(r);

  return (
    <div className="space-y-6">
      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="bg-gradient-to-br from-primary/[0.07] via-card to-card p-6">
          <Link href="/talent-acquisition" className="mb-4 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> Hiring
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
              {/* The vacancy first (how many, what kind, why), then where and who. */}
              <dl className="mt-4 grid gap-x-6 gap-y-3 rounded-xl border border-border bg-muted/30 p-4 sm:grid-cols-2 lg:grid-cols-3">
                <Fact icon={Users} label="People to hire">{v.peopleToHire}</Fact>
                <Fact icon={Building2} label="Type of vacancy">{v.typeLabel}</Fact>
                {v.reasonLabel && <Fact icon={ClipboardList} label="Reason for replacement">{v.reasonLabel}</Fact>}
                {v.replacing && <Fact icon={User} label="Replacing">{v.replacing}</Fact>}
                {r.location && <Fact icon={MapPin} label="Location">{r.location}</Fact>}
                {r.grade && <Fact icon={Layers} label="Grade">{r.grade}</Fact>}
                {r.worktype && <Fact icon={Clock} label="Employment type">{cap(r.worktype)}</Fact>}
                {r.hiring_manager && <Fact icon={User} label="Hiring manager">{r.hiring_manager}</Fact>}
                {r.requisition_owner && <Fact icon={User} label="Recruiting owner">{r.requisition_owner}</Fact>}
                {Array.isArray(r.interviewers) && r.interviewers.length > 0 && (
                  <Fact icon={Users} label="Interview panel">{r.interviewers.join(", ")}</Fact>
                )}
                {r.plan_date && <Fact icon={Clock} label="Planned start">{r.plan_date}</Fact>}
                {r.last_date_to_apply && <Fact icon={Clock} label="Apply by">{r.last_date_to_apply}</Fact>}
              </dl>
            </div>
            <div data-tour="req-actions" className="flex shrink-0 flex-wrap items-center gap-2">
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
                  {(r.job_id || r.apply_url) && (
                    <Button asChild>
                      {/* Open the apply page on the origin we're already on (same-origin,
                          so it works internally) rather than the stored public careers
                          URL, which goes through the public WAF domain. The public URL
                          is still what candidates use (in postings / emails). */}
                      <a href={r.job_id ? `/apply/${r.job_id}` : r.apply_url} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" /> Apply page</a>
                    </Button>
                  )}
                  {r.job_id && (
                    <Button
                      data-tour="req-linkedin"
                      variant="outline"
                      onClick={() => linkedinM.mutate(!r.job?.linkedin_excluded)}
                      disabled={linkedinM.isPending}
                      title={r.job?.linkedin_excluded
                        ? "This job is excluded from the LinkedIn feed. Add it back."
                        : "Stop advertising this job on LinkedIn (keeps it on the careers site)."}
                    >
                      <Linkedin className="h-4 w-4" />
                      {linkedinM.isPending ? "Saving…"
                        : r.job?.linkedin_excluded ? "Add back to LinkedIn" : "Remove from LinkedIn"}
                    </Button>
                  )}
                  {r.job_id && (() => {
                    const paused = Boolean(r.job?.hiring_paused || r.job?.status === "PAUSED");
                    return (
                      <Button
                        variant="outline"
                        onClick={() => pauseM.mutate(!paused)}
                        disabled={pauseM.isPending}
                        title={paused
                          ? "Hiring is paused. Resume to accept applications again."
                          : "Stop accepting applications for this job (also removes it from the LinkedIn feed)."}
                      >
                        {paused
                          ? <><PlayCircle className="h-4 w-4" /> {pauseM.isPending ? "Saving…" : "Resume hiring"}</>
                          : <><PauseCircle className="h-4 w-4" /> {pauseM.isPending ? "Saving…" : "Pause hiring"}</>}
                      </Button>
                    );
                  })()}
                  {r.job_id && (
                    <ExtendDeadlineDialog reqId={id} jobId={r.job_id}
                      current={r.job?.last_date_to_apply || r.last_date_to_apply || ""} />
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

      {needsHrbp && <HrbpCompletionCard req={r} reqId={id} canComplete={canComplete} />}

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
  // Count the profiles actually shown, not the wider pool that cleared the match
  // floor — the badge and header must match the number of cards in the list.
  const count = matches.length;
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
          <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-primary">Why {jd.company || "JazzWorld"}</h4>
          <div className="space-y-3">
            {String(jd.why_jazz).split(/\n{2,}/).map((p: string, i: number) =>
              p.trim() ? <p key={i}>{p.trim()}</p> : null)}
          </div>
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
