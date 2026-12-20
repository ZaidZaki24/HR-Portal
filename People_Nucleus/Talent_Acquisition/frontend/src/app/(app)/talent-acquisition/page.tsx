"use client";

import * as React from "react";
import Link from "next/link";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ClipboardList, Plus, MapPin, Users, CheckCircle2, Clock, Send, ExternalLink, UserMinus,
  Rocket, ArrowRight, Layers, Building2, Bell, Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
  DialogFooter, DialogTrigger, DialogClose,
} from "@/components/ui/dialog";
import { taApi, getRole } from "@/lib/api";
import { cn } from "@/lib/utils";
import { isLineManager } from "@/config/nav";
import { ManagerRequisitions } from "@/components/manager/requisitions";
import { StatCard } from "@/components/kpi-card";
import { usePagination, TablePager, SelectFilter } from "@/components/shared/table-pager";
import { VACANCY_TYPES, vacancy } from "@/lib/vacancy";
import { useUrlState } from "@/lib/nav-context";

const statusTone: Record<string, BadgeProps["variant"]> = {
  PENDING_APPROVAL: "warning",
  CHANGES_REQUESTED: "danger",
  APPROVED: "secondary",
  POSTED: "success",
  REJECTED: "danger",
};
const statusLabel: Record<string, string> = {
  PENDING_APPROVAL: "Pending approval",
  CHANGES_REQUESTED: "Changes requested",
  APPROVED: "Approved",
  POSTED: "Posted",
  REJECTED: "Rejected",
};
const resTone: Record<string, BadgeProps["variant"]> = {
  ALERTED: "warning", ACCEPTED: "secondary", ROUTED: "success",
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

function Meta({ icon: Icon, children }: { icon?: any; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground/80">
      {Icon && <Icon className="h-3 w-3 text-muted-foreground" />}{children}
    </span>
  );
}

const emptyState = "rounded-2xl border border-dashed border-border bg-muted/20 p-10 text-center text-sm text-muted-foreground";

export default function TalentAcquisitionPage() {
  // Line managers and HODs get their own requisitions view; HR keeps this one.
  const [role, setRole] = React.useState<string | null | undefined>(undefined);
  React.useEffect(() => { setRole(getRole()); }, []);
  if (role === undefined) return null;
  return isLineManager(role) ? <ManagerRequisitions /> : <HrTalentAcquisition />;
}

function HrTalentAcquisition() {
  // The open tab lives in the address, so Back and shared links keep it.
  const [ut, setUt] = useUrlState({ tab: "resignations" });
  const tab = ut.tab;
  const setTab = (t: string) => setUt({ tab: t });
  const reqQ = useQuery({
    queryKey: ["ta-requisitions"],
    queryFn: async () => (await taApi.listRequisitions()).requisitions as any[],
    refetchInterval: 5000,
  });
  const postQ = useQuery({
    queryKey: ["ta-postings"],
    queryFn: async () => (await taApi.listPostings()).postings as any[],
    refetchInterval: 5000,
  });
  const resQ = useQuery({
    queryKey: ["ta-resignations"],
    queryFn: async () => (await taApi.listResignations()).resignations as any[],
    refetchInterval: 5000,
  });

  const reqs = reqQ.data || [];
  const postings = postQ.data || [];
  const resignations = resQ.data || [];
  const openRes = resignations.filter((r) => r.status !== "ROUTED").length;
  const pending = reqs.filter((r) => r.status === "PENDING_APPROVAL").length;
  const posted = reqs.filter((r) => r.status === "POSTED").length;
  const applicants = postings.reduce((s, p) => s + (p.applicant_count || 0), 0);
  // Awaiting a decision = still has a pending approver, or was returned for changes.
  const awaiting = reqs.filter((r) => r.approval?.current_approver || r.status === "CHANGES_REQUESTED");
  const myTurn = awaiting.filter((r) => r.approval?.is_my_turn).length;

  // ── Requisitions: quick filters narrow the list, then it paginates 10/page ──
  const [rStatus, setRStatus] = React.useState("");
  const [rDept, setRDept] = React.useState("");
  const [rGrade, setRGrade] = React.useState("");
  const [rHiring, setRHiring] = React.useState("");
  const filteredReqs = reqs.filter(
    (r) =>
      (!rStatus || String(r.status || "") === rStatus) &&
      (!rDept || String(r.department || "") === rDept) &&
      (!rGrade || String(r.grade || "") === rGrade) &&
      (!rHiring || vacancy(r).type === rHiring),
  );
  const uniqReq = (key: string) =>
    Array.from(new Set(reqs.map((r) => String(r[key] || "")).filter(Boolean))).sort();
  const reqStatusOpts = uniqReq("status").map((s) => ({ value: s, label: statusLabel[s] || s }));
  const reqDeptOpts = uniqReq("department");
  const reqGradeOpts = uniqReq("grade");
  const reqHiringOpts = VACANCY_TYPES.filter((t) => reqs.some((r) => vacancy(r).type === t.value))
    .map((t) => ({ value: t.value, label: t.label }));
  const reqPg = usePagination(filteredReqs, 10);

  // ── Live postings: filter by location, then paginate 10/page ──
  const [pLoc, setPLoc] = React.useState("");
  const filteredPostings = postings.filter((p) => !pLoc || String(p.location || "") === pLoc);
  const postLocOpts = Array.from(
    new Set(postings.map((p) => String(p.location || "")).filter(Boolean)),
  ).sort();
  const postPg = usePagination(filteredPostings, 10);

  return (
    <div className="space-y-6">
      {/* ── Action bar ───────────────────────────────────────────────────── */}
      <div className="flex justify-end">
        <Button asChild size="lg">
          <Link href="/talent-acquisition/new" data-tour="new-requisition"><Plus className="h-4 w-4" /> New requisition</Link>
        </Button>
      </div>

      {/* ── KPIs ─────────────────────────────────────────────────────────── */}
      <div className="grid auto-rows-fr grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Requisitions" value={reqs.length} hint="all time" icon={ClipboardList} tone="#B5195A"
          explain="Every hiring requisition raised in the system, all time — approved, pending, posted or closed." />
        <button type="button" onClick={() => setTab("approvals")} className="text-left"
          title="Open the list of requests awaiting approval">
          <StatCard label="Pending approval" value={pending} hint={myTurn > 0 ? `${myTurn} need you` : "click to review"} icon={Clock} tone="#C77D0E"
            explain="Requisitions waiting on their approval chain before they can be posted. Click to see each one, who it's waiting on, and what's next." />
        </button>
        <StatCard label="Live postings" value={posted} hint="published" icon={Send} tone="#1E9E64"
          explain="Requisitions currently published and open — actively receiving applicants." />
        <StatCard label="Applicants" value={applicants} hint="across postings" icon={Users} tone="#7E3C9E"
          explain="Total applicants received across all live postings right now." />
      </div>

      {/* ── Tabs ─────────────────────────────────────────────────────────── */}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="approvals">Approvals ({awaiting.length})</TabsTrigger>
          <TabsTrigger value="resignations">Resignations ({openRes})</TabsTrigger>
          <TabsTrigger value="requisitions">Requisitions ({reqs.length})</TabsTrigger>
          <TabsTrigger value="postings">Live postings ({postings.length})</TabsTrigger>
        </TabsList>

        {/* Approvals — every request awaiting a decision, who it's waiting on, and the actions you're allowed to take */}
        <TabsContent value="approvals" className="mt-4">
          <ApprovalsTab awaiting={awaiting} />
        </TabsContent>

        {/* Requisitions */}
        <TabsContent value="requisitions" className="mt-4 space-y-3">
          {reqs.length === 0 && (
            <div className={emptyState}>No requisitions yet. Click <b className="text-foreground">New requisition</b> to raise one.</div>
          )}
          {reqs.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <SelectFilter label="Status" value={rStatus} onChange={setRStatus} options={reqStatusOpts} />
              <SelectFilter label="Department" value={rDept} onChange={setRDept} options={reqDeptOpts} />
              <SelectFilter label="Grade" value={rGrade} onChange={setRGrade} options={reqGradeOpts} />
              <SelectFilter label="Type of vacancy" value={rHiring} onChange={setRHiring} options={reqHiringOpts} />
            </div>
          )}
          {reqs.length > 0 && filteredReqs.length === 0 && (
            <div className={emptyState}>No requisitions match these filters.</div>
          )}
          {reqPg.pageItems.map((r) => {
            const appr = r.approvers || [];
            const total = appr.length || 0;
            const approved = appr.filter((a: any) => a.status === "APPROVED").length;
            const pct = total ? Math.round((approved / total) * 100) : 0;
            return (
              <Link key={r.requisition_id} href={`/talent-acquisition/${r.requisition_id}`} className="block">
                <div className="group flex items-center gap-4 rounded-2xl border border-border bg-card p-4 shadow-sm transition-all hover:border-primary/30 hover:shadow-md">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <ClipboardList className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-semibold text-foreground">{r.job_title}</span>
                      <ApprovalBadge r={r} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">

                      {(r.department || r.sub_department) && <Meta>{[r.department, r.sub_department].filter(Boolean).join(" · ")}</Meta>}
                      {r.location && <Meta icon={MapPin}>{r.location}</Meta>}
                      {r.grade && <Meta icon={Layers}>{r.grade}</Meta>}
                      {(() => {
                        const v = vacancy(r);
                        return (
                          <>
                            <Meta icon={Users}>People to hire: {v.peopleToHire}</Meta>
                            <Meta icon={Building2}>
                              Vacancy: {v.typeLabel}{v.reason ? ` (${v.reasonLabel?.toLowerCase()})` : ""}
                            </Meta>
                          </>
                        );
                      })()}
                    </div>
                  </div>
                  <div className="hidden w-28 shrink-0 sm:block">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Approvals</span>
                      <span className="font-semibold tabular-nums text-foreground">{approved}/{total}</span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <DeleteRequisitionButton r={r} />
                  <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-all group-hover:translate-x-0.5 group-hover:text-primary" />
                </div>
              </Link>
            );
          })}
          <TablePager page={reqPg.page} totalPages={reqPg.totalPages} total={reqPg.total} from={reqPg.from} to={reqPg.to} onPage={reqPg.setPage} unit="requisitions" />
        </TabsContent>

        {/* Live postings */}
        <TabsContent value="postings" className="mt-4 space-y-3">
          {postings.length === 0 && (
            <div className={emptyState}>No live postings yet. Approve a requisition and the Job Posting Agent publishes it here.</div>
          )}
          {postings.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <SelectFilter label="Location" value={pLoc} onChange={setPLoc} options={postLocOpts} />
            </div>
          )}
          {postings.length > 0 && filteredPostings.length === 0 && (
            <div className={emptyState}>No live postings match this location.</div>
          )}
          {postPg.pageItems.map((p) => (
            <div key={p.job_id} className="flex items-center gap-4 rounded-2xl border border-border bg-card p-4 shadow-sm transition-shadow hover:shadow-md">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                <Rocket className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/talent-acquisition/${p.requisition_id}`} className="truncate font-semibold text-foreground hover:underline">
                    {p.job_title}
                  </Link>
                  <Badge variant={p.publication?.live === false ? "muted" : "success"}>
                    {p.publication?.label || "Live"}
                  </Badge>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  {p.location && <Meta icon={MapPin}>{p.location}</Meta>}
                  <Meta icon={Users}>{p.applicant_count || 0} applicant{(p.applicant_count || 0) === 1 ? "" : "s"}</Meta>
                  {/* Once a job is pulled off LinkedIn, drop its LinkedIn chip —
                      posted_channels is frozen at posting time, linkedin_excluded is live. */}
                  {(p.posted_channels || [])
                    .filter((c: any) => !(p.linkedin_excluded && /linkedin/i.test(c.channel || "")))
                    .map((c: any) => (
                      <Meta key={c.channel}>{cap(c.channel)}{c.mode === "simulation" ? " · sim" : ""}</Meta>
                    ))}
                  {(p.job_id || p.apply_url) && (
                    // The candidate apply page is served from this same app, so link
                    // to it on the current origin — the stored apply_url can carry a
                    // stale/dev base (e.g. localhost) from when the role was posted.
                    <a href={p.job_id ? `/apply/${p.job_id}` : p.apply_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
                       className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                      Apply page <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
              <Button variant="outline" size="sm" asChild className="shrink-0">
                <Link href={p.job_id ? `/pipeline?job=${p.job_id}` : `/talent-acquisition/${p.requisition_id}`}>
                  View applicants
                </Link>
              </Button>
            </div>
          ))}
          <TablePager page={postPg.page} totalPages={postPg.totalPages} total={postPg.total} from={postPg.from} to={postPg.to} onPage={postPg.setPage} unit="postings" />
        </TabsContent>

        {/* Resignations */}
        <TabsContent value="resignations" className="mt-4">
          <ResignationsTab resignations={resignations} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/* ── Approvals: who it's waiting on + the actions you're allowed to take ────── */
function ApprovalBadge({ r }: { r: any }) {
  const ap = r.approval || {};
  if (r.status === "CHANGES_REQUESTED") return <Badge variant="danger">Changes requested</Badge>;
  if (r.status === "PENDING_APPROVAL" && ap.current_approver) {
    return ap.is_my_turn
      ? <Badge variant="warning">Your approval needed</Badge>
      : <Badge variant="muted">Waiting on {ap.current_approver.name}</Badge>;
  }
  return <Badge variant={statusTone[r.status] || "muted"}>{statusLabel[r.status] || r.status}</Badge>;
}

/* Delete a requisition from its card. Lives inside the card's <Link>, so the
   trigger stops the click from navigating; the confirm dialog portals out. */
function DeleteRequisitionButton({ r }: { r: any }) {
  const qc = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const del = useMutation({
    mutationFn: () => taApi.deleteRequisition(r.requisition_id),
    onSuccess: () => {
      toast.success("Requisition deleted.");
      setOpen(false);
      qc.invalidateQueries({ queryKey: ["ta-requisitions"] });
      qc.invalidateQueries({ queryKey: ["ta-postings"] });
    },
    onError: (e: any) => toast.error(String(e?.message || e)),
  });
  return (
    <>
      <button
        type="button"
        aria-label="Delete requisition"
        title="Delete requisition"
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
        className="shrink-0 rounded-lg p-2 text-muted-foreground transition-colors hover:bg-danger/10 hover:text-danger"
      >
        <Trash2 className="h-4 w-4" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent onClick={(e) => e.stopPropagation()}>
          <DialogHeader>
            <DialogTitle>Delete this requisition?</DialogTitle>
            <DialogDescription>
              “{r.job_title}” will be permanently removed. If it was posted, its live
              job is removed too — unless the job already has applicants, in which case
              this is refused (close it instead so those records aren’t lost).
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
            <Button variant="destructive" disabled={del.isPending} onClick={() => del.mutate()}>
              {del.isPending ? "Deleting…" : "Delete requisition"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ApprovalsTab({ awaiting }: { awaiting: any[] }) {
  if (awaiting.length === 0) {
    return <div className={emptyState}>Nothing is awaiting approval right now. Raised requisitions that need a sign-off appear here.</div>;
  }
  const mine = awaiting.filter((r) => r.approval?.is_my_turn);
  const others = awaiting.filter((r) => !r.approval?.is_my_turn);
  return (
    <div className="space-y-6">
      {mine.length > 0 && (
        <section className="space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <span className="inline-flex h-5 items-center rounded-full bg-warning/15 px-2 text-xs font-semibold text-[hsl(var(--warning))]">Your approval needed</span>
            {mine.length}
          </h3>
          {mine.map((r) => <ApprovalCard key={r.requisition_id} r={r} />)}
        </section>
      )}
      {others.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-muted-foreground">Waiting on someone else ({others.length})</h3>
          {others.map((r) => <ApprovalCard key={r.requisition_id} r={r} />)}
        </section>
      )}
    </div>
  );
}

function ApprovalCard({ r }: { r: any }) {
  const qc = useQueryClient();
  const ap = r.approval || {};
  const changes = r.status === "CHANGES_REQUESTED";
  const [returning, setReturning] = React.useState(false);
  const [note, setNote] = React.useState("");
  const inval = () => qc.invalidateQueries({ queryKey: ["ta-requisitions"] });
  const fail = (e: any) => toast.error(String(e?.message || e).replace(/^\d+:\s*/, ""));
  const approve = useMutation({ mutationFn: () => taApi.approveRequisition(r.requisition_id),
    onSuccess: () => { toast.success("Approved."); inval(); }, onError: fail });
  const ret = useMutation({ mutationFn: (n: string) => taApi.returnRequisition(r.requisition_id, n),
    onSuccess: () => { toast.success("Returned to the requester for changes."); setReturning(false); setNote(""); inval(); }, onError: fail });
  const remind = useMutation({ mutationFn: () => taApi.remindRequisition(r.requisition_id),
    onSuccess: (res: any) => toast.success(res?.reminded ? `Reminder sent to ${res.approver}.` : "No one to remind right now."), onError: fail });
  const resubmit = useMutation({ mutationFn: () => taApi.resubmitRequisition(r.requisition_id),
    onSuccess: () => { toast.success("Resubmitted for approval."); inval(); }, onError: fail });

  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/talent-acquisition/${r.requisition_id}`} className="font-semibold text-foreground hover:text-primary">{r.job_title}</Link>
            <ApprovalBadge r={r} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Submitted by <span className="font-medium text-foreground">{ap.submitter?.name || "—"}</span>
            {r.created_at ? ` · ${new Date(r.created_at).toLocaleDateString()}` : ""}
            {[r.department, r.location].filter(Boolean).length ? ` · ${[r.department, r.location].filter(Boolean).join(" · ")}` : ""}
          </p>
        </div>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{ap.approved_count}/{ap.total_approvers} approved</span>
      </div>

      {/* The sequential chain, with whose turn it is highlighted */}
      {(ap.chain || []).length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {ap.chain.map((a: any, i: number) => {
            const isCurrent = ap.current_approver?.email === a.email;
            return (
              <span key={i} className={cn("inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium",
                a.status === "APPROVED" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                  : a.status === "RETURNED" || a.status === "REJECTED" ? "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
                  : isCurrent ? "bg-amber-50 text-amber-700 ring-1 ring-amber-400 dark:bg-amber-500/15 dark:text-amber-300"
                  : "bg-muted text-muted-foreground")}>
                {a.status === "APPROVED" && <CheckCircle2 className="h-3 w-3" />}
                {i + 1}. {a.name}{isCurrent ? " · now" : ""}
              </span>
            );
          })}
        </div>
      )}

      <p className="mt-2 text-xs text-muted-foreground">{ap.what_next}</p>
      {changes && ap.changes_note && (
        <p className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-xs text-foreground">Note: {ap.changes_note}</p>
      )}

      {/* Actions — only the authorised approver sees Approve / Return */}
      <div className="mt-3 flex flex-wrap gap-2">
        {changes ? (
          <Button size="sm" variant="outline" disabled={resubmit.isPending} onClick={() => resubmit.mutate()}>
            {resubmit.isPending ? "Resubmitting…" : "Resubmit for approval"}
          </Button>
        ) : ap.can_approve ? (
          <>
            <Button size="sm" disabled={approve.isPending || ret.isPending} onClick={() => approve.mutate()}>
              <CheckCircle2 className="h-4 w-4" /> {approve.isPending ? "Approving…" : "Approve"}
            </Button>
            {!returning && <Button size="sm" variant="outline" onClick={() => setReturning(true)}>Return for changes</Button>}
          </>
        ) : (
          <Button size="sm" variant="outline" disabled={remind.isPending} onClick={() => remind.mutate()}>
            <Bell className="h-4 w-4" /> {remind.isPending ? "Sending…" : "Send reminder"}
          </Button>
        )}
      </div>

      {returning && (
        <div className="mt-3 space-y-2 rounded-lg border border-border p-3">
          <Label className="text-xs">What needs to change? (sent to the requester)</Label>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2}
            className="w-full rounded-md border border-border bg-background p-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            placeholder="e.g. Add the grade level and the headcount." />
          <div className="flex gap-2">
            <Button size="sm" variant="destructive" disabled={ret.isPending} onClick={() => ret.mutate(note)}>
              {ret.isPending ? "Returning…" : "Return for changes"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { setReturning(false); setNote(""); }}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
}

function ResignationsTab({ resignations }: { resignations: any[] }) {
  const qc = useQueryClient();
  const accept = useMutation({
    mutationFn: (id: string) => taApi.acceptResignation(id),
    onSuccess: () => {
      toast.success("Resignation accepted — decision email sent to the Line Manager.");
      qc.invalidateQueries({ queryKey: ["ta-resignations"] });
    },
    onError: (e: any) => toast.error(String(e.message || e)),
  });

  // Filter by status, then paginate 10/page.
  const [fStatus, setFStatus] = React.useState("");
  const filtered = resignations.filter((r) => !fStatus || String(r.status || "") === fStatus);
  const statusOpts = Array.from(
    new Set(resignations.map((r) => String(r.status || "")).filter(Boolean)),
  )
    .sort()
    .map((s) => ({ value: s, label: s.toLowerCase() }));
  const pg = usePagination(filtered, 10);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-end gap-2">
        {resignations.length > 0 && (
          <SelectFilter label="Status" value={fStatus} onChange={setFStatus} options={statusOpts} />
        )}
        <NewAlertDialog />
      </div>

      {resignations.length === 0 && (
        <div className={emptyState}>
          No resignation alerts. Click <b className="text-foreground">New alert</b> to simulate a PeopleHub resignation.
        </div>
      )}

      {resignations.length > 0 && filtered.length === 0 && (
        <div className={emptyState}>No resignation alerts match this status.</div>
      )}

      {pg.pageItems.map((r) => {
        const routeTA = r.route === "TALENT_ACQUISITION";
        const routeTM = r.route === "TALENT_MANAGEMENT";
        const q = new URLSearchParams({
          res: r.resignation_id, hiring_type: "resignation",
          job_title: r.position || "", department: r.department || "", division: r.division || "",
          location: r.location || "", grade: r.grade || "",
        }).toString();
        return (
          <div key={r.resignation_id} className="flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-card p-4 shadow-sm">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white shadow-sm"
              style={avatarStyle(r.employee_name || "")}>
              {avatarInitials(r.employee_name || "")}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-foreground">{r.employee_name}</span>
                <span className="text-sm text-muted-foreground">— {r.position}</span>
                <Badge variant={resTone[r.status] || "muted"}>
                  {r.status === "ROUTED" ? (routeTA ? "→ Talent Acquisition" : "→ Talent Management") : r.status.toLowerCase()}
                </Badge>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {(r.department || r.division) && <Meta icon={Building2}>{[r.department, r.division].filter(Boolean).join(" · ")}</Meta>}
                {r.location && <Meta icon={MapPin}>{r.location}</Meta>}
                {r.last_working_day && <Meta icon={Clock}>LWD {r.last_working_day}</Meta>}
                {r.line_manager_name && <Meta icon={UserMinus}>LM {r.line_manager_name}</Meta>}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {r.status === "ALERTED" && (
                <Button size="sm" onClick={() => accept.mutate(r.resignation_id)} disabled={accept.isPending}>
                  <CheckCircle2 className="h-3.5 w-3.5" /> Accept resignation
                </Button>
              )}
              {r.status === "ACCEPTED" && (
                <span className="text-xs text-muted-foreground">Awaiting Line Manager’s decision (email sent)</span>
              )}
              {routeTM && <Badge variant="secondary">Talent Management</Badge>}
              {routeTA && !r.requisition_id && (
                <Button size="sm" asChild>
                  <Link href={`/talent-acquisition/new?${q}`}><Plus className="h-3.5 w-3.5" /> Create requisition</Link>
                </Button>
              )}
              {r.requisition_id && (
                <Button size="sm" variant="outline" asChild>
                  <Link href={`/talent-acquisition/${r.requisition_id}`}>View requisition</Link>
                </Button>
              )}
            </div>
          </div>
        );
      })}
      <TablePager page={pg.page} totalPages={pg.totalPages} total={pg.total} from={pg.from} to={pg.to} onPage={pg.setPage} unit="resignations" />
    </div>
  );
}

function NewAlertDialog() {
  const qc = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const [f, setF] = React.useState<Record<string, any>>({});
  const set = (k: string) => (e: any) => setF((s) => ({ ...s, [k]: e.target.value }));
  const create = useMutation({
    mutationFn: () => taApi.createResignation(f),
    onSuccess: () => {
      setOpen(false); setF({});
      qc.invalidateQueries({ queryKey: ["ta-resignations"] });
      toast.success("Resignation alert created.");
    },
    onError: (e: any) => toast.error(String(e.message || e)),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline"><Bell className="h-3.5 w-3.5" /> New alert</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New resignation alert</DialogTitle>
          <DialogDescription>Simulates a PeopleHub resignation notification (until integrated).</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2 sm:grid-cols-2">
          <AField label="Employee name *" value={f.employee_name} onChange={set("employee_name")} />
          <AField label="Position" value={f.position} onChange={set("position")} />
          <AField label="Department" value={f.department} onChange={set("department")} />
          <AField label="Division" value={f.division} onChange={set("division")} />
          <AField label="Location" value={f.location} onChange={set("location")} />
          <AField label="Grade" value={f.grade} onChange={set("grade")} />
          <AField label="Line manager name" value={f.line_manager_name} onChange={set("line_manager_name")} />
          <AField label="Line manager email" value={f.line_manager_email} onChange={set("line_manager_email")} />
          <AField label="Resignation date" type="date" value={f.resignation_date} onChange={set("resignation_date")} />
          <AField label="Last working day" type="date" value={f.last_working_day} onChange={set("last_working_day")} />
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="ghost">Cancel</Button></DialogClose>
          <Button onClick={() => create.mutate()} disabled={!f.employee_name || create.isPending}>
            {create.isPending ? "Creating…" : "Create alert"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Module-scope (stable identity) so typing never remounts the input / loses focus.
function AField({ label, value, onChange, type = "text" }: {
  label: string; value: any; onChange: (e: any) => void; type?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-sm">{label}</Label>
      <Input type={type} value={value || ""} onChange={onChange} />
    </div>
  );
}
