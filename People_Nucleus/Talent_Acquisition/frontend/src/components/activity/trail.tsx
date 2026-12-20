"use client";

/**
 * Everything that happened in Nucleus, newest first: every change made by
 * admins, HR / HRBPs, line managers, HODs, employees and approvers on any page,
 * every assistant's work, and sign-ins. Admin only (GET /admin/activity).
 *
 * Used by the admin view of the Logs page, and (filtered to one room) by the
 * Nucleus House.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { adminConsoleApi } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { SelectFilter } from "@/components/shared/table-pager";
import { cn } from "@/lib/utils";
import { ActivityRow, ProblemCallout } from "./parts";
import type { ActivityData, AgentHealth, AttentionItem } from "./types";

/** Who did it. `source` covers everyone of a kind; `role` one group. */
export const WHO_FILTERS: { key: string; label: string; source?: string; role?: string }[] = [
  { key: "", label: "Everyone" },
  { key: "people", label: "All people", source: "person" },
  { key: "admin", label: "Admins", role: "admin" },
  { key: "hr", label: "HR / HRBP", role: "hr" },
  { key: "line_manager", label: "Line managers", role: "line_manager" },
  { key: "hod", label: "HODs", role: "hod" },
  { key: "employee", label: "Employees", role: "employee" },
  { key: "approver", label: "Approvers", role: "approver" },
  { key: "assistant", label: "Assistants", role: "assistant" },
];

export interface TrailFilters { who?: string; area?: string; outcome?: string; agent?: string; days?: string; q?: string; kind?: string }

/** What kind of line: a change someone made, a page or record they opened, a sign-in, or an assistant. */
export const KIND_FILTERS = [
  { value: "change", label: "Changes made" },
  { value: "view", label: "Pages & records opened" },
  { value: "sign_in", label: "Sign-ins" },
  { value: "assistant", label: "Assistants" },
];

