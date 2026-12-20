"use client";

/**
 * AI Interview (Moxiv) — every interview on the Moxiv platform, live.
 *
 * Moxiv is where candidates sit the AI interview; this page is HR's window onto
 * all of it: status and progress, score and recommendation, integrity (score,
 * flag level, flags, room check), and — per interview — the full report with
 * Moxiv's admin actions (re-score, AI room review, fresh link, another attempt,
 * delete). Everything is a pass-through to Moxiv's admin API via our backend,
 * so the Moxiv key never reaches the browser.
 */

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Activity, CheckCircle2, ChevronDown, Copy, Flag, Link2, Loader2, RefreshCw, RotateCcw, Search, ShieldCheck,
  Trash2, Users, Video, XCircle,
} from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, ErrorState, RowsSkeleton } from "@/components/premium/states";
import { MoxivReport, STATUS, REC_TONE, FLAG_TONE } from "@/components/candidates/ai-interview";
import { usePagination, TablePager, SelectFilter } from "@/components/shared/table-pager";
import { taApi } from "@/lib/api";

const FILTERS: { key: string; label: string; match: (s: string) => boolean }[] = [
  { key: "all", label: "All", match: () => true },
  { key: "live", label: "Live", match: (s) => s === "IN_PROGRESS" },
  { key: "invited", label: "Invited", match: (s) => s === "REGISTERED" || s === "SCHEDULED" },
  { key: "scoring", label: "Scoring", match: (s) => s === "EVALUATING" || s === "EVAL_FAILED" },
  { key: "completed", label: "Completed", match: (s) => s === "COMPLETED" },
  { key: "abandoned", label: "Abandoned", match: (s) => s === "ABANDONED" },
];

const fmt = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
const words = (s?: string | null) => String(s || "").replace(/_/g, " ").toLowerCase();

