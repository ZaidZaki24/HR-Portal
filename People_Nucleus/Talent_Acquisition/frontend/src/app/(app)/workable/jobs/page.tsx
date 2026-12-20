"use client";
/**
 * Workable — jobs, reconstructed from the candidate records.
 *
 * /jobs is 403 for this token, so there is no description, location or salary
 * here. The counts and the funnel are real, and the banner says plainly what
 * is missing rather than letting a thin page look like the whole truth.
 */
import * as React from "react";
import { Briefcase, AlertCircle, Search } from "lucide-react";
import { Card } from "@/components/ui/card";
import { workableApi } from "@/lib/api";

const fmt = (n: any) => (n == null ? "—" : Number(n).toLocaleString());
const day = (d: any) => (d ? String(d).slice(0, 10) : "—");
const pct = (a: any, b: any) => (b ? `${((a / b) * 100).toFixed(1)}%` : "—");

export default function WorkableJobsPage() {
  const [rows, setRows] = React.useState<any[]>([]);
  const [q, setQ] = React.useState("");
  const [err, setErr] = React.useState("");

  React.useEffect(() => {
    workableApi.jobs().then((r: any) => setRows(r || [])).catch((e) => setErr(String(e.message || e)));
  }, []);

  const filtered = rows.filter((r) =>
    !q || (r.job_title || "").toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Jobs</h1>
        <p className="mt-1 text-muted-foreground">{fmt(rows.length)} roles with applicants</p>
      </div>

      <Card className="flex items-start gap-3 border-amber-500/30 bg-amber-500/5 p-4">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
        <p className="text-sm text-muted-foreground">
          Reconstructed from candidate records. Workable&apos;s <code>/jobs</code> endpoint
          returns 403 for the current API token, so descriptions, locations and salary
          are not available — a token with the <code>r_jobs</code> scope would fill them in.
        </p>
      </Card>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter roles…"
               className="w-full rounded-xl border border-border bg-background py-2.5 pl-10 pr-4 text-sm outline-none focus:border-primary" />
      </div>

      {err && <Card className="border-amber-500/30 bg-amber-500/5 p-4 text-sm">{err}</Card>}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                {["Role", "Applicants", "Interviewed", "Offered", "Hired", "Hire rate", "Active period"]
                  .map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, 300).map((j) => (
                <tr key={j.job_shortcode} className="border-b last:border-0 hover:bg-muted/30">
                  <td className="max-w-[280px] px-4 py-3">
                    <p className="truncate font-medium">{j.job_title || j.job_shortcode}</p>
                    <p className="text-xs text-muted-foreground">{j.job_shortcode}</p>
                  </td>
                  <td className="px-4 py-3 tabular-nums">{fmt(j.applicants)}</td>
                  <td className="px-4 py-3 tabular-nums text-muted-foreground">{fmt(j.interviewed)}</td>
                  <td className="px-4 py-3 tabular-nums text-muted-foreground">{fmt(j.offered)}</td>
                  <td className="px-4 py-3 tabular-nums font-medium text-emerald-600">{fmt(j.hired)}</td>
                  <td className="px-4 py-3 tabular-nums text-muted-foreground">
                    {pct(j.hired, j.applicants)}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {day(j.first_application)} → {day(j.last_application)}
                  </td>
                </tr>
              ))}
              {!filtered.length && (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                  {rows.length ? "No roles match." : "Loading…"}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
