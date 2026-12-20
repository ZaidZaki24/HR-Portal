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
import { useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  DndContext, DragOverlay, PointerSensor, useSensor, useSensors,
  useDraggable, useDroppable, closestCorners, type DragStartEvent, type DragEndEvent,
} from "@dnd-kit/core";
import {
  KanbanSquare, ChevronDown, Search, MapPin, Phone, Mail, Linkedin,
  ArrowRight, FileText, Users2, Briefcase, GraduationCap, Clock,
  Sparkles, Undo2, MoreVertical, Award, Target, ArrowLeft,
} from "lucide-react";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

const STAGE_DOT: Record<string, string> = {
  APPLIED: "bg-slate-400", LONGLIST: "bg-plum-500", SHORTLIST: "bg-plum-500",
  CULTURE_QUOTIENT: "bg-jazz-500", INTERVIEW_1: "bg-amber-500",
  INTERVIEW_2: "bg-emerald-500", REJECTED: "bg-rose-400",
};
// The next step follows the role's own flow — the board's stages already come
// per role (L1/L2/associate/contract/intern include the AI interview; L3–L7 don't).
const NEXT_LABEL: Record<string, string> = {
  LONGLIST: "Move to Longlist", SHORTLIST: "Shortlist",
  INTERVIEW_1: "Send to AI Interview", CULTURE_QUOTIENT: "Send to Culture Quotient",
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
 * HR goes straight to the board. Line managers and HODs land on an overview of
 * every role in their scope (an HOD's grouped team by team) and open a role's
 * board from there.
 */
function PipelineView() {
  const job = useSearchParams().get("job");
  const [role, setRole] = React.useState<string | null | undefined>(undefined);
  React.useEffect(() => { setRole(getRole()); }, []);
  if (role === undefined) return null;
  if (!isLineManager(role)) return <Board />;
  if (!job) return <PipelineRoles />;
  return (
    <div className="space-y-4">
      <Link href="/pipeline" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> All roles
      </Link>
      <Board key={job} />
    </div>
  );
}

function Board() {
  const qc = useQueryClient();
  const urlJob = useSearchParams().get("job") || undefined;
  const [jobId, setJobId] = React.useState<string | undefined>(urlJob);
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
  React.useEffect(() => {
    if (!jobId && postings.length) setJobId(urlJob || postings[0].job_id);
  }, [postings, jobId, urlJob]);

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
              <JobSwitcher postings={postings} onPick={(id) => { setJobId(id); setSelCid(null); }} />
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
          <Button size="sm" data-tour="run-shortlisting" onClick={() => runSl.mutate()} disabled={runSl.isPending || undoSl.isPending}>
            <Sparkles className="h-4 w-4" /> {runSl.isPending ? "Shortlisting…" : "Run Shortlisting Agent"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => undoSl.mutate()} disabled={runSl.isPending || undoSl.isPending}>
            <Undo2 className="h-4 w-4" /> {undoSl.isPending ? "Undoing…" : "Undo"}
          </Button>
          <Badge variant="muted"><Users2 className="mr-1 h-3 w-3" />{board?.total ?? 0} in pipeline</Badge>
          {board?.track && (
            <span className="text-xs text-muted-foreground" title={`Applies to ${board.track.who}`}>
              Flow: <span className="font-medium text-foreground">{board.track.label}</span> ({board.track.reason})
            </span>
          )}
        </div>
      </div>

      {/* ── Board ──────────────────────────────────────────────────────────── */}
      {boardQ.isLoading ? (
        <div className="flex flex-1 gap-4 overflow-hidden">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-full w-[300px] shrink-0 rounded-xl" />)}
        </div>
      ) : columns.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">No stages configured for this role.</div>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={onDragStart} onDragEnd={onDragEnd}>
          <div data-tour="pipeline-board" className="flex flex-1 gap-6 overflow-x-auto pb-2">
            {columns.map((col) => (
              <Column key={col.key} colKey={col.key} label={label(col.key)} cards={cardsFor(col)} onOpen={openCard} />
            ))}
          </div>
          <DragOverlay dropAnimation={null}>
            {activeCard ? <div className="w-[308px] rotate-2"><CardBody c={activeCard} dragging /></div> : null}
          </DragOverlay>
        </DndContext>
      )}

      {/* ── Detail drawer ──────────────────────────────────────────────────── */}
      <Sheet open={!!selCid} onOpenChange={(o) => { if (!o) setSelCid(null); }}>
        <SheetContent side="right" className="w-full overflow-y-auto p-0 sm:max-w-2xl"
          onInteractOutside={(e) => { if (typeof window !== "undefined" && (window as any).__alexTour) e.preventDefault(); }}
          onPointerDownOutside={(e) => { if (typeof window !== "undefined" && (window as any).__alexTour) e.preventDefault(); }}>
          <SheetTitle className="sr-only">Candidate details</SheetTitle>
          {selCid && (
            <Profile cid={selCid} stages={stages}
              onMove={(to) => move.mutate({ cid: selCid, to })} moving={move.isPending} />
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
        <button aria-label="Search roles" title="Search roles"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
          <Search className="h-4 w-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[300px] p-0">
        <div className="border-b border-border p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
            <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search roles…" className="h-9 pl-8 text-sm" />
          </div>
        </div>
        <div className="max-h-[320px] overflow-y-auto p-1.5">
          {!query ? (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">Type to search roles…</p>
          ) : filtered.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">No roles match “{q}”.</p>
          ) : (
            filtered.map((p) => (
              <button key={p.job_id} onClick={() => { onPick(p.job_id); setOpen(false); setQ(""); }}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm transition-colors hover:bg-muted">
                <Briefcase className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{p.job_title}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{p.applicant_count ?? 0}</span>
              </button>
            ))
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
    <div className="flex h-full w-[320px] shrink-0 flex-col">
      <div className="mb-3 flex items-center gap-2 px-1.5">
        <span className={cn("h-2.5 w-2.5 rounded-full", STAGE_DOT[colKey] || "bg-muted")} />
        <span className="text-[15px] font-semibold text-foreground">{label}</span>
        <span className="text-sm font-medium tabular-nums text-muted-foreground">{cards.length}</span>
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
      "rounded-xl border border-border/70 bg-card p-4 transition-all",
      dragging
        ? "shadow-xl"
        : "shadow-[0_1px_3px_rgba(16,24,40,0.06),0_6px_16px_-4px_rgba(16,24,40,0.10)] hover:border-border hover:shadow-lg",
    )}>
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white shadow-sm"
          style={avatarStyle(c.name || "")}>
          {initials(c.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold leading-snug text-foreground">{c.name}</p>
          {c.current_title && <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{c.current_title}</p>}
        </div>
        <span className="-mr-1 -mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground/50 transition-colors group-hover:text-muted-foreground">
          <MoreVertical className="h-4 w-4" />
        </span>
      </div>

      <div className="mt-3.5 space-y-2">
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <Briefcase className="h-4 w-4 shrink-0 text-muted-foreground/70" />
          {yrs ? `${yrs} year${yrs === 1 ? "" : "s"} experience` : `Applied via ${c.source || "Careers Site"}`}
        </div>
        {c.current_company ? (
          <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <Award className="h-4 w-4 shrink-0 text-muted-foreground/70" /> Ex: {c.current_company}
          </div>
        ) : c.screening_band ? (
          <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <Award className="h-4 w-4 shrink-0 text-muted-foreground/70" /> {c.screening_band}
          </div>
        ) : null}
      </div>

      <div className="mt-3.5 flex items-center justify-between border-t border-border/60 pt-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" /> {timeAgo(c.applied_at) || "recently"}</span>
        {c.screening_score != null && (
          <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums", scoreChip(c.screening_score))}>
            <Target className="h-3 w-3" /> {Math.round(c.screening_score)}
          </span>
        )}
      </div>
    </div>
  );
}

// ── Right-hand profile (in the drawer) ────────────────────────────────────────
function Profile({ cid, stages, onMove, moving }: {
  cid: string; stages: { key: string; label: string }[];
  onMove: (to: string) => void; moving: boolean;
}) {
  // Opens on "Full report": every section of the candidate at once.
  const [tab, setTab] = React.useState<"all" | "profile" | "screening" | "culture" | "interview" | "timeline">("all");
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
      <div className="px-6 pb-4">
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
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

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
              <Link href={`/candidates/${cid}`}>Full record</Link>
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
      <div className="flex gap-1 border-y border-border bg-card px-6">
        {([["all", "Full report"], ["profile", "Profile"], ["screening", "Screening"], ["culture", "Culture Fit"], ["interview", "AI Interview"], ["timeline", "Timeline"]] as const).map(([k, lbl]) => (
          <button key={k} onClick={() => setTab(k)} data-tour={`cand-tab-${k}`}
            className={cn("border-b-2 px-3 py-2.5 text-sm font-medium transition-colors",
              tab === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {lbl}
          </button>
        ))}
      </div>

      <div className="p-6">
        {tab === "profile" && PROFILE}

        {tab === "all" && (
          <div className="space-y-8">
            {([["Profile", PROFILE], ["Screening", SCREENING], ["Culture Fit", CULTURE], ["AI Interview", INTERVIEW], ["Timeline", TIMELINE]] as const).map(([title, body]) => (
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
      <Button asChild variant="outline" className="mt-4"><Link href="/talent-acquisition">Go to Talent Acquisition</Link></Button>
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