export default function InterviewsPage() {
  const [filter, setFilter] = React.useState("all");
  const [q, setQ] = React.useState("");
  const [fRole, setFRole] = React.useState("");
  const [fRec, setFRec] = React.useState("");
  const [fFlag, setFFlag] = React.useState("");
  const [open, setOpen] = React.useState<any | null>(null);

  const status = useQuery({ queryKey: ["moxiv-status"], queryFn: () => taApi.moxivAdmin.status() as Promise<any> });
  const list = useQuery({
    queryKey: ["moxiv-interviews"],
    queryFn: async () => ((await taApi.moxivAdmin.list()) as any).interviews as any[],
    refetchInterval: 20_000, // live: an interview in progress updates itself
  });
  const all: any[] = list.data || [];
  const needle = q.trim().toLowerCase();
  const rows = all
    .filter((i) => (FILTERS.find((f) => f.key === filter) || FILTERS[0]).match(i.status))
    .filter((i) => !fRole || String(i.role_title || "") === fRole)
    .filter((i) => !fRec || String(i.recommendation || "") === fRec)
    .filter((i) => !fFlag || String(i.flag_level || "") === fFlag)
    .filter((i) => !needle || [i.candidate_name, i.candidate_email, i.cnic, i.role_title]
      .some((v) => String(v || "").toLowerCase().includes(needle)))
    .sort((a, b) => String(b.started_at || b.created_at || "").localeCompare(String(a.started_at || a.created_at || "")));

  const roleOpts = Array.from(new Set(all.map((i) => String(i.role_title || "")).filter(Boolean))).sort();
  const recOpts = Array.from(new Set(all.map((i) => String(i.recommendation || "")).filter(Boolean))).sort()
    .map((v) => ({ value: v, label: words(v) }));
  const flagOpts = Array.from(new Set(all.map((i) => String(i.flag_level || "")).filter(Boolean))).sort()
    .map((v) => ({ value: v, label: words(v) }));
  const pg = usePagination(rows, 10);

  const count = (f: string) => all.filter((i) => (FILTERS.find((x) => x.key === f) || FILTERS[0]).match(i.status)).length;
  const flagged = all.filter((i) => Number(i.flags || 0) > 0 || ["high", "critical", "medium"].includes(String(i.flag_level || "").toLowerCase())).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Moxiv AI Interview"
        description="The AI interview for L1, L2, Associate, Contract and Intern roles, live on Moxiv: progress, scores, integrity and the full report. Actions here happen in Moxiv."
        icon={<Video className="h-5 w-5" />}
      />
      {status.data && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className={`h-2 w-2 rounded-full ${status.data.configured ? "bg-emerald-500" : "bg-rose-500"}`} aria-hidden />
          {status.data.configured
            ? <>Connected live to {String(status.data.base || "Moxiv").replace(/^https?:\/\//, "")}</>
            : <>Not connected to Moxiv. Set MOXIV_API_BASE and MOXIV_API_KEY in the backend .env and restart the API.</>}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Interviews" value={list.data ? String(all.length) : "—"} icon={Users} />
        <StatCard label="Live now" value={list.data ? String(count("live")) : "—"} hint="in progress" icon={Activity} />
        <StatCard label="Scoring" value={list.data ? String(count("scoring")) : "—"} hint="being evaluated" icon={Loader2} />
        <StatCard label="Completed" value={list.data ? String(count("completed")) : "—"} hint="result ready" icon={CheckCircle2} />
        <StatCard label="Abandoned" value={list.data ? String(count("abandoned")) : "—"} hint="left mid-way" icon={XCircle} />
        <StatCard label="Integrity flags" value={list.data ? String(flagged) : "—"} hint="interviews with flags" icon={Flag} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={filter} onValueChange={setFilter}>
          <TabsList>
            {FILTERS.map((f) => (
              <TabsTrigger key={f.key} value={f.key}>
                {f.label} <span className="ml-1.5 text-xs tabular-nums opacity-60">{list.data ? count(f.key) : ""}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-72 max-w-full">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" placeholder="Search name, email, CNIC or role" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {roleOpts.length > 0 && <SelectFilter label="Role" value={fRole} onChange={setFRole} options={roleOpts} />}
          {recOpts.length > 0 && <SelectFilter label="Recommendation" value={fRec} onChange={setFRec} options={recOpts} />}
          {flagOpts.length > 0 && <SelectFilter label="Flag level" value={fFlag} onChange={setFFlag} options={flagOpts} />}
          <Button variant="outline" size="sm" onClick={() => list.refetch()} disabled={list.isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${list.isFetching ? "animate-spin" : ""}`} /> Refresh
          </Button>
        </div>
      </div>

      <Card className="p-0">
        {list.isLoading ? <div className="p-4"><RowsSkeleton rows={6} /></div>
          : list.isError ? <div className="p-4"><ErrorState message={`Moxiv did not answer — ${String((list.error as any)?.message || "")}`} onRetry={() => list.refetch()} /></div>
          : rows.length === 0 ? (
            <div className="p-8">
              <Empty icon={Video} title={all.length ? "No interviews match" : "No AI interviews yet"}
                hint={all.length ? "Choose another filter or clear the search." : "Interviews appear here as soon as a candidate is invited in Moxiv."} />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1080px] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="px-4 py-3 font-medium">Candidate</th>
                    <th className="px-3 py-3 font-medium">Role</th>
                    <th className="px-3 py-3 font-medium">Status</th>
                    <th className="px-3 py-3 font-medium">Progress</th>
                    <th className="px-3 py-3 text-right font-medium">Score</th>
                    <th className="px-3 py-3 font-medium">Recommendation</th>
                    <th className="px-3 py-3 font-medium">Integrity</th>
                    <th className="px-3 py-3 font-medium">Room check</th>
                    <th className="px-3 py-3 font-medium">Started</th>
                    <th className="px-4 py-3"><span className="sr-only">Open</span></th>
                  </tr>
                </thead>
                <tbody>
                  {pg.pageItems.map((i) => {
                    const st = STATUS[i.status] || { label: words(i.status), tone: "muted" as const };
                    return (
                      <tr key={i.interview_id} onClick={() => setOpen(i)}
                        className="cursor-pointer border-b border-border align-top last:border-b-0 hover:bg-muted/40">
                        <td className="px-4 py-3">
                          <p className="font-medium text-foreground">{i.candidate_name || "—"}</p>
                          <p className="text-xs text-muted-foreground">{i.candidate_email}{i.cnic ? `, CNIC ${i.cnic}` : ""}</p>
                        </td>
                        <td className="px-3 py-3">
                          <p>{i.role_title || "—"}</p>
                          <p className="text-xs text-muted-foreground">{words(i.source)}{i.has_cv ? ", CV on file" : ""}</p>
                        </td>
                        <td className="px-3 py-3"><Badge variant={st.tone}>{st.label}</Badge></td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                              <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(0, Math.min(100, Number(i.progress || 0)))}%` }} />
                            </div>
                            <span className="text-xs tabular-nums text-muted-foreground">{i.answered ?? 0}/{i.total_questions ?? "—"}</span>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums">{i.overall_score != null ? Math.round(i.overall_score) : "—"}</td>
                        <td className="px-3 py-3">
                          {i.recommendation ? <Badge variant={REC_TONE[i.recommendation] || "muted"}>{words(i.recommendation)}</Badge> : <span className="text-muted-foreground">—</span>}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {i.integrity_score != null && <span className="tabular-nums">{Math.round(i.integrity_score)}</span>}
                            {i.flag_level && <Badge variant={FLAG_TONE[String(i.flag_level).toLowerCase()] || "muted"}>{i.flag_level}</Badge>}
                            {Number(i.flags || 0) > 0 && <span className="text-xs text-[hsl(var(--warning))]">{i.flags} flag{i.flags === 1 ? "" : "s"}</span>}
                            {i.integrity_score == null && !i.flag_level && !Number(i.flags) && <span className="text-muted-foreground">—</span>}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          {i.environment_status
                            ? <Badge variant={i.environment_status === "PASSED" ? "success" : i.environment_status === "FAILED" ? "danger" : "muted"}>{words(i.environment_status)}</Badge>
                            : <span className="text-muted-foreground">—</span>}
                          {i.room_review && <p className="mt-0.5 text-xs text-muted-foreground">reviewed</p>}
                        </td>
                        <td className="px-3 py-3 text-xs text-muted-foreground">
                          {fmt(i.started_at || i.created_at)}
                          {i.completed_at && <p>done {fmt(i.completed_at)}</p>}
                        </td>
                        <td className="px-4 py-3 text-right text-xs font-semibold text-primary">Open</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="px-4 pb-1">
                <TablePager page={pg.page} totalPages={pg.totalPages} total={pg.total} from={pg.from} to={pg.to} onPage={pg.setPage} unit="interviews" />
              </div>
            </div>
          )}
      </Card>

      <InterviewSheet interview={open} onClose={() => setOpen(null)} />
    </div>
  );
}

/* ── one interview: report + Moxiv's admin actions ─────────────────────────── */
function InterviewSheet({ interview, onClose }: { interview: any | null; onClose: () => void }) {
  const qc = useQueryClient();
  const iid: string = interview?.interview_id || "";
  const [link, setLink] = React.useState("");
  React.useEffect(() => setLink(""), [iid]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["moxiv-interviews"] });
    qc.invalidateQueries({ queryKey: ["moxiv-interview", iid] });
  };
  const fail = (e: any) => toast.error(e?.message || "Moxiv rejected that");
  const evaluate = useMutation({ mutationFn: () => taApi.moxivAdmin.evaluate(iid), onSuccess: () => { toast.success("Moxiv is scoring the interview again"); refresh(); }, onError: fail });
  const room = useMutation({ mutationFn: () => taApi.moxivAdmin.roomReview(iid), onSuccess: () => { toast.success("Room review requested"); refresh(); }, onError: fail });
  const invite = useMutation({
    mutationFn: () => taApi.moxivAdmin.invite(iid) as Promise<any>,
    onSuccess: (r) => { setLink(r?.link_url || ""); toast.success("Fresh interview link created (valid 72 hours)"); },
    onError: fail,
  });
  const again = useMutation({ mutationFn: () => taApi.moxivAdmin.again(iid), onSuccess: () => { toast.success("A new attempt was created in Moxiv"); refresh(); }, onError: fail });
  const remove = useMutation({
    mutationFn: () => taApi.moxivAdmin.remove(iid),
    onSuccess: () => { toast.success("Interview deleted from Moxiv"); qc.invalidateQueries({ queryKey: ["moxiv-interviews"] }); onClose(); },
    onError: fail,
  });
  const busy = evaluate.isPending || room.isPending || invite.isPending || again.isPending || remove.isPending;
  const name = interview?.candidate_name || "this candidate";

  const st = STATUS[interview?.status] || { label: words(interview?.status), tone: "muted" as const };
  const copy = (text: string, what: string) => { navigator.clipboard?.writeText(text); toast.success(`${what} copied`); };
  const facts: [string, React.ReactNode][] = interview ? [
    ["Email", interview.candidate_email || "—"],
    ["CNIC", interview.cnic || "—"],
    ["Source", words(interview.source) || "—"],
    ["Started", fmt(interview.started_at || interview.created_at)],
    ["Completed", interview.completed_at ? fmt(interview.completed_at) : "Not yet"],
    ["Interview ID", (
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-mono text-xs text-foreground" title={iid}>{iid}</span>
        <span role="button" tabIndex={0} onClick={() => copy(iid, "Interview ID")}
          onKeyDown={(e) => e.key === "Enter" && copy(iid, "Interview ID")}
          aria-label="Copy interview ID" title="Copy"
          className="shrink-0 cursor-pointer rounded p-0.5 text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Copy className="h-3 w-3" />
        </span>
      </span>
    )],
  ] : [];

  return (
    <Sheet open={!!interview} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto p-0 sm:max-w-4xl">
        {/* Header: who, for what, where it stands */}
        <div className="border-b border-border bg-muted/30 px-6 pb-5 pt-6">
          <div className="flex items-start justify-between gap-4 pr-8">
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted-foreground">AI interview report</p>
              <SheetTitle className="mt-1 truncate text-xl tracking-tight">{interview?.candidate_name || "Unnamed candidate"}</SheetTitle>
              <p className="mt-0.5 truncate text-sm text-muted-foreground">{interview?.role_title}</p>
            </div>
            <Badge variant={st.tone} className="shrink-0">{st.label}</Badge>
          </div>
          <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
            {facts.map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="mt-0.5 truncate text-foreground">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            {/* A link only makes sense while the candidate can still get in. */}
            {["REGISTERED", "SCHEDULED", "IN_PROGRESS"].includes(interview?.status) && (
              <Button size="sm" disabled={busy} onClick={() => invite.mutate()} title="A new 72-hour link; nothing is emailed">
                <Link2 className="h-3.5 w-3.5" /> {invite.isPending ? "Creating link…" : "Fresh link"}
              </Button>
            )}
            <Button size="sm" variant={["REGISTERED", "SCHEDULED", "IN_PROGRESS"].includes(interview?.status) ? "outline" : "default"} disabled={busy} onClick={() => evaluate.mutate()} title="Re-run scoring; also closes out an abandoned interview">
              <RotateCcw className="h-3.5 w-3.5" /> {evaluate.isPending ? "Scoring…" : "Score again"}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" disabled={busy}>More actions <ChevronDown className="h-3.5 w-3.5" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuItem onClick={() => room.mutate()}>
                  <ShieldCheck className="h-4 w-4" /> Review room scan
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => confirm(`Give ${name} another attempt? Moxiv creates a new interview.`) && again.mutate()}>
                  <RefreshCw className="h-4 w-4" /> Another attempt
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-danger focus:text-danger"
                  onClick={() => confirm(`Permanently delete ${name}'s interview, recording, photos and report from Moxiv? This cannot be undone.`) && remove.mutate()}>
                  <Trash2 className="h-4 w-4" /> Delete interview
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {busy && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          </div>
          {link && (
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs">
              <span className="text-muted-foreground">New link</span>
              <span className="min-w-0 flex-1 truncate font-mono">{link}</span>
              <Button size="sm" variant="ghost" className="h-7" onClick={() => copy(link, "Link")}>
                <Copy className="h-3.5 w-3.5" /> Copy
              </Button>
            </div>
          )}
        </div>

        <div className="px-6 py-6">
          {iid && <MoxivReport qkey={["moxiv-interview", iid]} load={() => taApi.moxivAdmin.get(iid)} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}
