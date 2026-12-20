"use client";

/**
 * Admin Console → Hub visits: who opened which area from the Nucleus home page
 * (Talent Acquisition, Employee Lifecycle, Performance Management, Offboarding
 * Journey), and when. Clicks on areas that aren't open yet are kept, marked
 * "Not open yet": they show demand. Data: GET /admin/hub-visits (admin only).
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Briefcase, DoorOpen, HeartHandshake, RefreshCw, Search, TrendingUp } from "lucide-react";
import { hubApi } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { SelectFilter, TablePager, usePagination } from "@/components/shared/table-pager";
import { cn } from "@/lib/utils";

type Visit = { at: string; name: string; email: string; role: string; role_label: string; area: string; area_label: string; soon: boolean };
type Data = {
  days: number; total: number; visits: Visit[];
  by_area: { area: string; label: string; opens: number; people: number; last: string | null }[];
  people: { name: string; email: string; role_label: string; opens: number; areas: Record<string, number>; last: string }[];
};

const ICON: Record<string, any> = { ta: Briefcase, el: HeartHandshake, pm: TrendingUp, off: DoorOpen };

const when = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

export function HubVisitsTab() {
  const [days, setDays] = React.useState(7);
  const [area, setArea] = React.useState("");
  const [role, setRole] = React.useState("");
  const [q, setQ] = React.useState("");
  const query = useQuery({
    queryKey: ["hub-visits", days],
    queryFn: () => hubApi.visits(days) as Promise<Data>,
    refetchInterval: 30_000,
  });
  const d = query.data;
  const rows = (d?.visits || []).filter((v) =>
    (!area || v.area === area) && (!role || v.role_label === role) &&
    (!q.trim() || `${v.name} ${v.email}`.toLowerCase().includes(q.trim().toLowerCase())));
  const pg = usePagination(rows, 25);
  const roles = Array.from(new Set((d?.visits || []).map((v) => v.role_label).filter(Boolean))).sort();

  function exportCsv() {
    const lines = [["When", "Name", "Email", "Role", "Opened", "Open yet"]];
    for (const v of rows) lines.push([v.at, v.name, v.email, v.role_label, v.area_label, v.soon ? "No" : "Yes"]);
    const csv = lines.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = `nucleus-hub-visits-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="font-heading text-lg font-bold">Hub visits</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Who opened which area from the Nucleus home page, and when. Clicks on areas that aren&apos;t open yet are counted too, so you can see demand.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-background p-0.5" role="group" aria-label="Period">
            {([[1, "Today"], [7, "7 days"], [30, "30 days"], [90, "90 days"]] as const).map(([v, l]) => (
              <button key={v} onClick={() => setDays(v)} aria-pressed={days === v}
                className={cn("rounded-md px-3 py-1.5 text-sm", days === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
                {l}
              </button>
            ))}
          </div>
          <Button size="icon-sm" variant="outline" aria-label="Refresh" onClick={() => query.refetch()} disabled={query.isFetching}>
            <RefreshCw className={cn("h-4 w-4", query.isFetching && "motion-safe:animate-spin")} />
          </Button>
        </div>
      </div>

      {query.isLoading ? (
        <div className="space-y-3"><Skeleton className="h-24 w-full" /><Skeleton className="h-72 w-full" /></div>
      ) : !d ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          The visits couldn&apos;t be loaded. <button className="font-medium text-primary hover:underline" onClick={() => query.refetch()}>Try again</button>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {d.by_area.map((a) => {
              const Icon = ICON[a.area] || Briefcase;
              return (
                <button key={a.area} type="button" onClick={() => setArea(area === a.area ? "" : a.area)} aria-pressed={area === a.area}
                  className={cn("rounded-xl border bg-card p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    area === a.area ? "border-primary ring-1 ring-primary/30" : "border-border hover:border-primary/40")}>
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon className="h-3.5 w-3.5" aria-hidden /> {a.label}</p>
                  <p className="mt-1 font-heading text-2xl font-bold tabular-nums">{a.opens}</p>
                  <p className="text-xs text-muted-foreground">{a.people} {a.people === 1 ? "person" : "people"}{a.last ? ` · last ${when(a.last)}` : ""}</p>
                </button>
              );
            })}
          </div>

          <Card className="p-4 sm:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-heading text-base font-bold">Every visit</h3>
              <p className="text-sm text-muted-foreground">{rows.length} of {d.total}</p>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div className="relative min-w-[14rem] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email" className="pl-8" aria-label="Search visits" />
              </div>
              <SelectFilter label="Area" value={area} onChange={setArea} options={d.by_area.map((a) => ({ value: a.area, label: a.label }))} />
              {roles.length > 0 && <SelectFilter label="Role" value={role} onChange={setRole} options={roles} />}
              <Button size="sm" variant="outline" onClick={exportCsv} disabled={!rows.length}>Export CSV</Button>
            </div>

            {rows.length === 0 ? (
              <p className="mt-6 rounded-xl bg-muted/50 p-6 text-center text-sm text-muted-foreground">
                {d.total ? "No visits match these filters." : "Nobody has opened an area from the home page in this period yet."}
              </p>
            ) : (
              <>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs text-muted-foreground">
                        <th className="pb-2 pr-3 font-medium">When</th>
                        <th className="pb-2 pr-3 font-medium">Person</th>
                        <th className="pb-2 pr-3 font-medium">Role</th>
                        <th className="pb-2 font-medium">Opened</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pg.pageItems.map((v, i) => (
                        <tr key={`${v.at}-${i}`} className="border-b border-border/60 last:border-0">
                          <td className="py-2.5 pr-3 tabular-nums text-muted-foreground">{when(v.at)}</td>
                          <td className="py-2.5 pr-3">
                            <p className="font-medium">{v.name || v.email.split("@")[0] || "Someone"}</p>
                            {v.email && <p className="text-xs text-muted-foreground">{v.email}</p>}
                          </td>
                          <td className="py-2.5 pr-3 text-muted-foreground">{v.role_label}</td>
                          <td className="py-2.5">
                            <span className="font-medium">{v.area_label}</span>
                            {v.soon && <Badge variant="muted" className="ml-2">Not open yet</Badge>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <TablePager page={pg.page} totalPages={pg.totalPages} total={pg.total} from={pg.from} to={pg.to} onPage={pg.setPage} unit="visits" className="mt-3" />
              </>
            )}
          </Card>

          {d.people.length > 0 && (
            <Card className="p-4 sm:p-5">
              <h3 className="font-heading text-base font-bold">By person</h3>
              <ul className="mt-3 divide-y divide-border">
                {d.people.slice(0, 50).map((p) => (
                  <li key={p.email || p.name} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <span className="min-w-0">
                      <span className="font-medium">{p.name || p.email}</span>
                      <span className="text-muted-foreground"> · {p.role_label}</span>
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5">
                      {Object.entries(p.areas).map(([label, n]) => (
                        <Badge key={label} variant="outline">{label}: {n}</Badge>
                      ))}
                      <span className="text-xs text-muted-foreground">last {when(p.last)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
