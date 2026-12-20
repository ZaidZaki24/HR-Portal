"use client";

/**
 * Culture Fit tab — schedule a candidate's Culture Quotient assessment, send the
 * invite email (from the Culture Quotient mailbox), and store the cultural
 * profile once the candidate has completed it.
 *
 * Culture Quotient exposes no HR API to us, so the profile is recorded here by
 * HR from the Culture Quotient portal (overall score, band, summary, report
 * link). The invite email is sent for real over Microsoft Graph.
 */

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CalendarClock, Mail, ExternalLink, RefreshCw, ClipboardCheck, AlertTriangle, Send, CheckCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { taApi } from "@/lib/api";

const fmt = (iso?: string) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(+d) ? iso : d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

function defaultWhen() {
  const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(11, 0, 0, 0);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function CultureFitTab({ c }: { c: any }) {
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: ["candidate", c.candidate_id] });
  const [when, setWhen] = React.useState(defaultWhen());
  const [message, setMessage] = React.useState("");
  const [showRecord, setShowRecord] = React.useState(false);

  const cfg = useQuery({ queryKey: ["cq-config"], queryFn: () => taApi.cqConfig() as Promise<any>, retry: false });
  const emailReady = cfg.data?.email_ready ?? cfg.data?.graph_ready;

  const schedule = useMutation({
    mutationFn: () => taApi.cqSchedule(c.candidate_id, { scheduled_at: when, message, role: c.job?.title || "" }),
    onSuccess: (r: any) => {
      if (r.email_status === "SENT") toast.success(`Invite sent to ${r.sent_to}`);
      else if (r.email_status === "NOT_CONFIGURED") toast.message("Scheduled — email delivery not configured yet");
      else toast.error(`Invite recorded but email ${String(r.email_status).toLowerCase()}`);
      invalidate();
    },
    onError: (e: any) => toast.error(String(e.message || e).replace(/^\d+:\s*/, "")),
  });

  const status = c.cq_status;
  const report = c.cq_report;

  return (
    <div className="space-y-5">
      {/* Not scheduled → schedule form */}
      {!status && (
        <div className="space-y-4 rounded-xl border border-border bg-card p-5">
          <div>
            <h3 className="flex items-center gap-2 font-semibold"><CalendarClock className="h-4 w-4 text-primary" /> Schedule the assessment</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              The candidate gets an invite email from <b>{cfg.data?.sender || "the Culture Quotient mailbox"}</b> and takes the assessment on the Culture Quotient portal.
            </p>
          </div>
          {cfg.data && !emailReady && (
            <div className="flex items-start gap-2 rounded-lg border border-[hsl(var(--warning))]/30 bg-[hsl(var(--warning))]/10 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--warning))]" />
              <span className="text-muted-foreground">Email delivery isn't configured yet (set an SMTP relay or Microsoft Graph). Scheduling still records the invite.</span>
            </div>
          )}
          <div className="max-w-xs space-y-1.5">
            <Label className="text-sm">Assessment date & time (PKT)</Label>
            <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-sm">Add a note (optional)</Label>
            <Textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Included in the invite email, above the button." />
          </div>
          <Button onClick={() => schedule.mutate()} disabled={schedule.isPending || !c.email}>
            <Send className="h-4 w-4" /> {schedule.isPending ? "Sending invite…" : "Schedule & send invite"}
          </Button>
          {!c.email && <p className="text-xs text-danger">This candidate has no email address on file.</p>}
        </div>
      )}

      {/* Invited → status + actions */}
      {status && status !== "COMPLETED" && (
        <div className="space-y-4 rounded-xl border border-border bg-card p-5">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 font-semibold"><Mail className="h-4 w-4 text-primary" /> Invite sent</h3>
            <EmailStatus s={c.cq_email_status} />
          </div>
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <Fact label="Scheduled for" value={c.cq_scheduled_at ? fmt(c.cq_scheduled_at) : "As soon as possible"} />
            <Fact label="Invited" value={fmt(c.cq_invited_at)} />
            <Fact label="Sent to" value={c.email} />
            <Fact label="From" value={cfg.data?.sender} />
          </dl>
          {c.cq_email_detail && c.cq_email_status !== "SENT" && (
            <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">{c.cq_email_detail}</p>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            <Button variant="outline" size="sm" onClick={() => schedule.mutate()} disabled={schedule.isPending}>
              <RefreshCw className="h-3.5 w-3.5" /> Resend invite
            </Button>
            <Button size="sm" onClick={() => setShowRecord((s) => !s)}>
              <ClipboardCheck className="h-3.5 w-3.5" /> Record result
            </Button>
            {c.cq_portal_url && (
              <a href={c.cq_portal_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
                Open portal <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
          {showRecord && <RecordForm c={c} onDone={() => { setShowRecord(false); invalidate(); }} />}
        </div>
      )}

      {/* Completed → cultural profile */}
      {status === "COMPLETED" && report && (
        <>
          <CulturalProfile report={report} fetchedAt={c.cq_fetched_at} manual={c.cq_result_source === "manual"}
            onEdit={() => setShowRecord((s) => !s)} />
          {showRecord && <RecordForm c={c} onDone={() => { setShowRecord(false); invalidate(); }} />}
        </>
      )}
    </div>
  );
}

function RecordForm({ c, onDone }: { c: any; onDone: () => void }) {
  const r = c.cq_report || {};
  const [f, setF] = React.useState<Record<string, any>>({
    score: r.overall_fit_score ?? "", band: r.fit_band ?? "", summary: r.summary ?? "", report_url: r.report_url ?? "",
  });
  const set = (k: string) => (e: any) => setF((s) => ({ ...s, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: () => taApi.cqRecordResult(c.candidate_id, {
      overall_fit_score: f.score !== "" ? Number(f.score) : undefined,
      fit_band: f.band || undefined,
      summary: f.summary || undefined,
      report_url: f.report_url || undefined,
    }),
    onSuccess: () => { toast.success("Cultural profile saved"); onDone(); },
    onError: (e: any) => toast.error(String(e.message || e).replace(/^\d+:\s*/, "")),
  });
  return (
    <div className="space-y-3 rounded-lg border border-dashed border-border bg-muted/30 p-4">
      <p className="text-sm font-medium">Record the Culture Quotient result</p>
      <p className="text-xs text-muted-foreground">Enter what the Culture Quotient portal shows for this candidate. It's stored on their profile here.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5"><Label className="text-sm">Overall fit score (0–100)</Label><Input type="number" value={f.score} onChange={set("score")} placeholder="e.g. 82" /></div>
        <div className="space-y-1.5"><Label className="text-sm">Band / verdict</Label><Input value={f.band} onChange={set("band")} placeholder="e.g. Strong fit" /></div>
      </div>
      <div className="space-y-1.5"><Label className="text-sm">Summary</Label><Textarea rows={3} value={f.summary} onChange={set("summary")} placeholder="The cultural profile narrative from Culture Quotient." /></div>
      <div className="space-y-1.5"><Label className="text-sm">Report link (optional)</Label><Input value={f.report_url} onChange={set("report_url")} placeholder="Link to the full report / PDF in Culture Quotient" /></div>
      <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}>
        <CheckCircle2 className="h-3.5 w-3.5" /> {save.isPending ? "Saving…" : "Save profile"}
      </Button>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: any }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-medium">{value || "—"}</dd>
    </div>
  );
}

function EmailStatus({ s }: { s?: string }) {
  if (s === "SENT") return <Badge variant="success">Email sent</Badge>;
  if (s === "NOT_CONFIGURED") return <Badge variant="warning">Email not configured</Badge>;
  if (s === "FAILED") return <Badge variant="danger">Email failed</Badge>;
  return <Badge variant="muted">Recorded</Badge>;
}

/**
 * Culture Quotient scores floor at 33, not 0: partial credit means the weakest
 * possible sitting still returns 33. Rendering them on a 0–100 bar makes every
 * candidate look worse than they are, so bars are drawn across the real range.
 */
const CQ_FLOOR = 33;
const CQ_HOLD_BELOW = 60;
const barPct = (score: number) =>
  Math.max(2, Math.min(100, ((score - CQ_FLOOR) / (100 - CQ_FLOOR)) * 100));

/**
 * One report, three shapes: the webhook sends `dimensions` as a name→score
 * object, the HR API sends `principleScores` as objects with principle_name,
 * and a manually recorded result may be a plain array.
 */
function normaliseDimensions(report: any): { name: string; score: number; flag?: boolean }[] {
  const ps = report?.principleScores;
  if (Array.isArray(ps) && ps.length) {
    return ps.map((p: any) => ({
      name: p.principle_name ?? p.name ?? "",
      score: Number(p.score ?? 0),
      flag: Boolean(p.flag),
    }));
  }
  const d = report?.dimensions ?? report?.traits;
  if (Array.isArray(d)) {
    return d.map((x: any, i: number) =>
      typeof x === "string"
        ? { name: x, score: NaN }
        : { name: x.name ?? x.label ?? `Dimension ${i + 1}`, score: Number(x.score ?? x.value ?? 0) });
  }
  if (d && typeof d === "object") {
    return Object.entries(d).map(([name, score]) => ({ name, score: Number(score) }));
  }
  return [];
}

function CulturalProfile({ report, fetchedAt, manual, onEdit }: {
  report: any; fetchedAt?: string; manual?: boolean; onEdit: () => void;
}) {
  const overall = report.overall_fit_score ?? report.score ?? report.totalScore ?? report.overall ?? report.fit_score;
  const band = report.fit_band ?? report.band;
  const summary = report.summary ?? report.narrative;
  const dimensions = normaliseDimensions(report);
  // Culture Quotient's own `recommendation`/`proceed` fields are hardcoded and
  // retired on their side — showing them would imply a decision CQ never makes.
  // The gate is ours, derived from the band (see culture_quotient.py).
  const held = band ? String(band).toLowerCase().startsWith("limited")
                    : overall != null && Number(overall) < CQ_HOLD_BELOW;

  return (
    <div className="space-y-5 rounded-xl border border-border bg-card p-5">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 font-semibold"><CheckCircle2 className="h-4 w-4 text-success" /> Cultural profile</h3>
        <Button variant="ghost" size="sm" onClick={onEdit}><ClipboardCheck className="h-3.5 w-3.5" /> Update</Button>
      </div>

      {(overall != null || band) && (
        <div className="flex flex-wrap items-center gap-3">
          {overall != null && (
            <div className="text-3xl font-semibold tracking-tight">
              {Math.round(Number(overall))}
              <span className="text-base text-muted-foreground">/100</span>
              <span className="ml-1 text-xs text-muted-foreground">(scale starts at {CQ_FLOOR})</span>
            </div>
          )}
          {band && <Badge variant="secondary">{band}</Badge>}
          {held && <Badge variant="danger">On hold — probe at interview</Badge>}
        </div>
      )}

      {summary && <p className="text-sm leading-relaxed text-muted-foreground">{summary}</p>}

      {dimensions.length > 0 && (
        <div className="space-y-3">
          {dimensions.map((d, i) => {
            const sc = Number(d.score);
            if (!Number.isFinite(sc)) {
              // A trait with no score of its own — CQ's `traits` list.
              return <div key={i} className="text-sm font-medium">{d.name}</div>;
            }
            return (
              <div key={i}>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">
                    {d.name || `Dimension ${i + 1}`}
                    {d.flag && <span className="ml-1.5 text-xs font-normal text-warning">· probe</span>}
                  </span>
                  <span className="tabular-nums text-muted-foreground">{Math.round(sc)}</span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${barPct(sc)}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3 text-xs text-muted-foreground">
        <span>{manual ? "Recorded from Culture Quotient" : "Received from Culture Quotient"}</span>
        {fetchedAt && <span>· {fmt(fetchedAt)}</span>}
        {report.report_url && <a href={report.report_url} target="_blank" rel="noreferrer" className="text-primary hover:underline">Open full report</a>}
      </div>
    </div>
  );
}
