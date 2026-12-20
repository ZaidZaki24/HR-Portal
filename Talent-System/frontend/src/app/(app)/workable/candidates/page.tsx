"use client";
/**
 * Candidate workspace.
 *
 * Split view rather than list-then-navigate: a recruiter working a shortlist
 * clicks through twenty people and never loses their place in the list, which
 * is the single biggest daily-speed difference at this scale.
 *
 * Everything — search, filters, count, sort, paging — happens in SQL. Of
 * 1.58M rows only the visible page crosses the wire.
 */
import * as React from "react";
import Link from "next/link";
import {
  ChevronLeft, ChevronRight, ArrowUpDown, Download,
  Users, UserCheck, XCircle, Briefcase, PanelRightClose, Send,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { workableApi } from "@/lib/api";
import { FilterBar, type Filters, type Facets } from "@/components/workable/filter-bar";
import { cn } from "@/lib/utils";

const fmt = (n: any) => (n == null ? "—" : Number(n).toLocaleString());
const day = (d: any) => (d ? String(d).slice(0, 10) : "—");

const COLUMNS = [
  { key: "name", label: "Candidate", sortable: true },
  { key: "job_title", label: "Role", sortable: true },
  { key: "stage", label: "Stage", sortable: true },
  { key: "outcome", label: "Outcome", sortable: false },
  { key: "source", label: "Source", sortable: false },
  { key: "created_at", label: "Applied", sortable: true },
];

export default function CandidateWorkspace() {
  const [filters, setFilters] = React.useState<Filters>({});
  const [facets, setFacets] = React.useState<Facets>({});
  const [rows, setRows] = React.useState<any[]>([]);
  const [summary, setSummary] = React.useState<any>(null);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [sort, setSort] = React.useState("created_at");
  const [dir, setDir] = React.useState<"asc" | "desc">("desc");
  const [selected, setSelected] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(true);
  const [err, setErr] = React.useState("");
  const size = 50;

  React.useEffect(() => {
    workableApi.candidateFacets().then(setFacets).catch(() => {});
  }, []);

  // Any filter change resets to page 1 — staying on page 40 of a new result
  // set is disorienting and usually empty.
  React.useEffect(() => { setPage(1); }, [filters, sort, dir]);

  React.useEffect(() => {
    setLoading(true);
    const q = { ...filters, page, size, sort, direction: dir };
    Promise.all([
      workableApi.candidates(q),
      workableApi.candidateSummary(filters),
    ])
      .then(([list, sum]: any[]) => {
        setRows(list.rows || []);
        setTotal(list.total || 0);
        setSummary(sum);
        setErr("");
      })
      .catch((e) => setErr(String(e.message || e)))
      .finally(() => setLoading(false));
  }, [filters, page, sort, dir]);

  const pages = Math.max(1, Math.ceil(total / size));
  const toggleSort = (key: string) => {
    if (sort === key) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSort(key); setDir("desc"); }
  };

  const stats = [
    { icon: Users, label: "Matching", value: summary?.matching },
    { icon: UserCheck, label: "Hired", value: summary?.hired, tone: "text-success" },
    { icon: Briefcase, label: "Offered", value: summary?.offered, tone: "text-info" },
    { icon: XCircle, label: "Rejected", value: summary?.rejected, tone: "text-danger" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1>Candidates</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {loading ? "Searching…" : `${fmt(total)} of ${fmt(summary?.matching ?? total)} records`}
          </p>
        </div>
        <Button variant="outline" size="sm" className="h-9">
          <Download className="h-3.5 w-3.5" /> Export
        </Button>
      </div>

      {/* Stats reflect the ACTIVE FILTER, not the whole table — otherwise they
          are decoration that never changes. */}
      <div className="grid gap-3 sm:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-lg border border-border bg-card p-3">
            <div className="flex items-center gap-2">
              <s.icon className={cn("h-3.5 w-3.5", s.tone ?? "text-muted-foreground")} />
              <span className="text-xs text-muted-foreground">{s.label}</span>
            </div>
            <p className="mt-1 text-xl font-semibold tabular-nums">{fmt(s.value)}</p>
          </div>
        ))}
      </div>

      <FilterBar filters={filters} onChange={setFilters} facets={facets} total={total} />

      {err && (
        <div className="rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm">{err}</div>
      )}

      <div className={cn("grid gap-4", selected ? "lg:grid-cols-[1fr_380px]" : "grid-cols-1")}>
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  {COLUMNS.map((c) => (
                    <th key={c.key} className="px-3 py-2 font-medium">
                      {c.sortable ? (
                        <button onClick={() => toggleSort(c.key)}
                          className={cn("inline-flex items-center gap-1 hover:text-foreground",
                            sort === c.key && "text-foreground")}>
                          {c.label}
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      ) : c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}
                      onClick={() => setSelected(c)}
                      className={cn("cursor-pointer border-b last:border-0 transition-colors",
                        selected?.id === c.id ? "bg-muted" : "hover:bg-muted/50")}>
                    <td className="px-3 py-2">
                      <p className="font-medium leading-tight">{c.name || "—"}</p>
                      <p className="truncate text-xs text-muted-foreground">{c.email || c.phone || ""}</p>
                    </td>
                    <td className="max-w-[200px] px-3 py-2">
                      <p className="truncate">{c.job_title || "—"}</p>
                    </td>
                    <td className="px-3 py-2">
                      <span className="pill pill-muted">{c.stage || "—"}</span>
                    </td>
                    <td className="px-3 py-2"><Outcome c={c} /></td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {c.common_source_category || c.common_source || "—"}
                    </td>
                    <td className="px-3 py-2 text-xs tabular-nums text-muted-foreground">
                      {day(c.created_at)}
                    </td>
                  </tr>
                ))}
                {!rows.length && !loading && (
                  <tr><td colSpan={6} className="px-3 py-12 text-center text-muted-foreground">
                    No candidates match these filters.
                  </td></tr>
                )}
                {loading && !rows.length && (
                  <tr><td colSpan={6} className="px-3 py-12 text-center text-muted-foreground">
                    Searching 1.58M records…
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t px-3 py-2">
            <p className="text-xs text-muted-foreground tabular-nums">
              Page {fmt(page)} of {fmt(pages)}
            </p>
            <div className="flex gap-1.5">
              <Button variant="outline" size="sm" className="h-7"
                      disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <Button variant="outline" size="sm" className="h-7"
                      disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>

        {selected && <DetailPane c={selected} onClose={() => setSelected(null)} />}
      </div>
    </div>
  );
}

