"use client";

import Link from "next/link";
import { useState } from "react";

import { useNavigate } from "@/components/app-shell/nav-link";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { ProgressRing } from "@/components/visuals/progress-ring";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { statusText, whenText, withText, type CheckIn } from "@/lib/check-ins";
import {
  excerpt,
  fromText,
  kindLabel,
  listRows,
  ROW_TYPE_LABELS,
  type FeedbackItem,
  type ListRow,
} from "@/lib/feedback";
import { formatDateTime, formatPercent } from "@/lib/format";
import { measureText, monthText, stateText, type Kpi } from "@/lib/kpis";

import { NameCell, PHONE_LINE, progressText } from "./kpi-lists";

type Row = ListRow<Kpi, CheckIn>;

const OPEN =
  "focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3";

/**
 * My performance as one list (UX-01 *; A-59): KPI rows, check-in rows and
 * feedback rows, filtered by chips. A KPI or a check-in opens its page;
 * feedback opens its text beside the list.
 */
export function PerformanceList({
  kpis,
  feedback,
  checkIns,
  viewerRef,
}: {
  kpis: Kpi[];
  feedback: FeedbackItem[];
  checkIns: CheckIn[];
  /** Who is looking, so a check-in row can name the other person. */
  viewerRef: string;
}) {
  const navigate = useNavigate();
  const [open, setOpen] = useState<FeedbackItem | null>(null);

  const columns: DataTableColumn<Row>[] = [
    {
      id: "what",
      accessorFn: (row) =>
        row.type === "kpi"
          ? row.kpi.current.content.name
          : row.type === "check_in"
            ? `Check-in ${whenText(row.checkIn)}`
            : row.item.text,
      header: "What",
      cell: ({ row }) => {
        const r = row.original;
        if (r.type === "kpi") {
          const weight = r.kpi.current.weight_percent;
          return (
            <NameCell
              kpi={r.kpi}
              phoneLine={[
                stateText(r.kpi),
                formatPercent(weight),
                progressText(r.kpi),
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          );
        }
        if (r.type === "check_in") {
          return (
            <span className="flex min-w-40 flex-col">
              <Link
                href={`/check-ins/${r.checkIn.id}`}
                onClick={(event) => event.stopPropagation()}
                className={OPEN}
              >
                Check-in
              </Link>
              <span className="text-muted-foreground text-xs tabular-nums">
                {whenText(r.checkIn)}
              </span>
              <span className={PHONE_LINE} dir="auto">
                {statusText(r.checkIn)}. {withText(r.checkIn, viewerRef)}
              </span>
            </span>
          );
        }
        return (
          <span className="flex min-w-40 flex-col">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setOpen(r.item);
              }}
              className={OPEN}
            >
              {kindLabel(r.item.kind)}
            </button>
            <span className="text-muted-foreground text-xs" dir="auto">
              {excerpt(r.item.text)}
            </span>
            <span className={PHONE_LINE} dir="auto">
              From {fromText(r.item)}, {formatDateTime(r.item.created_at)}
            </span>
          </span>
        );
      },
    },
    {
      id: "status",
      accessorFn: (row) =>
        row.type === "kpi"
          ? stateText(row.kpi)
          : row.type === "check_in"
            ? `${statusText(row.checkIn)}. ${withText(row.checkIn, viewerRef)}`
            : `From ${fromText(row.item)}`,
      header: "State or from",
      meta: { hideOnPhone: true },
      cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
    },
    {
      id: "weight",
      accessorFn: (row) =>
        row.type === "kpi" ? (row.kpi.current.weight_percent ?? "") : "",
      header: "Weight",
      meta: { numeric: true, hideOnPhone: true },
      cell: ({ getValue }) => (
        <span className="tabular-nums">
          {formatPercent(getValue<string>())}
        </span>
      ),
    },
    {
      id: "target",
      accessorFn: (row) =>
        row.type === "kpi"
          ? measureText(
              row.kpi.current.content.target,
              row.kpi.current.content.unit,
            )
          : row.type === "check_in"
            ? (row.checkIn.summary?.kpis.map((k) => k.name).join(", ") ?? "")
            : (row.item.kpi?.name ?? ""),
      header: "Target or KPI",
      cell: ({ row, getValue }) => (
        <span
          className={
            row.original.type === "kpi"
              ? "tabular-nums"
              : "text-muted-foreground text-xs"
          }
          dir="auto"
        >
          {getValue<string>()}
        </span>
      ),
    },
    {
      id: "latest",
      accessorFn: (row) =>
        row.type === "kpi"
          ? progressText(row.kpi)
          : row.type === "check_in"
            ? row.checkIn.starts_at
            : row.item.created_at,
      header: "Latest",
      meta: { hideOnPhone: true },
      cell: ({ row, getValue }) => {
        const r = row.original;
        if (r.type === "feedback") {
          return (
            <span className="text-muted-foreground tabular-nums">
              {formatDateTime(r.item.created_at)}
            </span>
          );
        }
        if (r.type === "check_in") {
          return r.checkIn.confirm_by ? (
            <span className="text-muted-foreground text-xs">
              Summary waiting for an answer
            </span>
          ) : null;
        }
        return r.kpi.latest_progress ? (
          <span className="flex items-center gap-2.5">
            {r.kpi.progress_percent ? (
              <ProgressRing
                value={r.kpi.progress_percent}
                size={34}
                thickness={5}
                showValue={false}
                label="Progress"
              />
            ) : null}
            <span className="flex flex-col">
              <span className="tabular-nums" dir="auto">
                {getValue<string>()}
              </span>
              <span className="text-muted-foreground text-xs">
                {monthText(r.kpi.latest_progress.period)}
                {r.kpi.progress_percent
                  ? ` · ${r.kpi.progress_percent}% of target`
                  : ""}
              </span>
            </span>
          </span>
        ) : null;
      },
    },
  ];

  const total = kpis.length + feedback.length + checkIns.length;
  return (
    <>
      <DataTable
        columns={columns}
        data={listRows(kpis, feedback, checkIns)}
        caption="KPIs, check-ins and feedback"
        searchLabel={total > 10 ? "Search" : undefined}
        emptyMessage="No KPIs, check-ins or feedback."
        getRowId={(row) => row.id}
        chips={{
          label: "Show",
          value: (row) => row.type,
          format: (type) => ROW_TYPE_LABELS[type as Row["type"]] ?? type,
        }}
        onRowClick={(row) =>
          row.type === "kpi"
            ? navigate(`/kpis/${row.kpi.id}`)
            : row.type === "check_in"
              ? navigate(`/check-ins/${row.checkIn.id}`)
              : setOpen(row.item)
        }
        selectedRowId={open ? `feedback-${open.id}` : undefined}
      />
      <Sheet
        open={open !== null}
        onOpenChange={(next) => (next ? null : setOpen(null))}
      >
        <SheetContent>
          {open ? (
            <>
              <SheetHeader className="pr-12">
                <SheetTitle className="text-lg">
                  {kindLabel(open.kind)}
                </SheetTitle>
                <SheetDescription>
                  From {fromText(open)}, {formatDateTime(open.created_at)}
                  {open.kpi ? `, on the KPI “${open.kpi.name}”` : ""}.
                </SheetDescription>
              </SheetHeader>
              <p
                className="px-4 pb-8 text-sm [overflow-wrap:anywhere] whitespace-pre-line"
                dir="auto"
                data-testid="feedback-text"
              >
                {open.text}
              </p>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
