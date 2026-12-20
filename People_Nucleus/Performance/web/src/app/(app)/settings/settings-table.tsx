"use client";

import { useRouter } from "next/navigation";
import { useActionState, useCallback, useMemo, useRef, useState } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import {
  ActionForm,
  ChoiceField,
  ChoicesField,
  HiddenField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { initialFormState } from "@/lib/forms";
import { formatDateTime } from "@/lib/format";
import {
  groupLabel,
  ON_OFF,
  REASON_MAX,
  rowId,
  rowTitle,
  settingDefaults,
  settingLabels,
  settingSchema,
  WEEKDAYS,
  type SettingChangeRecord,
  type SettingRow,
} from "@/lib/settings";

import { changeSetting, type SettingFormState } from "./actions";

const INITIAL: SettingFormState = initialFormState({});

export function SettingsTable({
  rows,
  openId,
  history,
}: {
  rows: SettingRow[];
  /** The row whose history the server read (from ?open=). */
  openId: string | null;
  history: SettingChangeRecord[];
}) {
  const router = useRouter();
  // Opens at once on click; the URL follows, and the history arrives with it.
  const [selected, setSelected] = useState<string | null>(openId);
  const lastOpened = useRef<string | null>(openId);

  const open = useCallback(
    (row: SettingRow) => {
      const id = rowId(row);
      lastOpened.current = id;
      setSelected(id);
      router.replace(`/settings?open=${encodeURIComponent(id)}`, {
        scroll: false,
      });
    },
    [router],
  );

  function close() {
    setSelected(null);
    router.replace("/settings", { scroll: false });
  }

  const current = rows.find((row) => rowId(row) === selected) ?? null;

  const columns: DataTableColumn<SettingRow>[] = useMemo(
    () => [
      {
        id: "setting",
        accessorFn: rowTitle,
        header: "Setting",
        cell: ({ row, getValue }) => (
          <span className="flex flex-col items-start">
            <button
              type="button"
              data-row-id={rowId(row.original)}
              onClick={(event) => {
                event.stopPropagation();
                open(row.original);
              }}
              className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3"
            >
              {getValue<string>()}
            </button>
            {row.original.note ? (
              <span className="text-muted-foreground text-xs">
                {row.original.note}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: "value",
        accessorKey: "display",
        header: "In force",
        cell: ({ row }) => (
          <span className="flex flex-col">
            <span className="tabular-nums">{row.original.display}</span>
            {row.original.is_default ? (
              <span className="text-muted-foreground text-xs">
                Starting value
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: "changed",
        accessorFn: (row) => row.changed_by?.display_name ?? "",
        header: "Last changed",
        cell: ({ row }) =>
          row.original.changed_by && row.original.valid_from ? (
            <span className="text-muted-foreground flex flex-col">
              <span dir="auto">{row.original.changed_by.display_name}</span>
              <span className="text-xs tabular-nums">
                {formatDateTime(row.original.valid_from)}
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">Not changed</span>
          ),
      },
    ],
    [open],
  );

  return (
    <>
      <DataTable
        columns={columns}
        data={rows}
        caption="Run-time settings"
        searchLabel="Search settings"
        emptyMessage="No settings are defined."
        getRowId={rowId}
        chips={{
          label: "Group",
          value: (row) => row.group,
          format: groupLabel,
        }}
        onRowClick={open}
        selectedRowId={selected ?? undefined}
      />

      <Sheet
        open={current !== null}
        onOpenChange={(value) => !value && close()}
      >
        <SheetContent
          className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            document
              .querySelector<HTMLElement>(
                `[data-row-id="${CSS.escape(lastOpened.current ?? "")}"]`,
              )
              ?.focus();
          }}
        >
          {current ? (
            <SettingPanel
              key={rowId(current)}
              row={current}
              history={openId === rowId(current) ? history : null}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}

function SettingPanel({
  row,
  history,
}: {
  row: SettingRow;
  /** null while it is being read. */
  history: SettingChangeRecord[] | null;
}) {
  const target = {
    key: row.key,
    scopeRef: row.scope_ref,
    etag: row.etag,
    input: row.input,
  };
  const [state, action, pending] = useActionState(
    changeSetting.bind(null, target),
    INITIAL,
  );
  const mayChange = row.allowed_actions.includes("change");

  return (
    <>
      <SheetHeader className="pr-12">
        <SheetTitle className="text-lg">{rowTitle(row)}</SheetTitle>
        <SheetDescription>
          {row.description}
          {row.note
            ? ` ${row.note}: it can be set now and works once built.`
            : ""}
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-8 overflow-y-auto px-4 pb-8">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">In force</dt>
          <dd className="tabular-nums" data-testid="setting-in-force">
            {row.display}
            {row.is_default ? (
              <span className="text-muted-foreground"> (starting value)</span>
            ) : null}
          </dd>
          <dt className="text-muted-foreground">Basis</dt>
          <dd>{row.basis}</dd>
        </dl>

        {mayChange ? (
          <section aria-labelledby="change-heading">
            <h3 id="change-heading" className="title-sub mb-3">
              Change it
            </h3>
            <p
              role="status"
              className="mb-3 text-sm"
              data-testid="setting-saved"
            >
              {state.status === "success" ? state.message : ""}
            </p>
            {/* A new value in force starts a fresh form from it. */}
            <ActionForm
              key={row.etag}
              action={action}
              state={state}
              pending={pending}
              schema={settingSchema(row.input)}
              defaultValues={settingDefaults(row)}
              labels={settingLabels(row)}
              submitLabel="Save change"
              pendingLabel="Saving…"
              aria-labelledby="change-heading"
            >
              <ValueField row={row} />
              <HiddenField name="scope_ref" />
              <TextareaField
                name="reason"
                required
                maxLength={REASON_MAX}
                rows={3}
                description="Kept with the change and in the audit log."
              />
            </ActionForm>
          </section>
        ) : null}

        <section aria-labelledby="history-heading">
          <h3 id="history-heading" className="title-sub mb-2">
            History
          </h3>
          <History history={history} />
        </section>
      </div>
    </>
  );
}

function ValueField({ row }: { row: SettingRow }) {
  switch (row.input) {
    case "date_range":
      return (
        <>
          <TextField
            name="value.opens"
            type="date"
            description="Leave both dates blank to clear the window."
          />
          <TextField name="value.closes" type="date" />
        </>
      );
    case "weekdays":
      return (
        <ChoicesField
          name="value"
          choices={WEEKDAYS}
          description="Days that are not working days."
        />
      );
    case "dates":
      return (
        <TextareaField
          name="value"
          rows={6}
          dir="ltr"
          description="One date per line, written as 2027-03-23."
        />
      );
    case "on_off":
      return <ChoiceField name="value" required choices={ON_OFF} />;
    default:
      return (
        <TextField
          name="value"
          required
          inputMode={row.input === "percent" ? "decimal" : "numeric"}
          autoComplete="off"
          className="sm:max-w-40"
        />
      );
  }
}

function History({ history }: { history: SettingChangeRecord[] | null }) {
  if (history === null) {
    return (
      <div className="flex flex-col gap-2" aria-label="Loading history">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    );
  }
  if (history.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        No changes yet: the starting value applies.
      </p>
    );
  }
  return (
    <ol className="border-border divide-border divide-y border-y text-sm">
      {history.map((change) => (
        <li key={change.valid_from} className="flex flex-col gap-0.5 py-2.5">
          <span className="font-medium tabular-nums">{change.display}</span>
          <span className="text-muted-foreground">
            <span dir="auto">{change.changed_by.display_name}</span>,{" "}
            <span className="tabular-nums">
              {formatDateTime(change.valid_from)}
            </span>
          </span>
          {change.reason ? <span dir="auto">{change.reason}</span> : null}
        </li>
      ))}
    </ol>
  );
}
