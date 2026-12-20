"use client";
/**
 * Workable — sync health.
 *
 * Makes the extraction state visible to the people who can act on it. The
 * blocked modules in particular: they are 403s caused by the API token's
 * scopes, and that is fixable by a person with Workable admin access, not by
 * anything in this codebase.
 */
import * as React from "react";
import { RefreshCw, CheckCircle2, XCircle, Clock, AlertTriangle } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { workableApi } from "@/lib/api";
import { toast } from "sonner";

const fmt = (n: any) => (n == null ? "—" : Number(n).toLocaleString());
const when = (d: any) => (d ? String(d).replace("T", " ").slice(0, 16) : "—");

const TONE: Record<string, string> = {
  done: "bg-emerald-500/15 text-emerald-600",
  OK: "bg-emerald-500/15 text-emerald-600",
  running: "bg-jazz-500/15 text-jazz-600",
  blocked: "bg-amber-500/15 text-amber-600",
  failed: "bg-rose-500/15 text-rose-600",
  FAILED: "bg-rose-500/15 text-rose-600",
  pending: "bg-muted text-muted-foreground",
};

export default function SyncHealthPage() {
  const [d, setD] = React.useState<any>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(() => {
    workableApi.syncHealth().then(setD).catch(() => {});
  }, []);
  React.useEffect(() => { load(); }, [load]);

  async function rebuild() {
    setBusy(true);
    try {
      const r: any = await workableApi.rebuildFlat();
      toast.success(`Rebuilt ${fmt(r.rows)} candidate rows`);
      load();
    } catch (e: any) {
      toast.error(String(e.message || e).slice(0, 140));
    } finally {
      setBusy(false);
    }
  }

  if (!d) return <Card className="p-6 text-sm text-muted-foreground">Loading…</Card>;

  const mods = d.modules || [];
  const blocked = mods.filter((m: any) => m.status === "blocked");
  const scope403 = blocked.filter((m: any) => m.http_status === 403);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Sync health</h1>
          <p className="mt-1 text-muted-foreground">
            Extraction state, daily watermarks, and what is blocked
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={load}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
          <Button size="sm" onClick={rebuild} disabled={busy}>
            {busy ? "Rebuilding…" : "Rebuild search index"}
          </Button>
        </div>
      </div>

      {scope403.length > 0 && (
        <Card className="flex items-start gap-3 border-amber-500/30 bg-amber-500/5 p-4">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <div className="text-sm">
            <p className="font-medium">
              {scope403.length} endpoints blocked by the API token&apos;s scopes
            </p>
            <p className="mt-1 text-muted-foreground">
              Jobs, requisitions and departments return 403. Regenerating the Workable
              token with <code>r_jobs</code> and <code>r_requisitions</code> and re-running
              the backfill would fill these in — no code change needed.
            </p>
          </div>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="font-medium">Search index</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {d.flat?.ready
              ? `${fmt(d.flat.rows)} candidates flattened and indexed.`
              : "Not built yet — the candidate screens will be slow until it is."}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Rebuild after a large backfill so new records become searchable.
          </p>
        </Card>

        <Card className="p-5">
          <h2 className="flex items-center gap-2 font-medium">
            <Clock className="h-4 w-4 text-primary" /> Daily sync
          </h2>
          <div className="mt-3 space-y-2">
            {(d.watermarks || []).map((w: any) => (
              <div key={w.entity} className="flex items-center justify-between gap-3 text-sm">
                <span>{w.entity}</span>
                <div className="flex items-center gap-3 text-muted-foreground">
                  <span className="tabular-nums">{fmt(w.rows_last_run)} rows</span>
                  <span className="text-xs">{when(w.last_run_utc)}</span>
                  <Badge className={TONE[w.status] || ""}>{w.status}</Badge>
                </div>
              </div>
            ))}
            {!(d.watermarks || []).length && (
              <p className="text-sm text-muted-foreground">No daily run recorded yet.</p>
            )}
          </div>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="border-b px-5 py-4">
          <h2 className="font-medium">Extraction modules</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>{["Module", "Status", "HTTP", "Rows", "Progress", "Finished"]
                .map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>
              {mods.map((m: any) => (
                <tr key={m.module} className="border-b last:border-0">
                  <td className="px-4 py-2.5 font-medium">{m.module}</td>
                  <td className="px-4 py-2.5">
                    <Badge className={TONE[m.status] || ""}>
                      {m.status === "done" && <CheckCircle2 className="mr-1 h-3 w-3" />}
                      {m.status === "blocked" && <XCircle className="mr-1 h-3 w-3" />}
                      {m.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-2.5 tabular-nums text-muted-foreground">
                    {m.http_status || "—"}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums">{fmt(m.rows_loaded)}</td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground">
                    {m.items_total
                      ? `${fmt(m.items_done)} / ${fmt(m.items_total)}`
                      : "—"}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground">
                    {when(m.finished_utc)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
