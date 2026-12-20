"use client";

/**
 * Shared table pagination + filter primitives, so every table across the app
 * shows a page of rows (default 10) with Prev/Next instead of one long scroll,
 * and offers lightweight dropdown filters for quick narrowing.
 */
import * as React from "react";
import { ChevronLeft, ChevronRight, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** Paginate a list. Page auto-clamps when the list shrinks (e.g. a filter).
 *  Pass `controlled` to keep the page somewhere else (for example the address,
 *  so Back returns to the same page). */
export function usePagination<T>(items: T[], pageSize = 10,
  controlled?: { page: number; setPage: (p: number) => void }) {
  const [ownPage, setOwnPage] = React.useState(1);
  const page = controlled ? controlled.page : ownPage;
  const setPage: (p: number) => void = controlled ? controlled.setPage : setOwnPage;
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  React.useEffect(() => {
    // Not while the list is still empty (loading): a page kept in the address
    // (?page=3) must survive until the rows arrive.
    if (total > 0 && page > totalPages) setPage(totalPages);
  }, [page, totalPages, total]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = Math.min(page, totalPages);
  const start = (current - 1) * pageSize;
  const pageItems = React.useMemo(() => items.slice(start, start + pageSize), [items, start, pageSize]);
  return {
    page: current,
    setPage,
    pageItems,
    totalPages,
    total,
    pageSize,
    from: total ? start + 1 : 0,
    to: Math.min(total, start + pageSize),
  };
}

/** Prev / Next pager with an "showing X–Y of N" readout. */
export function TablePager({
  page, totalPages, total, from, to, onPage, unit = "rows", className,
}: {
  page: number; totalPages: number; total: number; from: number; to: number;
  onPage: (p: number) => void; unit?: string; className?: string;
}) {
  if (total === 0) return null;
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-3 border-t border-border px-1 pt-3", className)}>
      <span className="text-xs text-muted-foreground">
        Showing <b className="tabular-nums text-foreground">{from}–{to}</b> of{" "}
        <b className="tabular-nums text-foreground">{total}</b> {unit}
      </span>
      {totalPages > 1 && (
        <div className="flex items-center gap-1.5">
          <PagerButton disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">
            <ChevronLeft className="h-4 w-4" />
          </PagerButton>
          <span className="px-1 text-xs font-medium tabular-nums text-muted-foreground">
            Page {page} / {totalPages}
          </span>
          <PagerButton disabled={page >= totalPages} onClick={() => onPage(page + 1)} aria-label="Next page">
            <ChevronRight className="h-4 w-4" />
          </PagerButton>
        </div>
      )}
    </div>
  );
}

function PagerButton({ className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-card text-foreground shadow-xs transition-colors",
        "hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40",
        className,
      )}
      {...props}
    />
  );
}

/** A compact native-select filter (options always open reliably). "All" clears it. */
export function SelectFilter({
  label, value, onChange, options, allLabel = "All",
}: {
  label: string; value: string; onChange: (v: string) => void;
  options: readonly string[] | { value: string; label: string }[];
  allLabel?: string;
}) {
  const opts = options.map((o) => (typeof o === "string" ? { value: o, label: o } : o));
  return (
    <div className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 shadow-xs transition-colors focus-within:ring-2 focus-within:ring-primary/30 hover:bg-muted">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="relative inline-flex items-center">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="cursor-pointer appearance-none bg-transparent pr-5 text-sm font-medium text-foreground outline-none"
        >
          <option value="">{allLabel}</option>
          {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute right-0 h-4 w-4 text-muted-foreground" />
      </div>
    </div>
  );
}