export function Trail({
  areas, agents, room, compact, initial, title,
}: {
  areas: Record<string, string>;
  agents: AgentHealth[];
  room?: string;
  compact?: boolean;
  initial?: TrailFilters;
  title?: string;
}) {
  const [who, setWho] = React.useState(initial?.who || "");
  const [area, setArea] = React.useState(initial?.area || "");
  const [outcome, setOutcome] = React.useState(initial?.outcome || "");
  const [agent, setAgent] = React.useState(initial?.agent || "");
  const [job, setJob] = React.useState("");
  const [kind, setKind] = React.useState(initial?.kind || "");
  const [days, setDays] = React.useState(initial?.days || "7");
  const [q, setQ] = React.useState(initial?.q || "");
  const [query, setQuery] = React.useState(initial?.q || "");
  const [shown, setShown] = React.useState(40);
  React.useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  React.useEffect(() => { setShown(40); }, [who, area, outcome, agent, job, days, query, room, kind]);
  // A link from the house (?room= / ?agent=) can change the filters after mount.
  React.useEffect(() => {
    if (!initial) return;
    if (initial.area !== undefined) setArea(initial.area);
    if (initial.agent !== undefined) setAgent(initial.agent);
    if (initial.outcome !== undefined) setOutcome(initial.outcome);
    if (initial.who !== undefined) setWho(initial.who);
  }, [initial?.area, initial?.agent, initial?.outcome, initial?.who]); // eslint-disable-line react-hooks/exhaustive-deps

  const w = WHO_FILTERS.find((f) => f.key === who) || WHO_FILTERS[0];
  const params = {
    source: w.source || "", role: w.role || "", area, outcome, agent, job, days, q: query, room: room || "", kind,
    // Every line in the range (the list itself still shows 40 at a time).
    limit: 20000,
  };
  const actQ = useQuery({
    queryKey: ["admin-activity", params],
    queryFn: () => adminConsoleApi.activity(params) as Promise<ActivityData>,
    refetchInterval: 30_000,
  });
  const d = actQ.data;
  const events = d?.events || [];
  const groups = React.useMemo(() => {
    const out: { day: string; items: typeof events }[] = [];
    for (const e of events.slice(0, shown)) {
      const day = dayLabel(e.at);
      if (out[out.length - 1]?.day !== day) out.push({ day, items: [] });
      out[out.length - 1].items.push(e);
    }
    return out;
  }, [events, shown]);
  const active = [who, area, outcome, agent, job, query, kind].some(Boolean) || days !== "7";
  const clear = () => { setWho(""); setArea(""); setOutcome(""); setAgent(""); setJob(""); setDays("7"); setQ(""); setKind(""); };
  const id = room ? `trail-${room}` : "trail-all";

  function exportCsv() {
    const rows = [["When", "Who", "Role", "Area", "What happened", "Outcome", "Times", "Job", "What to do", "Reference"]];
    for (const e of events) rows.push([e.at, e.actor.name, e.actor.role_label || "", areas[e.area] || e.area, e.message,
      e.outcome, String(e.repeats || 1), e.job_title || "", e.problem?.what_to_do || "", e.technical?.reference || ""]);
    const csv = rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = `nucleus-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); URL.revokeObjectURL(url);
  }

  return (
    <section aria-labelledby={id} className={cn(!compact && "rounded-2xl border border-border bg-card p-4 sm:p-5")}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={id} className="font-heading text-base font-bold">
          {title || (room ? "What happened in this room" : "Everything that happened")}
        </h2>
        {d && (
          <p className="text-sm text-muted-foreground">
            {d.counts.total} event{d.counts.total === 1 ? "" : "s"}
            {d.counts.failed > 0 && <>, <button className="font-semibold text-danger hover:underline" onClick={() => setOutcome("failed")}>{d.counts.failed} failed</button></>}
            {d.counts.needs_review > 0 && <>, <button className="font-semibold text-[hsl(var(--warning))] hover:underline" onClick={() => setOutcome("needs_review")}>{d.counts.needs_review} to review</button></>}
          </p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Who did it">
        {WHO_FILTERS.map((f) => (
          <button key={f.key} type="button" onClick={() => setWho(f.key)} aria-pressed={who === f.key}
            className={cn(
              "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              who === f.key ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:text-foreground",
            )}>
            {f.label}
          </button>
        ))}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <SelectFilter label="What" value={kind} onChange={setKind} allLabel="Everything" options={KIND_FILTERS} />
        {!room && <SelectFilter label="Area" value={area} onChange={setArea} options={Object.entries(areas).map(([value, label]) => ({ value, label }))} />}
        <SelectFilter label="Outcome" value={outcome} onChange={setOutcome}
          options={[{ value: "failed", label: "Failed" }, { value: "needs_review", label: "To review" }, { value: "done", label: "Done" }, { value: "info", label: "Notes" }]} />
        {!compact && <SelectFilter label="Assistant" value={agent} onChange={setAgent} options={agents.map((a) => ({ value: a.id, label: a.plain_name }))} />}
        {!compact && (d?.jobs?.length || 0) > 0 && <SelectFilter label="Job" value={job} onChange={setJob} options={d!.jobs} />}
        <SelectFilter label="When" value={days === "7" ? "" : days} onChange={(v) => setDays(v || "7")} allLabel="Last 7 days"
          options={[{ value: "1", label: "Last 24 hours" }, { value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" }, { value: "365", label: "Last 12 months" }, { value: "3650", label: "All time" }]} />
        <div className="relative min-w-[12rem] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search names, jobs, what happened" className="pl-8" aria-label="Search the logs" />
        </div>
        {active && <Button size="sm" variant="ghost" onClick={clear}>Clear filters</Button>}
        {!compact && <Button size="sm" variant="outline" onClick={exportCsv} disabled={!events.length}>Export CSV</Button>}
      </div>

      <div className="mt-4">
        {actQ.isLoading ? (
          <div className="space-y-2">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-16 w-full rounded-lg" />)}</div>
        ) : actQ.isError && !d ? (
          <p className="text-sm text-muted-foreground">The logs couldn&apos;t be loaded. <button className="font-medium text-primary hover:underline" onClick={() => actQ.refetch()}>Try again</button></p>
        ) : !events.length ? (
          <div className="rounded-xl bg-muted/50 p-6 text-center text-sm text-muted-foreground">
            {active ? <>Nothing matches these filters. <button className="font-medium text-primary hover:underline" onClick={clear}>Clear filters</button></>
              : "Nothing has happened here in this period."}
          </div>
        ) : (
          <div className="space-y-5">
            {groups.map((g) => (
              <div key={g.day}>
                <h3 className="sticky top-0 z-[1] bg-card/95 py-1 text-sm font-semibold text-muted-foreground backdrop-blur">{g.day}</h3>
                <ul className="mt-1 space-y-1">{g.items.map((e) => <ActivityRow key={e.id} e={e} areaLabel={room ? undefined : areas[e.area]} />)}</ul>
              </div>
            ))}
            {events.length > shown && (
              <Button variant="outline" className="w-full" onClick={() => setShown((n) => n + 40)}>
                Show more ({events.length - shown} left)
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** Every current problem, most urgent first, each with what to do and who. */
export function AttentionList({ items, roomName, onOpen, max = 6 }: {
  items: AttentionItem[];
  roomName: (key: string) => string;
  onOpen?: (item: AttentionItem) => void;
  max?: number;
}) {
  const [all, setAll] = React.useState(false);
  if (!items.length) {
    return (
      <section aria-labelledby="attention" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <h2 id="attention" className="font-heading text-base font-bold">Needs your attention</h2>
        <p className="mt-1 text-sm text-muted-foreground">Nothing right now. Every assistant&apos;s last tasks worked.</p>
      </section>
    );
  }
  const list = all ? items : items.slice(0, max);
  return (
    <section aria-labelledby="attention" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="attention" className="font-heading text-base font-bold">Needs your attention</h2>
        <p className="text-sm text-muted-foreground">{items.length} open, most urgent first</p>
      </div>
      <p className="mt-0.5 text-sm text-muted-foreground">Each one says what happened, what to do and who does it.</p>
      <ul className="mt-4 grid gap-3 lg:grid-cols-2">
        {list.map((p) => (
          <li key={p.id + p.agent_id}>
            <ProblemCallout p={p} agent={`${p.agent} · ${roomName(p.room)}`} compact />
            {onOpen && (
              <button className="mt-1.5 text-xs font-medium text-primary underline-offset-2 hover:underline" onClick={() => onOpen(p)}>
                Show this assistant&apos;s log
              </button>
            )}
          </li>
        ))}
      </ul>
      {items.length > max && (
        <Button variant="ghost" size="sm" className="mt-3" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${items.length}`}
        </Button>
      )}
    </section>
  );
}

export function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}
