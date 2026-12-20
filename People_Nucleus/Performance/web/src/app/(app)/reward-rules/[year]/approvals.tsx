"use client";

import { useActionState } from "react";
import { z } from "zod";

import { ActionForm, ChoiceField, TextField } from "@/components/forms/form";
import { requiredChoice, requiredDate, requiredText } from "@/lib/form-rules";
import { initialFormState } from "@/lib/forms";
import { formatDateTime, formatDay } from "@/lib/format";
import {
  APPROVAL_STATE_LABELS,
  BODIES,
  bodyLabel,
  ITEMS,
  REFERENCE_MAX,
  type PlanYear,
} from "@/lib/reward-rules";

import { recordApproval, type PlanFormState } from "../actions";

const SCHEMA = z.object({
  item: requiredChoice([
    "bonus_framework",
    "scorecards",
    "salary_review_budget",
  ]),
  body: requiredChoice(["people_committee", "cpo", "cfo"]),
  reference: requiredText(REFERENCE_MAX),
  approved_on: requiredDate(),
});
const INITIAL: PlanFormState = initialFormState({
  item: "",
  body: "",
  reference: "",
  approved_on: "",
});

/**
 * The year's three approvals (R-03; Developer BRD 5.4 *): who gave each, its
 * reference and date, as Rewards recorded them; one goes out of date when a
 * rule it covered changes. Rewards records them in a draft year.
 */
export function Approvals({ planYear }: { planYear: PlanYear }) {
  const approvals = planYear.approvals ?? [];
  const ruleLabels = Object.fromEntries(
    planYear.rules.map((rule) => [rule.kind, rule.label.toLowerCase()]),
  );
  const canRecord = planYear.allowed_actions.includes("record_approval");
  const [state, action, pending] = useActionState(
    recordApproval.bind(null, planYear.plan_year),
    INITIAL,
  );

  return (
    <section aria-labelledby="approvals-heading" className="mt-10">
      <h2 id="approvals-heading" className="title-section mb-3">
        Approvals
      </h2>
      <ul className="border-border divide-border max-w-2xl divide-y border-y text-sm">
        {approvals.map((a) => (
          <li
            key={a.item}
            className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
            data-testid={`approval-${a.item}`}
          >
            <span className="font-medium">{a.label}</span>
            <span className="text-muted-foreground sm:text-right">
              <span className="text-foreground">
                {APPROVAL_STATE_LABELS[a.state]}
              </span>
              {a.body && a.approved_on ? (
                <>
                  {" · "}
                  {bodyLabel(a.body)}, {formatDay(a.approved_on)}
                  {" · "}
                  <span dir="auto">{a.reference}</span>
                </>
              ) : null}
              {a.recorded_by && a.recorded_at ? (
                <span className="block text-xs">
                  Recorded by{" "}
                  <span dir="auto">{a.recorded_by.display_name}</span>,{" "}
                  {formatDateTime(a.recorded_at)}
                </span>
              ) : null}
              {a.out_of_date.length > 0 ? (
                <span className="block text-xs">
                  Changed since:{" "}
                  {a.out_of_date.map((k) => ruleLabels[k] ?? k).join(", ")}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {canRecord ? (
        <div className="mt-6">
          <h3 id="record-heading" className="title-sub mb-3">
            Record an approval
          </h3>
          <ActionForm
            action={action}
            state={state}
            pending={pending}
            schema={SCHEMA}
            labels={{
              item: "What was approved",
              body: "Approved by",
              reference: "Reference",
              approved_on: "Approved on",
            }}
            submitLabel="Record approval"
            pendingLabel="Recording…"
            aria-labelledby="record-heading"
          >
            <ChoiceField name="item" required choices={ITEMS} />
            <ChoiceField name="body" required choices={BODIES} />
            <TextField
              name="reference"
              required
              maxLength={REFERENCE_MAX}
              autoComplete="off"
              dir="auto"
              description="As written in the minutes or the approval."
            />
            <TextField
              name="approved_on"
              required
              type="date"
              className="sm:max-w-48"
            />
          </ActionForm>
        </div>
      ) : null}
    </section>
  );
}
