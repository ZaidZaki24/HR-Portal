"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import clsx from "clsx";
import { ArrowRight, LayoutGrid, List, Search, SlidersHorizontal, X } from "lucide-react";
import { Badge, ModalityIcon, SaveButton, formatMinutes } from "./ui";
import { LevelText } from "@/components/learning/CompetencyParts";
import { MODALITY_LABELS } from "@/lib/types";
import type { Competency, ProficiencyLevel, Resource, ResourceModality } from "@/lib/types";

/* ==================================================================== *
 * The catalogue.
 *
 * A faceted workspace rather than one long scroll. Fifty-four items in an
 * undifferentiated column gave a learner nothing to steer by: the facets
 * carry live counts so narrowing is a decision rather than a guess, and the
 * result set can be read as rows or as cards depending on whether the
 * learner is comparing or browsing.
 * ==================================================================== */

type SortKey = "relevance" | "shortest" | "longest" | "level" | "title";

const SORTS: { id: SortKey; label: string }[] = [
  { id: "relevance", label: "Best fit for me" },
  { id: "shortest", label: "Shortest first" },
  { id: "longest", label: "Longest first" },
  { id: "level", label: "Level" },
  { id: "title", label: "A–Z" },
];

const DURATIONS = [
  { id: "all", label: "Any length" },
  { id: "short", label: "Under 30 min" },
  { id: "medium", label: "30–90 min" },
  { id: "long", label: "Over 90 min" },
];

/* --------------------------- Facet group --------------------------- */

function Facet({
  legend,
  children,
  defaultOpen = true,
}: {
  legend: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  return (
    <details open={defaultOpen} className="group border-b border-rule-soft pb-3.5 last:border-0">
      <summary className="flex cursor-pointer list-none items-center justify-between py-2.5">
        <span className="text-support font-semibold text-fg">{legend}</span>
        {/* A chevron, not a plus that rotates into an ×: an × beside a facet
            legend reads as "remove this filter" rather than "collapse". */}
        <span
          aria-hidden
          className="text-subtle transition-transform duration-200 group-open:rotate-180"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
            <path
              d="M3 4.5 6 7.5l3-3"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </summary>
      <div className="mt-1 space-y-0.5">{children}</div>
    </details>
  );
}

/** One facet value: a radio in substance, a row with a live count in form. */
function FacetOption({
  label,
  count,
  checked,
  onSelect,
  name,
}: {
  label: string;
  count?: number;
  checked: boolean;
  onSelect: () => void;
  name: string;
}) {
  const empty = count === 0 && !checked;
  return (
    <label
      className={clsx(
        "flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-support transition-colors",
        checked ? "bg-brand-soft font-semibold text-brand-strong" : "text-muted hover:bg-sunken",
        empty && "opacity-45",
      )}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onSelect}
        className="sr-only"
      />
      <span
        aria-hidden
        className={clsx(
          "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full transition-colors",
          checked ? "bg-brand" : "shadow-[inset_0_0_0_1.5px_var(--rule-firm)]",
        )}
      >
        {checked ? <span className="h-1.5 w-1.5 rounded-full bg-white" /> : null}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined ? (
        <span className="data shrink-0 text-label text-subtle">{count}</span>
      ) : null}
    </label>
  );
}

