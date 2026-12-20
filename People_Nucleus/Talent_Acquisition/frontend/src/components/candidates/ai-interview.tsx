"use client";

/**
 * The AI interview, run entirely from Nucleus.
 *
 * HR never opens Moxiv: scheduling, the invitation, live status and the full
 * report all live here, and Moxiv is only where the candidate sits the
 * interview. Every call goes through our backend, so the Moxiv admin key —
 * which can delete recordings — never reaches the browser.
 *
 * The report is fetched fresh on every open rather than cached. Its recording,
 * room photos and CV are signed links that expire after two hours, so a cached
 * copy would show a working page with dead media in it.
 */

import * as React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Video, RefreshCw, RotateCcw, Trash2, ShieldAlert, ShieldCheck, Camera, FileText,
  Link2, ChevronDown, CheckCircle2, AlertTriangle, Clock, Quote, Sparkles, Target,
  TrendingUp, BarChart3, MessageSquare, Download, HelpCircle, XCircle, Loader2,
  Briefcase, UserRound, LogIn, Wrench, Scale,
} from "lucide-react";
import {
  RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar, ResponsiveContainer, Tooltip as RTooltip,
} from "recharts";
import { Button } from "@/components/ui/button";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Empty, ErrorState, RowsSkeleton } from "@/components/premium/states";
import { taApi } from "@/lib/api";

/* ── Moxiv's vocabulary, in words a recruiter reads ─────────────────────── */
export const STATUS: Record<string, { label: string; tone: BadgeProps["variant"] }> = {
  SCHEDULED: { label: "Invited", tone: "outline" },
  REGISTERED: { label: "Invited", tone: "outline" },
  IN_PROGRESS: { label: "In interview", tone: "warning" },
  ABANDONED: { label: "Left mid-interview", tone: "danger" },
  EVALUATING: { label: "Scoring", tone: "warning" },
  COMPLETED: { label: "Result ready", tone: "success" },
  EVAL_FAILED: { label: "Scoring failed", tone: "danger" },
  DELETED: { label: "Deleted", tone: "muted" },
};

export const REC_TONE: Record<string, BadgeProps["variant"]> = {
  STRONG_HIRE: "success", SHORTLIST: "success", REVIEW: "warning",
  WEAK_FIT: "danger", REJECT: "danger",
};

export const FLAG_TONE: Record<string, BadgeProps["variant"]> = {
  none: "success", low: "success", medium: "warning", high: "danger", critical: "danger",
};


/* ── the tab ─────────────────────────────────────────────────────────────── */
export function AIInterviewTab({ c }: { c: any }) {
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: ["candidate", c.candidate_id] });
  const [message, setMessage] = React.useState("");

  const scheduled = Boolean(c.moxiv_interview_id);
  const status = String(c.moxiv_status || "");
  const done = status === "COMPLETED";

  const fail = (e: any) => toast.error(String(e?.message || e).replace(/^\d+:\s*/, ""));

  const schedule = useMutation({
    mutationFn: () => taApi.moxiv.schedule(c.candidate_id, { message }),
    onSuccess: (r: any) => {
      if (r.email_status === "SENT") toast.success("Invite sent — they'll enter their CNIC to begin");
      else if (r.email_status === "NOT_CONFIGURED") toast.message("Scheduled — email delivery is not configured");
      else toast.warning(`Scheduled, but the email ${String(r.email_status).toLowerCase()}`);
      invalidate();
    },
    onError: fail,
  });

  const fetchResult = useMutation({
    mutationFn: () => taApi.moxiv.fetchResult(c.candidate_id),
    onSuccess: (r: any) => {
      toast[r.status === "completed" ? "success" : "message"](
        r.status === "completed" ? "Result pulled from the interview system" : (r.detail || "Not finished yet"));
      invalidate();
    },
    onError: fail,
  });

  const resend = useMutation({
    mutationFn: () => taApi.moxiv.resend(c.candidate_id),
    onSuccess: (r: any) => {
      navigator.clipboard?.writeText(r.interview_url).catch(() => {});
      toast.success("Fresh link copied to your clipboard");
    },
    onError: fail,
  });

  const reEval = useMutation({
    mutationFn: () => taApi.moxiv.reEvaluate(c.candidate_id),
    onSuccess: () => { toast.success("Re-scoring — the result updates within a few minutes"); invalidate(); },
    onError: fail,
  });

  const reviewRoom = useMutation({
    mutationFn: () => taApi.moxiv.reviewRoom(c.candidate_id),
    onSuccess: () => { toast.success("Re-checking the room photos"); invalidate(); },
    onError: fail,
  });

  const again = useMutation({
    mutationFn: () => taApi.moxiv.again(c.candidate_id),
    onSuccess: () => { toast.success("New interview created — send them the link"); invalidate(); },
    onError: fail,
  });

  const remove = useMutation({
    mutationFn: () => taApi.moxiv.remove(c.candidate_id),
    onSuccess: () => { toast.success("Interview deleted"); invalidate(); },
    onError: fail,
  });

  // Not scheduled yet.
  if (!scheduled) {
    return (
      <div className="space-y-4">
        {!c.cnic && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <div>
              <p className="font-medium">No CNIC on file</p>
              <p className="text-muted-foreground">
                The candidate enters their CNIC to start the interview, so it has to be
                recorded here first. Add it on the Personal tab.
              </p>
            </div>
          </div>
        )}
        <div className="space-y-1.5">
          <Label className="text-sm">Note for the candidate (optional)</Label>
          <Textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)}
                    placeholder="Anything to add to the invitation email — a deadline, for instance." />
        </div>
        <Button disabled={!c.cnic || schedule.isPending} onClick={() => schedule.mutate()}>
          <Video className="h-3.5 w-3.5" />
          {schedule.isPending ? "Scheduling…" : "Schedule AI interview"}
        </Button>
        <p className="text-xs text-muted-foreground">
          Creates the interview, emails our invite, and asks them for their CNIC when they
          arrive. They never upload a CV — we send the one we already hold.
        </p>
      </div>
    );
  }

  const st = STATUS[status] || { label: status || "Scheduled", tone: "muted" as const };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={st.tone}>{st.label}</Badge>
        {c.moxiv_progress && <span className="text-xs text-muted-foreground">{c.moxiv_progress}</span>}
        {c.moxiv_hold && <Badge variant="danger">On hold — review before advancing</Badge>}
        <div className="ml-auto flex flex-wrap gap-1.5">
          {["SCHEDULED", "REGISTERED", "IN_PROGRESS", ""].includes(status) && (
            <Button variant="outline" size="sm" disabled={resend.isPending} onClick={() => resend.mutate()}>
              <Link2 className="h-3.5 w-3.5" /> Copy fresh link
            </Button>
          )}
          <Button variant="outline" size="sm" disabled={fetchResult.isPending} onClick={() => fetchResult.mutate()}>
            <RefreshCw className="h-3.5 w-3.5" /> {fetchResult.isPending ? "Checking…" : "Check now"}
          </Button>
        </div>
      </div>

      {!done && (
        <p className="text-xs text-muted-foreground">
          Status updates by itself every few minutes. &ldquo;Check now&rdquo; asks immediately.
        </p>
      )}

      {/* Show the report as soon as there is an interview: before scoring it
          already has progress, integrity events, the room check, the transcript
          so far and the CV profile. */}
      {scheduled ? <Report candidateId={c.candidate_id} /> : (
        <Empty icon={Clock} title="No AI interview yet"
               hint="Schedule one above. Its full report appears here as the candidate takes it." />
      )}

      {/* Actions that change or destroy the interview live at the bottom,
          away from the reading flow. */}
      <div className="flex flex-wrap gap-1.5 border-t border-border pt-3">
        <Button variant="ghost" size="sm" disabled={reEval.isPending} onClick={() => reEval.mutate()}>
          <RefreshCw className="h-3.5 w-3.5" /> Score again
        </Button>
        <Button variant="ghost" size="sm" disabled={reviewRoom.isPending} onClick={() => reviewRoom.mutate()}>
          <Camera className="h-3.5 w-3.5" /> Review room scan
        </Button>
        <Button variant="ghost" size="sm" disabled={again.isPending}
                onClick={() => confirm("Give this candidate another interview? The current result is cleared from Nucleus.") && again.mutate()}>
          <RotateCcw className="h-3.5 w-3.5" /> Interview again
        </Button>
        <Button variant="ghost" size="sm" disabled={remove.isPending}
                onClick={() => confirm("Delete this interview? The recording, room photos and report are removed permanently. This cannot be undone.") && remove.mutate()}>
          <Trash2 className="h-3.5 w-3.5 text-danger" /> Delete
        </Button>
      </div>
    </div>
  );
}
/* ── the report ──────────────────────────────────────────────────────────── */
function Report({ candidateId }: { candidateId: string }) {
  return <MoxivReport qkey={["moxiv-report", candidateId]} load={() => taApi.moxiv.report(candidateId)} />;
}

