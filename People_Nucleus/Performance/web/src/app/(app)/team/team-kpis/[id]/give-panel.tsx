"use client";

import { createContext, use, useActionState, useMemo, useState } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import { ActionForm, TextField } from "@/components/forms/form";
import { Button } from "@/components/ui/button";
import type { components } from "@/lib/api/schema";
import { initialFormState } from "@/lib/forms";
import { GIVE_LABELS, giveSchema, type Candidate } from "@/lib/team-kpis";

import { giveTeamKpi, type GiveFormState } from "../actions";

type Selection = {
  selected: ReadonlySet<string>;
  toggle: (ref: string, on: boolean) => void;
};

// The ticked people live outside the table's columns, so ticking one does not
// rebuild the table (and lose its search or sort).
const SelectionContext = createContext<Selection | null>(null);

function PickCell({ candidate }: { candidate: Candidate }) {
  const selection = use(SelectionContext)!;
  if (candidate.already_given) {
    return <span className="text-muted-foreground text-xs">Has it</span>;
  }
  // The label is the tap target: 44 px on a touch screen around a small box.
  return (
    <label
      className="-m-3 inline-flex cursor-pointer items-center justify-center p-3 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      onClick={(event) => event.stopPropagation()}
    >
      <input
        type="checkbox"
        aria-label={`Give to ${candidate.display_name}`}
        checked={selection.selected.has(candidate.person_ref)}
        onChange={(event) =>
          selection.toggle(candidate.person_ref, event.target.checked)
        }
        className="accent-brand size-5 cursor-pointer md:size-4"
      />
    </label>
  );
}

/**
 * Give the team KPI to many people in one action (R-01). Tick people from the
 * creator's line or unit, set one weight, give. Each person gets their own
 * KPI, submitted, for their line manager to agree (DM-04). The weight limits
 * are checked by the backend (P-01, run-time settings).
 */
export function GivePanel({
  teamKpiId,
  candidates,
}: {
  teamKpiId: string;
  candidates: Candidate[];
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [state, action, pending] = useActionState(
    giveTeamKpi.bind(null, teamKpiId),
    initialFormState({ weight_percent: "" }) as GiveFormState,
  );
  const open = candidates.filter((c) => !c.already_given);

  const selection: Selection = useMemo(
    () => ({
      selected,
      toggle: (ref, on) =>
        setSelected((current) => {
          const next = new Set(current);
          if (on) next.add(ref);
          else next.delete(ref);
          return next;
        }),
    }),
    [selected],
  );

  const columns: DataTableColumn<Candidate>[] = useMemo(
    () => [
      {
        id: "pick",
        header: "Give",
        enableSorting: false,
        cell: ({ row }) => <PickCell candidate={row.original} />,
      },
      {
        accessorKey: "display_name",
        header: "Name",
        cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
      },
      {
        id: "manager",
        accessorFn: (row) => row.manager?.display_name ?? "",
        header: "Line manager",
        cell: ({ getValue }) => (
          <span className="text-muted-foreground" dir="auto">
            {getValue<string>()}
          </span>
        ),
      },
      {
        id: "unit",
        accessorFn: (row) => row.unit_name ?? "",
        header: "Unit",
      },
    ],
    [],
  );

  const result = state.status === "success" ? state.result : undefined;

  return (
    <section aria-labelledby="give-heading" className="mb-10">
      <h2 id="give-heading" className="title-section">
        Give it to people
      </h2>

      {candidates.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          There is nobody in your line or unit to give it to.
        </p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-11 md:h-8"
              disabled={open.length === 0}
              onClick={() =>
                setSelected(new Set(open.map((c) => c.person_ref)))
              }
            >
              Tick everyone who does not have it ({open.length})
            </Button>
            {selected.size > 0 ? (
              <Button
                type="button"
                variant="ghost"
                className="h-11 md:h-8"
                onClick={() => setSelected(new Set())}
              >
                Clear
              </Button>
            ) : null}
          </div>
          <SelectionContext value={selection}>
            <DataTable
              columns={columns}
              data={candidates}
              caption="People you can give it to"
              searchLabel="Search people"
              emptyMessage="Nobody to give it to."
              getRowId={(row) => row.person_ref}
              chips={{
                label: "Filter by line manager",
                value: (row) => row.manager?.display_name ?? "",
              }}
            />
          </SelectionContext>

          <div className="mt-6">
            <p
              className="mb-4 text-sm"
              aria-live="polite"
              data-testid="selected-count"
            >
              {selected.size === 0
                ? "Nobody ticked yet."
                : `${selected.size} ${selected.size === 1 ? "person" : "people"} ticked.`}
            </p>
            <ActionForm
              action={(formData) => {
                action(formData);
                setSelected(new Set());
              }}
              state={state}
              pending={pending}
              schema={giveSchema}
              defaultValues={{ weight_percent: state.values.weight_percent }}
              labels={GIVE_LABELS}
              submitLabel="Give team KPI"
              pendingLabel="Giving…"
              aria-labelledby="give-heading"
            >
              {[...selected].map((ref) => (
                <input key={ref} type="hidden" name="person_refs" value={ref} />
              ))}
              <TextField
                name="weight_percent"
                required
                inputMode="decimal"
                autoComplete="off"
                className="sm:max-w-32"
                description="Its share of each person's KPIs. The limits in force apply."
              />
            </ActionForm>
          </div>
        </>
      )}

      {result && result.refused.length > 0 ? (
        <div
          className="border-border mt-4 rounded-lg border px-4 py-3"
          role="status"
        >
          <p className="text-sm font-medium">Not given to</p>
          <ul className="text-muted-foreground mt-1 text-sm">
            {result.refused.map((r) => (
              <li key={r.person.person_ref}>
                <span dir="auto">{r.person.display_name}</span>: {r.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

type Given = components["schemas"]["GivenKpi"];

const STATUS_TEXT: Record<string, string> = {
  drafted: "Drafted",
  submitted: "Waiting for agreement",
  agreed: "Agreed",
  active: "Active",
  closed: "Closed",
};

/** Who has it: one row per person, their KPI's state as words. */
export function GivenList({ given }: { given: Given[] }) {
  const columns: DataTableColumn<Given>[] = useMemo(
    () => [
      {
        id: "person",
        accessorFn: (row) => row.person.display_name,
        header: "Person",
        cell: ({ getValue }) => <span dir="auto">{getValue<string>()}</span>,
      },
      {
        id: "status",
        accessorFn: (row) => STATUS_TEXT[row.status] ?? row.status,
        header: "State",
      },
      {
        accessorKey: "weight_percent",
        header: "Weight",
        cell: ({ getValue }) => (
          <span className="tabular-nums">{getValue<string>()}%</span>
        ),
      },
    ],
    [],
  );
  return (
    <section aria-labelledby="given-heading">
      <h2 id="given-heading" className="title-section mb-3">
        Who has it
      </h2>
      <DataTable
        columns={columns}
        data={given}
        caption="People who have this team KPI"
        emptyMessage="Nobody has it yet."
        getRowId={(row) => row.kpi_id}
      />
    </section>
  );
}
