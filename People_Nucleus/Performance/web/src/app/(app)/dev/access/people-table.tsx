"use client";

import { ArrowRight } from "lucide-react";
import { useMemo, useRef, useState, useTransition } from "react";

import { actAs } from "@/app/actions";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { VenetianLoader } from "@/components/loaders/venetian-loader";
import { PersonAvatar } from "@/components/people/person-avatar";
import { RoleList } from "@/components/people/role-list";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { components } from "@/lib/api/schema";
import { roleSummary } from "@/lib/people";

type PersonSummary = components["schemas"]["PersonSummary"];
type Row = PersonSummary & { roles: string[] };

export function PeopleTable({
  people,
  rolesByRef,
  currentRef,
}: {
  people: PersonSummary[];
  rolesByRef: Record<string, string[]>;
  currentRef: string;
}) {
  const [openRef, setOpenRef] = useState<string | null>(null);
  // The panel may be opened from the row (mouse) or the name (keyboard);
  // either way focus goes back to that person's name when it closes.
  const lastOpened = useRef<string | null>(null);
  const openPerson = (personRef: string) => {
    lastOpened.current = personRef;
    setOpenRef(personRef);
  };
  const [pending, startTransition] = useTransition();

  const rows: Row[] = useMemo(
    () =>
      people.map((person) => ({
        ...person,
        roles: rolesByRef[person.person_ref] ?? ["employee"],
      })),
    [people, rolesByRef],
  );
  const open = rows.find((row) => row.person_ref === openRef) ?? null;

  const columns: DataTableColumn<Row>[] = useMemo(
    () => [
      {
        accessorKey: "display_name",
        header: "Name",
        cell: ({ row, getValue }) => (
          <button
            type="button"
            data-person-ref={row.original.person_ref}
            onClick={(event) => {
              event.stopPropagation();
              openPerson(row.original.person_ref);
            }}
            className="focus-visible:ring-ring/50 -mx-1 rounded-sm px-1 text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3"
            dir="auto"
          >
            {getValue<string>()}
          </button>
        ),
      },
      {
        id: "roles",
        accessorFn: (row) => roleSummary(row.roles),
        header: "Roles",
        cell: ({ getValue }) => (
          <span className="text-muted-foreground">{getValue<string>()}</span>
        ),
      },
      {
        accessorKey: "unit_name",
        header: "Unit",
      },
    ],
    [],
  );

  return (
    <>
      <DataTable
        columns={columns}
        data={rows}
        caption="People whose goals you can see"
        searchLabel="Search people"
        emptyMessage="You can see no one's goals, not even your own. Check the access map."
        getRowId={(row) => row.person_ref}
        chips={{ label: "Filter by unit", value: (row) => row.unit_name }}
        onRowClick={(row) => openPerson(row.person_ref)}
        selectedRowId={openRef ?? undefined}
      />

      <Sheet
        open={open !== null}
        onOpenChange={(value) => !value && setOpenRef(null)}
      >
        <SheetContent
          className="data-[side=right]:w-full data-[side=right]:sm:max-w-md"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            document
              .querySelector<HTMLElement>(
                `[data-person-ref="${lastOpened.current}"]`,
              )
              ?.focus();
          }}
        >
          {open ? (
            <>
              <SheetHeader className="gap-3 pr-12">
                <PersonAvatar name={open.display_name} size="lg" />
                <div>
                  <SheetTitle className="text-lg" dir="auto">
                    {open.display_name}
                  </SheetTitle>
                  <SheetDescription>
                    <span className="font-mono text-xs">{open.person_ref}</span>{" "}
                    in {open.unit_name}
                  </SheetDescription>
                </div>
              </SheetHeader>
              <div className="overflow-y-auto px-4">
                <h3 className="title-sub mb-2">
                  Roles and what each lets them see
                </h3>
                <RoleList roles={open.roles} />
              </div>
              <SheetFooter className="border-border border-t">
                {open.person_ref === currentRef ? (
                  <p className="text-muted-foreground text-sm">
                    You are acting as this person.
                  </p>
                ) : (
                  <Button
                    size="lg"
                    className="h-11 sm:h-9"
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        await actAs(open.person_ref);
                        setOpenRef(null);
                      })
                    }
                  >
                    {pending ? (
                      <VenetianLoader label="Switching person" />
                    ) : null}
                    Act as {open.display_name}
                    {pending ? null : <ArrowRight aria-hidden />}
                  </Button>
                )}
              </SheetFooter>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
