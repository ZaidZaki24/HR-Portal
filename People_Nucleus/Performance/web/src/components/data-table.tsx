"use client";

import {
  columnFilteringFeature,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_includesString,
  globalFilteringFeature,
  metaHelper,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_text,
  tableFeatures,
  useTable,
  type ColumnDef,
  type RowData,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
} from "lucide-react";
import { type MouseEvent, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { rememberRow } from "@/lib/row-origin";
import { cn } from "@/lib/utils";

/**
 * The one shared list for the app (CLAUDE.md section 11: every list uses
 * TanStack Table; no one-off tables). Rows, not cards. Sorting by header,
 * a labelled search across columns, and an empty message that says why the
 * list is empty. Optional filter chips over one field, and rows that open a
 * detail panel. Expandable rows and column visibility are added here when the
 * first screen needs them, not before.
 */
/**
 * Per-column presentation. `numeric`: right-aligned with tabular figures,
 * header too, so a column of numbers lines up (CLAUDE.md section 11).
 * `hideOnPhone`: left out below the small breakpoint, for a column the row's
 * phone line already says (rows collapse to two lines on narrow screens).
 */
export type DataTableColumnMeta = { numeric?: boolean; hideOnPhone?: boolean };

const dataTableFeatures = tableFeatures({
  columnMeta: metaHelper<DataTableColumnMeta>(),
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, text: sortFn_text },
  columnFilteringFeature,
  globalFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  filterFns: { includesString: filterFn_includesString },
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
});

/** Rows per page. Lists of a whole unit or all of JazzWorld (about 3,000 people) page; small lists don't. */
const PAGE_SIZE = 50;

export type DataTableFeatures = typeof dataTableFeatures;
export type DataTableColumn<T extends RowData> = ColumnDef<
  DataTableFeatures,
  T
>;

type DataTableProps<T extends RowData> = {
  /** Keep at module scope or memoised: a new array each render resets the table. */
  columns: DataTableColumn<T>[];
  data: T[];
  /** Accessible name of the table, read by screen readers. */
  caption: string;
  /** Label of the search box; no search box when omitted. */
  searchLabel?: string;
  /** Shown when there are no rows at all. */
  emptyMessage: string;
  getRowId?: (row: T) => string;
  /** Filter chips over one field, with a count per value. */
  chips?: {
    label: string;
    value: (row: T) => string;
    format?: (value: string) => string;
  };
  /**
   * Mouse convenience for opening a row. Keyboard and screen reader users need
   * a real button in the row too (usually on the name).
   */
  onRowClick?: (row: T, event: MouseEvent<HTMLTableRowElement>) => void;
  /** Highlights the row whose detail is open. */
  selectedRowId?: string;
};

