"use client";

import { useMemo, useRef, useState } from "react";

import { DataTable, type DataTableColumn } from "@/components/data-table";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { heatLevel, type StretchTeam } from "@/lib/views";

const LEVEL_CLASS = [
  "bg-secondary text-muted-foreground", // no KPIs counted yet
  "bg-secondary text-foreground", // none on stretch
  "bg-brand-tint text-brand-strong",
  "bg-brand/30 text-foreground",
  "bg-brand text-primary-foreground",
] as const;

/** A share as a cell: the number always written, colour only adding to it. */
function ShareCell({ share }: { share: string | null }) {
  return (
    <span
      className={cn(
        "inline-flex min-w-20 justify-center rounded-full px-2 py-1 text-sm font-medium tabular-nums",
        LEVEL_CLASS[heatLevel(share)],
      )}
    >
      {share === null ? "No KPIs" : formatPercent(share)}
    </span>
  );
}

function teamId(team: StretchTeam): string {
  return team.manager.person_ref;
}

export function HeatTable({ teams }: { teams: StretchTeam[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const opener = useRef<string | null>(null);
  const open = teams.find((t) => teamId(t) === openId) ?? null;

  const columns: DataTableColumn<StretchTeam>[] = useMemo(
    () => [
      {
        id: "team",
        accessorFn: (row) => row.manager.display_name,
        header: "Team of",
        cell: ({ row, getValue }) => (
          <span className="flex flex-col">
            <button
              type="button"
              data-team={teamId(row.original)}
              onClick={(event) => {
                event.stopPropagation();
                opener.current = teamId(row.original);
                setOpenId(teamId(row.original));
              }}
              className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3"
              dir="auto"
            >
              {getValue<string>()}
            </button>
            <span className="text-muted-foreground text-xs">
              {row.original.unit_name}
            </span>
          </span>
        ),
      },
      {
        id: "share",
        accessorFn: (row) =>
          row.share_percent === null ? -1 : Number(row.share_percent),
        header: "Weight on stretch",
        cell: ({ row }) => <ShareCell share={row.original.share_percent} />,
      },
      {
        id: "spread",
        accessorFn: (row) => row.people_with_stretch,
        header: "People with stretch",
        cell: ({ row }) => (
          <span className="tabular-nums">
            {row.original.people_with_stretch} of {row.original.people_count}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <>
      <DataTable
        columns={columns}
        data={teams}
        caption="Stretch by team"
        searchLabel={teams.length > 8 ? "Search teams" : undefined}
        emptyMessage="No teams."
        getRowId={teamId}
        chips={
          new Set(teams.map((t) => t.unit_name)).size > 1
            ? { label: "Filter by unit", value: (row) => row.unit_name ?? "" }
            : undefined
        }
        onRowClick={(row) => {
          opener.current = teamId(row);
          setOpenId(teamId(row));
        }}
        selectedRowId={openId ?? undefined}
      />
      <Sheet
        open={open !== null}
        onOpenChange={(value) => !value && setOpenId(null)}
      >
        <SheetContent
          className="data-[side=right]:w-full data-[side=right]:sm:max-w-md"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            document
              .querySelector<HTMLElement>(
                `[data-team="${CSS.escape(opener.current ?? "")}"]`,
              )
              ?.focus();
          }}
        >
          {open ? (
            <>
              <SheetHeader className="pr-12">
                <SheetTitle className="text-lg" dir="auto">
                  Team of {open.manager.display_name}
                </SheetTitle>
                <SheetDescription>
                  {open.people_with_stretch} of {open.people_count} people have
                  weight on stretch. The team as a whole:{" "}
                  {open.share_percent === null
                    ? "no KPIs counted yet"
                    : formatPercent(open.share_percent)}
                  .
                </SheetDescription>
              </SheetHeader>
              <ul className="divide-border border-border mx-4 divide-y border-y">
                {open.people.map((person) => (
                  <li
                    key={person.person.person_ref}
                    className="flex items-center justify-between gap-3 py-2.5"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-sm" dir="auto">
                        {person.person.display_name}
                      </span>
                      <span className="text-muted-foreground text-xs tabular-nums">
                        {person.on_stretch_percent}% of {person.weight_percent}%
                        on stretch
                      </span>
                    </span>
                    <ShareCell share={person.share_percent} />
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
