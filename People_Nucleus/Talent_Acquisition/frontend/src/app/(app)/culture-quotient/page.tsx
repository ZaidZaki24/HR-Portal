"use client";

/**
 * Culture Quotient, run from Nucleus.
 *
 * CQ's own console still exists and still works — this is the same data and the
 * same actions, reached through our backend so recruiters stay in one system.
 * Everything here is live: there is no local copy of CQ's data, so a change
 * made on this page is a change in Culture Quotient.
 *
 * Two things about CQ's numbers drive the display:
 *   • Scores floor at 33, not 0 — partial credit means the weakest sitting
 *     still returns 33. Bars are drawn across 33–100 or everyone looks worse
 *     than they are.
 *   • CQ never rejects anyone. Its `proceed`/`recommendation` fields are
 *     retired, so the hold decision below 60 is ours (see culture_quotient.py).
 */

import * as React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Users, CalendarClock, Briefcase, ListChecks, SlidersHorizontal, BarChart3,
  ScrollText, Search, RefreshCw, Trash2, RotateCcw, Send, Printer, FileText,
  Sparkles, AlertTriangle, Plus,
} from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { usePagination, TablePager, SelectFilter } from "@/components/shared/table-pager";
import { ChartCard } from "@/components/kpi-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
  DialogFooter, DialogClose,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Empty, ErrorState, RowsSkeleton } from "@/components/premium/states";
import { taApi, API_BASE, apiHeaders } from "@/lib/api";

/* ── CQ's scale ──────────────────────────────────────────────────────────── */
const FLOOR = 33;
const HOLD_BELOW = 60;
const barPct = (s: number) => Math.max(2, Math.min(100, ((s - FLOOR) / (100 - FLOOR)) * 100));

const statusTone: Record<string, BadgeProps["variant"]> = {
  scored: "success", scoring: "warning", in_progress: "secondary",
  pending: "muted", failed: "danger",
};

// Culture Quotient only has a report once an assessment is scored
// (pending → in_progress → complete → scoring → scored, or failed). Asking for
// one earlier gets "404 Report not found", so say where the candidate is instead.
const NOT_READY: Record<string, { title: string; body: string }> = {
  pending: { title: "Not started yet", body: "They have been invited but haven't opened the assessment. The report appears here once they finish and it is scored." },
  in_progress: { title: "Assessment in progress", body: "They have started but not submitted yet. The report appears here once they finish and it is scored." },
  complete: { title: "Submitted, waiting to be scored", body: "They have finished. Culture Quotient is about to score it; the report appears here in a few minutes." },
  scoring: { title: "Being scored", body: "Culture Quotient is scoring this assessment now. The report appears here in a few minutes." },
  failed: { title: "Scoring failed", body: "Culture Quotient couldn't score this assessment. Clear the result in Culture Quotient so they can sit it again, or contact the Culture Quotient team." },
};
const notReady = (status?: string) =>
  NOT_READY[String(status || "")] || { title: "No result yet", body: "This candidate has no scored assessment yet, so there is no report to show." };

function bandTone(band?: string, score?: number): BadgeProps["variant"] {
  const b = (band || "").toLowerCase();
  if (b.startsWith("strong")) return "success";
  if (b.startsWith("developing")) return "warning";
  if (b.startsWith("limited")) return "danger";
  return score != null && score < HOLD_BELOW ? "danger" : "muted";
}

function ScoreBar({ score, label, flag }: { score: number; label: string; flag?: boolean }) {
  return (
    <div>
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium">
          {label}
          {flag && <span className="ml-1.5 text-xs font-normal text-warning">· probe</span>}
        </span>
        <span className="tabular-nums text-muted-foreground">{Math.round(score)}</span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: `${barPct(score)}%` }} />
      </div>
    </div>
  );
}

/* ── page ────────────────────────────────────────────────────────────────── */
export default function CultureQuotientPage() {
  // Whether Nucleus can reach the live CQ admin API at all. Without the key every
  // tab can only fail, so say so once, plainly, instead of seven error boxes.
  const cfg = useQuery({ queryKey: ["cq-config"], queryFn: () => taApi.cqConfig() as Promise<any> });
  const connected = cfg.data?.api_ready;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Culture Quotient"
        description="Live view of Culture Quotient — candidates, invites, roles, questions and scoring. Changes here are changes in CQ."
      />
      {cfg.data && !connected && (
        <div role="status" className="flex gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <div>
            <p className="font-medium text-foreground">Not connected to the live Culture Quotient console</p>
            <p className="mt-0.5 text-muted-foreground">
              Nothing below can load until Nucleus has the Culture Quotient admin API key. Add it as{" "}
              <code className="rounded bg-muted px-1">CQ_API_KEY</code> in the backend <code className="rounded bg-muted px-1">.env</code>{" "}
              (the &ldquo;nucleus&rdquo; key from <code className="rounded bg-muted px-1">CQ_API_KEYS</code> on the Culture Quotient server) and restart the API.
            </p>
          </div>
        </div>
      )}
      {connected && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
          Connected live to {cfg.data.portal_url?.replace(/^https?:\/\//, "") || "Culture Quotient"}
        </p>
      )}
      <Tabs defaultValue="candidates">
        <TabsList>
          <TabsTrigger value="candidates"><Users className="h-3.5 w-3.5" /> Candidates</TabsTrigger>
          <TabsTrigger value="scheduling"><CalendarClock className="h-3.5 w-3.5" /> Scheduling</TabsTrigger>
          <TabsTrigger value="roles"><Briefcase className="h-3.5 w-3.5" /> Roles</TabsTrigger>
          <TabsTrigger value="questions"><ListChecks className="h-3.5 w-3.5" /> Questions</TabsTrigger>
          <TabsTrigger value="scoring"><SlidersHorizontal className="h-3.5 w-3.5" /> Scoring</TabsTrigger>
          <TabsTrigger value="analytics"><BarChart3 className="h-3.5 w-3.5" /> Analytics</TabsTrigger>
          <TabsTrigger value="audit"><ScrollText className="h-3.5 w-3.5" /> Audit</TabsTrigger>
        </TabsList>

        <TabsContent value="candidates"><CandidatesTab /></TabsContent>
        <TabsContent value="scheduling"><SchedulingTab /></TabsContent>
        <TabsContent value="roles"><RolesTab /></TabsContent>
        <TabsContent value="questions"><QuestionsTab /></TabsContent>
        <TabsContent value="scoring"><ScoringTab /></TabsContent>
        <TabsContent value="analytics"><AnalyticsTab /></TabsContent>
        <TabsContent value="audit"><AuditTab /></TabsContent>
      </Tabs>
    </div>
  );
}

