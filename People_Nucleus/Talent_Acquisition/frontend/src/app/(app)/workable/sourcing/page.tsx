"use client";
/**
 * Source from the archive.
 *
 * Ten years of Workable applications sit in the database as history: 1.58M
 * people who are, today, unreachable. Nothing in the product could act on
 * them. This page is the bridge — pick a role, see who applied for something
 * like it before, and put them straight into a Moxiv AI interview.
 *
 * The bias is deliberate: people who got FURTHEST last time come first. Someone
 * who reached an offer and fell through is a warmer lead than someone screened
 * out on day one, and that ordering is what makes the list worth working
 * instead of just long.
 */
import * as React from "react";
import { Users, Send, Check, Loader2, Copy, AlertCircle, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { workableApi, api } from "@/lib/api";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

const day = (d: any) => (d ? String(d).slice(0, 10) : "—");
const fmt = (n: any) => (n == null ? "—" : Number(n).toLocaleString());

const REACH = [
  { v: "", label: "Anyone who applied" },
  { v: "interview,assessment", label: "Reached interview" },
];

export default function SourcingPage() {
  const [jobs, setJobs] = React.useState<any[]>([]);
  const [jobId, setJobId] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [reach, setReach] = React.useState("interview,assessment");
  const [since, setSince] = React.useState(2021);
  const [pool, setPool] = React.useState<any>(null);
  const [picked, setPicked] = React.useState<Record<string, boolean>>({});
  const [loading, setLoading] = React.useState(false);
  const [sending, setSending] = React.useState(false);
  const [done, setDone] = React.useState<any>(null);

  React.useEffect(() => {
    api("/jobs").then((j: any) => setJobs(j || [])).catch(() => {});
  }, []);

  // Choosing the Moxiv role seeds the archive search with its title — the two
  // are almost always the same words, and typing it twice is friction.
  React.useEffect(() => {
    const j = jobs.find((x) => x.job_id === jobId);
    if (j?.title && !title) setTitle(j.title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, jobs]);

  const search = React.useCallback(() => {
    setLoading(true);
    setPicked({});
    setDone(null);
    workableApi
      .invitePool({ job_title: title, stage_kind: reach, since_year: since, limit: 200 })
      .then(setPool)
      .catch((e: any) => toast.error(String(e.message || e).slice(0, 160)))
      .finally(() => setLoading(false));
  }, [title, reach, since]);

  const rows: any[] = pool?.rows || [];
  const chosen = rows.filter((r) => picked[r.id]);

  async function invite() {
    if (!jobId) return toast.error("Pick which role to interview them for");
    if (!chosen.length) return toast.error("Select at least one person");
    setSending(true);
    try {
      const r: any = await workableApi.inviteToInterview({
        job_id: jobId,
        candidates: chosen.map((c) => ({
          name: c.name, email: c.email, phone: c.phone,
          job_title: c.job_title, headline: c.headline,
        })),
        send_email: true,
      });
      setDone(r);
      toast.success(`${r.invited} invited to an AI interview`);
    } catch (e: any) {
      toast.error(String(e.message || e).slice(0, 160));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1>Source from archive</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Find people who already applied to Jazz for this kind of role, and
          invite them to a Moxiv AI interview.
        </p>
      </div>

      {/* Search controls */}
      <div className="grid gap-3 rounded-lg border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Role title in the archive">
          <input
            className={inp}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && search()}
            placeholder="e.g. Data Scientist"
          />
        </Field>
        <Field label="How far they got">
          <select className={inp} value={reach} onChange={(e) => setReach(e.target.value)}>
            {REACH.map((r) => (
              <option key={r.label} value={r.v}>{r.label}</option>
            ))}
          </select>
        </Field>
        <Field label="Applied since">
          <select className={inp} value={since}
                  onChange={(e) => setSince(Number(e.target.value))}>
            {[2016, 2018, 2020, 2021, 2023, 2025].map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </Field>
        <div className="flex items-end">
          <Button className="h-9 w-full" onClick={search} disabled={loading}>
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                     : <Search className="h-3.5 w-3.5" />}
            Find candidates
          </Button>
        </div>
      </div>

      {pool?.summary && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Reachable (have an email)" value={pool.summary.total} />
          <Stat label="Previously reached interview" value={pool.summary.reached_interview}
                tone="text-info" />
          <Stat label="Distinct role titles" value={pool.summary.roles} />
        </div>
      )}

      {done && (
        <div className="space-y-3 rounded-lg border border-success/30 bg-success/5 p-4">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Check className="h-4 w-4 text-success" />
            {done.invited} invited
            {done.failed > 0 && ` · ${done.failed} could not be invited`}
          </p>
          <div className="max-h-52 space-y-1 overflow-y-auto">
            {(done.rows || []).map((r: any) => (
              <div key={r.candidate_id}
                   className="flex items-center justify-between gap-2 rounded-md bg-card px-2.5 py-1.5 text-xs">
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{r.name}</span>
                  <span className="text-muted-foreground"> · {r.email}</span>
                </span>
                {/* Emailing can fail (SES sandbox, bad address); the link is
                    always shown so the invite is never actually lost. */}
                <span className={cn("shrink-0", r.emailed ? "text-success" : "text-warning")}>
                  {r.emailed ? "emailed" : "not emailed"}
                </span>
                <button
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    navigator.clipboard.writeText(`${window.location.origin}${r.invite_link}`);
                    toast.success("Interview link copied");
                  }}>
                  <Copy className="h-3 w-3" />
                </button>
              </div>
            ))}
            {(done.failures || []).map((f: any, i: number) => (
              <div key={i} className="flex items-center gap-2 rounded-md bg-card px-2.5 py-1.5 text-xs">
                <AlertCircle className="h-3 w-3 shrink-0 text-danger" />
                <span className="truncate">{f.name || f.email} — {f.reason}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Action bar — sticky so a long list never hides the button */}
      {rows.length > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3 shadow-sm">
          <Users className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm">
            <span className="font-medium tabular-nums">{chosen.length}</span> of{" "}
            <span className="tabular-nums">{rows.length}</span> selected
          </span>
          <button
            className="text-xs text-muted-foreground underline-offset-2 hover:underline"
            onClick={() =>
              setPicked(
                chosen.length === rows.length
                  ? {}
                  : Object.fromEntries(rows.map((r) => [r.id, true])),
              )
            }>
            {chosen.length === rows.length ? "Clear" : "Select all"}
          </button>
          <div className="ml-auto flex items-center gap-2">
            <select className={cn(inp, "w-56")} value={jobId}
                    onChange={(e) => setJobId(e.target.value)}>
              <option value="">Interview them for…</option>
              {jobs.map((j) => (
                <option key={j.job_id} value={j.job_id}>{j.title}</option>
              ))}
            </select>
            <Button className="h-9" onClick={invite} disabled={sending || !chosen.length}>
              {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                       : <Send className="h-3.5 w-3.5" />}
              Invite to AI interview
            </Button>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="w-9 px-3 py-2" />
              <th className="px-3 py-2 font-medium">Candidate</th>
              <th className="px-3 py-2 font-medium">Applied for</th>
              <th className="px-3 py-2 font-medium">Got as far as</th>
              <th className="px-3 py-2 font-medium">Applied</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}
                  onClick={() => setPicked((p) => ({ ...p, [r.id]: !p[r.id] }))}
                  className={cn("cursor-pointer border-b last:border-0 transition-colors",
                    picked[r.id] ? "bg-muted" : "hover:bg-muted/50")}>
                <td className="px-3 py-2">
                  <input type="checkbox" checked={!!picked[r.id]} readOnly />
                </td>
                <td className="px-3 py-2">
                  <p className="font-medium leading-tight">{r.name || "—"}</p>
                  <p className="truncate text-xs text-muted-foreground">{r.email}</p>
                </td>
                <td className="max-w-[220px] px-3 py-2">
                  <p className="truncate">{r.job_title || "—"}</p>
                </td>
                <td className="px-3 py-2">
                  <span className="pill pill-muted">{r.stage || "—"}</span>
                </td>
                <td className="px-3 py-2 text-xs tabular-nums text-muted-foreground">
                  {day(r.created_at)}
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td colSpan={5} className="px-3 py-12 text-center text-sm text-muted-foreground">
                {loading ? "Searching the archive…"
                         : pool ? "Nobody in the archive matches that role and filter."
                                : "Enter a role title and search the archive."}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const inp =
  "h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm outline-none focus:border-foreground/40";

function Field({ label, children }: any) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function Stat({ label, value, tone }: any) {
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-xl font-semibold tabular-nums", tone)}>{fmt(value)}</p>
    </div>
  );
}