function Outcome({ c }: { c: any }) {
  if (c.hired_at) return <span className="pill pill-success">Hired {day(c.hired_at)}</span>;
  if (c.moved_to_offer_at) return <span className="pill pill-info">Offered</span>;
  if (c.disqualified === 1)
    return (
      <span className="pill pill-danger" title={c.disqualification_reason || "Rejected"}>
        Rejected
      </span>
    );
  return <span className="pill pill-muted">In progress</span>;
}

function DetailPane({ c, onClose }: { c: any; onClose: () => void }) {
  return (
    <aside className="h-fit rounded-lg border border-border bg-card p-4 lg:sticky lg:top-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2>{c.name || "Unnamed"}</h2>
          <p className="text-xs text-muted-foreground">{c.job_title || "—"}</p>
        </div>
        <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
          <PanelRightClose className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3"><Outcome c={c} /></div>

      <dl className="mt-4 space-y-2 text-sm">
        {[
          ["Email", c.email], ["Phone", c.phone], ["Stage", c.stage],
          ["Source", c.common_source_category || c.common_source],
          ["Applied", day(c.created_at)], ["Last updated", day(c.updated_at)],
          ["Rejection reason", c.disqualification_reason],
        ].filter(([, v]) => v).map(([k, v]) => (
          <div key={k as string} className="flex gap-3">
            <dt className="w-28 shrink-0 text-xs text-muted-foreground">{k}</dt>
            <dd className="min-w-0 flex-1 break-words">{v as string}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-4 flex flex-col gap-2">
        <Link href={`/workable/candidates/${c.id}`}>
          <Button className="h-9 w-full">Open full profile</Button>
        </Link>
        <Link href={`/workable/sourcing?title=${encodeURIComponent(c.job_title || "")}`}>
          <Button variant="outline" className="h-9 w-full">
            <Send className="h-3.5 w-3.5" /> Invite to AI interview
          </Button>
        </Link>
      </div>
    </aside>
  );
}
