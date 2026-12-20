"use client";
/**
 * Workable — talent pool.
 *
 * Turns dead history into live pipeline. Three views over the same 1.58M rows:
 * people who nearly got hired, people who keep coming back, and a search that
 * finds past applicants for a new requisition.
 */
import * as React from "react";
import Link from "next/link";
import { Gem, Repeat, Search, ArrowRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { workableApi } from "@/lib/api";
import { cn } from "@/lib/utils";

const fmt = (n: any) => (n == null ? "—" : Number(n).toLocaleString());
const day = (d: any) => (d ? String(d).slice(0, 10) : "—");

type Tab = "silver" | "repeat" | "search";

export default function TalentPoolPage() {
  const [tab, setTab] = React.useState<Tab>("silver");
  const [silver, setSilver] = React.useState<any[]>([]);
  const [repeat, setRepeat] = React.useState<any[]>([]);
  const [results, setResults] = React.useState<any[]>([]);
  const [q, setQ] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    workableApi.silverMedallists().then((r: any) => setSilver(r || [])).catch(() => {});
    workableApi.repeatApplicants().then((r: any) => setRepeat(r || [])).catch(() => {});
  }, []);

  async function runSearch() {
    if (!q.trim()) return;
    setBusy(true);
    try {
      setResults((await workableApi.talentSearch(q.trim())) as any[]);
    } finally {
      setBusy(false);
    }
  }

  const tabs: { k: Tab; label: string; icon: any; n?: number }[] = [
    { k: "silver", label: "Silver medallists", icon: Gem, n: silver.length },
    { k: "repeat", label: "Repeat applicants", icon: Repeat, n: repeat.length },
    { k: "search", label: "Source from history", icon: Search },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Talent pool</h1>
        <p className="mt-1 text-muted-foreground">
          People already in the history who are worth another look
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button key={t.k} onClick={() => setTab(t.k)}
            className={cn("flex items-center gap-2 rounded-xl border px-4 py-2 text-sm transition-colors",
              tab === t.k ? "border-primary bg-primary/10 text-foreground"
                          : "border-border text-muted-foreground hover:border-primary/40")}>
            <t.icon className="h-4 w-4" /> {t.label}
            {t.n != null && <Badge variant="secondary">{fmt(t.n)}</Badge>}
          </button>
        ))}
      </div>

      {tab === "silver" && (
        <Card className="p-5">
          <p className="mb-4 text-sm text-muted-foreground">
            Reached interview, assessment or offer since 2022 and were not hired. These
            people already cleared a screen once — re-approaching them is cheaper than
            sourcing cold.
          </p>
          <PeopleTable rows={silver} showStage />
        </Card>
      )}

      {tab === "repeat" && (
        <Card className="p-5">
          <p className="mb-4 text-sm text-muted-foreground">
            Applied more than once. Worth checking before re-screening someone the
            company has already assessed — sometimes several times.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>{["Name", "Email", "Applications", "Distinct roles", "First", "Last", "Hired"]
                  .map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody>
                {repeat.map((r: any, i: number) => (
                  <tr key={i} className="border-b last:border-0 hover:bg-muted/30">
                    <td className="px-4 py-3 font-medium">{r.name || "—"}</td>
                    <td className="px-4 py-3 text-muted-foreground">{r.email}</td>
                    <td className="px-4 py-3 tabular-nums">{fmt(r.applications)}</td>
                    <td className="px-4 py-3 tabular-nums text-muted-foreground">{fmt(r.distinct_jobs)}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{day(r.first_applied)}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{day(r.last_applied)}</td>
                    <td className="px-4 py-3">
                      {r.times_hired > 0
                        ? <Badge className="bg-emerald-500/15 text-emerald-600">Yes</Badge>
                        : <span className="text-muted-foreground">—</span>}
                    </td>
                  </tr>
                ))}
                {!repeat.length && (
                  <tr><td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">Loading…</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "search" && (
        <Card className="p-5">
          <p className="mb-4 text-sm text-muted-foreground">
            Opening a new role? Find people who applied for something similar and were
            not hired — the shortlist for a re-approach, or for the Screening Agent to
            invite to an AI interview.
          </p>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input value={q} onChange={(e) => setQ(e.target.value)}
                     onKeyDown={(e) => e.key === "Enter" && runSearch()}
                     placeholder="e.g. data engineer, finance manager, sales…"
                     className="w-full rounded-xl border border-border bg-background py-2.5 pl-10 pr-4 text-sm outline-none focus:border-primary" />
            </div>
            <Button onClick={runSearch} disabled={busy || !q.trim()}>
              {busy ? "Searching…" : "Search"} <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
          <div className="mt-5">
            {results.length > 0 && (
              <p className="mb-3 text-sm text-muted-foreground">{fmt(results.length)} found</p>
            )}
            <PeopleTable rows={results} showStage />
          </div>
        </Card>
      )}
    </div>
  );
}

function PeopleTable({ rows, showStage }: { rows: any[]; showStage?: boolean }) {
  if (!rows.length) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Nothing to show yet.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            {["Name", "Contact", "Applied for", showStage ? "Reached" : "", "When", ""]
              .filter(Boolean).map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r: any) => (
            <tr key={r.id} className="border-b last:border-0 hover:bg-muted/30">
              <td className="px-4 py-3 font-medium">{r.name || "—"}</td>
              <td className="px-4 py-3 text-muted-foreground">
                <p className="truncate">{r.email || "—"}</p>
                <p className="text-xs">{r.phone || ""}</p>
              </td>
              <td className="max-w-[240px] px-4 py-3"><p className="truncate">{r.job_title || "—"}</p></td>
              {showStage && <td className="px-4 py-3"><Badge variant="outline">{r.stage || "—"}</Badge></td>}
              <td className="px-4 py-3 text-xs tabular-nums text-muted-foreground">{day(r.created_at)}</td>
              <td className="px-4 py-3">
                <Link href={`/workable/candidates/${r.id}`} className="text-primary hover:underline">View</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
