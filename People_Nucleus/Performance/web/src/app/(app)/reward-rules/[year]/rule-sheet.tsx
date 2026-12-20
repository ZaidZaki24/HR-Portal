"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";

import {
  ActionForm,
  SelectField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { initialFormState } from "@/lib/forms";
import { formatDateTime } from "@/lib/format";
import {
  editorDefaults,
  editorLabels,
  editorSchema,
  REASON_MAX,
  SPECS,
  startingRowCounts,
  type Column,
  type Rule,
  type RuleVersion,
} from "@/lib/reward-rules";

import { changeRule, type PlanFormState } from "../actions";

const INITIAL: PlanFormState = initialFormState({});

/**
 * One rule opened from the year's page (?open=): for Rewards in a draft
 * year, the editor; for everyone who may read it, its versions.
 */
export function RuleSheet({
  year,
  rule,
  history,
}: {
  year: number;
  rule: Rule | null;
  history: RuleVersion[];
}) {
  const router = useRouter();
  return (
    <Sheet
      open={rule !== null}
      onOpenChange={(value) =>
        !value && router.replace(`/reward-rules/${year}`, { scroll: false })
      }
    >
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-2xl">
        {rule ? (
          <>
            <SheetHeader className="pr-12">
              <SheetTitle className="text-lg">{rule.label}</SheetTitle>
              <SheetDescription>
                Plan year {year}
                {rule.version_no
                  ? `, version ${rule.version_no} in force`
                  : ", not set yet"}
                .
              </SheetDescription>
            </SheetHeader>
            <div className="flex flex-col gap-8 overflow-y-auto px-4 pb-8">
              {rule.allowed_actions.includes("change") ? (
                <RuleEditor key={rule.etag} year={year} rule={rule} />
              ) : null}
              <section aria-labelledby="versions-heading">
                <h3 id="versions-heading" className="title-sub mb-2">
                  Versions
                </h3>
                {history.length === 0 ? (
                  <p className="text-muted-foreground text-sm">None yet.</p>
                ) : (
                  <ol className="border-border divide-border divide-y border-y text-sm">
                    {history.map((version) => (
                      <li
                        key={version.version_no}
                        className="flex flex-col gap-0.5 py-2.5"
                      >
                        <span className="font-medium">
                          Version {version.version_no}
                        </span>
                        <span className="text-muted-foreground">
                          <span dir="auto">
                            {version.created_by.display_name}
                          </span>
                          ,{" "}
                          <span className="tabular-nums">
                            {formatDateTime(version.created_at)}
                          </span>
                        </span>
                        <span dir="auto">{version.reason}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function Cell({ name, column }: { name: string; column: Column }) {
  if (column.kind === "choice") {
    return (
      <SelectField
        name={name}
        required={column.required}
        placeholder="Not set"
        groups={[{ label: column.label, choices: column.choices ?? [] }]}
      />
    );
  }
  return (
    <TextField
      name={name}
      required={column.required}
      inputMode={column.kind === "number" ? "decimal" : undefined}
      autoComplete="off"
      dir="auto"
    />
  );
}

/**
 * The rule's new version: every value as typed, a reason, sent as one
 * change. A row with every cell cleared is removed; "Add a row" offers
 * another blank one. The backend checks every value and sum.
 */
function RuleEditor({ year, rule }: { year: number; rule: Rule }) {
  const spec = SPECS[rule.kind];
  const [counts, setCounts] = useState(() =>
    startingRowCounts(rule.kind, rule.content),
  );
  const [defaults] = useState(() =>
    editorDefaults(rule.kind, rule.content, counts),
  );
  const [state, action, pending] = useActionState(
    changeRule.bind(null, { year, kind: rule.kind, etag: rule.etag }),
    INITIAL,
  );

  return (
    <section aria-labelledby="change-heading">
      <h3 id="change-heading" className="title-sub mb-3">
        New version
      </h3>
      <ActionForm
        action={action}
        state={state}
        pending={pending}
        schema={editorSchema}
        defaultValues={defaults}
        labels={editorLabels(rule.kind, counts)}
        submitLabel="Save new version"
        pendingLabel="Saving…"
        aria-labelledby="change-heading"
        className="max-w-none"
      >
        <input type="hidden" name="row_counts" value={JSON.stringify(counts)} />
        {spec.scalars.map((scalar) => (
          <Cell
            key={scalar.key}
            name={`content.${scalar.key}`}
            column={scalar}
          />
        ))}
        {spec.lists.map((list) => (
          <fieldset key={list.path} className="flex flex-col gap-3">
            <legend className="title-sub mb-1 text-sm">{list.title}</legend>
            {Array.from({ length: counts[list.path] ?? 0 }, (_, i) => (
              <div
                key={i}
                role="group"
                aria-label={`${list.title}, row ${i + 1}`}
                className="border-border grid gap-3 rounded-lg border p-3 sm:grid-cols-2"
              >
                {list.columns.map((column) => (
                  <Cell
                    key={column.key}
                    name={`content.${list.path}.${i}.${column.key}`}
                    column={column}
                  />
                ))}
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              className="h-10 self-start md:h-9"
              onClick={() =>
                setCounts((now) => ({
                  ...now,
                  [list.path]: (now[list.path] ?? 0) + 1,
                }))
              }
            >
              Add a row to {list.title.toLowerCase()}
            </Button>
          </fieldset>
        ))}
        <TextareaField
          name="reason"
          required
          maxLength={REASON_MAX}
          rows={3}
          description="Kept with the version and in the audit log. To remove a row, clear it."
          essential
        />
      </ActionForm>
    </section>
  );
}