export function DataTable<T extends RowData>({
  columns,
  data,
  caption,
  searchLabel,
  emptyMessage,
  getRowId,
  chips,
  onRowClick,
  selectedRowId,
}: DataTableProps<T>) {
  const searchId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [chip, setChip] = useState<string | null>(null);
  const shown =
    chips && chip !== null
      ? data.filter((row) => chips.value(row) === chip)
      : data;
  const chipCounts = chips
    ? [
        ...data
          .reduce(
            (counts, row) =>
              counts.set(
                chips.value(row),
                (counts.get(chips.value(row)) ?? 0) + 1,
              ),
            new Map<string, number>(),
          )
          .entries(),
      ].sort(([a], [b]) => a.localeCompare(b))
    : [];

  const table = useTable({
    features: dataTableFeatures,
    columns,
    data: shown,
    getRowId,
    globalFilterFn: "includesString",
    initialState: { pagination: { pageIndex: 0, pageSize: PAGE_SIZE } },
  });

  // "/" jumps to the search box, as in most list tools.
  useEffect(() => {
    if (!searchLabel) return;
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.closest("input, textarea, select, [contenteditable=true]") !==
        null;
      if (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [searchLabel]);
  const search = (table.state.globalFilter as string | undefined) ?? "";
  const rows = table.getRowModel().rows;
  const matched = table.getPrePaginatedRowModel().rows.length;
  const { pageIndex, pageSize } = table.state.pagination;
  const paged = matched > pageSize;
  const first = pageIndex * pageSize + 1;
  const last = Math.min(first + pageSize - 1, matched);
  const fmt = (n: number) => n.toLocaleString("en-GB");

  return (
    <div className="flex flex-col gap-3">
      {searchLabel ? (
        <div className="flex flex-col gap-1.5 sm:max-w-xs">
          <label htmlFor={searchId} className="text-sm font-medium">
            {searchLabel}
          </label>
          <div className="relative">
            <Input
              ref={searchRef}
              id={searchId}
              type="search"
              value={search}
              onChange={(event) => table.setGlobalFilter(event.target.value)}
              className="peer h-11 sm:h-9 sm:pr-8"
              dir="auto"
            />
            <kbd
              aria-hidden
              className="border-border bg-secondary text-muted-foreground pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border px-1.5 font-mono text-[10px] peer-focus:invisible sm:block"
            >
              /
            </kbd>
          </div>
        </div>
      ) : null}

      {chips && chipCounts.length > 1 ? (
        <div
          role="group"
          aria-label={chips.label}
          className="flex flex-wrap gap-1.5"
        >
          {[
            [null, data.length] as const,
            ...chipCounts.map(([value, count]) => [value, count] as const),
          ].map(([value, count]) => (
            <button
              key={value ?? "all"}
              type="button"
              aria-pressed={chip === value}
              onClick={() => setChip(value)}
              className={cn(
                "border-border bg-card text-ink-2 hover:border-border-strong hover:text-foreground focus-visible:ring-ring/50 inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-[color,background-color,border-color,transform] duration-150 ease-out outline-none focus-visible:ring-3 active:scale-[0.97] sm:min-h-8",
                chip === value &&
                  "bg-brand-tint text-brand-strong hover:text-brand-strong border-brand-line hover:border-brand-line",
              )}
            >
              {value === null ? "All" : (chips.format?.(value) ?? value)}
              <span className="font-medium tabular-nums">{count}</span>
            </button>
          ))}
        </div>
      ) : null}

      <Table>
        <TableCaption className="sr-only">{caption}</TableCaption>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                const canSort = header.column.getCanSort();
                const numeric = header.column.columnDef.meta?.numeric;
                const phoneless = header.column.columnDef.meta?.hideOnPhone;
                return (
                  <TableHead
                    key={header.id}
                    className={cn(
                      numeric && "text-right",
                      phoneless && "hidden sm:table-cell",
                    )}
                    aria-sort={
                      sorted === "asc"
                        ? "ascending"
                        : sorted === "desc"
                          ? "descending"
                          : undefined
                    }
                  >
                    {header.isPlaceholder ? null : canSort ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className={cn(
                          "hover:text-foreground focus-visible:ring-ring -mx-1 inline-flex min-h-11 items-center gap-1 rounded-sm px-1 focus-visible:ring-2 focus-visible:outline-none sm:min-h-8",
                          numeric && "flex-row-reverse",
                        )}
                      >
                        <table.FlexRender header={header} />
                        {sorted === "asc" ? (
                          <ArrowUp aria-hidden className="size-3.5" />
                        ) : sorted === "desc" ? (
                          <ArrowDown aria-hidden className="size-3.5" />
                        ) : (
                          <ChevronsUpDown
                            aria-hidden
                            className="text-muted-foreground size-3.5"
                          />
                        )}
                      </button>
                    ) : (
                      <table.FlexRender header={header} />
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {rows.length ? (
            rows.map((row) => (
              <TableRow
                key={row.id}
                data-state={row.id === selectedRowId ? "selected" : undefined}
                // A panel this row opens grows out of it (A-102).
                onPointerDown={(event) => rememberRow(event.currentTarget)}
                onClick={
                  onRowClick
                    ? (event) => onRowClick(row.original, event)
                    : undefined
                }
                className={onRowClick ? "cursor-pointer" : undefined}
              >
                {row.getAllCells().map((cell) => (
                  <TableCell
                    key={cell.id}
                    className={cn(
                      cell.column.columnDef.meta?.numeric &&
                        "text-right whitespace-nowrap tabular-nums",
                      cell.column.columnDef.meta?.hideOnPhone &&
                        "hidden sm:table-cell",
                    )}
                  >
                    <table.FlexRender cell={cell} />
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : (
            <TableRow>
              <TableCell
                colSpan={columns.length}
                className="text-muted-foreground h-20 text-center whitespace-normal"
              >
                {data.length ? "Nothing matches your search." : emptyMessage}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p
          className="text-muted-foreground text-xs tabular-nums"
          aria-live="polite"
        >
          {matched === data.length
            ? `${fmt(data.length)} ${data.length === 1 ? "row" : "rows"}`
            : `${fmt(matched)} of ${fmt(data.length)} rows`}
          {paged ? `, showing ${fmt(first)} to ${fmt(last)}` : null}
        </p>
        {paged ? (
          <nav aria-label="Pages" className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              className="h-11 sm:h-8"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              <ChevronLeft aria-hidden />
              Previous
            </Button>
            <span className="text-muted-foreground px-2 text-xs tabular-nums">
              Page {pageIndex + 1} of {table.getPageCount()}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="h-11 sm:h-8"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
            >
              Next
              <ChevronRight aria-hidden />
            </Button>
          </nav>
        ) : null}
      </div>
    </div>
  );
}