/* ── candidates ──────────────────────────────────────────────────────────── */
function CandidatesTab() {
  const qc = useQueryClient();
  const [q, setQ] = React.useState("");
  const [fStatus, setFStatus] = React.useState("");
  const [fBand, setFBand] = React.useState("");
  const [fRole, setFRole] = React.useState("");
  const [open, setOpen] = React.useState<any | null>(null);
  const [adding, setAdding] = React.useState(false);
  const [coaching, setCoaching] = React.useState<any | null>(null);
  const [deciding, setDeciding] = React.useState<any | null>(null);

  const cands = useQuery({
    queryKey: ["cq-candidates"],
    queryFn: async () => (await taApi.cqAdmin.candidates()).candidates as any[],
  });

  // Written out rather than generated by a helper: useMutation is a hook, and
  // hooks cannot be called from inside another function.
  const onDone = (msg: string) => () => {
    toast.success(msg);
    qc.invalidateQueries({ queryKey: ["cq-candidates"] });
  };
  const onFail = (e: any) => toast.error(e?.message || "Culture Quotient rejected that");

  const del = useMutation({
    mutationFn: (id: string) => taApi.cqAdmin.remove(id),
    onSuccess: onDone("Candidate deleted in Culture Quotient"), onError: onFail,
  });
  const clear = useMutation({
    mutationFn: (id: string) => taApi.cqAdmin.clearResult(id),
    onSuccess: onDone("Result cleared — they can sit it again"), onError: onFail,
  });

  // CQ returns every candidate in one response with no server-side filter, so
  // searching is ours to do.
  const rows = (cands.data || []).filter((c) => {
    if (fStatus && String(c.status || "") !== fStatus) return false;
    if (fBand && String(c.band || "") !== fBand) return false;
    if (fRole && String(c.role || "") !== fRole) return false;
    if (!q.trim()) return true;
    const hay = `${c.name} ${c.email} ${c.role} ${c.division} ${c.band}`.toLowerCase();
    return hay.includes(q.trim().toLowerCase());
  });
  const uniq = (key: string) =>
    Array.from(new Set((cands.data || []).map((c) => String(c[key] || "")).filter(Boolean))).sort();
  const statusOpts = uniq("status").map((s) => ({ value: s, label: s.replace(/_/g, " ") }));
  const bandOpts = uniq("band");
  const roleOpts = uniq("role");
  const pg = usePagination(rows, 10);
  const scored = (cands.data || []).filter((c) => c.scored);
  const avg = scored.length
    ? Math.round(scored.reduce((s, c) => s + Number(c.totalScore || 0), 0) / scored.length)
    : 0;

  return (
    <div className="space-y-4">
      <div className="grid auto-rows-fr gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {/* No data (not connected / failed) shows "—", never a zero that reads as real. */}
        <StatCard
          label="In Culture Quotient"
          value={cands.data ? String(cands.data.length) : "—"}
          icon={Users}
          tone="#B5195A"
          explain="The total number of candidates currently held in Culture Quotient, whether or not they have been assessed."
        />
        <StatCard
          label="Assessed"
          value={cands.data ? String(scored.length) : "—"}
          icon={ListChecks}
          tone="#7E3C9E"
          explain="How many of these candidates have completed the assessment and received a Culture Quotient score."
        />
        <StatCard
          label="Average score"
          value={scored.length ? `${avg}` : "—"}
          hint={`scale ${FLOOR}–100`}
          icon={BarChart3}
          tone="#C77D0E"
          explain="The mean Culture Quotient score across all assessed candidates, on the 33–100 scale."
        />
        <StatCard
          label="On hold (below 60)"
          value={cands.data ? String(scored.filter((c) => Number(c.totalScore) < HOLD_BELOW).length) : "—"}
          icon={AlertTriangle}
          tone="#DD5A3C"
          explain="Assessed candidates scoring below 60, whom Nucleus holds automatically for review before proceeding."
        />
      </div>

      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" placeholder="Search name, email, role, band…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <SelectFilter label="Status" value={fStatus} onChange={setFStatus} options={statusOpts} />
          <SelectFilter label="Band" value={fBand} onChange={setFBand} options={bandOpts} />
          <SelectFilter label="Role" value={fRole} onChange={setFRole} options={roleOpts} />
          <Button variant="outline" size="sm" onClick={() => cands.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" /> Add candidate
          </Button>
        </div>

        {cands.isLoading ? <RowsSkeleton rows={6} />
          : cands.isError ? <ErrorState message={`Culture Quotient did not answer${(cands.error as any)?.message ? ` — ${(cands.error as any)?.message}` : ""}`} onRetry={() => cands.refetch()} />
          : rows.length === 0 ? <Empty icon={Users} title="No candidates match" />
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="pb-2 pr-3 font-medium">Candidate</th>
                    <th className="pb-2 pr-3 font-medium">Role</th>
                    <th className="pb-2 pr-3 font-medium">Status</th>
                    <th className="pb-2 pr-3 font-medium">Score</th>
                    <th className="pb-2 pr-3 font-medium">Band</th>
                    <th className="pb-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {pg.pageItems.map((c) => (
                    <tr key={c.candidateId} className="align-middle">
                      <td className="py-2.5 pr-3">
                        <button className="text-left font-medium hover:underline" onClick={() => setOpen(c)}>
                          {c.name || "—"}
                        </button>
                        <div className="text-xs text-muted-foreground">{c.email}</div>
                      </td>
                      <td className="py-2.5 pr-3 text-muted-foreground">{c.role || "—"}</td>
                      <td className="py-2.5 pr-3">
                        <Badge variant={statusTone[c.status] || "muted"}>{String(c.status || "").replace(/_/g, " ")}</Badge>
                        {c.scored && c.proceed != null && (
                          <div className={`mt-0.5 text-xs ${c.proceed ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                            {c.proceed ? "Proceed" : "On hold"}
                          </div>
                        )}
                        {c.coachingStatus && <div className="text-xs text-muted-foreground">coaching: {c.coachingStatus}</div>}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">{c.scored ? Math.round(c.totalScore) : "—"}</td>
                      <td className="py-2.5 pr-3">
                        {c.band ? <Badge variant={bandTone(c.band, c.totalScore)}>{c.band}</Badge> : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="sm" onClick={() => setOpen(c)}
                                  title={c.scored ? "Open the report" : `No report yet — ${notReady(c.status).title.toLowerCase()}`}
                                  className={c.scored ? undefined : "text-muted-foreground"}>
                            <FileText className="h-3.5 w-3.5" /> {c.scored ? "Report" : "Status"}
                          </Button>
                          {c.scored && (
                            <Button variant="ghost" size="sm" title="Clear the result so they can retake"
                                    onClick={() => confirm(`Clear ${c.name}'s result in Culture Quotient? They will be able to sit it again.`) && clear.mutate(c.candidateId)}>
                              <RotateCcw className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {c.scored && (
                            <Button variant="ghost" size="sm" title="Change the proceed / hold decision"
                                    onClick={() => setDeciding(c)}>
                              <ListChecks className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {c.scored && (
                            <Button variant="ghost" size="sm" title="Send the coaching report (emails the candidate)"
                                    onClick={() => setCoaching(c)}>
                              <Send className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          <Button variant="ghost" size="sm" title="Delete in Culture Quotient"
                                  onClick={() => confirm(`Delete ${c.name} from Culture Quotient? This cannot be undone.`) && del.mutate(c.candidateId)}>
                            <Trash2 className="h-3.5 w-3.5 text-danger" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <TablePager page={pg.page} totalPages={pg.totalPages} total={pg.total} from={pg.from} to={pg.to} onPage={pg.setPage} unit="candidates" />
            </div>
          )}
      </Card>

      <ReportSheet cand={open} onClose={() => setOpen(null)} />
      <AddCandidateDialog open={adding} onOpenChange={setAdding} />
      <CoachingDialog cand={coaching} onClose={() => setCoaching(null)} />
      <DecisionDialog cand={deciding} onClose={() => setDeciding(null)} />
    </div>
  );
}

function AddCandidateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient();
  const [f, setF] = React.useState({ name: "", email: "", role: "", send_email: false });
  const [link, setLink] = React.useState("");

  const create = useMutation({
    mutationFn: () => taApi.cqAdmin.create(f),
    onSuccess: (r: any) => {
      setLink(r.inviteUrl || "");
      toast.success(f.send_email ? "Created — CQ emailed the invite" : "Created — send them the link below");
      qc.invalidateQueries({ queryKey: ["cq-candidates"] });
    },
    onError: (e: any) => toast.error(e?.message || "Culture Quotient rejected that"),
  });

  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) { setLink(""); setF({ name: "", email: "", role: "", send_email: false }); } }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a candidate to Culture Quotient</DialogTitle>
          <DialogDescription>
            Creates them in CQ and returns their assessment link. Leave the email
            switch off to send your own branded invite instead of CQ&apos;s.
          </DialogDescription>
        </DialogHeader>
        {link ? (
          <div className="space-y-2">
            <Label className="text-sm">Assessment link</Label>
            <Input readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
            <p className="text-xs text-muted-foreground">
              Valid 14 days. They still receive a one-time sign-in code from CQ when they open it.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5"><Label className="text-sm">Name</Label>
              <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ali Raza" /></div>
            <div className="space-y-1.5"><Label className="text-sm">Email</Label>
              <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="ali@example.com" /></div>
            <div className="space-y-1.5"><Label className="text-sm">Role</Label>
              <Input value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} placeholder="Area Sales Manager" /></div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={f.send_email} onCheckedChange={(v: any) => setF({ ...f, send_email: Boolean(v) })} />
              Let Culture Quotient email the invite
            </label>
          </div>
        )}
        <DialogFooter>
          <DialogClose asChild><Button variant="ghost">Close</Button></DialogClose>
          {!link && (
            <Button disabled={!f.name || !f.email || create.isPending} onClick={() => create.mutate()}>
              {create.isPending ? "Creating…" : "Create"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReportSheet({ cand, onClose }: { cand: any | null; onClose: () => void }) {
  const cqId: string | null = cand?.candidateId || null;
  const ready = !!cand?.scored;
  const [tab, setTab] = React.useState("report");
  const report = useQuery({ queryKey: ["cq-report", cqId], queryFn: () => taApi.cqAdmin.report(cqId!), enabled: !!cqId && ready });
  const star = useQuery({ queryKey: ["cq-star", cqId], queryFn: () => taApi.cqAdmin.star(cqId!), enabled: !!cqId && tab === "star" });
  const answers = useQuery({ queryKey: ["cq-answers", cqId], queryFn: () => taApi.cqAdmin.answers(cqId!), enabled: !!cqId && tab === "answers" });
  const jdFit = useQuery({ queryKey: ["cq-jdfit", cqId], queryFn: () => taApi.cqAdmin.jdFit(cqId!), enabled: !!cqId && tab === "jd" });

  // The printable view is behind our auth, so it is fetched with the token and
  // opened as a blob rather than linked to directly.
  const openPrintable = async () => {
    try {
      const res = await fetch(`${API_BASE}/ta/cq/candidates/${cqId}/pdf`, {
        headers: apiHeaders(), credentials: "include",
      });
      if (!res.ok) throw new Error(`Culture Quotient returned ${res.status}`);
      const blob = await res.blob();
      window.open(URL.createObjectURL(blob), "_blank");
    } catch (e: any) {
      toast.error(e?.message || "Could not open the printable report");
    }
  };

  const r: any = report.data || {};
  const principles: any[] = r.principleScores || [];

  return (
    <Sheet open={!!cqId} onOpenChange={(v) => !v && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{r?.candidate?.name || cand?.name || "Culture Quotient report"}</SheetTitle>
        </SheetHeader>

        {!ready ? (
            <div className="mt-4 space-y-3">
              <Empty icon={FileText} title={notReady(cand?.status).title} hint={notReady(cand?.status).body} />
              <div className="text-center text-xs text-muted-foreground">
                {cand?.email}{cand?.role ? ` · ${cand.role}` : ""} · status: {String(cand?.status || "unknown").replace(/_/g, " ")}
              </div>
            </div>
          )
          : report.isLoading ? <div className="mt-4"><RowsSkeleton rows={6} /></div>
          : report.isError ? <div className="mt-4"><ErrorState message={/not found|404/i.test(String((report.error as any)?.message || ""))
                ? "Culture Quotient shows this candidate as scored but has no report for them yet. Try again in a few minutes; if it stays like this, clear the result so they can sit it again."
                : `Couldn't load the report${(report.error as any)?.message ? ` — ${(report.error as any)?.message}` : ""}`} onRetry={() => report.refetch()} /></div>
          : (
            <div className="mt-4 space-y-5">
              <div className="flex flex-wrap items-center gap-3">
                <div className="text-3xl font-semibold tracking-tight">
                  {r.totalScore != null ? Math.round(r.totalScore) : "—"}
                  <span className="text-base text-muted-foreground">/100</span>
                  <span className="ml-1 text-xs text-muted-foreground">(scale starts at {FLOOR})</span>
                </div>
                {r.band && <Badge variant={bandTone(r.band, r.totalScore)}>{r.band}</Badge>}
                {r.totalScore != null && Number(r.totalScore) < HOLD_BELOW && (
                  <Badge variant="danger">On hold — probe at interview</Badge>
                )}
                <Button variant="outline" size="sm" className="ml-auto" onClick={openPrintable}>
                  <Printer className="h-3.5 w-3.5" /> Printable
                </Button>
              </div>

              <Tabs value={tab} onValueChange={setTab}>
                <TabsList>
                  <TabsTrigger value="report">Principles</TabsTrigger>
                  <TabsTrigger value="star">Interview guide</TabsTrigger>
                  <TabsTrigger value="answers">Answers</TabsTrigger>
                  <TabsTrigger value="jd">JD fit</TabsTrigger>
                </TabsList>

                <TabsContent value="report" className="space-y-4">
                  {r.narrative && <p className="text-sm leading-relaxed text-muted-foreground">{r.narrative}</p>}
                  <div className="space-y-3">
                    {principles.map((p) => (
                      <ScoreBar key={p.principle_id} label={p.principle_name} score={Number(p.score || 0)} flag={p.flag} />
                    ))}
                  </div>
                </TabsContent>

                <TabsContent value="star" className="space-y-4">
                  {star.isLoading ? <RowsSkeleton rows={4} /> : (
                    <div className="space-y-4">
                      {((star.data as any)?.questions || []).map((qq: any, i: number) => (
                        <div key={i} className="rounded-lg border border-border p-3">
                          <div className="flex items-center gap-2">
                            <Badge variant={qq.type === "probe" ? "warning" : qq.type === "validate" ? "secondary" : "muted"}>{qq.type}</Badge>
                            <span className="text-sm font-medium">{qq.principle_name}</span>
                            <span className="ml-auto text-xs tabular-nums text-muted-foreground">{qq.score}</span>
                          </div>
                          <p className="mt-2 text-sm">{qq.main_question}</p>
                          {(qq.follow_up_probes || []).length > 0 && (
                            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                              {qq.follow_up_probes.map((fp: string, j: number) => <li key={j}>{fp}</li>)}
                            </ul>
                          )}
                          {qq.what_good_looks_like && (
                            <p className="mt-2 text-xs text-muted-foreground"><span className="font-medium">Good looks like:</span> {qq.what_good_looks_like}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="answers">
                  {answers.isLoading ? <RowsSkeleton rows={5} /> : (
                    <div className="space-y-3">
                      {((answers.data as any)?.scenarios || []).map((s: any, i: number) => (
                        <div key={i} className="rounded-lg border border-border p-3 text-sm">
                          <p className="font-medium">{s.prompt || s.scenario || `Scenario ${i + 1}`}</p>
                          <p className="mt-1 text-muted-foreground">{s.answer ?? s.chosen ?? JSON.stringify(s).slice(0, 200)}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="jd">
                  {jdFit.isLoading ? <RowsSkeleton rows={4} /> : (
                    <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">
                      {JSON.stringify((jdFit.data as any)?.report ?? jdFit.data, null, 2)}
                    </pre>
                  )}
                </TabsContent>
              </Tabs>
            </div>
          )}
      </SheetContent>
    </Sheet>
  );
}

/* ── scheduling ──────────────────────────────────────────────────────────── */
function SchedulingTab() {
  const qc = useQueryClient();
  const [picked, setPicked] = React.useState<Record<string, boolean>>({});
  const [when, setWhen] = React.useState("");
  const [note, setNote] = React.useState("");
  const [q, setQ] = React.useState("");

  const applicants = useQuery({
    queryKey: ["cq-applicants"],
    queryFn: async () => (await taApi.cqAdmin.applicants()).rows as any[],
  });
  const invited = useQuery({
    queryKey: ["cq-invited"],
    queryFn: async () => (await taApi.cqAdmin.invited()).rows as any[],
  });

  const sync = useMutation({
    mutationFn: taApi.cqAdmin.syncWorkable,
    onSuccess: () => { toast.success("Synced from Workable"); applicants.refetch(); },
    onError: (e: any) => toast.error(e?.message || "Sync failed"),
  });

  const ids = Object.keys(picked).filter((k) => picked[k]);
  const campaign = useMutation({
    mutationFn: () => taApi.cqAdmin.campaign({ workable_ids: ids, scheduled_at: new Date(when).toISOString(), note }),
    onSuccess: (r: any) => {
      toast.success(`Scheduled for ${r.recipientCount} candidate${r.recipientCount === 1 ? "" : "s"}${r.skippedInvited ? ` · ${r.skippedInvited} skipped` : ""}`);
      setPicked({}); setNote("");
      qc.invalidateQueries({ queryKey: ["cq-invited"] });
    },
    onError: (e: any) => toast.error(e?.message || "Culture Quotient rejected the campaign"),
  });

  const rows = (applicants.data || []).filter((a) => {
    if (!q.trim()) return true;
    return `${a.name} ${a.email} ${a.jobTitle ?? ""}`.toLowerCase().includes(q.trim().toLowerCase());
  });

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h3 className="font-semibold">Invite Workable applicants</h3>
          <Badge variant="muted">{ids.length} selected</Badge>
          <div className="relative ml-auto min-w-[180px] flex-1 sm:flex-none">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" placeholder="Search applicants…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Button variant="outline" size="sm" disabled={sync.isPending} onClick={() => sync.mutate()}>
            <RefreshCw className="h-3.5 w-3.5" /> {sync.isPending ? "Syncing…" : "Sync Workable"}
          </Button>
        </div>

        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-sm">Send at</Label>
              <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-sm">Note (optional, ≤300 chars)</Label>
              <Input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Please complete before your interview" />
            </div>
          </div>
          <Button
            disabled={!ids.length || !when || campaign.isPending}
            onClick={() => confirm(`Culture Quotient will email ${ids.length} candidate${ids.length === 1 ? "" : "s"}. Continue?`) && campaign.mutate()}
          >
            <Send className="h-3.5 w-3.5" /> {campaign.isPending ? "Scheduling…" : "Schedule invites"}
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Anyone hired, disqualified, duplicated or already invited is dropped by CQ, and the daily cap is 500.
        </p>

        <div className="mt-4">
          {applicants.isLoading ? <RowsSkeleton rows={6} />
            : applicants.isError ? <ErrorState message={`Could not load applicants${(applicants.error as any)?.message ? ` — ${(applicants.error as any)?.message}` : ""}`} onRetry={() => applicants.refetch()} />
            : rows.length === 0 ? <Empty icon={Users} title="No applicants" hint="Sync from Workable to pull the latest." />
            : (
              <div className="max-h-[420px] overflow-y-auto rounded-lg border border-border">
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-border">
                    {rows.map((a) => {
                      const id = String(a.workableId ?? a.id ?? a.workable_id ?? "");
                      return (
                        <tr key={id}>
                          <td className="w-9 py-2 pl-3">
                            <Checkbox checked={!!picked[id]} onCheckedChange={(v: any) => setPicked({ ...picked, [id]: Boolean(v) })} />
                          </td>
                          <td className="py-2 pr-3">
                            <div className="font-medium">{a.name || "—"}</div>
                            <div className="text-xs text-muted-foreground">{a.email}</div>
                          </td>
                          <td className="py-2 pr-3 text-muted-foreground">
                            {a.jobTitle || "—"}
                            {a.appliedAt && <div className="text-xs">Applied {fmtWhen(a.appliedAt)}</div>}
                          </td>
                          <td className="py-2 pr-3 text-right text-xs text-muted-foreground">
                            {a.stage ?? ""}
                            {a.isNew && <Badge variant="default" className="ml-2">New</Badge>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
        </div>
      </Card>

      <Card className="p-4">
        <h3 className="mb-3 font-semibold">Invite delivery</h3>
        {invited.isLoading ? <RowsSkeleton rows={4} />
          : (invited.data || []).length === 0 ? <Empty icon={CalendarClock} title="Nothing sent yet" />
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr><th className="pb-2 pr-3 font-medium">Candidate</th><th className="pb-2 pr-3 font-medium">Status</th><th className="pb-2 pr-3 font-medium">Assessment</th><th className="pb-2 font-medium">When</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(invited.data || []).map((r: any, i: number) => (
                    <tr key={i}>
                      <td className="py-2 pr-3">
                        <div className="font-medium">{r.name || "—"}</div>
                        <div className="text-xs text-muted-foreground">{r.email}{r.jobTitle ? `, ${r.jobTitle}` : ""}</div>
                      </td>
                      <td className="py-2 pr-3">
                        <Badge variant={statusTone[r.status] || "muted"}>{String(r.status ?? "").replace(/_/g, " ") || "—"}</Badge>
                        {r.status === "failed" && r.error && <div className="mt-0.5 text-xs text-muted-foreground">{r.error}</div>}
                      </td>
                      <td className="py-2 pr-3 text-xs text-muted-foreground">
                        {r.assessment ? String(r.assessment).replace(/([A-Z])/g, " $1").toLowerCase() : "—"}
                        {r.expired && <span className="ml-1 text-[hsl(var(--warning))]">(link expired)</span>}
                      </td>
                      <td className="py-2 text-xs text-muted-foreground">
                        {r.sentAt ? `Sent ${fmtWhen(r.sentAt)}` : r.scheduledAt ? `Scheduled ${fmtWhen(r.scheduledAt)}` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Card>
    </div>
  );
}

/* ── candidate actions that change CQ ─────────────────────────────────────── */
// CQ's coaching reports are tailored to one of these roles, in one of these languages.
const COACHING_ROLES = ["Product Analyst", "Sales Executive", "Software Engineer", "Customer Support", "Marketing Specialist"];
const COACHING_LANGS: [string, string][] = [
  ["en", "English"], ["ur", "Urdu"], ["hi", "Hindi"], ["bn", "Bangla"], ["ru", "Russian"],
  ["tr", "Turkish"], ["uk", "Ukrainian"], ["kk", "Kazakh"], ["uz", "Uzbek"],
];

function CoachingDialog({ cand, onClose }: { cand: any | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [role, setRole] = React.useState(COACHING_ROLES[0]);
  const [lang, setLang] = React.useState("en");
  const [email, setEmail] = React.useState("");
  React.useEffect(() => {
    if (!cand) return;
    setEmail(cand.email || "");
    setLang(COACHING_LANGS.some(([k]) => k === cand.locale) ? cand.locale : "en");
    const match = COACHING_ROLES.find((r) => r.toLowerCase() === String(cand.role || "").toLowerCase());
    setRole(match || COACHING_ROLES[0]);
  }, [cand]);
  const send = useMutation({
    mutationFn: () => taApi.cqAdmin.approve(cand.candidateId, { role, language: lang, email: email.trim() }),
    onSuccess: () => {
      toast.success(`Coaching report is being written and will be emailed to ${email.trim()}`);
      qc.invalidateQueries({ queryKey: ["cq-candidates"] });
      onClose();
    },
    onError: (e: any) => toast.error(e?.message || "Culture Quotient rejected that"),
  });
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  return (
    <Dialog open={!!cand} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send coaching report</DialogTitle>
          <DialogDescription>
            Culture Quotient writes a personal coaching report for {cand?.name} and emails it to them. Sending again rewrites it.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-sm">Coach for the role</Label>
            <select value={role} onChange={(e) => setRole(e.target.value)}
              className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm">
              {COACHING_ROLES.map((r) => <option key={r}>{r}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">Culture Quotient tailors coaching to these five roles. Applied for: {cand?.role || "not set"}.</p>
          </div>
          <div className="space-y-1.5">
            <Label className="text-sm">Language</Label>
            <select value={lang} onChange={(e) => setLang(e.target.value)}
              className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm">
              {COACHING_LANGS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-sm">Email it to</Label>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="ghost">Cancel</Button></DialogClose>
          <Button disabled={!valid || send.isPending} onClick={() => send.mutate()}>
            <Send className="h-3.5 w-3.5" /> {send.isPending ? "Sending…" : "Send report"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DecisionDialog({ cand, onClose }: { cand: any | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [proceed, setProceed] = React.useState(true);
  const [reason, setReason] = React.useState("");
  React.useEffect(() => { if (cand) { setProceed(!cand.proceed); setReason(""); } }, [cand]);
  const save = useMutation({
    mutationFn: () => taApi.cqAdmin.override(cand.candidateId, { proceed, reason: reason.trim() }),
    onSuccess: () => {
      toast.success(`${cand.name} is now marked ${proceed ? "proceed" : "on hold"} in Culture Quotient`);
      qc.invalidateQueries({ queryKey: ["cq-candidates"] });
      onClose();
    },
    onError: (e: any) => toast.error(e?.message || "Culture Quotient rejected that"),
  });
  return (
    <Dialog open={!!cand} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change the decision for {cand?.name}</DialogTitle>
          <DialogDescription>
            Score {cand ? Math.round(cand.totalScore) : ""}, {cand?.band || "no band"}. Currently {cand?.proceed ? "proceed" : "on hold"}. Your reason is saved with your name in Culture Quotient.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {[true, false].map((v) => (
              <button key={String(v)} type="button" onClick={() => setProceed(v)}
                className={`rounded-lg border px-3 py-2.5 text-sm font-medium ${proceed === v ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>
                {v ? "Proceed" : "Hold"}
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label className="text-sm">Reason</Label>
            <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why the decision changes" />
          </div>
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="ghost">Cancel</Button></DialogClose>
          <Button disabled={reason.trim().length < 3 || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : "Save decision"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const fmtWhen = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";

/* ── principle names (CQ's ten principles, by id) ────────────────────────── */
// Several CQ endpoints return principle ids only; the scoring criteria carry
// the names, so one cached query names them everywhere.
function usePrincipleNames(): Record<number, string> {
  const ev = useQuery({ queryKey: ["cq-evaluation"], queryFn: () => taApi.cqAdmin.evaluation() });
  return React.useMemo(() => {
    const out: Record<number, string> = {};
    for (const c of ((ev.data as any)?.criteria || [])) out[Number(c.principleId)] = c.principle;
    return out;
  }, [ev.data]);
}

/* ── roles ───────────────────────────────────────────────────────────────── */
function RolesTab() {
  const qc = useQueryClient();
  const [role, setRole] = React.useState<string>("");
  const [jdText, setJdText] = React.useState("");

  const roles = useQuery({
    queryKey: ["cq-roles"],
    queryFn: async () => ((await taApi.cqAdmin.roles()).roles ?? []) as any[],
  });
  React.useEffect(() => {
    if (!role && roles.data?.length) setRole(roles.data[0].role);
  }, [roles.data, role]);

  const jd = useQuery({ queryKey: ["cq-jd", role], queryFn: () => taApi.cqAdmin.jd(role), enabled: !!role });
  const summary = useQuery({ queryKey: ["cq-role-summary", role], queryFn: () => taApi.cqAdmin.roleSummary(role), enabled: !!role });

  React.useEffect(() => {
    const d: any = jd.data;
    if (d) setJdText(d.jobDescription ?? "");
  }, [jd.data]);

  const save = useMutation({
    mutationFn: () => taApi.cqAdmin.setJd(role, { jobDescription: jdText }),
    onSuccess: () => { toast.success("Job description saved in Culture Quotient"); qc.invalidateQueries({ queryKey: ["cq-jd", role] }); },
    onError: (e: any) => toast.error(e?.message || "Could not save"),
  });

  const agg: any = (summary.data as any)?.aggregate || (roles.data || []).find((r: any) => r.role === role) || {};
  const ai: any = (summary.data as any)?.summary;
  const bands: Record<string, number> = agg.bandCounts || {};

  return (
    <div className="grid gap-4 lg:grid-cols-[300px_1fr]">
      <Card className="p-4">
        <h3 className="mb-3 font-semibold">Roles <span className="text-sm font-normal text-muted-foreground">{roles.data?.length ?? ""}</span></h3>
        {roles.isLoading ? <RowsSkeleton rows={6} />
          : roles.isError ? <ErrorState message={`Could not load roles${(roles.error as any)?.message ? ` — ${(roles.error as any)?.message}` : ""}`} onRetry={() => roles.refetch()} />
          : (
            <div className="max-h-[640px] space-y-1 overflow-y-auto">
              {(roles.data || []).map((r: any) => (
                <button key={r.role} onClick={() => setRole(r.role)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-muted ${role === r.role ? "bg-muted font-medium" : ""}`}>
                  <span className="min-w-0">
                    <span className="block truncate">{r.role}</span>
                    <span className="block text-xs font-normal text-muted-foreground">{r.candidateCount} candidates, avg {r.avgScore ?? "—"}</span>
                  </span>
                  {r.flaggedCount > 0 && <Badge variant="danger">{r.flaggedCount} flagged</Badge>}
                </button>
              ))}
            </div>
          )}
      </Card>

      <div className="space-y-4">
        {!role ? <Card className="p-8"><Empty icon={Briefcase} title="Pick a role" hint="Its candidates, scores by principle, AI summary and job description appear here." /></Card> : (
          <>
            <Card className="p-4">
              <h3 className="mb-3 font-semibold">{role}</h3>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Mini label="Candidates" value={agg.candidateCount} />
                <Mini label="Average score" value={agg.avgScore} />
                <Mini label="Proceed rate" value={agg.proceedRate != null ? `${agg.proceedRate}%` : undefined} />
                <Mini label="Flagged" value={agg.flaggedCount} />
              </div>
              {Object.keys(bands).length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2 text-xs">
                  {Object.entries(bands).map(([k, v]) => <Badge key={k} variant="outline">{k}: {v}</Badge>)}
                </div>
              )}
              {(agg.principleAverages || []).length > 0 && (
                <div className="mt-4 space-y-2.5">
                  <p className="text-xs font-medium text-muted-foreground">Average by principle</p>
                  {(agg.principleAverages || []).map((p: any) => (
                    <ScoreBar key={p.principle_id} label={p.principle_name} score={Number(p.avg)} />
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-4">
              <h3 className="mb-2 flex items-center gap-2 font-semibold"><Sparkles className="h-4 w-4 text-ai" /> AI role summary</h3>
              {summary.isLoading ? <RowsSkeleton rows={3} />
                : summary.isError ? <p className="text-sm text-muted-foreground">No summary: {(summary.error as any)?.message}</p>
                : !ai ? <p className="text-sm text-muted-foreground">No summary available.</p>
                : (
                  <div className="space-y-3 text-sm">
                    {ai.summary && <p className="leading-relaxed text-foreground">{ai.summary}</p>}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <ListBlock title="Strengths" items={ai.strengths} tone="text-emerald-600 dark:text-emerald-400" />
                      <ListBlock title="Risks" items={ai.risks} tone="text-rose-600 dark:text-rose-400" />
                    </div>
                    {ai.recommendation && (
                      <p className="rounded-md bg-muted px-3 py-2 text-foreground"><span className="font-medium">Recommendation: </span>{ai.recommendation}</p>
                    )}
                  </div>
                )}
            </Card>

            <Card className="p-4">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-semibold">Job description</h3>
                <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
                  {save.isPending ? "Saving…" : "Save to CQ"}
                </Button>
              </div>
              {jd.isLoading ? <RowsSkeleton rows={5} /> : (
                <Textarea rows={10} value={jdText} onChange={(e) => setJdText(e.target.value)}
                  placeholder="No job description in Culture Quotient for this role yet. CQ scores candidates against it." />
              )}
            </Card>
            <MissionCritical role={role} />
          </>
        )}
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: any }) {
  return (
    <div className="rounded-lg border border-border px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">{value ?? "—"}</p>
    </div>
  );
}

function ListBlock({ title, items, tone }: { title: string; items?: string[]; tone: string }) {
  if (!items?.length) return null;
  return (
    <div>
      <p className={`mb-1 text-xs font-semibold ${tone}`}>{title}</p>
      <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
        {items.map((t, i) => <li key={i}>{t}</li>)}
      </ul>
    </div>
  );
}

function MissionCritical({ role }: { role: string }) {
  const qc = useQueryClient();
  const names = usePrincipleNames();
  const mc = useQuery({ queryKey: ["cq-mc", role], queryFn: () => taApi.cqAdmin.missionCritical(role) });
  const [ids, setIds] = React.useState<number[]>([]);

  React.useEffect(() => {
    const d: any = mc.data;
    if (d) setIds((d.ids ?? []).map(Number));
  }, [mc.data]);

  const save = useMutation({
    // CQ reads and writes this as {ids: [...]}, so send it back in its shape.
    mutationFn: () => taApi.cqAdmin.setMissionCritical(role, { ids }),
    onSuccess: () => { toast.success("Mission-critical principles saved"); qc.invalidateQueries({ queryKey: ["cq-mc", role] }); },
    onError: (e: any) => toast.error(e?.message || "Could not save"),
  });

  const pids = Object.keys(names).length ? Object.keys(names).map(Number).sort((a, b) => a - b) : Array.from({ length: 10 }, (_, i) => i + 1);

  return (
    <Card className="p-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="font-semibold">Mission-critical principles</h3>
        <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Saving…" : "Save to CQ"}
        </Button>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        Marked principles are the ones this role cannot be weak on. CQ flags them in the report.
      </p>
      {mc.isLoading ? <RowsSkeleton rows={4} /> : (
        <div className="grid gap-2 sm:grid-cols-2">
          {pids.map((pid) => (
            <label key={pid} className="flex items-center gap-2 text-sm">
              <Checkbox checked={ids.includes(pid)}
                onCheckedChange={(v: any) => setIds(v ? [...ids, pid] : ids.filter((x) => x !== pid))} />
              <span className="truncate">{names[pid] || `Principle ${pid}`}</span>
            </label>
          ))}
        </div>
      )}
    </Card>
  );
}

/* ── questions ───────────────────────────────────────────────────────────── */
// A situation question's four answers, stored in CQ in ideal-rank order. CQ
// shuffles them for the candidate and scores by the category.
const ANSWER_SLOTS: { category: string; label: string; hint: string }[] = [
  { category: "target", label: "Best answer", hint: "What a strong fit would do" },
  { category: "middle", label: "Second best", hint: "Reasonable, but cautious" },
  { category: "foil", label: "Weak answer", hint: "Works against the principle" },
  { category: "hedge", label: "Evasive answer", hint: "Avoids the decision" },
];

function QuestionsTab() {
  const qc = useQueryClient();
  const [editing, setEditing] = React.useState<{ principleId: number; principle: string; q?: any } | null>(null);
  const qs = useQuery({
    queryKey: ["cq-questions"],
    queryFn: async () => ((await taApi.cqAdmin.questions()).banks ?? []) as any[],
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["cq-questions"] });
  const toggle = useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => taApi.cqAdmin.updateQuestion(id, { includedInAssessment: on }),
    onSuccess: (_d, v) => { toast.success(v.on ? "Added to the live assessment" : "Taken out of the live assessment"); refresh(); },
    onError: (e: any) => toast.error(e?.message || "Culture Quotient rejected that"),
  });
  const del = useMutation({
    mutationFn: (id: string) => taApi.cqAdmin.deleteQuestion(id),
    onSuccess: () => { toast.success("Question deleted from the bank"); refresh(); },
    onError: (e: any) => toast.error(e?.message || "Culture Quotient rejected that"),
  });
  const total = (qs.data || []).reduce((n: number, b: any) =>
    n + Object.values(b.counts || {}).reduce((m: number, c: any) => m + Number(c.included || 0), 0), 0);

  return (
    <Card className="p-4">
      <div className="mb-1 flex items-center justify-between">
        <h3 className="font-semibold">Question bank</h3>
        <Button variant="outline" size="sm" onClick={() => qs.refetch()}><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        One bank per principle. {qs.data ? `${total} situation questions are in the live assessment.` : ""} Changes here go straight to Culture Quotient.
      </p>
      {qs.isLoading ? <RowsSkeleton rows={6} />
        : qs.isError ? <ErrorState message={`Could not load the question bank${(qs.error as any)?.message ? ` — ${(qs.error as any)?.message}` : ""}`} onRetry={() => qs.refetch()} />
        : (
          <div className="space-y-2">
            {(qs.data || []).map((b: any) => {
              const list: any[] = b.modules?.B || [];
              const c = b.counts?.B || { total: 0, included: 0 };
              return (
                <details key={b.principleId} className="rounded-lg border border-border">
                  <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-2.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold">{b.principleId}</span>
                    <span className="min-w-0 flex-1 text-sm font-medium">{b.principle}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">{c.included} of {c.total} in use</span>
                  </summary>
                  <div className="space-y-3 border-t border-border px-3 py-3">
                    {list.map((q: any, i: number) => (
                      <div key={q.id} className="rounded-md border border-border/70 p-3 text-sm">
                        <div className="mb-1.5 flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-muted-foreground">Situation {i + 1}</span>
                          <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs">
                            <Checkbox checked={!!q.includedInAssessment} disabled={toggle.isPending}
                              onCheckedChange={(v: any) => toggle.mutate({ id: q.id, on: Boolean(v) })} />
                            In assessment
                          </label>
                          <Button variant="ghost" size="sm" onClick={() => setEditing({ principleId: b.principleId, principle: b.principle, q })}>Edit</Button>
                          <Button variant="ghost" size="sm" title="Delete from the bank"
                            onClick={() => confirm("Delete this question from Culture Quotient's bank?") && del.mutate(q.id)}>
                            <Trash2 className="h-3.5 w-3.5 text-danger" />
                          </Button>
                        </div>
                        <p className="text-foreground">{q.payload?.scenario ?? "—"}</p>
                        {Array.isArray(q.payload?.options) && (
                          <ul className="mt-1.5 space-y-0.5">
                            {q.payload.options.map((o: any, j: number) => {
                              const slot = ANSWER_SLOTS.find((s) => s.category === o.category);
                              return (
                                <li key={j} className="flex gap-2 text-muted-foreground">
                                  <span className="w-24 shrink-0 text-xs font-medium text-foreground/70">{slot?.label || o.category || ""}</span>
                                  <span>{o.text}</span>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    ))}
                    {!list.length && <p className="text-sm text-muted-foreground">No situation questions for this principle yet.</p>}
                    <Button variant="outline" size="sm" onClick={() => setEditing({ principleId: b.principleId, principle: b.principle })}>
                      <Plus className="h-3.5 w-3.5" /> Add a situation question
                    </Button>
                  </div>
                </details>
              );
            })}
          </div>
        )}
      <QuestionDialog target={editing} onClose={() => setEditing(null)} onSaved={refresh} />
    </Card>
  );
}

function QuestionDialog({ target, onClose, onSaved }: {
  target: { principleId: number; principle: string; q?: any } | null; onClose: () => void; onSaved: () => void;
}) {
  const [scenario, setScenario] = React.useState("");
  const [answers, setAnswers] = React.useState<string[]>(["", "", "", ""]);
  React.useEffect(() => {
    if (!target) return;
    const p = target.q?.payload || {};
    setScenario(p.scenario || "");
    setAnswers(ANSWER_SLOTS.map((s) => (p.options || []).find((o: any) => o.category === s.category)?.text || ""));
  }, [target]);
  const isEdit = !!target?.q;
  const save = useMutation({
    mutationFn: () => {
      const payload = {
        ...(target?.q?.payload || {}),
        scenario: scenario.trim(),
        options: ANSWER_SLOTS.map((s, i) => ({ text: answers[i].trim(), category: s.category })),
      };
      return isEdit
        ? taApi.cqAdmin.updateQuestion(target!.q.id, { payload })
        : taApi.cqAdmin.addQuestion({ principleId: target!.principleId, module: "B", payload });
    },
    onSuccess: () => { toast.success(isEdit ? "Question updated in Culture Quotient" : "Question added to Culture Quotient"); onSaved(); onClose(); },
    onError: (e: any) => toast.error(e?.message || "Culture Quotient rejected that"),
  });
  const valid = scenario.trim().length > 10 && answers.every((a) => a.trim().length > 2);
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit situation question" : "Add a situation question"}</DialogTitle>
          <DialogDescription>{target?.principle}. Candidates see the four answers shuffled; CQ scores them by which one is best.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
          <div className="space-y-1.5">
            <Label className="text-sm">Situation</Label>
            <Textarea rows={4} value={scenario} onChange={(e) => setScenario(e.target.value)} placeholder="Describe a realistic work situation and ask what they would do." />
          </div>
          {ANSWER_SLOTS.map((s, i) => (
            <div key={s.category} className="space-y-1">
              <Label className="text-sm">{s.label} <span className="font-normal text-muted-foreground">({s.hint})</span></Label>
              <Textarea rows={2} value={answers[i]} onChange={(e) => setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))} />
            </div>
          ))}
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="ghost">Cancel</Button></DialogClose>
          <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Saving…" : isEdit ? "Save changes" : "Add question"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ── scoring ─────────────────────────────────────────────────────────────── */
function ScoringTab() {
  const qc = useQueryClient();
  const ev = useQuery({ queryKey: ["cq-evaluation"], queryFn: () => taApi.cqAdmin.evaluation() });
  const d: any = ev.data || {};
  const set = useMutation({
    mutationFn: (body: any) => taApi.cqAdmin.setEvaluation(body),
    onSuccess: () => { toast.success("Saved in Culture Quotient"); qc.invalidateQueries({ queryKey: ["cq-evaluation"] }); },
    onError: (e: any) => toast.error(e?.message || "Culture Quotient rejected that"),
  });
  const confirmReset = (what: string) => confirm(`Reset ${what} to Culture Quotient's default? Your custom text is discarded.`);

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <h3 className="mb-1 font-semibold">Scoring criteria</h3>
        <p className="mb-3 text-xs text-muted-foreground">
          What Culture Quotient looks for under each principle. Scores run {FLOOR}–100: partial credit means the weakest answer still returns {FLOOR}.
        </p>
        {ev.isLoading ? <RowsSkeleton rows={6} />
          : ev.isError ? <ErrorState message={`Could not load criteria${(ev.error as any)?.message ? ` — ${(ev.error as any)?.message}` : ""}`} onRetry={() => ev.refetch()} />
          : (
            <div className="space-y-2">
              {(d.criteria || []).map((c: any) => (
                <EditableText
                  key={c.principleId}
                  head={<><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold">{c.principleId}</span><span className="font-medium">{c.principle}</span></>}
                  text={c.criteria} isDefault={c.isDefault} rows={4} busy={set.isPending}
                  onSave={(t) => set.mutateAsync({ principleId: c.principleId, criteria: t })}
                  onReset={() => confirmReset(`the criteria for "${c.principle}"`) && set.mutate({ principleId: c.principleId, reset: true })}
                />
              ))}
            </div>
          )}
      </Card>

      {d.scaffold && (
        <Card className="p-4">
          <h3 className="mb-1 font-semibold">Base scoring instructions</h3>
          <p className="mb-3 text-xs text-muted-foreground">The instructions the AI assessor follows for every principle.</p>
          <EditableText collapsible head={<span className="font-medium">Scoring instructions</span>}
            text={d.scaffold.text} isDefault={d.scaffold.isDefault} rows={14} busy={set.isPending}
            onSave={(t) => set.mutateAsync({ scaffold: t })}
            onReset={() => confirmReset("the base scoring instructions") && set.mutate({ resetScaffold: true })} />
        </Card>
      )}

      {(d.prompts || []).length > 0 && (
        <Card className="p-4">
          <h3 className="mb-1 font-semibold">AI assessments</h3>
          <p className="mb-3 text-xs text-muted-foreground">The analyses Culture Quotient runs on every sitting. Open one to read or change its instructions.</p>
          <div className="space-y-2">
            {(d.prompts || []).map((p: any) => (
              <EditableText key={p.key} collapsible
                head={<><span className="font-medium">{p.label}</span><span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{p.desc}</span></>}
                text={p.text} isDefault={p.isDefault} rows={14} busy={set.isPending}
                onSave={(t) => set.mutateAsync({ promptKey: p.key, promptText: t })}
                onReset={() => confirmReset(`"${p.label}"`) && set.mutate({ promptKey: p.key, resetPrompt: true })} />
            ))}
          </div>
        </Card>
      )}

      <Card className="p-4">
        <h3 className="mb-2 font-semibold">Bands</h3>
        <div className="space-y-2 text-sm">
          <div className="flex items-center gap-2"><Badge variant="success">Strong alignment</Badge><span className="text-muted-foreground">80–100</span></div>
          <div className="flex items-center gap-2"><Badge variant="warning">Developing alignment</Badge><span className="text-muted-foreground">60–79</span></div>
          <div className="flex items-center gap-2"><Badge variant="danger">Limited alignment</Badge><span className="text-muted-foreground">{FLOOR}–59, Nucleus holds these automatically</span></div>
        </div>
      </Card>
    </div>
  );
}

/** A block of CQ text that can be edited in place, saved, or reset to default. */
function EditableText({ head, text, isDefault, rows, busy, collapsible, onSave, onReset }: {
  head: React.ReactNode; text: string; isDefault: boolean; rows: number; busy: boolean; collapsible?: boolean;
  onSave: (t: string) => Promise<any>; onReset: () => void;
}) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(text || "");
  const [open, setOpen] = React.useState(!collapsible);
  React.useEffect(() => { if (!editing) setDraft(text || ""); }, [text, editing]);
  const save = async () => { await onSave(draft.trim()); setEditing(false); };
  return (
    <div className="rounded-lg border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => collapsible && setOpen(!open)}>
          {head}
        </button>
        <Badge variant={isDefault ? "muted" : "default"}>{isDefault ? "Default" : "Customised"}</Badge>
        {!editing && <Button variant="ghost" size="sm" onClick={() => { setOpen(true); setEditing(true); }}>Edit</Button>}
        {!isDefault && !editing && <Button variant="ghost" size="sm" disabled={busy} onClick={onReset}><RotateCcw className="h-3.5 w-3.5" /> Reset</Button>}
      </div>
      {open && (editing ? (
        <div className="mt-2 space-y-2">
          <Textarea rows={rows} value={draft} onChange={(e) => setDraft(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => { setDraft(text || ""); setEditing(false); }}>Cancel</Button>
            <Button size="sm" disabled={busy || !draft.trim() || draft.trim() === (text || "").trim()} onClick={save}>
              {busy ? "Saving…" : "Save to CQ"}
            </Button>
          </div>
        </div>
      ) : (
        <p className={`mt-1.5 whitespace-pre-wrap leading-relaxed text-muted-foreground ${collapsible ? "max-h-72 overflow-y-auto text-xs" : ""}`}>{text}</p>
      ))}
    </div>
  );
}

/* ── analytics ───────────────────────────────────────────────────────────── */
function AnalyticsTab() {
  const a = useQuery({ queryKey: ["cq-analytics"], queryFn: () => taApi.cqAdmin.analytics() });
  const names = usePrincipleNames();
  const d: any = a.data || {};
  const bands = d.bandCounts || {};
  const funnel = d.funnel || {};
  const dist: any[] = d.distribution || [];
  const trend: any[] = d.trend || [];
  const distMax = Math.max(1, ...dist.map((x) => x.count));
  const trendMax = Math.max(1, ...trend.map((x) => x.count));

  if (a.isLoading) return <Card className="p-4"><RowsSkeleton rows={8} /></Card>;
  if (a.isError) return <ErrorState message={`Could not load analytics${(a.error as any)?.message ? ` — ${(a.error as any)?.message}` : ""}`} onRetry={() => a.refetch()} />;

  return (
    <div className="space-y-4">
      <div className="grid auto-rows-fr gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Total assessed"
          value={d.totalAssessed != null ? String(d.totalAssessed) : "—"}
          hint={funnel.invited != null ? `of ${funnel.invited} invited, ${funnel.completionRate ?? "—"}% completed` : undefined}
          icon={Users}
          tone="#2F78C4"
          explain="The total number of candidates who have completed a Culture Quotient assessment."
        />
        <StatCard
          label="Average score"
          value={d.avgScore != null ? String(Math.round(d.avgScore)) : "—"}
          hint={`scale ${FLOOR}–100`}
          icon={BarChart3}
          tone="#009A84"
          explain="The mean Culture Quotient score across every completed assessment, on the 33–100 scale."
        />
        <StatCard
          label="Strong alignment"
          value={bands.strong != null ? String(bands.strong) : "—"}
          hint={bands.developing != null ? `${bands.developing} developing` : undefined}
          icon={ListChecks}
          tone="#1E9E64"
          explain="Candidates whose score places them in the strong-alignment band (80–100)."
        />
        <StatCard
          label="Limited alignment"
          value={bands.limited != null ? String(bands.limited) : "—"}
          hint="held for review"
          icon={AlertTriangle}
          tone="#DD5A3C"
          explain={`Candidates in the limited-alignment band (${FLOOR}–59), held automatically for review.`}
        />
      </div>

      <div className="grid auto-rows-fr gap-4 lg:grid-cols-2">
        <ChartCard
          title="Invite to result"
          subtitle="Everyone invited, how many started, and how many finished."
          explain="The invite-to-result funnel: of everyone invited to Culture Quotient, how many started the assessment and how many finished it."
        >
          <div className="space-y-2.5">
            {[["Invited", funnel.invited], ["Started", funnel.started], ["Completed", funnel.completed]].map(([l, v]) => (
              <div key={l as string} className="flex items-center gap-3 text-sm">
                <span className="w-20 shrink-0 text-muted-foreground">{l}</span>
                <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${funnel.invited ? Math.max(2, (Number(v || 0) / funnel.invited) * 100) : 0}%` }} />
                </div>
                <span className="w-10 text-right font-semibold tabular-nums">{v ?? "—"}</span>
              </div>
            ))}
          </div>
        </ChartCard>
        <ChartCard
          title="Score distribution"
          subtitle="How many candidates scored in each range."
          explain="A histogram of completed assessments, counting how many candidates fell into each score range across the 33–100 scale."
        >
          <div className="flex h-32 items-end gap-2">
            {dist.map((x) => (
              <div key={x.range} className="flex flex-1 flex-col items-center gap-1" title={`${x.range}: ${x.count}`}>
                <span className="text-xs font-semibold tabular-nums">{x.count}</span>
                <div className="w-full rounded-t bg-primary" style={{ height: `${x.count ? Math.max(4, (x.count / distMax) * 90) : 0}px`, opacity: 0.45 + (0.55 * x.min) / 100 }} />
                <span className="text-[10px] tabular-nums text-muted-foreground">{x.range}</span>
              </div>
            ))}
          </div>
        </ChartCard>
      </div>

      <ChartCard
        title="Average by principle"
        explain="The average score candidates earned on each of Culture Quotient's ten principles, drawn across the 33–100 scale."
      >
        {(d.principleAverages || []).length === 0 ? <Empty icon={BarChart3} title="No principle breakdown returned" /> : (
          <div className="grid gap-x-8 gap-y-3 lg:grid-cols-2">
            {(d.principleAverages || []).map((p: any) => (
              <ScoreBar key={p.principleId} label={`${names[p.principleId] || `Principle ${p.principleId}`}${p.measured != null ? ` (${p.measured} measured)` : ""}`} score={Number(p.average ?? 0)} />
            ))}
          </div>
        )}
      </ChartCard>

      <div className="grid gap-4 lg:grid-cols-3">
        <Breakdown title="By division" rows={d.byDivision} />
        <Breakdown title="By department" rows={d.byDepartment} />
        <Breakdown title="By role" rows={d.byRole} />
      </div>

      {trend.length > 0 && (
        <ChartCard
          title="Assessments per week"
          subtitle="Completed sittings, week starting."
          explain="The number of Culture Quotient sittings completed in each week, bucketed by the week's start date."
        >
          <div className="flex h-36 items-end gap-2">
            {trend.map((x) => (
              <div key={x.week} className="flex flex-1 flex-col items-center gap-1" title={`Week of ${x.week}: ${x.count}`}>
                <span className="text-xs font-semibold tabular-nums">{x.count}</span>
                <div className="w-full rounded-t bg-plum-500" style={{ height: `${x.count ? Math.max(4, (x.count / trendMax) * 100) : 0}px` }} />
                <span className="text-[10px] text-muted-foreground">{new Date(x.week).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
              </div>
            ))}
          </div>
        </ChartCard>
      )}
    </div>
  );
}

function Breakdown({ title, rows }: { title: string; rows?: any[] }) {
  const list = [...(rows || [])].sort((a, b) => b.count - a.count);
  return (
    <Card className="p-4">
      <h3 className="mb-3 font-semibold">{title}</h3>
      {!list.length ? <p className="text-sm text-muted-foreground">Nothing yet.</p> : (
        <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
          {list.map((r) => (
            <div key={r.name} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">{r.name || "Not set"}</span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {r.count} assessed, avg <b className="font-semibold text-foreground">{r.average}</b>
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/* ── audit ───────────────────────────────────────────────────────────────── */
const AUDIT_WORDS: Record<string, string> = {
  "candidate.create": "Added a candidate", "candidate.delete": "Removed a candidate",
  "candidate.report.view": "Viewed a report", "candidate.result.clear": "Cleared a result",
  "candidate.approve": "Approved coaching", "candidate.override": "Overrode a score",
  "scheduling.campaign.create": "Sent assessment invites", "scheduling.sync": "Synced applicants from Workable",
};
function auditText(action: string) {
  return AUDIT_WORDS[action] || action.replace(/[._]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

function AuditTab() {
  const [q, setQ] = React.useState("");
  const a = useQuery({
    queryKey: ["cq-audit"],
    queryFn: async () => ((await taApi.cqAdmin.audit()).entries ?? []) as any[],
  });
  const needle = q.trim().toLowerCase();
  const rows = (a.data || []).filter((e: any) => !needle ||
    `${e.action} ${e.actorEmail} ${JSON.stringify(e.metadata || {})}`.toLowerCase().includes(needle));

  return (
    <Card className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Audit log <span className="text-sm font-normal text-muted-foreground">latest {a.data?.length ?? ""}</span></h3>
        <div className="flex gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input className="h-8 w-56 pl-8" placeholder="Search action, person, role…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Button variant="outline" size="sm" onClick={() => a.refetch()}><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>
        </div>
      </div>
      {a.isLoading ? <RowsSkeleton rows={8} />
        : a.isError ? <ErrorState message={`Could not load the audit log${(a.error as any)?.message ? ` — ${(a.error as any)?.message}` : ""}`} onRetry={() => a.refetch()} />
        : rows.length === 0 ? <Empty icon={ScrollText} title={a.data?.length ? "No entries match" : "Nothing logged yet"} />
        : (
          <div className="max-h-[620px] overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-card">
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">When</th>
                  <th className="py-2 pr-3 font-medium">What</th>
                  <th className="py-2 pr-3 font-medium">Who</th>
                  <th className="py-2 font-medium">Details</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e: any) => {
                  const meta = Object.entries(e.metadata || {}).filter(([, v]) => v != null && v !== "" && typeof v !== "object");
                  return (
                    <tr key={e.id} className="border-b border-border align-top last:border-b-0 hover:bg-muted/50">
                      <td className="whitespace-nowrap py-2 pr-3 text-xs tabular-nums text-muted-foreground" title={e.createdAt}>
                        {e.createdAt ? new Date(e.createdAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"}
                      </td>
                      <td className="py-2 pr-3">
                        <p className="font-medium text-foreground">{auditText(e.action)}</p>
                        <p className="text-xs text-muted-foreground">{e.action}</p>
                      </td>
                      <td className="py-2 pr-3">
                        <p className="text-foreground">{e.actorEmail || "System"}</p>
                        {e.actorRole && <p className="text-xs text-muted-foreground">{e.actorRole}</p>}
                      </td>
                      <td className="py-2 text-xs text-muted-foreground">
                        {meta.length ? meta.map(([k, v]) => <span key={k} className="mr-3"><span className="text-foreground">{k}:</span> {String(v)}</span>) : (e.targetType || "—")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
    </Card>
  );
}
