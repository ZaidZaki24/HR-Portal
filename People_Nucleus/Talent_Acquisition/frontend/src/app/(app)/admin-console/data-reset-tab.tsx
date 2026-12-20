"use client";

/**
 * Admin Console → Go-live reset: delete every hiring and people record so
 * Nucleus starts empty and fills with live data only.
 *
 * Shows exactly what would be deleted (counts, never names) and what is kept,
 * then deletes only after the admin types the confirmation phrase. The delete
 * runs on the server in the background; this page shows its progress.
 * Data: GET / POST /admin/data-reset (admin only; backend data_reset.py).
 */
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { dataResetApi } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";

type Preview = {
  phrase: string; total: number; kept: string[];
  groups: { label: string; count: number }[];
  status: { state?: "running" | "finished" | "failed"; started_at?: string; finished_at?: string; by?: string;
            done?: Record<string, number>; error?: string | null };
};

export function DataResetTab() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["data-reset"],
    queryFn: () => dataResetApi.preview() as Promise<Preview>,
    refetchInterval: (query) => ((query.state.data as Preview | undefined)?.status?.state === "running" ? 2000 : false),
  });
  const [phrase, setPhrase] = React.useState("");
  const start = useMutation({
    mutationFn: () => dataResetApi.start(phrase),
    onSuccess: () => { toast.success("Reset started"); setPhrase(""); qc.invalidateQueries({ queryKey: ["data-reset"] }); },
    onError: (e: any) => toast.error(String(e?.message || e).replace(/^\d+:\s*/, "").replace(/^\{"detail":"|"\}$/g, "")),
  });
  const d = q.data;
  const running = d?.status?.state === "running";
  const ok = !!d && phrase.trim() === d.phrase;

  return (
    <div className="space-y-6">
      <div className="max-w-3xl">
        <h2 className="font-heading text-lg font-bold">Go-live reset</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Deletes every hiring and people record (sample data and testing alike) so Nucleus starts empty and fills with live data only.
          This can&apos;t be undone.
        </p>
      </div>

      {q.isLoading ? <Skeleton className="h-64 w-full" /> : !d ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          The preview couldn&apos;t be loaded. <button className="font-medium text-primary hover:underline" onClick={() => q.refetch()}>Try again</button>
        </Card>
      ) : (
        <>
          {d.status?.state && (
            <Card className={d.status.state === "failed" ? "border-danger/40 p-4" : "p-4"} role="status" aria-live="polite">
              <p className="flex items-center gap-2 font-semibold">
                {running ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" /> : d.status.state === "finished"
                  ? <CheckCircle2 className="h-4 w-4 text-success" /> : <AlertTriangle className="h-4 w-4 text-danger" />}
                {running ? "Deleting… you can leave this page; it carries on." : d.status.state === "finished" ? "Last reset finished" : "Last reset stopped with an error"}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Started {d.status.started_at ? new Date(d.status.started_at).toLocaleString() : ""}{d.status.by ? ` by ${d.status.by}` : ""}
                {d.status.finished_at ? ` · finished ${new Date(d.status.finished_at).toLocaleString()}` : ""}
              </p>
              {d.status.error && <p className="mt-1 text-sm text-danger">{d.status.error}</p>}
              {d.status.done && Object.keys(d.status.done).length > 0 && (
                <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                  {Object.entries(d.status.done).map(([k, v]) => (
                    <li key={k} className="flex justify-between gap-2"><span className="text-muted-foreground">{k}</span><span className="tabular-nums">{v}</span></li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4 sm:p-5">
              <h3 className="flex items-center gap-2 font-heading text-base font-bold"><Trash2 className="h-4 w-4 text-danger" aria-hidden /> Will be deleted</h3>
              <p className="text-xs text-muted-foreground">{d.total} records right now</p>
              <ul className="mt-3 divide-y divide-border text-sm">
                {d.groups.map((g) => (
                  <li key={g.label} className="flex justify-between gap-2 py-1.5">
                    <span>{g.label}</span><span className="tabular-nums text-muted-foreground">{g.count}</span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card className="p-4 sm:p-5">
              <h3 className="flex items-center gap-2 font-heading text-base font-bold"><ShieldCheck className="h-4 w-4 text-success" aria-hidden /> Kept</h3>
              <ul className="mt-3 space-y-1.5 text-sm">
                {d.kept.map((k) => <li key={k} className="flex items-start gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />{k}</li>)}
              </ul>
              <p className="mt-4 text-xs text-muted-foreground">
                Sample data is no longer added on deploy, and the guided tour no longer creates or publishes anything, so the system stays real after this.
              </p>
            </Card>
          </div>

          <Card className="border-danger/40 p-4 sm:p-5">
            <h3 className="font-heading text-base font-bold text-danger">Delete everything listed</h3>
            <div className="mt-3 max-w-md space-y-1.5">
              <Label htmlFor="reset-phrase">Type <span className="font-mono font-semibold">{d.phrase}</span> to confirm</Label>
              <Input id="reset-phrase" value={phrase} onChange={(e) => setPhrase(e.target.value)} autoComplete="off" disabled={running} />
            </div>
            <Button variant="destructive" className="mt-3" disabled={!ok || running || d.total === 0} loading={start.isPending}
              onClick={() => start.mutate()}>
              <Trash2 className="h-4 w-4" /> Delete {d.total} records
            </Button>
            {d.total === 0 && <p className="mt-2 text-xs text-muted-foreground">There&apos;s nothing to delete: Nucleus is already empty.</p>}
          </Card>
        </>
      )}
    </div>
  );
}
