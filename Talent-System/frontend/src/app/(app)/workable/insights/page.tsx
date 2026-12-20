"use client";
/**
 * Does the AI score predict the real hiring decision?
 *
 * The validation loop for the whole product: Moxiv's evaluation on one side,
 * Workable's actual outcome on the other, joined by candidate. If the scores
 * do not separate hires from rejections, that is worth knowing early and
 * showing plainly rather than burying.
 */
import * as React from "react";
import { Sparkles, Info } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { workableApi } from "@/lib/api";

const fmt = (n: any) => (n == null ? "—" : Number(n).toLocaleString());

export default function InsightsPage() {
  const [d, setD] = React.useState<any>(null);
  const [err, setErr] = React.useState("");

  React.useEffect(() => {
    workableApi.aiVsOutcome().then(setD).catch((e) => setErr(String(e.message || e)));
  }, []);

  if (err) return <Card className="p-6 text-sm">{err}</Card>;
  if (!d) return <Card className="p-6 text-sm text-muted-foreground">Loading…</Card>;

  const gap =
    d.avg_score_hired != null && d.avg_score_rejected != null
      ? (d.avg_score_hired - d.avg_score_rejected).toFixed(1)
      : null;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">AI score vs real outcome</h1>
        <p className="mt-1 text-muted-foreground">
          Moxiv&apos;s evaluation against what actually happened in Workable
        </p>
      </div>

      {d.matched === 0 ? (
        <Card className="flex items-start gap-3 p-6">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="text-sm text-muted-foreground">
            <p className="font-medium text-foreground">No overlap yet</p>
            <p className="mt-1">
              Nobody in the Workable history has also completed a Moxiv AI interview
              under the same email address. This becomes meaningful once AI interviews
              have run for candidates who then went through the normal hiring process —
              it is the measurement that shows whether the scores are worth trusting.
            </p>
          </div>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card className="p-5">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Matched people</p>
              <p className="mt-1 text-3xl font-semibold tabular-nums">{fmt(d.matched)}</p>
            </Card>
            <Card className="p-5">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">
                Avg score — hired
              </p>
              <p className="mt-1 text-3xl font-semibold tabular-nums text-emerald-600">
                {d.avg_score_hired ?? "—"}
              </p>
              <p className="text-xs text-muted-foreground">{fmt(d.hired_n)} people</p>
            </Card>
            <Card className="p-5">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">
                Avg score — rejected
              </p>
              <p className="mt-1 text-3xl font-semibold tabular-nums text-rose-500">
                {d.avg_score_rejected ?? "—"}
              </p>
              <p className="text-xs text-muted-foreground">{fmt(d.rejected_n)} people</p>
            </Card>
          </div>

          {gap && (
            <Card className="p-5">
              <h2 className="flex items-center gap-2 font-medium">
                <Sparkles className="h-4 w-4 text-primary" /> Separation
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Hired candidates score <strong className="text-foreground">{gap} points</strong>{" "}
                {Number(gap) >= 0 ? "higher" : "lower"} on average than rejected ones.
                {Number(gap) > 8
                  ? " The score is tracking the hiring decision."
                  : " That gap is small — treat the score as one input, not a filter, until more interviews accumulate."}
              </p>
            </Card>
          )}

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>{["Candidate", "Role", "AI score", "AI recommendation", "Real outcome"]
                    .map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {(d.rows || []).map((r: any, i: number) => (
                    <tr key={i} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-3 font-medium">{r.name || "—"}</td>
                      <td className="max-w-[220px] px-4 py-3"><p className="truncate">{r.job_title || "—"}</p></td>
                      <td className="px-4 py-3 tabular-nums">
                        {r.overall_score != null ? Math.round(r.overall_score) : "—"}
                      </td>
                      <td className="px-4 py-3"><Badge variant="outline">{r.recommendation || "—"}</Badge></td>
                      <td className="px-4 py-3">
                        {r.was_hired
                          ? <Badge className="bg-emerald-500/15 text-emerald-600">Hired</Badge>
                          : r.was_rejected
                            ? <Badge className="bg-rose-500/15 text-rose-600">Rejected</Badge>
                            : <span className="text-muted-foreground">In progress</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      <Card className="flex items-start gap-2 p-4">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <p className="text-xs text-muted-foreground">
          Matching is by email address. Someone who applied with a personal address and
          interviewed with a work one will not be matched, so this under-counts rather
          than over-counts.
        </p>
      </Card>
    </div>
  );
}
