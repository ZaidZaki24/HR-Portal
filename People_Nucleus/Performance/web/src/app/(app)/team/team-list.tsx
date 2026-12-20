"use client";

import { useMemo, ViewTransition } from "react";

import { NavLink, useNavigate } from "@/components/app-shell/nav-link";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { PersonAvatar } from "@/components/people/person-avatar";
import { formatDateTime, formatPercent } from "@/lib/format";
import { stateSummary, type TeamRow } from "@/lib/views";

import { PHONE_LINE } from "../kpis/kpi-lists";

/**
 * The manager's team list (UX-04 *, plan 3A): one row per person whose goals
 * the viewer may see, overdue people first, each reason in words. Opening a
 * row shows that person's KPIs (read-only).
 */
export function TeamList({
  rows,
  planYear,
}: {
  rows: TeamRow[];
  /** The plan year the list shows, so a person opens on the same year. */
  planYear: number;
}) {
  const navigate = useNavigate();
  const yearQuery = `&year=${planYear}`;
  const columns: DataTableColumn<TeamRow>[] = useMemo(
    () => [
      {
        id: "person",
        accessorFn: (row) => row.person.display_name,
        header: "Person",
        cell: ({ row, getValue }) => (
          <span className="flex items-start gap-3">
            {/* Flies into the header of their KPIs page (A-102). */}
            <ViewTransition
              name={`person-${row.original.person.person_ref}`}
              share="morph"
              default="none"
            >
              <span className="inline-flex">
                <PersonAvatar name={row.original.person.display_name} />
              </span>
            </ViewTransition>
            <span className="flex min-w-0 flex-col">
              <NavLink
                href={`/?owner=${encodeURIComponent(row.original.person.person_ref)}${yearQuery}`}
                onClick={(event) => event.stopPropagation()}
                className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3"
                dir="auto"
              >
                {getValue<string>()}
              </NavLink>
              {row.original.manager ? (
                <span className="text-muted-foreground text-xs" dir="auto">
                  Reports to {row.original.manager.display_name}
                </span>
              ) : null}
              <span className={PHONE_LINE}>
                {stateSummary(row.original)} ·{" "}
                {formatPercent(row.original.allocated_percent)} of 100%
              </span>
            </span>
          </span>
        ),
      },
      {
        id: "overdue",
        accessorFn: (row) => row.overdue.length,
        header: "Overdue",
        meta: { numeric: true },
        cell: ({ row }) =>
          row.original.overdue.length ? (
            <span className="flex flex-col gap-0.5">
              <span className="text-brand-strong text-xs font-medium">
                Overdue
              </span>
              {row.original.overdue.map((item) => (
                <NavLink
                  key={`${item.code}-${item.kpi_id}`}
                  href={`/kpis/${item.kpi_id}`}
                  onClick={(event) => event.stopPropagation()}
                  className="text-muted-foreground text-xs underline-offset-4 hover:underline"
                  dir="auto"
                >
                  {item.text}
                </NavLink>
              ))}
            </span>
          ) : (
            <span className="text-muted-foreground text-xs">
              Nothing overdue
            </span>
          ),
      },
      {
        id: "kpis",
        accessorFn: (row) => stateSummary(row),
        header: "KPIs",
        meta: { numeric: true, hideOnPhone: true },
        cell: ({ getValue }) => (
          <span className="text-sm">{getValue<string>()}</span>
        ),
      },
      {
        accessorKey: "allocated_percent",
        header: "Weight",
        meta: { numeric: true, hideOnPhone: true },
        cell: ({ getValue }) => (
          <span className="tabular-nums">{getValue<string>()}% of 100%</span>
        ),
      },
      {
        // UX-04 *: the latest check-in this viewer may see (plan R2-2B).
        id: "last_check_in",
        accessorFn: (row) => row.last_check_in ?? "",
        header: "Last check-in",
        cell: ({ row }) => (
          <span className="flex flex-col">
            <span className="tabular-nums">
              {row.original.last_check_in
                ? formatDateTime(row.original.last_check_in)
                : "None yet"}
            </span>
            {row.original.can_book_check_in ? (
              <NavLink
                href={`/check-ins/new?employee=${encodeURIComponent(row.original.person.person_ref)}`}
                onClick={(event) => event.stopPropagation()}
                className="text-muted-foreground text-xs underline-offset-4 hover:underline"
              >
                Book a check-in
                <span className="sr-only">
                  {" "}
                  with {row.original.person.display_name}
                </span>
              </NavLink>
            ) : null}
          </span>
        ),
      },
      {
        // UX-04 *: only feedback this viewer may read, this plan year (A-58).
        accessorKey: "feedback_count",
        header: "Feedback",
        meta: { numeric: true },
        cell: ({ row, getValue }) => (
          <span className="flex flex-col">
            <span className="tabular-nums">{getValue<number>()}</span>
            <NavLink
              href={`/feedback/new?about=${encodeURIComponent(row.original.person.person_ref)}`}
              onClick={(event) => event.stopPropagation()}
              className="text-muted-foreground text-xs underline-offset-4 hover:underline"
            >
              Give feedback
              <span className="sr-only">
                {" "}
                to {row.original.person.display_name}
              </span>
            </NavLink>
          </span>
        ),
      },
    ],
    [yearQuery],
  );

  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="People whose goals you can see"
      searchLabel={rows.length > 8 ? "Search people" : undefined}
      emptyMessage="Nobody else's goals are yours to see."
      getRowId={(row) => row.person.person_ref}
      chips={{
        label: "Show",
        value: (row) => (row.overdue.length ? "Overdue" : "Nothing overdue"),
      }}
      onRowClick={(row) =>
        navigate(
          `/?owner=${encodeURIComponent(row.person.person_ref)}${yearQuery}`,
        )
      }
    />
  );
}
