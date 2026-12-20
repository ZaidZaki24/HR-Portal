"use client";

/**
 * Hiring pipeline — Kanban board.
 *
 * Every stage is a column; candidate cards live in their stage's column and are
 * dragged between columns to move stage (same API as before, optimistic). A card
 * click opens the full candidate detail (Profile / Screening / Culture Fit /
 * Timeline + move controls) in a right-hand drawer, so all prior functionality
 * is preserved. Applied → Longlist is set by the Screening Agent; Shortlist
 * onward is human-in-the-loop.
 */

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  DndContext, DragOverlay, PointerSensor, useSensor, useSensors,
  useDraggable, useDroppable, closestCorners, type DragStartEvent, type DragEndEvent,
} from "@dnd-kit/core";
import {
  KanbanSquare, ChevronDown, Search, MapPin, Phone, Mail, Linkedin,
  ArrowRight, FileText, Briefcase, GraduationCap, Clock,
  Sparkles, Undo2, Target, ArrowLeft, Trash2,
} from "lucide-react";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
  DialogFooter, DialogClose,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ScreeningScorecard } from "@/components/candidates/screening-scorecard";
import { CultureFitTab } from "@/components/candidates/culture-fit";
import { AIInterviewTab } from "@/components/candidates/ai-interview";
import { taApi, candidatesApi, getRole } from "@/lib/api";
import { isLineManager } from "@/config/nav";
import { PipelineRoles } from "@/components/manager/pipeline-roles";
import { onOpenCandidate, onCandidateTab, onMoveCandidate } from "@/components/alex/alex-pipeline-bus";
import { cn } from "@/lib/utils";
import { withFrom } from "@/lib/nav-context";

const STAGE_DOT: Record<string, string> = {
  APPLIED: "bg-slate-400", LONGLIST: "bg-plum-500", SHORTLIST: "bg-plum-500",
  CULTURE_QUOTIENT: "bg-jazz-500", INTERVIEW_1: "bg-amber-500",
  INTERVIEW_2: "bg-emerald-500", REJECTED: "bg-rose-400",
};
// The next step follows the role's own flow — the board's stages already come
// per role (L1/L2/associate/contract/intern include the AI interview; L3–L7 don't).
const NEXT_LABEL: Record<string, string> = {
  LONGLIST: "Move to Longlist", SHORTLIST: "Shortlist",
  INTERVIEW_1: "Send to Moxiv", CULTURE_QUOTIENT: "Send to Culture Quotient",
  INTERVIEW_2: "Move to Panel Interview",
};
function nextAction(stage: string, stages: { key: string }[]): { to: string; label: string } | null {
  const order = stages.map((s) => s.key).filter((k) => k !== "REJECTED");
  const i = order.indexOf(stage);
  const to = i >= 0 ? order[i + 1] : undefined;
  return to ? { to, label: NEXT_LABEL[to] || `Move to ${to}` } : null;
}

function scoreTone(s?: number | null): BadgeProps["variant"] {
  if (s == null) return "muted";
  if (s >= 75) return "success";
  if (s >= 60) return "default";
  if (s >= 45) return "warning";
  return "danger";
}
function timeAgo(iso?: string) {
  if (!iso) return "";
  const d = new Date(iso); if (isNaN(+d)) return "";
  const days = Math.floor((Date.now() - +d) / 86400000);
  if (days < 1) return "today";
  if (days < 30) return `${days}d ago`;
  const m = Math.floor(days / 30);
  if (m < 12) return `about ${m} month${m > 1 ? "s" : ""} ago`;
  const y = Math.floor(m / 12);
  return `about ${y} year${y > 1 ? "s" : ""} ago`;
}
const initials = (n?: string) =>
  (n || "?").split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase();

// Deterministic gradient avatar (inline so Tailwind can't purge dynamic classes).
function avatarStyle(name: string): React.CSSProperties {
  let h = 0;
  for (const c of name || "?") h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  return { background: `linear-gradient(135deg, hsl(${hue} 66% 55%), hsl(${(hue + 38) % 360} 64% 47%))` };
}

export default function PipelinePage() {
  return (
    <React.Suspense fallback={<div className="p-8 text-sm text-muted-foreground">Loading pipeline…</div>}>
      <PipelineView />
    </React.Suspense>
  );
}

/**
 * Everyone starts job-first: a list of open roles (with each role's pipeline
 * health) and opens a role's board from there. Line managers and HODs see the
 * roles in their scope (grouped); HR sees every open role. A role's board opens
 * via ?job=, with an "All roles" link back to the overview.
 */