const when = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
const fmtDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
const words = (s?: string) => String(s || "").replace(/[_-]+/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const text = (x: any) => (typeof x === "string" ? x : x?.point || x?.claim || x?.text || x?.name || x?.title || "");

const REC_LABEL: Record<string, string> = {
  STRONG_HIRE: "Strong hire", SHORTLIST: "Shortlist", REVIEW: "Review", WEAK_FIT: "Weak fit", REJECT: "Reject",
};
const DIMENSION_LABEL: Record<string, string> = {
  technical_depth: "Technical depth", correctness: "Correctness", reasoning: "Reasoning",
  communication: "Communication", confidence: "Confidence", problem_solving: "Problem solving",
};
const ANSWER_TONE: Record<string, BadgeProps["variant"]> = {
  STRONG: "success", SOLID: "default", PARTIAL: "warning", WEAK: "danger", NO_ANSWER: "danger",
};
const CV_TONE: Record<string, BadgeProps["variant"]> = {
  VERIFIED: "success", PARTIALLY_VERIFIED: "warning", UNVERIFIED: "muted", CONTRADICTED: "danger",
};
const RATING_TONE: Record<string, BadgeProps["variant"]> = { HIGH: "success", MEDIUM: "warning", LOW: "danger" };
const SIGNAL_LABEL: Record<string, string> = {
  tab_switch: "Switched tab", window_blur: "Left the window", fullscreen_exit: "Left full screen",
  copy_paste: "Copy or paste", blocked_shortcut: "Blocked shortcut", environment_unverified: "Room check not completed",
  env_other_person: "Another person in the room", env_device: "Phone or tablet in view", env_notes: "Written notes in view",
  env_earphones: "Earphones", env_unverifiable: "Room could not be verified",
};
const VIA_LABEL: Record<string, string> = { link: "Invite link and CNIC", cnic: "CNIC on the interview site" };
const ROOM_FAIL = new Set(["no_movement", "attempt_incomplete", "continued_unverified", "camera_unavailable", "too_fast", "wrong_direction"]);
const ROOM_STATUS: Record<string, { label: string; tone: BadgeProps["variant"] }> = {
  PASSED: { label: "Room check passed", tone: "success" },
  FAILED: { label: "Room check failed", tone: "danger" },
  IN_PROGRESS: { label: "Room check not finished", tone: "warning" },
  NOT_STARTED: { label: "Room check not started", tone: "muted" },
};

type Tone = "success" | "warning" | "danger" | "muted";
const toneOf = (s: number | null | undefined): Tone => (s == null ? "muted" : s >= 75 ? "success" : s >= 50 ? "warning" : "danger");
const STROKE: Record<Tone, string> = { success: "stroke-success", warning: "stroke-warning", danger: "stroke-danger", muted: "stroke-muted-foreground" };
const FILL: Record<Tone, string> = { success: "bg-success", warning: "bg-warning", danger: "bg-danger", muted: "bg-muted-foreground" };

/** A 0–100 score as a ring; dashed and empty until there is a score. */
function ScoreRing({ value, size = 96, label, tone }: { value: number | null | undefined; size?: number; label?: string; tone?: Tone }) {
  const stroke = size >= 80 ? 8 : 6;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = value == null ? null : Math.max(0, Math.min(100, Number(value)));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke}
                className="stroke-muted" strokeDasharray={v == null ? "3 5" : undefined} />
        {v != null && (
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round"
                  strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} className={STROKE[tone || toneOf(v)]} />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={`font-semibold tabular-nums tracking-tight ${size >= 90 ? "text-3xl" : "text-lg"}`}>
          {v == null ? "—" : Math.round(v)}
        </span>
        {label && <span className="text-[10px] text-muted-foreground">{label}</span>}
      </div>
    </div>
  );
}

/** Radar axis label, split onto two lines so long names are not clipped. */
function RadarTick({ x, y, textAnchor, payload }: any) {
  const parts = String(payload?.value || "").split(" ");
  return (
    <text x={x} y={y} textAnchor={textAnchor} fontSize={10} fill="hsl(var(--muted-foreground))">
      {parts.map((w, i) => <tspan key={i} x={x} dy={i === 0 ? (parts.length > 1 ? -2 : 3) : 11}>{w}</tspan>)}
    </text>
  );
}

/** A horizontal 0–100 bar, with the pass mark drawn on it when there is one. */
function Meter({ value, pass, thin }: { value: number; pass?: number; thin?: boolean }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className={`relative w-full rounded-full bg-muted ${thin ? "h-1" : "h-1.5"}`}>
      <div className={`h-full rounded-full ${FILL[toneOf(v)]}`} style={{ width: `${Math.max(2, v)}%` }} />
      {typeof pass === "number" && (
        <span className="absolute -top-1 h-[calc(100%+0.5rem)] w-0.5 rounded bg-foreground/50"
              style={{ left: `${pass}%` }} title={`Pass mark ${pass}`} />
      )}
    </div>
  );
}

/** The candidate's own words, quoted as evidence for a judgement. */
function Evidence({ children }: { children?: React.ReactNode }) {
  if (!children) return null;
  return (
    <figure className="mt-2 flex gap-2 rounded-md border-l-2 border-primary/40 bg-muted/50 px-3 py-2">
      <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <blockquote className="text-[13px] italic leading-relaxed text-muted-foreground">{children}</blockquote>
    </figure>
  );
}

function SubHead({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <h4 className={`mb-2 text-xs font-semibold text-muted-foreground ${className}`}>{children}</h4>;
}

function Note({ tone, icon: Icon, title, children }: {
  tone: "warning" | "danger" | "info"; icon: React.ElementType; title: string; children: React.ReactNode;
}) {
  const box = { warning: "border-warning/30 bg-warning/5", danger: "border-danger/30 bg-danger/5", info: "border-border bg-muted/40" }[tone];
  const ic = { warning: "text-[hsl(var(--warning))]", danger: "text-danger", info: "text-muted-foreground" }[tone];
  return (
    <div className={`rounded-xl border px-4 py-3 ${box}`}>
      <p className="flex items-center gap-2 text-sm font-semibold text-foreground"><Icon className={`h-4 w-4 ${ic}`} />{title}</p>
      <div className="mt-1.5 pl-6 text-sm text-muted-foreground">{children}</div>
    </div>
  );
}

// Sections open by default: opening a report shows everything; a click folds one away.
function Section({ id, title, description, icon: Icon, count, action, children, defaultOpen = true }: {
  id: string; title: string; description?: string; icon: React.ElementType; count?: number;
  action?: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <section id={id} className="scroll-mt-16 rounded-xl border border-border bg-card">
      <div className="flex items-center gap-3 px-5 py-4">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <Icon className="h-4 w-4 text-primary" />
          </span>
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className="text-[15px] font-semibold text-foreground">{title}</span>
              {count != null && (
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">{count}</span>
              )}
            </span>
            {description && <span className="mt-0.5 block text-xs text-muted-foreground">{description}</span>}
          </span>
        </button>
        {action}
        <button type="button" tabIndex={-1} aria-hidden onClick={() => setOpen(!open)}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted">
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </div>
      {open && <div className="border-t border-border px-5 py-5">{children}</div>}
    </section>
  );
}

/** Jump links to each section of a long report; stays at the top while scrolling. */
function ReportNav({ items }: { items: { id: string; label: string }[] }) {
  const go = (id: string) => {
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(id)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  };
  return (
    <nav aria-label="Report sections"
         className="sticky top-0 z-10 -mx-1 flex gap-1 overflow-x-auto border-b border-border bg-background/95 px-1 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      {items.map((i) => (
        <button key={i.id} type="button" onClick={() => go(i.id)}
                className="shrink-0 rounded-md px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {i.label}
        </button>
      ))}
    </nav>
  );
}