export function ExploreGrid({
  resources,
  competencies,
  levels,
  saved,
}: {
  resources: Resource[];
  competencies: Competency[];
  levels: Record<string, ProficiencyLevel>;
  saved: string[];
}) {
  const params = useSearchParams();

  const [query, setQuery] = useState("");
  const [competency, setCompetency] = useState(params.get("competency") ?? "all");
  const [modality, setModality] = useState("all");
  const [duration, setDuration] = useState("all");
  const [sort, setSort] = useState<SortKey>("relevance");
  const [fitsMe, setFitsMe] = useState(false);
  const [savedIds, setSavedIds] = useState(saved);
  const [pending, setPending] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "grid">("list");
  const [filtersOpen, setFiltersOpen] = useState(false);

  const byCompetency = useMemo(() => new Map(competencies.map((c) => [c.id, c])), [competencies]);
  const modalities = useMemo(
    () => Array.from(new Set(resources.map((r) => r.modality))).sort(),
    [resources],
  );
  const hasMeasured = Object.keys(levels).length > 0;

  /** How well an item matches where the learner actually is. */
  const fitScore = (r: Resource) => {
    let score = r.quality * 2;
    for (const id of r.competencyIds) {
      const current = levels[id];
      if (current === undefined) continue;
      const [from, to] = r.levelBand;
      // Content just above the measured level is the useful zone.
      if (current + 1 >= from && current + 1 <= to) score += 6;
      else if (current >= from && current <= to) score += 4;
      else score -= 2;
    }
    return score;
  };

  const suitsMe = (r: Resource) =>
    r.competencyIds.some((id) => {
      const current = levels[id];
      if (current === undefined) return false;
      const [from, to] = r.levelBand;
      return current + 1 >= from && current + 1 <= to;
    });

  /**
   * One predicate, with any single facet excludable. Counting with a facet
   * excluded is what makes the numbers beside each option true — counting
   * with it applied would show the current result set five times over.
   */
  const passes = (
    r: Resource,
    skip?: "competency" | "modality" | "duration",
  ) => {
    const q = query.trim().toLowerCase();
    if (skip !== "competency" && competency !== "all" && !r.competencyIds.includes(competency))
      return false;
    if (skip !== "modality" && modality !== "all" && r.modality !== modality) return false;
    if (skip !== "duration") {
      if (duration === "short" && r.minutes >= 30) return false;
      if (duration === "medium" && (r.minutes < 30 || r.minutes > 90)) return false;
      if (duration === "long" && r.minutes <= 90) return false;
    }
    if (fitsMe && !suitsMe(r)) return false;
    if (!q) return true;
    return `${r.title} ${r.provider} ${r.summary}`.toLowerCase().includes(q);
  };

  const filtered = useMemo(() => {
    const list = resources.filter((r) => passes(r));
    const sorted = [...list];
    if (sort === "shortest") sorted.sort((a, b) => a.minutes - b.minutes);
    else if (sort === "longest") sorted.sort((a, b) => b.minutes - a.minutes);
    else if (sort === "level") sorted.sort((a, b) => a.levelBand[0] - b.levelBand[0]);
    else if (sort === "title") sorted.sort((a, b) => a.title.localeCompare(b.title));
    else sorted.sort((a, b) => fitScore(b) - fitScore(a));
    return sorted;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resources, query, competency, modality, duration, fitsMe, sort, levels]);

  const countBy = (facet: "competency" | "modality" | "duration", test: (r: Resource) => boolean) =>
    resources.filter((r) => passes(r, facet) && test(r)).length;

  const totalMinutes = filtered.reduce((sum, r) => sum + r.minutes, 0);
  const activeCount =
    (competency !== "all" ? 1 : 0) +
    (modality !== "all" ? 1 : 0) +
    (duration !== "all" ? 1 : 0) +
    (fitsMe ? 1 : 0);
  const active = activeCount > 0 || Boolean(query.trim());

  async function toggleSave(id: string) {
    setPending(id);
    setSavedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    try {
      await fetch("/api/library", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "toggle-save", resourceId: id }),
      });
    } catch {
      // Put the row back if the save did not land.
      setSavedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    } finally {
      setPending(null);
    }
  }

  const clear = () => {
    setQuery("");
    setCompetency("all");
    setModality("all");
    setDuration("all");
    setFitsMe(false);
  };

  /* -------------------------- The facets --------------------------- */

  const facets = (
    <>
      <div className="flex items-baseline justify-between gap-3 pb-1">
        <h2 className="font-sans text-heading">Narrow it down</h2>
        {active ? (
          <button
            type="button"
            onClick={clear}
            className="inline-flex items-center gap-1 text-support font-semibold text-brand-strong hover:underline"
          >
            <X size={12} aria-hidden /> Clear
          </button>
        ) : null}
      </div>

      {hasMeasured ? (
        <label className="mb-1 flex cursor-pointer items-start gap-3 rounded-lg bg-brand-soft/60 p-3">
          <input
            type="checkbox"
            checked={fitsMe}
            onChange={() => setFitsMe((v) => !v)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--brand)]"
          />
          <span className="min-w-0">
            <span className="block text-support font-semibold text-fg">Fits my level</span>
            <span className="block text-label leading-relaxed text-muted">
              One level above what you have measured — the zone where learning sticks.
            </span>
          </span>
        </label>
      ) : null}

      <Facet legend="Competency">
        <FacetOption
          name="competency"
          label="All competencies"
          count={resources.filter((r) => passes(r, "competency")).length}
          checked={competency === "all"}
          onSelect={() => setCompetency("all")}
        />
        {competencies.map((c) => (
          <FacetOption
            key={c.id}
            name="competency"
            label={c.name}
            count={countBy("competency", (r) => r.competencyIds.includes(c.id))}
            checked={competency === c.id}
            onSelect={() => setCompetency(c.id)}
          />
        ))}
      </Facet>

      <Facet legend="Format">
        <FacetOption
          name="modality"
          label="All formats"
          count={resources.filter((r) => passes(r, "modality")).length}
          checked={modality === "all"}
          onSelect={() => setModality("all")}
        />
        {modalities.map((m) => (
          <FacetOption
            key={m}
            name="modality"
            label={MODALITY_LABELS[m]}
            count={countBy("modality", (r) => r.modality === m)}
            checked={modality === m}
            onSelect={() => setModality(m)}
          />
        ))}
      </Facet>

      <Facet legend="Length">
        {DURATIONS.map((d) => (
          <FacetOption
            key={d.id}
            name="duration"
            label={d.label}
            count={countBy("duration", (r) =>
              d.id === "all"
                ? true
                : d.id === "short"
                  ? r.minutes < 30
                  : d.id === "medium"
                    ? r.minutes >= 30 && r.minutes <= 90
                    : r.minutes > 90,
            )}
            checked={duration === d.id}
            onSelect={() => setDuration(d.id)}
          />
        ))}
      </Facet>
    </>
  );

  /* --------------------------- A result ---------------------------- */

  const markers = (r: Resource) => (
    <>
      {r.scormPackageId ? (
        <Badge tone="brand" size="sm">
          Tracked
        </Badge>
      ) : null}
      {suitsMe(r) ? (
        <Badge tone="success" size="sm">
          Fits your level
        </Badge>
      ) : null}
      {r.discovered ? (
        <Badge tone="ai" size="sm">
          Found by your coach
        </Badge>
      ) : null}
    </>
  );

  const meta = (r: Resource) => (
    <>
      <span>{MODALITY_LABELS[r.modality]}</span>
      <span aria-hidden className="text-line-heavy">
        ·
      </span>
      <span className="tnum">{formatMinutes(r.minutes)}</span>
      <span aria-hidden className="text-line-heavy">
        ·
      </span>
      <span className="truncate">{r.provider}</span>
      <span aria-hidden className="text-line-heavy">
        ·
      </span>
      <span>{r.access}</span>
    </>
  );

  const band = (r: Resource) => (
    <span className="text-support text-muted">
      <LevelText level={r.levelBand[0]} />
      <span aria-hidden className="mx-1 text-subtle">
        –
      </span>
      <LevelText level={r.levelBand[1]} />
    </span>
  );

  return (
    <div className="grid gap-5 lg:grid-cols-[268px_minmax(0,1fr)] lg:items-start">
      {/* ── Facets: a sticky rail on desktop, a disclosure on mobile ─── */}
      <div className="lg:sticky lg:top-20">
        <button
          type="button"
          onClick={() => setFiltersOpen((v) => !v)}
          aria-expanded={filtersOpen}
          className="card flex w-full cursor-pointer items-center justify-between gap-3 p-4 text-body font-semibold lg:hidden"
        >
          <span className="flex items-center gap-2.5">
            <SlidersHorizontal size={16} className="text-muted" aria-hidden />
            Filters
            {activeCount ? (
              <span className="data rounded-pill bg-brand px-2 py-0.5 text-label text-onbrand">
                {activeCount}
              </span>
            ) : null}
          </span>
          <span className="text-support font-medium text-muted">
            {filtersOpen ? "Hide" : "Show"}
          </span>
        </button>

        {/* Ten competencies plus twelve formats outgrows a viewport, so the
            rail scrolls inside itself rather than pushing the page. */}
        <div
          className={clsx(
            "card mt-3 p-4 lg:mt-0 lg:block lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto",
            !filtersOpen && "hidden",
          )}
        >
          {facets}
        </div>
      </div>

      {/* ── Results ─────────────────────────────────────────────────── */}
      <div className="min-w-0">
        <div className="card p-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search the catalogue</span>
              <Search
                size={16}
                aria-hidden
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search title, provider or topic"
                className="h-11 w-full rounded-pill bg-sunken pl-10 pr-4 text-support text-fg outline-none transition-shadow placeholder:text-subtle focus:bg-surface focus:shadow-[inset_0_0_0_1.5px_var(--brand)]"
              />
            </label>

            <label className="flex shrink-0 items-center gap-2">
              <span className="eyebrow">Sort</span>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
                className="h-11 rounded-pill bg-sunken px-3.5 pr-8 text-support font-medium text-fg outline-none focus:shadow-[inset_0_0_0_1.5px_var(--brand)]"
              >
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>

            <div
              role="group"
              aria-label="View mode"
              className="flex shrink-0 items-center gap-0.5 rounded-pill bg-sunken p-1"
            >
              {(
                [
                  { id: "list", icon: List, label: "List view" },
                  { id: "grid", icon: LayoutGrid, label: "Card view" },
                ] as const
              ).map((option) => {
                const Icon = option.icon;
                const on = view === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setView(option.id)}
                    aria-label={option.label}
                    aria-pressed={on}
                    title={option.label}
                    className={clsx(
                      "flex h-9 w-9 cursor-pointer items-center justify-center rounded-full transition-colors",
                      on ? "bg-surface text-fg shadow-sm" : "text-muted hover:text-fg",
                    )}
                  >
                    <Icon size={16} />
                  </button>
                );
              })}
            </div>
          </div>

          <p className="mt-3.5 text-support text-muted" aria-live="polite">
            <span className="data font-semibold text-fg">{filtered.length}</span> of{" "}
            <span className="data">{resources.length}</span> items
            <span aria-hidden> · </span>
            <span className="tnum">{formatMinutes(totalMinutes)}</span> in total
          </p>
        </div>

        {filtered.length === 0 ? (
          <div className="card mt-5 px-6 py-14 text-center">
            <h2 className="font-sans text-heading">Nothing matches those filters</h2>
            <p className="mx-auto mt-2 max-w-md text-support text-muted">
              The catalogue has {resources.length} items. Widen a filter, or clear them all to start
              again.
            </p>
            <button
              type="button"
              onClick={clear}
              className="mt-5 inline-flex h-10 cursor-pointer items-center rounded-pill bg-brand px-5 text-support font-semibold text-onbrand transition-colors hover:bg-brand-hover"
            >
              Clear filters
            </button>
          </div>
        ) : view === "grid" ? (
          <ul className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {filtered.map((r) => {
              const href = r.scormPackageId ? `/scorm/${r.scormPackageId}` : `/learn/${r.id}`;
              return (
                <li key={r.id} className="card flex flex-col p-4 transition-[box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-md">
                  <div className="flex items-start justify-between gap-3">
                    <ModalityIcon modality={r.modality as ResourceModality} size={44} />
                    <SaveButton
                      saved={savedIds.includes(r.id)}
                      busy={pending === r.id}
                      onToggle={() => void toggleSave(r.id)}
                    />
                  </div>

                  <Link
                    href={href}
                    className="mt-3.5 text-body font-semibold text-balance hover:text-brand-strong"
                  >
                    {r.title}
                  </Link>

                  <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-support text-subtle">
                    {meta(r)}
                  </p>

                  <p className="mt-2.5 line-clamp-3 text-support leading-relaxed text-muted">
                    {r.summary}
                  </p>

                  <div className="mt-3 flex flex-wrap gap-1.5">{markers(r)}</div>

                  <div className="mt-auto flex items-end justify-between gap-3 pt-4">
                    {band(r)}
                    <Link
                      href={href}
                      aria-label={`Open ${r.title}`}
                      className="inline-flex shrink-0 items-center gap-1 text-support font-semibold text-brand-strong hover:underline"
                    >
                      Open <ArrowRight size={12} aria-hidden />
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <ul className="card mt-5 divide-y divide-rule-soft p-2">
            {filtered.map((r) => {
              const href = r.scormPackageId ? `/scorm/${r.scormPackageId}` : `/learn/${r.id}`;
              return (
                <li
                  key={r.id}
                  className="rounded-lg px-3 py-3.5 transition-colors hover:bg-sunken"
                >
                  <div className="flex items-start gap-4">
                    <ModalityIcon modality={r.modality as ResourceModality} size={44} />

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                        <Link
                          href={href}
                          className="text-body font-semibold hover:text-brand-strong"
                        >
                          {r.title}
                        </Link>
                        {markers(r)}
                      </div>

                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-support text-subtle">
                        {meta(r)}
                      </p>

                      <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                        {band(r)}
                        {r.competencyIds.slice(0, 2).map((id) => (
                          <Link
                            key={id}
                            href={`/competencies/${id}`}
                            className="text-support font-medium text-brand-strong hover:underline"
                          >
                            {byCompetency.get(id)?.name ?? id}
                          </Link>
                        ))}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <SaveButton
                        saved={savedIds.includes(r.id)}
                        busy={pending === r.id}
                        onToggle={() => void toggleSave(r.id)}
                      />
                      <Link
                        href={href}
                        aria-label={`Open ${r.title}`}
                        className="inline-flex h-9 items-center gap-1 rounded-pill px-3 text-support font-semibold text-brand-strong transition-colors hover:bg-brand-soft"
                      >
                        Open
                        <ArrowRight size={12} aria-hidden />
                      </Link>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
