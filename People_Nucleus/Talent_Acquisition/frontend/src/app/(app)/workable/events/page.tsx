"use client";
/** Workable — interviews and meetings recorded against candidates. */
import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { workableApi } from "@/lib/api";

const fmt = (n: any) => (n == null ? "—" : Number(n).toLocaleString());
const when = (d: any) => (d ? String(d).replace("T", " ").slice(0, 16) : "—");

export default function WorkableEventsPage() {
  const [rows, setRows] = React.useState<any[]>([]);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const size = 50;

  React.useEffect(() => {
    workableApi.events(page, size)
      .then((r: any) => { setRows(r.rows || []); setTotal(r.total || 0); })
      .catch(() => {});
  }, [page]);

  const pages = Math.max(1, Math.ceil(total / size));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Events</h1>
        <p className="mt-1 text-muted-foreground">{fmt(total)} interviews and meetings</p>
      </div>
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>{["Title", "Type", "Candidate", "Role", "Starts", ""].map((h) => (
                <th key={h} className="px-4 py-3 font-medium">{h}</th>))}</tr>
            </thead>
            <tbody>
              {rows.map((e: any, i: number) => (
                <tr key={i} className="border-b last:border-0 hover:bg-muted/30">
                  <td className="max-w-[260px] px-4 py-3"><p className="truncate font-medium">{e.title || "—"}</p></td>
                  <td className="px-4 py-3"><Badge variant="outline">{e.type || "—"}</Badge></td>
                  <td className="px-4 py-3 text-muted-foreground">{e.candidate_name || "—"}</td>
                  <td className="max-w-[200px] px-4 py-3"><p className="truncate text-muted-foreground">{e.job_title || "—"}</p></td>
                  <td className="px-4 py-3 text-xs tabular-nums text-muted-foreground">{when(e.starts_at)}</td>
                  <td className="px-4 py-3">
                    {e.cancelled === "true" && <Badge className="bg-rose-500/15 text-rose-600">Cancelled</Badge>}
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">Loading…</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">Page {fmt(page)} of {fmt(pages)}</p>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            <ChevronLeft className="h-4 w-4" /> Previous
          </Button>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            Next <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
