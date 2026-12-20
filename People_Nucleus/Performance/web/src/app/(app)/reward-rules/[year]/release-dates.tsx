"use client";

import { useActionState } from "react";

import {
  ActionForm,
  ChoiceField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import { formatDateTime, formatDay } from "@/lib/format";
import { initialFormState } from "@/lib/forms";
import {
  RELEASE_KIND_LABELS,
  RELEASE_KINDS,
  RELEASE_LABELS,
  releaseSchema,
  releaseText,
  type ReleaseDates as Dates,
  type ReleaseValues,
} from "@/lib/pay";

import { setReleaseDate, type ReleaseState } from "../../pay/actions";

/**
 * The CPO's release dates of the plan year (plain BRD section 12; A-179):
 * ratings and pay are hidden from employees until these dates. Everyone may
 * read them; the CPO sets or moves them with a reason, and every change is
 * kept. Released or not is the API's answer, never worked out here.
 */
export function ReleaseDates({ dates }: { dates: Dates }) {
  return (
    <section aria-labelledby="release-heading" className="mt-10">
      <h2 id="release-heading" className="title-section mb-1">
        Release dates
      </h2>
      <p className="text-muted-foreground mb-3 text-sm">
        Employees see their own rating and pay for {dates.plan_year} only from
        these dates.
      </p>
      <dl
        className="border-border divide-border mb-6 max-w-2xl divide-y border-y text-sm"
        data-testid="release-dates"
      >
        {RELEASE_KINDS.map((kind) => (
          <div
            key={kind}
            className="flex flex-wrap items-baseline gap-x-6 py-2.5"
          >
            <dt className="text-muted-foreground w-20">
              {RELEASE_KIND_LABELS[kind]}
            </dt>
            <dd className="font-medium tabular-nums">
              {releaseText(
                dates[kind],
                kind === "pay" ? dates.pay_released : dates.ratings_released,
              )}
            </dd>
          </div>
        ))}
      </dl>
      {dates.can_set ? <ReleaseForm planYear={dates.plan_year} /> : null}
      {dates.history.length > 0 ? (
        <details className="mt-6 max-w-2xl text-sm">
          <summary className="focus-visible:ring-ring/50 min-h-11 cursor-pointer rounded-sm outline-none focus-visible:ring-3 md:min-h-8">
            Every change ({dates.history.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {dates.history.map((row) => (
              <li key={`${row.kind}/${row.set_at}`} className="flex flex-col">
                <span className="tabular-nums">
                  {RELEASE_KIND_LABELS[row.kind]}: {formatDay(row.release_on)}
                </span>
                <span className="text-muted-foreground">
                  <span dir="auto">{row.set_by.display_name}</span>,{" "}
                  <span className="tabular-nums">
                    {formatDateTime(row.set_at)}
                  </span>
                  : <span dir="auto">{row.reason}</span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function ReleaseForm({ planYear }: { planYear: number }) {
  const [state, action, pending] = useActionState(
    setReleaseDate.bind(null, planYear),
    initialFormState({
      kind: "",
      release_on: "",
      reason: "",
    } satisfies ReleaseValues) as ReleaseState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={releaseSchema}
      labels={RELEASE_LABELS}
      submitLabel="Save the date"
      pendingLabel="Saving…"
      aria-label="Set a release date"
      className="max-w-xl"
    >
      <ChoiceField
        name="kind"
        required
        choices={RELEASE_KINDS.map((value) => ({
          value,
          label: RELEASE_KIND_LABELS[value],
        }))}
      />
      <TextField
        name="release_on"
        type="date"
        required
        className="sm:max-w-48"
      />
      <TextareaField name="reason" required />
    </ActionForm>
  );
}