function PipelineView() {
  const job = useSearchParams().get("job");
  const [role, setRole] = React.useState<string | null | undefined>(undefined);
  React.useEffect(() => { setRole(getRole()); }, []);
  if (role === undefined) return null;
  if (!job) return isLineManager(role) ? <PipelineRoles /> : <HiringOverview />;
  return (
    <div className="space-y-4">
      <Link href="/pipeline" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> All roles
      </Link>
      <Board key={job} />
    </div>
  );
}

/* ── HR hiring overview: the main job-first view ──────────────────────────────
 * A list of every open role with its pipeline health — applicants, a per-stage
 * breakdown, the recruiting owner, and the one action waiting — so a recruiter
 * starts from the vacancy and drills into its candidates, instead of scanning a
 * flat list of everyone. Clicking a role opens that role's board. */
const OVERVIEW_STAGES: { key: string; label: string; cls: string }[] = [
  { key: "APPLIED", label: "Applied", cls: "bg-slate-50 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300" },
  { key: "LONGLIST", label: "Longlist", cls: "bg-plum-50 text-plum-700 dark:bg-plum-500/15 dark:text-plum-300" },
  { key: "SHORTLIST", label: "Shortlist", cls: "bg-plum-50 text-plum-700 dark:bg-plum-500/15 dark:text-plum-300" },
  { key: "INTERVIEW_1", label: "Moxiv", cls: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" },
  { key: "CULTURE_QUOTIENT", label: "Culture Quotient", cls: "bg-jazz-50 text-jazz-700 dark:bg-jazz-500/15 dark:text-jazz-300" },
  { key: "INTERVIEW_2", label: "Panel", cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" },
  { key: "OFFER", label: "Offer", cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" },
];
const ownerName = (o?: string) =>
  !o ? "Unassigned" : o.includes("@") ? o.split("@")[0].replace(/[._]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : o;

function HiringOverview() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["ta-postings"],
    queryFn: async () => (await taApi.listPostings()).postings as any[],
  });
  const roles = data || [];
  const totalApplicants = roles.reduce((n, r) => n + (r.applicant_count || 0), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Hiring pipeline</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">Pick a role to see its candidates and work through them.</p>
        </div>
        <div className="flex gap-2">
          <span className="rounded-lg border border-border bg-card px-3 py-1.5 text-sm"><b className="tabular-nums">{roles.length}</b> <span className="text-muted-foreground">open role{roles.length === 1 ? "" : "s"}</span></span>
          <span className="rounded-lg border border-border bg-card px-3 py-1.5 text-sm"><b className="tabular-nums">{totalApplicants}</b> <span className="text-muted-foreground">applicants</span></span>
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28 w-full rounded-xl" />)}</div>
      ) : isError ? (
        <div className="flex flex-col items-center gap-3 py-12 text-sm text-muted-foreground">
          <p>Couldn&apos;t load your open roles.</p>
          <Button size="sm" variant="outline" onClick={() => refetch()}>Retry</Button>
        </div>
      ) : roles.length === 0 ? (
        <EmptyRoles />
      ) : (
        <div className="space-y-3">
          {roles.map((r) => {
            const sc: Record<string, number> = r.stage_counts || {};
            const chips = OVERVIEW_STAGES.filter((s) => sc[s.key] > 0);
            return (
              <Link key={r.job_id} href={`/pipeline?job=${r.job_id}`}
                className="group block rounded-xl border border-border bg-card p-4 transition-all hover:border-primary/40 hover:shadow-md">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Briefcase className="h-4 w-4 shrink-0 text-primary" />
                      <span className="truncate text-base font-semibold text-foreground group-hover:text-primary">{r.job_title}</span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {[r.department, r.location].filter(Boolean).join(" · ") || "Live role"} · Owner: {ownerName(r.owner)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm text-muted-foreground"><b className="tabular-nums text-foreground">{r.applicant_count || 0}</b> applicant{r.applicant_count === 1 ? "" : "s"}</span>
                    <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {chips.length === 0 ? (
                    <span className="text-xs text-muted-foreground">No applicants in the pipeline yet.</span>
                  ) : chips.map((s) => (
                    <span key={s.key} className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium", s.cls)}>
                      <b className="tabular-nums">{sc[s.key]}</b> {s.label}
                    </span>
                  ))}
                  {sc.REJECTED > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                      <b className="tabular-nums">{sc.REJECTED}</b> Not selected
                    </span>
                  )}
                  {r.next_action && (
                    <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/5 px-2.5 py-0.5 text-[11px] font-medium text-primary">
                      <Sparkles className="h-3 w-3" /> {r.next_action}
                    </span>
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Board() {
  const qc = useQueryClient();
  const router = useRouter();
  // The job is the one in the address, always. (Switching job used to change
  // only the screen, so Back and refresh showed a different job, and with no
  // job it fell back to the first posting.)
  const jobId = useSearchParams().get("job") || undefined;
  const [search, setSearch] = React.useState("");
  const [selCid, setSelCid] = React.useState<string | null>(null);
  const [activeCard, setActiveCard] = React.useState<any | null>(null);
  const justDragged = React.useRef(false);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));

  // Let Alex / the guided tour open a candidate drawer reliably (no card-click sim).
  React.useEffect(() => onOpenCandidate((cid) => setSelCid(cid)), []);
  // Let the tour move a candidate (the live "drag" demo) via the real mutation.
  React.useEffect(() => onMoveCandidate((cid, to) => move.mutate({ cid, to })), []); // eslint-disable-line react-hooks/exhaustive-deps

  const postingsQ = useQuery({
    queryKey: ["ta-postings"],
    queryFn: async () => (await taApi.listPostings()).postings as any[],
  });
  const postings = postingsQ.data || [];

  const boardQ = useQuery({
    queryKey: ["ta-pipeline", jobId],
    queryFn: () => taApi.jobPipeline(jobId!) as Promise<any>,
    enabled: !!jobId,
    refetchInterval: 10000,
  });
  const board = boardQ.data;
  const stages: { key: string; label: string }[] = board?.stages || [];
  const columns: any[] = board?.columns || [];
  const label = (k: string) => stages.find((s) => s.key === k)?.label || k;

  const q = search.trim().toLowerCase();
  const cardsFor = (col: any): any[] =>
    q ? col.candidates.filter((c: any) => `${c.name} ${c.current_title || ""}`.toLowerCase().includes(q)) : col.candidates;
  const visibleCount = columns.reduce((n, col) => n + cardsFor(col).length, 0);

  const move = useMutation({
    mutationFn: ({ cid, to }: { cid: string; to: string }) => taApi.movePipelineStage(cid, to),
    onMutate: async ({ cid, to }) => {
      await qc.cancelQueries({ queryKey: ["ta-pipeline", jobId] });
      const prev = qc.getQueryData<any>(["ta-pipeline", jobId]);
      if (prev) qc.setQueryData(["ta-pipeline", jobId], moveCard(prev, cid, to));
      return { prev };
    },
    onError: (e: any, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["ta-pipeline", jobId], ctx.prev);
      toast.error(String(e?.message || e).replace(/^\d+:\s*/, ""));
    },
    onSuccess: (_d, v) => toast.success(`Moved to ${label(v.to)}`),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: ["ta-pipeline", jobId] });
      qc.invalidateQueries({ queryKey: ["candidate", v.cid] });
    },
  });

  // Permanently remove a candidate (e.g. a test/duplicate applicant).
  const del = useMutation({
    mutationFn: (cid: string) => taApi.deleteCandidate(cid),
    onSuccess: (r) => {
      toast.success(`Removed ${r?.name || "the candidate"}.`);
      setSelCid(null);
      qc.invalidateQueries({ queryKey: ["ta-pipeline", jobId] });
    },
    onError: (e: any) => toast.error(String(e?.message || e).replace(/^\d+:\s*/, "")),
  });

  // Run the Shortlisting Agent — promotes the top N% of the Longlist by ATS fit.
  const runSl = useMutation({
    mutationFn: () => taApi.runShortlist(jobId!) as Promise<any>,
    onSuccess: (r: any) => {
      if (r?.shortlisted > 0) toast.success(`Shortlisted top ${Math.round(r.top_percent ?? 10)}% — ${r.shortlisted} of ${r.pool} moved to Shortlist.`);
      else if (r?.pool > 0) toast.message("Already shortlisted — the top slice is in Shortlist. Use Undo to re-test.");
      else toast.message("Nothing to shortlist yet — no screened candidates on the Longlist.");
      qc.invalidateQueries({ queryKey: ["ta-pipeline", jobId] });
    },
    onError: (e: any) => toast.error(String(e?.message || e).replace(/^\d+:\s*/, "")),
  });
  const undoSl = useMutation({
    mutationFn: () => taApi.undoShortlist(jobId!) as Promise<any>,
    onSuccess: (r: any) => {
      toast.success(r?.reverted > 0 ? `Sent ${r.reverted} back to the Longlist.` : "Nothing to undo.");
      qc.invalidateQueries({ queryKey: ["ta-pipeline", jobId] });
    },
    onError: (e: any) => toast.error(String(e?.message || e).replace(/^\d+:\s*/, "")),
  });

  // Gate: promote the top % (by Moxiv score) of the Moxiv stage to Culture Quotient.
  const promoteCq = useMutation({
    mutationFn: () => taApi.promoteToCulture(jobId!) as Promise<any>,
    onSuccess: (r: any) => {
      if (r?.promoted > 0) toast.success(`Promoted top ${Math.round(r.top_percent ?? 10)}% by Moxiv score — ${r.promoted} of ${r.pool} moved to Culture Quotient.`);
      else if (r?.pool > 0 && r.pool < (r.min_pool ?? 3)) toast.message(`Only ${r.pool} scored Moxiv interview${r.pool === 1 ? "" : "s"} so far — need at least ${r.min_pool ?? 3} before ranking the top slice.`);
      else if (r?.pool > 0) toast.message("Top slice already in Culture Quotient — no one new to promote.");
      else toast.message("No scored Moxiv interviews yet — no one to promote.");
      qc.invalidateQueries({ queryKey: ["ta-pipeline", jobId] });
    },
    onError: (e: any) => toast.error(String(e?.message || e).replace(/^\d+:\s*/, "")),
  });

  // Gate: move everyone in Culture Quotient on to the Panel Interview.
  const promotePanel = useMutation({
    mutationFn: () => taApi.promoteToPanel(jobId!) as Promise<any>,
    onSuccess: (r: any) => {
      if (r?.moved > 0) toast.success(`Moved ${r.moved} to Panel Interview — each panel is being scheduled.`);
      else toast.message("No one in Culture Quotient to move.");
      qc.invalidateQueries({ queryKey: ["ta-pipeline", jobId] });
    },
    onError: (e: any) => toast.error(String(e?.message || e).replace(/^\d+:\s*/, "")),
  });
  const gatesBusy = runSl.isPending || undoSl.isPending || promoteCq.isPending || promotePanel.isPending;

  const onDragStart = (e: DragStartEvent) => {
    justDragged.current = false;
    setActiveCard(e.active.data.current?.card ?? null);
  };
  const onDragEnd = (e: DragEndEvent) => {
    justDragged.current = true;
    const card = e.active.data.current?.card;
    setActiveCard(null);
    const to = e.over ? String(e.over.id) : null;
    if (!card || !to || card.stage === to) return;
    move.mutate({ cid: String(e.active.id), to });
  };
  const openCard = (cid: string) => {
    if (justDragged.current) { justDragged.current = false; return; }
    setSelCid(cid);
  };

  if (postingsQ.isLoading) return <div className="p-8 text-sm text-muted-foreground">Loading roles…</div>;
  if (postings.length === 0) return <EmptyRoles />;

  const activePosting = postings.find((p) => p.job_id === jobId);
  const subtitle = [board?.job?.department, activePosting?.work_model, board?.job?.location].filter(Boolean).join(" · ") || "Live role";

  return (
    <div className="flex h-[calc(100vh-7.5rem)] min-h-[560px] flex-col gap-4">
      {/* ── Toolbar ────────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Briefcase className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="truncate text-2xl font-bold tracking-tight text-foreground">{board?.job?.title || activePosting?.job_title || "Pipeline"}</h1>
              <JobSwitcher postings={postings} onPick={(id) => { setSelCid(null); router.push(`/pipeline?job=${encodeURIComponent(id)}`); }} />
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Actively hiring
              </span>
            </div>
            <p className="mt-0.5 truncate text-sm text-muted-foreground">{subtitle}</p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search candidates"
              className="h-9 w-48 pl-8 text-sm" />
          </div>
          <Button size="sm" data-tour="run-shortlisting" onClick={() => runSl.mutate()} disabled={gatesBusy}>
            <Sparkles className="h-4 w-4" /> {runSl.isPending ? "Shortlisting…" : "Run Shortlisting Agent"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => undoSl.mutate()} disabled={gatesBusy}>
            <Undo2 className="h-4 w-4" /> {undoSl.isPending ? "Undoing…" : "Undo"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => promoteCq.mutate()} disabled={gatesBusy}
            title="Promote the top 10% (by Moxiv score) of the Moxiv stage to Culture Quotient">
            <ArrowRight className="h-4 w-4" /> {promoteCq.isPending ? "Promoting…" : "Promote Top 10% → Culture Quotient"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => promotePanel.mutate()} disabled={gatesBusy}
            title="Move everyone in Culture Quotient to the Panel Interview">
            <ArrowRight className="h-4 w-4" /> {promotePanel.isPending ? "Moving…" : "Move All → Panel Interview"}
          </Button>
        </div>
      </div>

      {/* ── Board ──────────────────────────────────────────────────────────── */}
      {boardQ.isError ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
          <p>Couldn&apos;t load this pipeline. Please try again.</p>
          <Button size="sm" variant="outline" onClick={() => boardQ.refetch()}>Retry</Button>
        </div>
      ) : boardQ.isLoading ? (
        <div className="grid flex-1 gap-2.5 overflow-hidden" style={{ gridTemplateColumns: "repeat(6, minmax(0, 1fr))" }}>
          {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-full rounded-xl" />)}
        </div>
      ) : columns.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">No stages configured for this role.</div>
      ) : (board?.total ?? 0) === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-6 text-center">
          <p className="text-base font-medium text-foreground">No applications received for this job</p>
          <p className="max-w-md text-sm text-muted-foreground">When candidates apply, they&apos;ll appear here. Use <span className="font-medium text-foreground">Find another role</span> above to open a different role&apos;s pipeline.</p>
        </div>
      ) : q && visibleCount === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
          <p>No candidates match “{search}”.</p>
          <Button size="sm" variant="outline" onClick={() => setSearch("")}>Clear search</Button>
        </div>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={onDragStart} onDragEnd={onDragEnd}>
          <div data-tour="pipeline-board" className="grid flex-1 gap-2.5 overflow-hidden pb-2"
            style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
            {columns.map((col) => (
              <Column key={col.key} colKey={col.key} label={label(col.key)} cards={cardsFor(col)} onOpen={openCard} />
            ))}
          </div>
          <DragOverlay dropAnimation={null}>
            {activeCard ? <div className="w-[210px] rotate-2"><CardBody c={activeCard} dragging /></div> : null}
          </DragOverlay>
        </DndContext>
      )}

      {/* ── Detail drawer ──────────────────────────────────────────────────── */}
      <Sheet open={!!selCid} onOpenChange={(o) => { if (!o) setSelCid(null); }}>
        <SheetContent side="right" className="w-full overflow-y-auto p-0 sm:max-w-full"
          onInteractOutside={(e) => { if (typeof window !== "undefined" && (window as any).__alexTour) e.preventDefault(); }}
          onPointerDownOutside={(e) => { if (typeof window !== "undefined" && (window as any).__alexTour) e.preventDefault(); }}>
          <SheetTitle className="sr-only">Candidate details</SheetTitle>
          {selCid && (
            <Profile cid={selCid} stages={stages}
              onMove={(to) => move.mutate({ cid: selCid, to })} moving={move.isPending}
              onDelete={() => del.mutate(selCid)} deleting={del.isPending}
              from={{ href: `/pipeline?job=${encodeURIComponent(jobId || "")}`, label: `${activePosting?.job_title || board?.job?.title || "the"} pipeline` }} />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

/* ── Role search-and-switch (replaces the dropdown arrow) ─────────────────── */
function JobSwitcher({ postings, onPick }: { postings: any[]; onPick: (id: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState("");
  const query = q.trim().toLowerCase();
  const filtered = query ? postings.filter((p) => (p.job_title || "").toLowerCase().includes(query)) : [];
  if (postings.length <= 1) return null;
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <PopoverTrigger asChild>
        <button aria-label="Find another role" title="Search for another role to open its pipeline"
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
          <Search className="h-3.5 w-3.5" /> Find another role
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[300px] p-0">
        <div className="border-b border-border p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
            <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a role by title…" className="h-9 pl-8 text-sm" />
          </div>
        </div>
        <div className="max-h-[320px] overflow-y-auto p-1.5">
          {!query ? (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">Type a role title to switch pipelines.</p>
          ) : filtered.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">No roles match “{q}”.</p>
          ) : (
            filtered.map((p) => {
              // Show enough to tell two vacancies with the same title apart.
              const detail = [p.department, p.location, p.work_model].filter(Boolean).join(" · ")
                || (p.grade_level ? `Grade ${p.grade_level}` : `Ref ${String(p.job_id).slice(-6)}`);
              return (
                <button key={p.job_id} onClick={() => { onPick(p.job_id); setOpen(false); setQ(""); }}
                  className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted">
                  <Briefcase className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">{p.job_title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{detail}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{p.applicant_count ?? 0} applied</span>
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/* ── Kanban column (droppable) ────────────────────────────────────────────── */
function Column({ colKey, label, cards, onOpen }: {
  colKey: string; label: string; cards: any[]; onOpen: (cid: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: colKey });
  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className="mb-2.5 flex items-center gap-1.5 px-0.5">
        <span className="truncate text-[14px] font-bold tracking-tight text-foreground">{label}</span>
        <span className="rounded-full bg-muted px-1.5 text-xs font-semibold tabular-nums text-muted-foreground">{cards.length}</span>
      </div>
      <div
        ref={setNodeRef}
        data-col={colKey}
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto rounded-xl px-0.5 pb-6 pt-0.5 transition-colors no-scrollbar",
          isOver && "bg-primary/[0.04] outline-dashed outline-2 -outline-offset-2 outline-primary/30",
        )}
      >
        {cards.length === 0 ? (
          <div className="mt-1 flex min-h-[150px] items-center justify-center rounded-xl border border-dashed border-border text-xs text-muted-foreground/60">
            Drop candidates here
          </div>
        ) : (
          cards.map((c) => <DraggableCard key={c.candidate_id} c={c} onOpen={onOpen} />)
        )}
      </div>
    </div>
  );
}

/* ── Draggable card wrapper ───────────────────────────────────────────────── */
function DraggableCard({ c, onOpen }: { c: any; onOpen: (cid: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: c.candidate_id, data: { card: c },
  });
  const style = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined;
  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={() => onOpen(c.candidate_id)}
      data-tour="candidate-card"
      data-cid={c.candidate_id}
      className={cn("group cursor-grab touch-none active:cursor-grabbing", isDragging && "opacity-40")}
    >
      <CardBody c={c} />
    </div>
  );
}

/* ── Card presentation ────────────────────────────────────────────────────── */
// The recruiter's hiring decision, shown as a small tag on the card.
const DECISION_TAG: Record<string, { label: string; cls: string }> = {
  HIRED: { label: "Hired", cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" },
  LATER: { label: "Consider later", cls: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" },
  REJECTED: { label: "Not selected", cls: "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300" },
};

function scoreChip(s?: number | null): string {
  if (s == null) return "bg-muted text-muted-foreground";
  if (s >= 75) return "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300";
  if (s >= 60) return "bg-plum-50 text-plum-700 dark:bg-plum-500/10 dark:text-plum-300";
  if (s >= 45) return "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300";
  return "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300";
}

function CardBody({ c, dragging }: { c: any; dragging?: boolean }) {
  const yrs = c.experience_years;
  return (
    <div className={cn(
      "rounded-xl border border-border/70 bg-card p-2.5 transition-all",
      dragging ? "shadow-xl" : "shadow-sm hover:border-border hover:shadow-md",
    )}>
      <div className="flex items-start gap-2">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white shadow-sm"
          style={avatarStyle(c.name || "")}>
          {initials(c.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-[13px] font-semibold leading-tight text-foreground">{c.name}</p>
          {c.current_title && <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{c.current_title}</p>}
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span className="truncate">{yrs ? `${yrs}y exp` : (c.source || "Careers")}</span>
        {c.screening_score != null && (
          <span className={cn("inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 font-semibold tabular-nums", scoreChip(c.screening_score))}>
            <Target className="h-3 w-3" /> {Math.round(c.screening_score)}
          </span>
        )}
      </div>
      {c.hiring_decision && DECISION_TAG[c.hiring_decision] && (
        <div className="mt-2">
          <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold", DECISION_TAG[c.hiring_decision].cls)}>
            <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" /> {DECISION_TAG[c.hiring_decision].label}
          </span>
        </div>
      )}
    </div>
  );
}

// ── Right-hand profile (in the drawer) ────────────────────────────────────────
function Profile({ cid, stages, onMove, moving, onDelete, deleting, from }: {
  cid: string; stages: { key: string; label: string }[];
  onMove: (to: string) => void; moving: boolean;
  onDelete?: () => void; deleting?: boolean;
  from?: { href: string; label: string };
}) {
  // Opens on "Full report": every section of the candidate at once.
  const [tab, setTab] = React.useState<"all" | "profile" | "screening" | "culture" | "interview" | "timeline">("all");
  const [confirmDel, setConfirmDel] = React.useState(false);
  const { data: c, isLoading } = useQuery({
    queryKey: ["candidate", cid],
    queryFn: () => candidatesApi.get(cid) as Promise<any>,
  });

  // In the Culture Quotient stage, open that tab first so scheduling is right
  // there (once per candidate; manual clicks still win).
  const autoedFor = React.useRef<string>("");
  React.useEffect(() => {
    if (c?.pipeline_stage === "CULTURE_QUOTIENT" && autoedFor.current !== cid) {
      autoedFor.current = cid;
      setTab("culture");
    }
  }, [cid, c?.pipeline_stage]);

  // Let Alex / the guided tour flip to a specific tab (screening, culture, …).
  React.useEffect(() => onCandidateTab((t) => setTab(t)), []);

  if (isLoading || !c) {
    return <div className="space-y-4 p-6"><Skeleton className="h-28 w-full" /><Skeleton className="h-8 w-64" /><Skeleton className="h-48 w-full" /></div>;
  }

  const stage = c.pipeline_stage || "APPLIED";
  const next = nextAction(stage, stages);
  const label = (k: string) => stages.find((s) => s.key === k)?.label || k;
  const work: any[] = c.work_experience || [];
  const skills: string[] = c.profile?.skills || c.screening_scorecard?.resume_skills || [];
  const history: any[] = [...(c.pipeline_history || [])].reverse();

  const PROFILE = (
          <div className="space-y-6">
            {c.summary && (
              <section>
                <p className="text-sm leading-relaxed text-muted-foreground">{c.summary}</p>
              </section>
            )}
            <section>
              <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <Briefcase className="h-3.5 w-3.5" /> Work experience {c.total_experience_years ? `· ${c.total_experience_years} yrs` : ""}
              </h3>
              {work.length === 0 ? <p className="text-sm text-muted-foreground">Not provided.</p> : (
                <div className="space-y-4">
                  {work.map((w, i) => (
                    <div key={i} className="border-l-2 border-border pl-4">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-sm font-semibold">{w.designation}{w.company ? ` · ${w.company}` : ""}</p>
                        <span className="text-xs text-muted-foreground">{w.from} – {w.is_current ? "Present" : w.to || "—"}</span>
                      </div>
                      {w.description && <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{w.description}</p>}
                    </div>
                  ))}
                </div>
              )}
            </section>
            {(c.highest_degree || (c.profile?.education || []).length > 0) && (
              <section>
                <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  <GraduationCap className="h-3.5 w-3.5" /> Education
                </h3>
                <p className="text-sm text-muted-foreground">
                  {c.highest_degree || (c.profile?.education || []).map((e: any) => (typeof e === "string" ? e : e.degree)).join("; ")}
                </p>
              </section>
            )}
            {skills.length > 0 && (
              <section>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Skills</h3>
                <div className="flex flex-wrap gap-1.5">
                  {skills.map((s) => <span key={s} className="rounded-md bg-muted px-2.5 py-1 text-xs text-foreground">{s}</span>)}
                </div>
              </section>
            )}
          </div>
  );
  const TIMELINE = (
          <div>
            <h3 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <Clock className="h-3.5 w-3.5" /> Pipeline history
            </h3>
            {history.length === 0 ? (
              <p className="text-sm text-muted-foreground">No stage moves yet. Applied {timeAgo(c.created_at)}.</p>
            ) : (
              <ol className="space-y-3">
                {history.map((h, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", STAGE_DOT[h.to] || "bg-muted")} />
                    <div className="text-sm">
                      <span className="font-medium">{label(h.to)}</span>
                      <span className="text-muted-foreground"> — from {label(h.from)} · by {h.by || "system"}</span>
                      <div className="text-xs text-muted-foreground">{timeAgo(h.at)}</div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </div>
  );
  const SCREENING = <ScreeningScorecard card={c.screening_scorecard} />;
  const CULTURE = <CultureFitTab c={c} />;
  const INTERVIEW = <AIInterviewTab c={c} />;

  return (
    <div data-tour="candidate-detail">
      {/* Cover + identity */}
      <div className="h-20 bg-gradient-to-r from-primary/10 via-muted to-secondary/20" />
      <div className="mx-auto max-w-5xl px-6 pb-4">
        <div className="-mt-8 flex items-end justify-between gap-4">
          <span className="flex h-16 w-16 items-center justify-center rounded-full border-4 border-card text-lg font-semibold text-white shadow-sm"
            style={avatarStyle(c.name || "")}>
            {initials(c.name)}
          </span>
          <div className="flex items-center gap-2">
            {next && (
              <Button size="sm" onClick={() => onMove(next.to)} disabled={moving}>
                {next.label} <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline">Move to <ChevronDown className="h-3.5 w-3.5" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>Move to stage</DropdownMenuLabel>
                {stages.filter((s) => s.key !== stage && s.key !== "REJECTED").map((s) => (
                  <DropdownMenuItem key={s.key} onClick={() => onMove(s.key)}>{s.label}</DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                {stage !== "REJECTED" && (
                  <DropdownMenuItem className="text-danger focus:text-danger" onClick={() => onMove("REJECTED")}>
                    Disqualify (Not selected)
                  </DropdownMenuItem>
                )}
                {onDelete && (
                  <DropdownMenuItem className="text-danger focus:text-danger" onClick={() => setConfirmDel(true)}>
                    <Trash2 className="h-3.5 w-3.5" /> Remove candidate…
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <Dialog open={confirmDel} onOpenChange={setConfirmDel}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Remove this candidate?</DialogTitle>
              <DialogDescription>
                “{c.name}” and everything attached to them — ATS profile, interviews
                and results, and communications — will be permanently deleted from
                this pipeline. If this is their only application, their careers
                sign-up account is removed too, so they can register again with the
                same email. This can’t be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
              <Button variant="destructive" disabled={deleting} onClick={() => onDelete?.()}>
                {deleting ? "Removing…" : "Remove candidate"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <div className="mt-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight">{c.name}</h2>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              <span className={cn("h-1.5 w-1.5 rounded-full", STAGE_DOT[stage])} /> {label(stage)}
            </span>
          </div>
          {c.headline && <p className="mt-0.5 text-sm text-muted-foreground">{c.headline}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {c.location && <span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5" />{c.location}</span>}
            {c.phone && <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5" />{c.phone}</span>}
            {c.email && <span className="inline-flex items-center gap-1.5"><Mail className="h-3.5 w-3.5" />{c.email}</span>}
            {c.linkedin && <a href={`https://${String(c.linkedin).replace(/^https?:\/\//, "")}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline"><Linkedin className="h-3.5 w-3.5" />LinkedIn</a>}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {c.screening_score != null && <Badge variant={scoreTone(c.screening_score)}>ATS fit {Math.round(c.screening_score)}/100</Badge>}
            {c.resume_url && (
              <Button size="sm" variant="outline" className="h-7" asChild>
                <a href={c.resume_url} target="_blank" rel="noreferrer"><FileText className="h-3.5 w-3.5" /> Résumé</a>
              </Button>
            )}
            <Button size="sm" variant="ghost" className="h-7" asChild>
              <Link href={withFrom(`/candidates/${cid}`, from?.href, from?.label)}>Full record</Link>
            </Button>
          </div>
          {c.flow_note && (
            <p className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
              {c.flow_note}
            </p>
          )}
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="border-y border-border bg-card">
        <div className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-6">
          {([["all", "Full report"], ["profile", "Profile"], ["screening", "ATS Profile"], ["culture", "Culture Fit"], ["interview", "AI Interview"], ["timeline", "Timeline"]] as const).map(([k, lbl]) => (
            <button key={k} onClick={() => setTab(k)} data-tour={`cand-tab-${k}`}
              className={cn("shrink-0 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors",
                tab === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {lbl}
            </button>
          ))}
        </div>
      </div>

      <div className="mx-auto max-w-5xl p-6">
        {tab === "profile" && PROFILE}

        {tab === "all" && (
          <div className="space-y-8">
            {([["Profile", PROFILE], ["ATS Profile", SCREENING], ["Culture Fit", CULTURE], ["AI Interview", INTERVIEW], ["Timeline", TIMELINE]] as const).map(([title, body]) => (
              <section key={title} aria-label={title} className="space-y-3">
                <h3 className="border-b border-border pb-2 text-sm font-semibold tracking-tight text-foreground">{title}</h3>
                {body}
              </section>
            ))}
          </div>
        )}

        {tab === "screening" && SCREENING}

        {tab === "culture" && CULTURE}

        {tab === "interview" && INTERVIEW}

        {tab === "timeline" && TIMELINE}
      </div>
    </div>
  );
}

function EmptyRoles() {
  return (
    <div className="rounded-xl border border-border bg-card p-12 text-center">
      <KanbanSquare className="mx-auto h-8 w-8 text-muted-foreground/50" />
      <p className="mt-3 font-medium">No live roles yet</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Approve a requisition and the Job Posting Agent publishes it — applicants then flow into this board.
      </p>
      <Button asChild variant="outline" className="mt-4"><Link href="/talent-acquisition">Go to Hiring</Link></Button>
    </div>
  );
}

// Immutable optimistic move of a card between columns in a cached board.
function moveCard(board: any, cid: string, toStage: string) {
  let moved: any = null;
  const columns = board.columns.map((col: any) => ({
    ...col,
    candidates: col.candidates.filter((c: any) => {
      if (c.candidate_id === cid) { moved = c; return false; }
      return true;
    }),
  }));
  if (!moved) return board;
  moved = { ...moved, stage: toStage };
  const out = columns.map((col: any) =>
    col.key === toStage ? { ...col, candidates: [moved, ...col.candidates] } : col);
  return { ...board, columns: out.map((c: any) => ({ ...c, count: c.candidates.length })) };
}