function Facts({ rows, cols = 3 }: { rows: [string, React.ReactNode][]; cols?: 2 | 3 }) {
  const shown = rows.filter(([, v]) => v != null && v !== "" && v !== false);
  if (!shown.length) return null;
  return (
    <dl className={`grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 ${cols === 3 ? "md:grid-cols-3" : ""}`}>
      {shown.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{k}</dt>
          <dd className="mt-0.5 break-words text-foreground">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Chips({ list, tone = "outline" }: { list: any[]; tone?: BadgeProps["variant"] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {list.map((x, i) => <Badge key={i} variant={tone} className="font-normal">{text(x) || JSON.stringify(x)}</Badge>)}
    </div>
  );
}

const PENDING: Record<string, (a: number, t: number, err?: string) => { title: string; body: string }> = {
  SCHEDULED: () => ({ title: "Not started yet", body: "The candidate has the invitation but hasn't begun. This report fills in as they take the interview." }),
  REGISTERED: () => ({ title: "Not started yet", body: "The candidate has the invitation but hasn't begun. This report fills in as they take the interview." }),
  IN_PROGRESS: (a, t) => ({ title: `In the interview now, ${a} of ${t} answered`, body: "The full report appears here once they finish and the answers are scored. This page refreshes by itself." }),
  ABANDONED: (a, t) => ({ title: `Stopped after ${a} of ${t} questions`, body: "They have been inactive for over two hours. Score again closes the interview and scores the answers they gave; the result is marked incomplete." }),
  EVALUATING: () => ({ title: "Scoring the interview", body: "This usually takes a minute or two. This page refreshes by itself." }),
  EVAL_FAILED: (_a, _t, err) => ({ title: "Scoring failed", body: `${err ? `${err}. ` : ""}Use Score again to retry.` }),
  DELETED: () => ({ title: "Interview deleted", body: "The recording, photos and report were removed." }),
};

/**
 * A Moxiv interview report — everything Moxiv returns for an interview, laid
 * out top to bottom: the verdict and how it was calculated, the evaluator's
 * summary, every score with its reasoning and the candidate's own words as
 * proof, behaviour, the CV check, integrity, the room check, the recording,
 * the transcript, the CV profile and the role it was scored against.
 * Works for a Nucleus candidate (Report) or any Moxiv interview by id.
 */
export function MoxivReport({ qkey, load }: { qkey: any[]; load: () => Promise<any> }) {
  const uid = React.useId().replace(/:/g, "");
  const q = useQuery({
    queryKey: qkey,
    queryFn: () => load() as Promise<any>,
    // Media links die after two hours, so this is never served from cache.
    staleTime: 0,
    gcTime: 0,
    refetchInterval: (query) => {
      const s = (query.state.data as any)?.summary?.status;
      return s === "EVALUATING" ? 5000 : s === "IN_PROGRESS" ? 15000 : false;
    },
  });

  if (q.isLoading) return <RowsSkeleton rows={6} />;
  if (q.isError) {
    const msg = String((q.error as any)?.message || "");
    if (/^404|not found/i.test(msg)) {
      return <Empty icon={Clock} title="This interview no longer exists in Moxiv"
                    hint="It was probably deleted on the Moxiv side. Use “Interview again” to give the candidate a new one." />;
    }
    return <ErrorState message={`Could not load the report — ${msg}`} onRetry={() => q.refetch()} />;
  }

  const d: any = q.data || {};
  const r: any = d.result || null;
  const sm: any = d.summary || {};
  const cand: any = d.candidate || {};
  const log: any = d.screening_log || {};
  const env: any = log.environment || {};
  const logEvents: any[] = log.events || [];
  const captures: any[] = log.captures || [];
  const photoReview: any = log.review || null;
  const history: any[] = d.history || [];
  const profile: any = d.profile || {};
  const role: any = d.role || {};
  const roleComp: any[] = d.competencies || [];
  const integ: any = d.integrity || {};
  const events: any[] = integ.events || [];
  const recordings: string[] = d.recording_urls || [];
  const entries: any[] = d.entries || [];
  const tasks: any[] = (r?.task_results?.length ? r.task_results : d.task_results) || [];
  const weights: any = d.weights || {};

  const status = String(sm.status || "");
  const answered = Number(sm.answered ?? history.length ?? 0);
  const total = Number(sm.total_questions ?? role.total_questions ?? 0);
  const started = Boolean(sm.started_at || history.length || logEvents.length);

  const comp: any[] = r ? Object.entries(r.competency_scores || {}).map(([k, v]: any) => ({ id: k, ...v })) : [];
  const dims: any[] = r ? Object.entries(r.dimension_scores || {}).map(([k, v]: any) => ({ key: k, ...(typeof v === "object" ? v : { score: v }) })) : [];
  const perResponse: any[] = r?.per_response || [];
  const cv: any = r?.cv_authenticity || {};
  const beh: any = r?.behavioural_assessment || {};
  const behTraits = ["engagement", "composure", "professionalism", "honesty", "coachability"].filter((k) => beh[k]);
  const dv: any = r?.department_value || {};

  const iScore = integ.integrity_score ?? r?.integrity_score ?? sm.integrity_score;
  const iLevel = integ.flag_level ?? r?.integrity_flag_level ?? sm.flag_level;
  const counts: Record<string, number> = integ.event_counts || events.reduce((acc: any, e: any) => {
    const t = e.type || e.event; acc[t] = (acc[t] || 0) + 1; return acc;
  }, {});
  const conf = r?.recommendation_confidence;
  const confText = conf == null ? "" : typeof conf === "number"
    ? `${Math.round(conf <= 1 ? conf * 100 : conf)}% confidence` : `${words(conf)} confidence`;
  const roomStatus = ROOM_STATUS[env.status || sm.environment_status || ""];

  const id = (k: string) => `${uid}-${k}`;
  const hasSummary = r && (r.interview_summary || (r.strengths || []).length || (r.weaknesses || []).length || dv.best_fit_area || (r.improvements || []).length);
  const nav = [
    hasSummary && { id: id("summary"), label: "Summary" },
    (dims.length || comp.length) && { id: id("scores"), label: "Scores" },
    perResponse.length && { id: id("answers"), label: "Answers" },
    tasks.length && { id: id("tasks"), label: "Exercises" },
    behTraits.length && { id: id("behaviour"), label: "Behaviour" },
    r && { id: id("cv"), label: "CV check" },
    { id: id("integrity"), label: "Integrity" },
    (env.status || logEvents.length || captures.length) && { id: id("room"), label: "Room check" },
    started && { id: id("recording"), label: "Recording" },
    (history.length || (started && total)) && { id: id("transcript"), label: "Transcript" },
    (profile.current_title || (profile.skills || []).length) && { id: id("profile"), label: "Candidate" },
    (role.title || roleComp.length) && { id: id("role"), label: "Role" },
    entries.length && { id: id("entries"), label: "Access" },
  ].filter(Boolean) as { id: string; label: string }[];

  const pending = !r ? (PENDING[status] || (() => ({ title: "No result yet", body: "The result appears here once the interview is scored." })))(answered, total, d.eval_error) : null;
  const breakdown: any = r?.score_breakdown || {};

  return (
    <div className="space-y-4">
      {/* ── Verdict ─────────────────────────────────────────────────────── */}
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center">
          <ScoreRing value={r ? r.overall_score : null} size={104} label="out of 100" />
          <div className="min-w-0 flex-1 space-y-2.5">
            {r ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={REC_TONE[r.recommendation] || "muted"} className="px-2.5 py-0.5 text-sm">
                    {REC_LABEL[r.recommendation] || words(r.recommendation)}
                  </Badge>
                  {confText && <span className="text-xs text-muted-foreground">{confText}</span>}
                </div>
                {r.evaluator_summary && <p className="text-sm leading-relaxed text-foreground/90">{r.evaluator_summary}</p>}
              </>
            ) : pending && (
              <>
                <p className="flex items-center gap-2 text-base font-semibold text-foreground">
                  {status === "EVALUATING" && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                  {pending.title}
                </p>
                <p className="text-sm leading-relaxed text-muted-foreground">{pending.body}</p>
              </>
            )}
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              <Badge variant={iLevel ? (FLAG_TONE[String(iLevel).toLowerCase()] || "muted") : events.length ? "warning" : "outline"} className="gap-1 font-normal">
                {iLevel && String(iLevel).toUpperCase() !== "LOW" ? <ShieldAlert className="h-3 w-3" /> : <ShieldCheck className="h-3 w-3" />}
                {iScore != null ? `Integrity ${Math.round(iScore)}${iLevel ? `, ${words(iLevel).toLowerCase()} risk` : ""}`
                  : `${events.length} integrity signal${events.length === 1 ? "" : "s"}`}
              </Badge>
              {roomStatus && <Badge variant={roomStatus.tone} className="gap-1 font-normal"><Camera className="h-3 w-3" />{roomStatus.label}</Badge>}
              {total > 0 && <Badge variant="outline" className="gap-1 font-normal"><MessageSquare className="h-3 w-3" />{answered} of {total} answered</Badge>}
              <Badge variant="outline" className="gap-1 font-normal"><Video className="h-3 w-3" />{recordings.length ? "Recorded" : "No recording"}</Badge>
            </div>
          </div>
        </div>

        {r && breakdown && (breakdown.competencies || breakdown.dimensions) ? (
          <div className="border-t border-border bg-muted/30 px-5 py-4">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <Scale className="h-3.5 w-3.5" /> How the score was calculated
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              {([["competencies", "Role skills"], ["dimensions", "Six dimensions"], ["cv_authenticity", "CV authenticity"]] as const).map(([k, label]) => {
                const cell = breakdown[k] || {};
                const excluded = k === "cv_authenticity" && cell.included === false;
                return (
                  <div key={k}>
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="text-muted-foreground">{label}, {weights[k] ?? cell.weight}%</span>
                      <span className="font-semibold tabular-nums text-foreground">{excluded ? "—" : Math.round(cell.score ?? 0)}</span>
                    </div>
                    <div className="mt-1.5"><Meter value={excluded ? 0 : cell.score ?? 0} thin /></div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {excluded ? "No CV, not counted" : `Adds ${Number(cell.contribution ?? 0).toFixed(1)} points`}
                    </p>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
              Integrity is scored separately and never changes this number. It only limits how far a flagged candidate can be recommended.
            </p>
          </div>
        ) : !r && total > 0 ? (
          <div className="border-t border-border bg-muted/30 px-5 py-3">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Progress</span><span className="tabular-nums">{Math.round((answered / total) * 100)}%</span>
            </div>
            <div className="mt-1.5 h-1.5 w-full rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (answered / total) * 100)}%` }} />
            </div>
          </div>
        ) : null}
      </div>

      {Array.isArray(r?.gates_applied) && r.gates_applied.length > 0 && (
        <Note tone="warning" icon={AlertTriangle} title="Rules applied to this recommendation">
          <ul className="space-y-1">{r.gates_applied.map((g: any, i: number) => <li key={i}>{typeof g === "string" ? g : g.reason || JSON.stringify(g)}</li>)}</ul>
        </Note>
      )}
      {Array.isArray(r?.risk_flags) && r.risk_flags.length > 0 && (
        <Note tone="danger" icon={ShieldAlert} title="Risk flags">
          <ul className="space-y-1">{r.risk_flags.map((f: any, i: number) => <li key={i}>{text(f)}</li>)}</ul>
        </Note>
      )}

      {nav.length > 2 && <ReportNav items={nav} />}

      {/* ── Summary ─────────────────────────────────────────────────────── */}
      {hasSummary && (
        <Section id={id("summary")} title="Summary" icon={Sparkles} description="The evaluator's read of the interview, each point backed by what the candidate said">
          <div className="space-y-6">
            {r.interview_summary && (
              <div><SubHead>What happened in the interview</SubHead>
                <p className="text-sm leading-relaxed text-foreground/90">{r.interview_summary}</p></div>
            )}
            <div className="grid gap-6 md:grid-cols-2">
              <div>
                <SubHead>Strengths</SubHead>
                <ul className="space-y-4">
                  {(r.strengths || []).map((x: any, i: number) => (
                    <li key={i}>
                      <p className="flex gap-2 text-sm font-medium"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />{text(x)}</p>
                      <div className="pl-6"><Evidence>{x?.evidence}</Evidence></div>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <SubHead>Weaknesses</SubHead>
                <ul className="space-y-4">
                  {(r.weaknesses || []).map((x: any, i: number) => (
                    <li key={i}>
                      <p className="flex gap-2 text-sm font-medium"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--warning))]" />{text(x)}</p>
                      <div className="pl-6">
                        {x?.impact && <p className="mt-1 text-xs text-muted-foreground"><span className="font-medium text-foreground">Impact: </span>{x.impact}</p>}
                        <Evidence>{x?.evidence}</Evidence>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            {dv.best_fit_area && (
              <div className="rounded-lg border border-border p-4">
                <SubHead>Where this person adds value</SubHead>
                <p className="flex items-center gap-2 text-sm font-semibold"><Target className="h-4 w-4 text-primary" />{dv.best_fit_area}</p>
                {dv.value_description && <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{dv.value_description}</p>}
                <Evidence>{dv.evidence}</Evidence>
                {Array.isArray(dv.ramp_up_needed) && dv.ramp_up_needed.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-muted-foreground">Would need to ramp up on</span>
                    <Chips list={dv.ramp_up_needed} tone="muted" />
                  </div>
                )}
              </div>
            )}
            {Array.isArray(r.improvements) && r.improvements.length > 0 && (
              <div>
                <SubHead>How they could improve</SubHead>
                <ul className="space-y-4">
                  {r.improvements.map((x: any, i: number) => (
                    <li key={i}>
                      <p className="flex gap-2 text-sm font-medium"><TrendingUp className="mt-0.5 h-4 w-4 shrink-0 text-primary" />{x?.area || text(x)}</p>
                      <div className="pl-6">
                        {x?.recommendation && <p className="mt-0.5 text-sm text-muted-foreground">{x.recommendation}</p>}
                        <Evidence>{x?.evidence}</Evidence>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Section>
      )}

      {/* ── Scores ──────────────────────────────────────────────────────── */}
      {(dims.length > 0 || comp.length > 0) && (
        <Section id={id("scores")} title="Scores" icon={BarChart3} description="Six dimensions and the role's skills, each with the evaluator's reasoning">
          {dims.length > 0 && (
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
              <div className="space-y-5">
                {dims.map((x: any) => (
                  <div key={x.key} className="border-b border-border pb-5 last:border-0 last:pb-0">
                    <div className="mb-1.5 flex items-baseline justify-between gap-3">
                      <span className="text-sm font-semibold">{DIMENSION_LABEL[x.key] || words(x.key)}</span>
                      <span className="text-sm font-semibold tabular-nums">{Math.round(x.score || 0)}<span className="text-xs font-normal text-muted-foreground"> / 100</span></span>
                    </div>
                    <Meter value={x.score} />
                    {x.description && <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">{x.description}</p>}
                    <Evidence>{x.evidence}</Evidence>
                    {((x.what_worked || []).length > 0 || (x.what_didnt || []).length > 0) && (
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        {(x.what_worked || []).length > 0 && (
                          <div className="rounded-lg border border-success/25 bg-success/5 p-3">
                            <p className="mb-1 text-xs font-semibold text-success">What worked</p>
                            <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">{x.what_worked.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul>
                          </div>
                        )}
                        {(x.what_didnt || []).length > 0 && (
                          <div className="rounded-lg border border-danger/25 bg-danger/5 p-3">
                            <p className="mb-1 text-xs font-semibold text-danger">What didn&apos;t</p>
                            <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">{x.what_didnt.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="order-first lg:order-none">
                <div className="rounded-lg border border-border p-3 lg:sticky lg:top-14">
                  <p className="text-xs font-semibold text-muted-foreground">Dimension profile</p>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <RadarChart data={dims.map((x) => ({ k: DIMENSION_LABEL[x.key] || words(x.key), score: Math.round(x.score || 0) }))} outerRadius="56%" margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
                        <PolarGrid stroke="hsl(var(--border))" />
                        <PolarAngleAxis dataKey="k" tick={RadarTick} />
                        <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                        <Radar dataKey="score" stroke="hsl(var(--primary))" strokeWidth={2} fill="hsl(var(--primary))" fillOpacity={0.15}
                               dot={{ r: 3, fill: "hsl(var(--primary))", stroke: "hsl(var(--card))", strokeWidth: 2 }} />
                        <RTooltip contentStyle={{ background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12 }}
                                  formatter={(v: any) => [`${v} / 100`, "Score"]} />
                      </RadarChart>
                    </ResponsiveContainer>
                  </div>
                  <p className="text-[11px] text-muted-foreground">Average {Math.round(dims.reduce((a, x) => a + Number(x.score || 0), 0) / dims.length)}, worth {weights.dimensions ?? "—"}% of the score</p>
                </div>
              </div>
            </div>
          )}

          {comp.length > 0 && (
            <div className={dims.length ? "mt-6 border-t border-border pt-5" : ""}>
              <SubHead>Role skills, scored against each skill&apos;s pass mark</SubHead>
              <div className="space-y-5">
                {comp.map((x: any) => {
                  const passMark = x.pass_threshold != null ? Number(x.pass_threshold) : undefined;
                  const below = passMark != null && Number(x.score) < passMark;
                  return (
                    <div key={x.id} className="border-b border-border pb-5 last:border-0 last:pb-0">
                      <div className="mb-1.5 flex items-baseline justify-between gap-3">
                        <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                          {x.competency || x.id}
                          {below && <Badge variant="danger" className="text-[10px]">Below pass mark {passMark}</Badge>}
                        </span>
                        <span className="text-sm font-semibold tabular-nums">{Math.round(x.score || 0)}<span className="text-xs font-normal text-muted-foreground"> / 100</span></span>
                      </div>
                      <Meter value={x.score} pass={passMark} />
                      <p className="mt-1 text-[11px] text-muted-foreground">Pass mark {passMark ?? "—"}{x.weightage != null ? `, weight ${x.weightage}` : ""}</p>
                      {x.reason && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{x.reason}</p>}
                      <Evidence>{x.evidence_ref}</Evidence>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </Section>
      )}

      {/* ── Answer by answer ────────────────────────────────────────────── */}
      {perResponse.length > 0 && (
        <Section id={id("answers")} title="Answer by answer" icon={MessageSquare} count={perResponse.length} description="How the evaluator read each response">
          <ol className="space-y-3">
            {perResponse.map((a: any, i: number) => (
              <li key={i} className="rounded-lg border border-border p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold tabular-nums">
                    {a.question_number || i + 1}
                  </span>
                  <p className="min-w-0 flex-1 text-sm font-medium leading-relaxed">{a.question || `Question ${i + 1}`}</p>
                  <div className="flex shrink-0 items-center gap-2">
                    {a.verdict && <Badge variant={ANSWER_TONE[a.verdict] || "muted"} className="text-[10px]">{words(a.verdict)}</Badge>}
                    {a.score != null && <span className="w-7 text-right text-sm font-semibold tabular-nums">{Math.round(a.score)}</span>}
                  </div>
                </div>
                <div className="pl-9">
                  {a.analysis && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{a.analysis}</p>}
                  <Evidence>{a.quote}</Evidence>
                  {a.red_flag && (
                    <p className="mt-2 flex gap-2 rounded-md border border-danger/25 bg-danger/5 px-3 py-2 text-xs text-foreground">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />{a.red_flag}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </Section>
      )}

      {/* ── Exercises ───────────────────────────────────────────────────── */}
      {tasks.length > 0 && (
        <Section id={id("tasks")} title="Exercises" icon={Wrench} count={tasks.length}
                 description={`Reported beside the interview score, not folded into it${r?.task_score ? `. Average ${Math.round(r.task_score)} / 100` : ""}`}>
          <div className="space-y-4">
            {tasks.map((t: any, i: number) => (
              <div key={t.task_id || i} className="rounded-lg border border-border p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold">{t.title || `Exercise ${i + 1}`}</p>
                    {t.primitive && <p className="text-xs text-muted-foreground">{words(t.primitive)} exercise</p>}
                  </div>
                  {t.average != null && <span className="text-lg font-semibold tabular-nums">{t.average}<span className="text-xs font-normal text-muted-foreground"> / 10</span></span>}
                </div>
                {t.summary && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t.summary}</p>}
                {Object.keys(t.scores || {}).length > 0 && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {Object.entries(t.scores).map(([k, v]: any) => (
                      <div key={k}>
                        <div className="flex justify-between text-xs"><span className="text-muted-foreground">{words(k)}</span><span className="font-semibold tabular-nums">{v} / 10</span></div>
                        <div className="mt-1"><Meter value={Number(v) * 10} thin /></div>
                      </div>
                    ))}
                  </div>
                )}
                {((t.strengths || []).length > 0 || (t.concerns || []).length > 0) && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {(t.strengths || []).length > 0 && (
                      <div className="rounded-lg border border-success/25 bg-success/5 p-3">
                        <p className="mb-1 text-xs font-semibold text-success">Strengths</p>
                        <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">{t.strengths.map((x: string, j: number) => <li key={j}>{x}</li>)}</ul>
                      </div>
                    )}
                    {(t.concerns || []).length > 0 && (
                      <div className="rounded-lg border border-danger/25 bg-danger/5 p-3">
                        <p className="mb-1 text-xs font-semibold text-danger">Concerns</p>
                        <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">{t.concerns.map((x: string, j: number) => <li key={j}>{x}</li>)}</ul>
                      </div>
                    )}
                  </div>
                )}
                {(t.evidence || []).map((e: string, j: number) => <Evidence key={j}>{e}</Evidence>)}
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* ── Behaviour ───────────────────────────────────────────────────── */}
      {behTraits.length > 0 && (
        <Section id={id("behaviour")} title="Behaviour" icon={UserRound} description="How they conducted themselves, separate from what they knew">
          {beh.summary && <p className="mb-4 text-sm leading-relaxed text-foreground/90">{beh.summary}</p>}
          <div className="grid gap-3 md:grid-cols-2">
            {behTraits.map((k) => {
              const t = beh[k] || {};
              return (
                <div key={k} className="rounded-lg border border-border p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{words(k)}</span>
                    <Badge variant={RATING_TONE[t.rating] || "muted"} className="text-[10px]">{t.rating ? words(t.rating) : "Not rated"}</Badge>
                  </div>
                  {t.note && <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{t.note}</p>}
                  <Evidence>{t.evidence}</Evidence>
                </div>
              );
            })}
          </div>
        </Section>
      )}

      {/* ── CV check ────────────────────────────────────────────────────── */}
      {r && (
        <Section id={id("cv")} title="CV check" icon={FileText} description="Does the candidate actually know their own CV? Their answers are the evidence"
                 action={d.cv_url ? (
                   <Button variant="outline" size="sm" asChild>
                     <a href={d.cv_url} target="_blank" rel="noreferrer"><Download className="h-3.5 w-3.5" /> {d.cv_filename || "CV"}</a>
                   </Button>) : undefined}>
          {cv.included === false ? (
            <p className="text-sm text-muted-foreground">No CV was provided, so there were no claims to verify. This part was left out of the score and its weight shared across the other two.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-4">
                <ScoreRing value={cv.score} size={72} />
                <div className="min-w-0 flex-1 space-y-1.5">
                  {cv.verdict && <Badge variant={CV_TONE[cv.verdict] || "muted"}>{words(cv.verdict)}</Badge>}
                  <p className="text-xs text-muted-foreground">Worth {weights.cv_authenticity ?? "—"}% of the final score</p>
                </div>
              </div>
              {cv.description && <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{cv.description}</p>}
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                {([
                  ["verified_claims", "Verified", "Backed by lived detail", CheckCircle2, "text-success", "evidence"],
                  ["unverified_claims", "Unverified", "Not tested, not an accusation", HelpCircle, "text-muted-foreground", "reason"],
                  ["contradicted_claims", "Contradicted", "Conflicts with their own answers", XCircle, "text-danger", "evidence"],
                ] as const).map(([k, label, hint, Icon, ic, field]) => {
                  const list: any[] = cv[k] || [];
                  return (
                    <div key={k} className="rounded-lg border border-border p-3">
                      <p className="flex items-center gap-1.5 text-sm font-semibold"><Icon className={`h-4 w-4 ${ic}`} />{label}
                        <span className="ml-auto text-xs font-normal tabular-nums text-muted-foreground">{list.length}</span></p>
                      <p className="text-[11px] text-muted-foreground">{hint}</p>
                      <ul className="mt-2.5 space-y-3">
                        {list.length === 0 && <li className="text-xs text-muted-foreground">None</li>}
                        {list.map((c: any, i: number) => (
                          <li key={i}>
                            <p className="text-xs font-medium text-foreground">{text(c)}</p>
                            {field === "reason"
                              ? c?.reason && <p className="mt-1 text-xs text-muted-foreground">{c.reason}</p>
                              : <Evidence>{c?.[field]}</Evidence>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </Section>
      )}

      {/* ── Integrity ───────────────────────────────────────────────────── */}
      <Section id={id("integrity")} title="Integrity" icon={ShieldAlert} count={events.length || undefined}
               description="Signals from the candidate's browser during the interview. They flag; they never reject on their own">
        <div className="flex flex-wrap items-center gap-4">
          <ScoreRing value={iScore} size={72} tone={iLevel ? ({ LOW: "success", MEDIUM: "warning", HIGH: "danger" } as Record<string, Tone>)[String(iLevel).toUpperCase()] : undefined} />
          <div className="min-w-0 flex-1 space-y-1.5">
            {iLevel
              ? <Badge variant={FLAG_TONE[String(iLevel).toLowerCase()] || "muted"}>{words(iLevel)} risk</Badge>
              : <Badge variant="outline">Final score given when the interview ends</Badge>}
            <p className="text-sm text-muted-foreground">
              {events.length === 0
                ? "No integrity signals were raised."
                : `${events.length} signal${events.length === 1 ? " was" : "s were"} raised${integ.dropped_events ? ` (${integ.dropped_events} more counted but not stored)` : ""}. Review the timeline before deciding; these are flags, not proof.`}
            </p>
          </div>
        </div>
        {Object.keys(counts).length > 0 && (
          <div className="mt-4 grid gap-2 sm:grid-cols-2 md:grid-cols-3">
            {Object.entries(counts).map(([t, n]) => (
              <div key={t} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                <span className="text-xs">{SIGNAL_LABEL[t] || words(t)}</span>
                <span className="text-xs font-semibold tabular-nums">{n}×</span>
              </div>
            ))}
          </div>
        )}
        {events.length > 0 && (
          <div className="mt-4">
            <SubHead>Timeline</SubHead>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {events.map((e: any, i: number) => {
                const meta = Object.entries(e.meta || {}).filter(([, v]) => v != null && v !== "" && typeof v !== "object");
                return (
                  <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 text-sm">
                    <span className="w-36 shrink-0 text-xs tabular-nums text-muted-foreground">{when(e.ts || e.at || e.time)}</span>
                    <span className="min-w-0 flex-1 font-medium">{SIGNAL_LABEL[e.type || e.event] || words(e.type || e.event)}
                      {meta.length > 0 && <span className="ml-2 text-xs font-normal text-muted-foreground">{meta.map(([k, v]) => `${words(k)}: ${v}`).join(", ")}</span>}
                    </span>
                    {e.weight != null && <span className="text-xs tabular-nums text-danger">−{e.weight}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {r?.environment_review && (
          <p className="mt-3 text-sm text-muted-foreground"><span className="font-medium text-foreground">Room review: </span>
            {typeof r.environment_review === "string" ? r.environment_review : r.environment_review.summary || JSON.stringify(r.environment_review)}</p>
        )}
      </Section>

      {/* ── Room check ──────────────────────────────────────────────────── */}
      {(env.status || logEvents.length > 0 || captures.length > 0) && (
        <Section id={id("room")} title="Room check" icon={Camera} count={captures.length || undefined}
                 description="The guided camera routine before the interview: right, left, up and down">
          <div className="flex flex-wrap items-center gap-2">
            {roomStatus && <Badge variant={roomStatus.tone}>{env.status === "FAILED" ? "Failed, continued unverified" : roomStatus.label}</Badge>}
          </div>
          <div className="mt-3">
            <Facts rows={[
              ["Attempts", env.attempts],
              ["Not completed", env.failed_attempts],
              ["Passed on attempt", env.passed_attempt],
              ["Started", env.started_at ? fmtDate(env.started_at) : ""],
              ["Finished", env.completed_at ? fmtDate(env.completed_at) : ""],
              ["Positions done", Array.isArray(env.positions_completed) ? (env.positions_completed.length ? env.positions_completed.join(", ") : "None") : ""],
            ]} />
          </div>

          {captures.length > 0 && (
            <div className="mt-5">
              <SubHead>AI check of the room photos</SubHead>
              {!photoReview || photoReview.status === "RUNNING" ? (
                <p className="text-sm text-muted-foreground">{photoReview ? "Checking the photos now, up to a minute." : "Not checked yet. Use Review room scan to run it."}</p>
              ) : photoReview.status === "FAILED" ? (
                <p className="text-sm text-danger">The photo check failed{photoReview.error ? `: ${photoReview.error}` : ""}. Use Review room scan to run it again.</p>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={photoReview.verdict === "CLEAR" ? "success" : photoReview.verdict === "REVIEW" ? "warning" : "danger"}>
                      {photoReview.verdict === "CLEAR" ? "No cheating signs found" : photoReview.verdict === "REVIEW" ? "Needs a look" : "Possible cheating"}
                    </Badge>
                    {photoReview.summary && <span className="text-sm">{photoReview.summary}</span>}
                  </div>
                  {(photoReview.findings || []).length > 0 && (
                    <ul className="space-y-1.5">
                      {photoReview.findings.map((f: string, i: number) => (
                        <li key={i} className="flex gap-2 rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-xs">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[hsl(var(--warning))]" />{f.charAt(0).toUpperCase() + f.slice(1)}
                        </li>
                      ))}
                    </ul>
                  )}
                  {photoReview.reviewed_at && <p className="text-[11px] text-muted-foreground">Checked {fmtDate(photoReview.reviewed_at)}{photoReview.model ? ` by ${photoReview.model}` : ""}. The AI flags; look at the photos before acting on it.</p>}
                </div>
              )}

              {Array.from(new Set(captures.map((c) => c.attempt))).sort((a, b) => b - a).map((a) => (
                <div key={String(a)} className="mt-4">
                  <p className="mb-2 text-xs text-muted-foreground">Attempt {a ?? "—"}{env.passed_attempt === a ? ", passed" : ""}</p>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    {captures.filter((c) => c.attempt === a).map((c: any, i: number) => {
                      const pr = (photoReview?.photos || []).find((p: any) => p.position === c.position && p.attempt === c.attempt);
                      return (
                        <a key={c.position || i} href={c.url} target="_blank" rel="noreferrer"
                           className="group overflow-hidden rounded-lg border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          {c.url
                            /* eslint-disable-next-line @next/next/no-img-element */
                            ? <img src={c.url} alt={`Room, ${c.label || c.position}`} className="aspect-video w-full object-cover group-hover:opacity-90" />
                            : <div className="grid aspect-video place-items-center bg-muted text-xs text-muted-foreground">Image missing</div>}
                          <div className="space-y-0.5 px-2.5 py-2">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-xs font-semibold capitalize">{c.label || c.position}</span>
                              {pr && <Badge variant={pr.risk === "LOW" ? "success" : pr.risk === "MEDIUM" ? "warning" : "danger"} className="text-[9px]">
                                {pr.risk === "LOW" ? "Clear" : pr.risk === "MEDIUM" ? "Unclear" : "Flagged"}</Badge>}
                            </div>
                            {(pr?.description || c.finding) && <p className="text-[11px] leading-snug text-muted-foreground">{pr?.description || c.finding}</p>}
                            {c.ts && <p className="text-[10px] tabular-nums text-muted-foreground">{when(c.ts)}</p>}
                            {c.estimated_degrees != null && <p className="text-[10px] text-muted-foreground">Moved about {Math.round(c.estimated_degrees)}°</p>}
                          </div>
                        </a>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {logEvents.length > 0 && (
            <div className="mt-5">
              <SubHead>Screening log</SubHead>
              <ul className="space-y-1.5">
                {logEvents.map((e: any, i: number) => {
                  const bad = ROOM_FAIL.has(e.type) || /fail|incomplete/i.test(e.type || "") || (e.type === "photo_review" && e.data?.verdict !== "CLEAR");
                  const good = e.type === "verification_passed";
                  return (
                    <li key={i} className={`flex flex-wrap items-start gap-x-4 gap-y-1 rounded-md border px-3 py-2 text-xs ${bad ? "border-danger/25 bg-danger/5" : good ? "border-success/25 bg-success/5" : "border-border"}`}>
                      <span className="w-36 shrink-0 tabular-nums text-muted-foreground">{when(e.ts)}</span>
                      <span className="min-w-0 flex-1 text-foreground">{e.message || words(e.type)}</span>
                      {e.attempt != null && <span className="shrink-0 text-muted-foreground">Attempt {e.attempt}</span>}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </Section>
      )}

      {/* ── Recording ───────────────────────────────────────────────────── */}
      {started && (
        <Section id={id("recording")} title="Recording" icon={Video} count={recordings.length || undefined}
                 description="The candidate's camera and microphone for the session">
          {recordings.length ? (
            <div className="space-y-4">
              {recordings.map((url, i) => (
                <div key={i} className="space-y-1.5">
                  {recordings.length > 1 && <p className="text-xs text-muted-foreground">Part {i + 1} of {recordings.length}{i > 0 ? ", after the candidate reloaded the page" : ""}</p>}
                  <video src={url} controls preload="metadata" className="max-h-[60vh] w-full rounded-lg border border-border bg-black" />
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {status === "IN_PROGRESS" ? "The recording appears once the interview ends." : "No recording was saved. The candidate may have blocked the camera, or their browser could not record."}
            </p>
          )}
        </Section>
      )}

      {/* ── Transcript ──────────────────────────────────────────────────── */}
      {(history.length > 0 || (started && total > 0)) && (
        <Section id={id("transcript")} title="Transcript" icon={FileText} count={history.length}
                 description={`Every question asked and the candidate's full answer${r?.language || role.language ? `, ${r?.language || role.language}` : ""}`}>
          <Transcript history={history} total={total} status={status} startedAt={sm.started_at} completedAt={sm.completed_at}
                      name={cand.name || sm.candidate_name || "Candidate"} roleTitle={role.title || sm.role_title}
                      skills={Object.fromEntries([...roleComp.map((c: any) => [c.competency_id, c.competency]), ...comp.map((c: any) => [c.id, c.competency])])}
                      perResponse={perResponse} events={events} />
        </Section>
      )}

      {/* ── Candidate profile ───────────────────────────────────────────── */}
      {(profile.current_title || (profile.skills || []).length > 0) && (
        <Section id={id("profile")} title="Candidate profile" icon={UserRound} description="What Moxiv read from the CV and built the questions from"
                 action={d.cv_url ? (
                   <Button variant="outline" size="sm" asChild>
                     <a href={d.cv_url} target="_blank" rel="noreferrer"><Download className="h-3.5 w-3.5" /> {d.cv_filename || "CV"}</a>
                   </Button>) : undefined}>
          <Facts rows={[
            ["Name", profile.name], ["Current title", profile.current_title],
            ["Experience", profile.experience_years != null ? `${profile.experience_years} years` : ""],
            ["Domain", profile.technical_domain], ["Employment gaps", profile.employment_gaps ? words(profile.employment_gaps) : ""],
            ["Job hopping", profile.job_hopping ? words(profile.job_hopping) : ""],
            ["Email", profile.email], ["Phone", profile.phone],
          ]} />
          <div className="mt-4 space-y-4">
            {([["Skills", profile.skills, "outline"], ["Companies", profile.companies, "outline"],
               ["Certifications", profile.certifications, "outline"], ["Achievements", profile.achievements, "outline"],
               ["Risk flags", profile.risk_flags, "danger"]] as const).map(([label, list, tone]) =>
              Array.isArray(list) && list.length > 0 ? (
                <div key={label}><SubHead>{label}</SubHead><Chips list={list} tone={tone as BadgeProps["variant"]} /></div>
              ) : null)}
            {Array.isArray(profile.education) && profile.education.length > 0 && (
              <div><SubHead>Education</SubHead>
                <ul className="space-y-1 text-sm">{profile.education.map((e: any, i: number) => (
                  <li key={i}>{typeof e === "string" ? e : [e.degree, e.field, e.institution, e.year].filter(Boolean).join(", ")}</li>
                ))}</ul></div>
            )}
            {Array.isArray(profile.projects) && profile.projects.length > 0 && (
              <div><SubHead>Projects</SubHead>
                <ul className="space-y-3">{profile.projects.map((p: any, i: number) => (
                  <li key={i} className="rounded-lg border border-border p-3">
                    <p className="text-sm font-medium">{p.name ? p.name.charAt(0).toUpperCase() + p.name.slice(1) : `Project ${i + 1}`}</p>
                    {p.description && p.description.toLowerCase() !== String(p.name || "").toLowerCase() && <p className="mt-0.5 text-sm text-muted-foreground">{p.description}</p>}
                    {(p.tech || []).length > 0 && <div className="mt-2"><Chips list={p.tech} tone="muted" /></div>}
                  </li>
                ))}</ul></div>
            )}
          </div>
        </Section>
      )}

      {/* ── Role ────────────────────────────────────────────────────────── */}
      {(role.title || roleComp.length > 0) && (
        <Section id={id("role")} title="Role it was scored for" icon={Briefcase} description="The rubric this interview was measured against">
          <Facts rows={[
            ["Role", role.title], ["Seniority", role.experience_level], ["Department", role.department],
            ["Questions", role.total_questions], ["Language", role.language],
            ["Question style", role.cv_based ? "Built from the candidate's CV" : role.cv_based === false ? "Built from the role" : ""],
          ]} />
          {role.description && <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{role.description}</p>}
          {roleComp.length > 0 && (
            <div className="mt-4 overflow-hidden rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr><th className="px-3 py-2 text-left font-medium">Skill</th><th className="px-3 py-2 text-right font-medium">Weight</th><th className="px-3 py-2 text-right font-medium">Pass mark</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {roleComp.map((c: any) => (
                    <tr key={c.competency_id}><td className="px-3 py-2">{c.competency}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{c.weightage}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{c.pass_threshold}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {Object.keys(weights).length > 0 && (
            <div className="mt-4">
              <SubHead>How the final score is weighted</SubHead>
              <div className="flex h-2 overflow-hidden rounded-full">
                {([["competencies", "bg-primary"], ["dimensions", "bg-primary/60"], ["cv_authenticity", "bg-primary/30"]] as const).map(([k, cls]) =>
                  Number(weights[k]) > 0 ? <div key={k} className={`${cls} border-r-2 border-card last:border-0`} style={{ width: `${weights[k]}%` }} /> : null)}
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {([["competencies", "Role skills", "bg-primary"], ["dimensions", "Six dimensions", "bg-primary/60"], ["cv_authenticity", "CV authenticity", "bg-primary/30"]] as const).map(([k, label, cls]) => (
                  <span key={k} className="flex items-center gap-1.5"><span className={`h-2 w-2 rounded-sm ${cls}`} />{label} {weights[k] ?? 0}%</span>
                ))}
              </div>
            </div>
          )}
        </Section>
      )}

      {/* ── How they got in ─────────────────────────────────────────────── */}
      {entries.length > 0 && (
        <Section id={id("entries")} title="How they got in" icon={LogIn} count={entries.length}
                 description="A CNIC plus the link opened this interview. If anything here looks wrong, check before deciding">
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr><th className="px-3 py-2 text-left font-medium">When</th><th className="px-3 py-2 text-left font-medium">How</th><th className="px-3 py-2 text-left font-medium">IP address</th><th className="px-3 py-2 text-left font-medium">Browser</th></tr>
              </thead>
              <tbody className="divide-y divide-border">
                {entries.map((e: any, i: number) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{fmtDate(e.at || e.time)}</td>
                    <td className="px-3 py-2">{VIA_LABEL[e.via] || words(e.via || e.method || e.how || "entry")}</td>
                    <td className="px-3 py-2 tabular-nums">{e.ip || "—"}</td>
                    <td className="max-w-[16rem] truncate px-3 py-2 text-xs text-muted-foreground" title={e.user_agent}>{e.user_agent || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      <p className="px-1 pt-1 text-[11px] leading-relaxed text-muted-foreground">
        {r?.evaluated_at || sm.evaluated_at
          ? `Scored ${fmtDate(r?.evaluated_at || sm.evaluated_at)}${r?.llm_provider ? ` by ${r.llm_provider}` : ""}${r?.rubric_version ? `, rubric ${r.rubric_version}` : ""}. `
          : "Not scored yet. "}
        Recording and photo links expire after two hours; reopening the report fetches fresh ones.
      </p>
    </div>
  );
}

/* ── the transcript ──────────────────────────────────────────────────────── */
const secs = (a?: string, b?: string) => (a && b ? Math.max(0, (new Date(b).getTime() - new Date(a).getTime()) / 1000) : null);
const dur = (s: number | null) => {
  if (s == null) return "";
  if (s < 60) return `${Math.round(s)}s`;
  const m = Math.floor(s / 60), r = Math.round(s % 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m${r ? ` ${r}s` : ""}`;
};
const wordCount = (t?: string) => String(t || "").trim().split(/\s+/).filter(Boolean).length;

/** Splits an exercise entry into its prompt, the work they described, and the follow-up discussion. */
function parseEntry(h: any) {
  const isTask = h.kind === "task" || String(h.question || "").startsWith("[interactive exercise]");
  let question = String(h.question || "");
  let title = "";
  if (isTask) {
    const m = question.match(/^\[interactive exercise\]\s*([^:]+):\s*([\s\S]*)$/);
    if (m) { title = m[1].trim(); question = m[2].trim(); }
  }
  let answer = String(h.answer || "");
  let followQ = h.followup_question || "", followA = h.followup_answer || "";
  const cut = answer.indexOf("\n\n[on being asked");
  if (cut >= 0) {
    if (!followQ) {
      const m = answer.slice(cut).match(/\[on being asked "([\s\S]*?)"\]\s*([\s\S]*)$/);
      if (m) { followQ = m[1]; followA = m[2]; }
    }
    answer = answer.slice(0, cut);
  }
  return { isTask, title, question, answer: answer.trim(), followQ, followA: String(followA).trim() };
}

function Highlight({ text: t, q }: { text: string; q: string }) {
  if (!q) return <>{t}</>;
  const parts = t.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi"));
  return <>{parts.map((p, i) => (p.toLowerCase() === q.toLowerCase()
    ? <mark key={i} className="rounded bg-warning/30 px-0.5 text-foreground">{p}</mark> : <React.Fragment key={i}>{p}</React.Fragment>))}</>;
}

function Transcript({ history, total, status, startedAt, completedAt, name, roleTitle, skills, perResponse, events }: {
  history: any[]; total: number; status: string; startedAt?: string; completedAt?: string; name: string;
  roleTitle?: string; skills: Record<string, string>; perResponse: any[]; events: any[];
}) {
  const [query, setQuery] = React.useState("");
  const q = query.trim();

  // Each answer's timing (from the previous answer, or the start), its score,
  // and the integrity signals raised while the question was on screen.
  const rows = history.map((h, i) => {
    const prev = i === 0 ? startedAt : history[i - 1]?.ts;
    const e = parseEntry(h);
    const pr = perResponse.find((p) => Number(p.question_number) === i + 1) || perResponse.find((p) => p.question && p.question === h.question);
    const flags = events.filter((ev) => {
      const t = ev.ts || ev.at; if (!t || !h.ts) return false;
      const after = prev ? new Date(t) > new Date(prev) : true;
      return after && new Date(t) <= new Date(h.ts);
    });
    return { h, i, e, took: secs(prev, h.ts), words: wordCount(e.answer) + wordCount(e.followA), pr, flags };
  });
  const firstTs = history[0]?.ts;
  const beforeStart = events.filter((ev) => firstTs && startedAt && new Date(ev.ts || ev.at) <= new Date(startedAt));
  const lastTs = history[history.length - 1]?.ts;
  const afterLast = events.filter((ev) => lastTs && new Date(ev.ts || ev.at) > new Date(lastTs));
  const totalWords = rows.reduce((a, r) => a + r.words, 0);
  const span = secs(startedAt, completedAt || lastTs);
  const shown = q ? rows.filter((r) => `${r.e.title} ${r.e.question} ${r.e.answer} ${r.e.followQ} ${r.e.followA}`.toLowerCase().includes(q.toLowerCase())) : rows;
  const missing = Math.max(0, total - history.length);

  const asText = () => [
    `Interview transcript: ${name}${roleTitle ? `, ${roleTitle}` : ""}`,
    startedAt ? `Started ${new Date(startedAt).toLocaleString()}` : "",
    `${history.length} of ${total || history.length} questions answered`, "",
    ...rows.map(({ h, i, e, took, pr }) => [
      `Q${i + 1}${e.isTask ? ` (exercise: ${e.title})` : ""}${skills[h.competency_id] ? ` [${skills[h.competency_id]}]` : ""}${took ? ` (${dur(took)})` : ""}`,
      `Interviewer: ${e.question}`,
      `${name}: ${e.answer || "(no answer)"}`,
      e.followQ ? `Interviewer: ${e.followQ}\n${name}: ${e.followA || "(no answer)"}` : "",
      pr ? `Evaluator: ${words(pr.verdict)}, ${Math.round(pr.score)}/100. ${pr.analysis || ""}` : "",
    ].filter(Boolean).join("\n")),
    missing ? `\nQuestions ${history.length + 1} to ${total} were not answered.` : "",
  ].join("\n").replace(/\n{3,}/g, "\n\n");

  const download = () => {
    const url = URL.createObjectURL(new Blob([asText()], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url; a.download = `transcript-${name.replace(/\s+/g, "-")}.txt`; a.click();
    URL.revokeObjectURL(url);
  };
  const copy = () => navigator.clipboard?.writeText(asText()).then(() => toast.success("Transcript copied"), () => toast.error("Could not copy"));

  const FlagLine = ({ list, label }: { list: any[]; label: string }) => list.length ? (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="flex items-center gap-1 text-[hsl(var(--warning))]"><ShieldAlert className="h-3.5 w-3.5" />{label}</span>
      {list.map((ev, k) => (
        <Badge key={k} variant="warning" className="font-normal">
          {SIGNAL_LABEL[ev.type || ev.event] || words(ev.type || ev.event)}, {new Date(ev.ts || ev.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
        </Badge>
      ))}
    </div>
  ) : null;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-4">
        {([
          ["Answered", `${history.length} of ${total || history.length}`],
          ["Time in interview", span == null ? "—" : span < 60 ? "Under a minute" : dur(span)],
          ["Words spoken", totalWords.toLocaleString()],
          ["Average answer", history.length ? `${Math.round(totalWords / history.length)} words` : "—"],
        ] as const).map(([k, v]) => (
          <div key={k} className="bg-card px-3.5 py-2.5">
            <p className="text-[11px] text-muted-foreground">{k}</p>
            <p className="mt-0.5 text-sm font-semibold tabular-nums">{v}</p>
          </div>
        ))}
      </div>

      {history.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the transcript"
                 aria-label="Search the transcript"
                 className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <Button variant="outline" size="sm" onClick={copy}><FileText className="h-3.5 w-3.5" /> Copy</Button>
          <Button variant="outline" size="sm" onClick={download}><Download className="h-3.5 w-3.5" /> Download</Button>
        </div>
      )}

      {!q && <FlagLine list={beforeStart} label="Before the first question" />}

      <ol className="space-y-6">
        {shown.map(({ h, i, e, took, words: wc, pr, flags }) => (
          <li key={h.question_id || i} className="space-y-2.5">
            <div className="flex gap-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold tabular-nums text-primary">
                {e.isTask ? <Wrench className="h-3.5 w-3.5" /> : i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span>Interviewer, question {i + 1}{total ? ` of ${total}` : ""}</span>
                  {e.isTask && <Badge variant="default" className="text-[10px]">Exercise{e.title ? `: ${e.title}` : ""}</Badge>}
                  {h.kind === "reasoning" && <Badge variant="default" className="text-[10px]">Reasoning problem</Badge>}
                  {skills[h.competency_id] && <Badge variant="outline" className="text-[10px] font-normal">Tests {skills[h.competency_id]}</Badge>}
                </div>
                <p className="mt-1 text-sm font-medium leading-relaxed"><Highlight text={e.question} q={q} /></p>
              </div>
            </div>

            <div className="ml-10 rounded-lg border border-border bg-muted/40 px-4 py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{name}</span>
                {h.ts && <span className="tabular-nums">{when(h.ts)}</span>}
                {took != null && took > 0 && <span className="tabular-nums">took {dur(took)}</span>}
                <span className="tabular-nums">{wc} words</span>
              </div>
              <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
                {e.answer ? <Highlight text={e.answer} q={q} /> : <em className="text-muted-foreground">No answer given</em>}
              </p>
              {e.followQ && (
                <div className="mt-3 border-t border-border pt-3">
                  <p className="text-xs text-muted-foreground">Interviewer follow-up</p>
                  <p className="mt-0.5 text-sm font-medium"><Highlight text={e.followQ} q={q} /></p>
                  <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
                    {e.followA ? <Highlight text={e.followA} q={q} /> : <em className="text-muted-foreground">No answer given</em>}
                  </p>
                </div>
              )}
            </div>

            {(pr || flags.length > 0) && (
              <div className="ml-10 space-y-2">
                {pr && (
                  <div className="flex flex-wrap items-start gap-2 text-xs">
                    <Badge variant={ANSWER_TONE[pr.verdict] || "muted"} className="text-[10px]">{words(pr.verdict)}, {Math.round(pr.score)}</Badge>
                    {pr.analysis && <span className="min-w-0 flex-1 leading-relaxed text-muted-foreground">{pr.analysis}</span>}
                  </div>
                )}
                {pr?.red_flag && (
                  <p className="flex gap-2 text-xs text-danger"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{pr.red_flag}</p>
                )}
                <FlagLine list={flags} label="While answering" />
              </div>
            )}
          </li>
        ))}
      </ol>

      {q && shown.length === 0 && <p className="text-sm text-muted-foreground">Nothing in the transcript matches &ldquo;{q}&rdquo;.</p>}
      {!q && <FlagLine list={afterLast} label="After the last answer" />}

      {!q && missing > 0 && (
        <div className="flex gap-3 rounded-lg border border-dashed border-border px-4 py-3">
          <Clock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="text-sm">
            <p className="font-medium">
              {missing === 1 ? `Question ${total} was not answered` : `Questions ${history.length + 1} to ${total} were not answered`}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              {status === "IN_PROGRESS" ? `Question ${history.length + 1} is on the candidate's screen now. The rest are written live from their answers, so they appear here as they are asked.`
                : status === "ABANDONED" ? `The candidate left after question ${history.length}. Moxiv writes each question from the previous answer, so the remaining ${missing} were never generated.`
                : status === "REGISTERED" || status === "SCHEDULED" ? "The interview has not started."
                : `The interview ended after question ${history.length}, so it was scored as incomplete.`}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
