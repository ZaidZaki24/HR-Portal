"use client";

import { useActionState, useMemo } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { initialFormState } from "@/lib/forms";
import { auditVerdict, type AuditRun } from "@/lib/oversight";

import { runAuditCheck, type CheckState } from "../actions";

/** The latest runs of the daily audit-chain check, newest first. */
export function AuditTable({ rows }: { rows: AuditRun[] }) {
  const columns: DataTableColumn<AuditRun>[] = useMemo(
    () => [
      {
        accessorKey: "finished_at",
        header: "When",
        cell: ({ getValue }) => (
          <span className="tabular-nums">
            {formatDateTime(getValue<string>())}
          </span>
        ),
      },
      {
        id: "result",
        accessorFn: (row) => auditVerdict(row),
        header: "Result",
        cell: ({ row, getValue }) => (
          <span
            className={
              row.original.ok ? undefined : "text-destructive font-medium"
            }
          >
            {getValue<string>()}
          </span>
        ),
      },
    ],
    [],
  );
  return (
    <DataTable
      columns={columns}
      data={rows}
      caption="Recent audit-chain checks"
      emptyMessage="No check has run yet."
      getRowId={(row) => String(row.id)}
    />
  );
}

/** Development only: run tonight's check now. */
export function RunCheckButton() {
  const [state, action, pending] = useActionState(
    runAuditCheck,
    initialFormState({}) as CheckState,
  );
  return (
    <form action={action} className="mt-3 flex flex-col gap-2">
      <Button
        type="submit"
        variant="outline"
        disabled={pending}
        className="h-11 px-4 sm:self-start md:h-9"
      >
        {pending ? "Checking…" : "Run the check now (development)"}
      </Button>
      <p
        role="status"
        className={
          state.status === "error" ? "text-destructive text-sm" : "text-sm"
        }
      >
        {state.status === "error" ? state.message : ""}
      </p>
    </form>
  );
}
