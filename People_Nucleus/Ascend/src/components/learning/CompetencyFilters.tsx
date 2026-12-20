"use client";

import { useMemo, useState } from "react";
import clsx from "clsx";
import { Search, X } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Search and filter over the competency matrix.
 *
 * Domain is a filter here, not a layout break. The audit found domain
 * grouping rendering six separate three-column grids for ten competencies,
 * costing 2447px of scroll and leaving two thirds of each grid empty.
 */

export interface MatrixRow {
  id: string;
  name: string;
  domain: string;
  summary: string;
  state: "unmeasured" | "gap" | "met";
  node: ReactNode;
}

const STATE_FILTERS = [
  { id: "all", label: "All" },
  { id: "gap", label: "Has a gap" },
  { id: "unmeasured", label: "Not measured" },
  { id: "met", label: "At level" },
] as const;

export function CompetencyFilters({
  rows,
  domains,
}: {
  rows: MatrixRow[];
  domains: string[];
}) {
  const [query, setQuery] = useState("");
  const [domain, setDomain] = useState<string>("all");
  const [state, setState] = useState<(typeof STATE_FILTERS)[number]["id"]>("all");

  const counts = useMemo(
    () => ({
      all: rows.length,
      gap: rows.filter((r) => r.state === "gap").length,
      unmeasured: rows.filter((r) => r.state === "unmeasured").length,
      met: rows.filter((r) => r.state === "met").length,
    }),
    [rows],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (domain !== "all" && r.domain !== domain) return false;
      if (state !== "all" && r.state !== state) return false;
      if (!needle) return true;
      return `${r.name} ${r.domain} ${r.summary}`.toLowerCase().includes(needle);
    });
  }, [rows, query, domain, state]);

  const active = domain !== "all" || state !== "all" || query.trim().length > 0;

  return (
    <div>
      {/* ── Controls ─────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
        <label className="relative min-w-0 flex-1 sm:max-w-xs">
          <span className="sr-only">Search competencies</span>
          <Search
            size={15}
            aria-hidden
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search competencies"
            className="h-10 w-full rounded-pill bg-sunken pl-9.5 pr-4 text-support text-fg outline-none transition-shadow placeholder:text-subtle focus:bg-surface focus:shadow-[inset_0_0_0_1.5px_var(--brand)]"
          />
        </label>

        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by state">
          {STATE_FILTERS.map((f) => {
            const on = state === f.id;
            const n = counts[f.id];
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setState(f.id)}
                aria-pressed={on}
                disabled={n === 0 && f.id !== "all"}
                className={clsx(
                  "inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-pill px-3.5 text-support font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                  on
                    ? "bg-brand font-semibold text-onbrand shadow-sm"
                    : "text-muted hover:bg-sunken hover:text-fg",
                )}
              >
                {f.label}
                <span className={clsx("data text-label font-bold", on ? "text-onbrand/75" : "text-subtle")}>{n}</span>
              </button>
            );
          })}
        </div>

        <label className="ml-auto flex items-center gap-2">
          <span className="eyebrow">Domain</span>
          <select
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            className="h-10 rounded-pill bg-sunken px-3.5 pr-8 text-support font-medium text-fg outline-none focus:shadow-[inset_0_0_0_1.5px_var(--brand)]"
          >
            <option value="all">All domains</option>
            {domains.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* ── Result count, always visible ─────────────────────────────── */}
      <div className="mt-3 flex items-center gap-3">
        <p className="text-support text-muted" aria-live="polite">
          <span className="data font-semibold text-fg">{filtered.length}</span> of{" "}
          <span className="data">{rows.length}</span> shown
        </p>
        {active ? (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setDomain("all");
              setState("all");
            }}
            className="inline-flex items-center gap-1 text-support font-semibold text-brand-strong hover:underline"
          >
            <X size={12} aria-hidden /> Clear filters
          </button>
        ) : null}
      </div>

      {/* ── One list. Never one grid per domain ──────────────────────── */}
      {filtered.length ? (
        <ul className="mt-4 divide-y divide-rule-soft">
          {filtered.map((r) => (
            <li key={r.id} className="-mx-2 rounded-lg px-2 py-3.5 transition-colors hover:bg-sunken">
              {r.node}
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-4 rounded-xl bg-sunken px-6 py-12 text-center">
          <p className="text-body font-medium">Nothing matches those filters</p>
          <p className="mx-auto mt-1.5 max-w-md text-support text-muted">
            Try a different domain, or clear the filters to see all {rows.length} competencies.
          </p>
        </div>
      )}
    </div>
  );
}
