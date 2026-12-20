"use client";

import { useActionState, useState, useTransition } from "react";
import { z } from "zod";

import { ActionForm, TextareaField } from "@/components/forms/form";
import { Button } from "@/components/ui/button";
import { requiredText } from "@/lib/form-rules";
import { initialFormState } from "@/lib/forms";
import { REASON_MAX, type PlanYear } from "@/lib/reward-rules";
import { cn } from "@/lib/utils";

import {
  approvePlanYear,
  reopenPlanYear,
  type ActionResult,
  type PlanFormState,
} from "../actions";

const REOPEN_SCHEMA = z.object({ reason: requiredText(REASON_MAX) });
const INITIAL: PlanFormState = initialFormState({ reason: "" });

/**
 * What stands in the way of the CPO's approval, and the actions the API
 * offers: the CPO approves a draft year (R-03), with an in-page
 * confirmation; Rewards reopens an approved one with a reason (A-156).
 */
export function YearActions({ planYear }: { planYear: PlanYear }) {
  const canApprove = planYear.allowed_actions.includes("approve");
  const canReopen = planYear.allowed_actions.includes("reopen");
  // Shown to whoever sees the approvals (blockers is null for anyone else).
  const blockers = planYear.blockers ?? [];
  if (!canApprove && !canReopen && planYear.blockers === null) return null;

  return (
    <section
      aria-labelledby="year-actions-heading"
      className="glass flex max-w-2xl flex-col gap-3 rounded-2xl border p-5 sm:p-6"
      data-testid="year-actions"
    >
      <h2 id="year-actions-heading" className="title-section">
        {planYear.status === "approved" ? "Approved" : "Approval"}
      </h2>
      {planYear.status === "draft" ? (
        blockers.length > 0 ? (
          <>
            <p className="text-sm">
              The CPO can approve {planYear.plan_year} once these are done:
            </p>
            <ul
              className="flex list-disc flex-col gap-0.5 pl-5 text-sm"
              data-testid="blockers"
            >
              {blockers.map((b) => (
                <li key={`${b.field}-${b.code}`}>{b.message}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-sm">
            Every rule is set and the three approvals are recorded.
          </p>
        )
      ) : (
        <p className="text-muted-foreground text-sm">
          Its rules are frozen. Reopening takes it back to draft; the approvals
          are then needed again.
        </p>
      )}
      {canApprove ? <Approve year={planYear.plan_year} /> : null}
      {canReopen ? <Reopen year={planYear.plan_year} /> : null}
    </section>
  );
}

function Approve({ year }: { year: number }) {
  const [confirming, setConfirming] = useState(false);
  const [outcome, setOutcome] = useState<ActionResult | null>(null);
  const [pending, startTransition] = useTransition();

  function approve() {
    startTransition(async () => {
      const answer = await approvePlanYear(year);
      setOutcome(answer);
      if (answer.ok) setConfirming(false);
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {confirming ? (
        <>
          <p className="text-sm">
            Approving freezes {year}&apos;s rules. A change after it needs
            Rewards to reopen the year and the approvals again.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              className="h-11 md:h-9"
              disabled={pending}
              onClick={approve}
            >
              {pending ? "Approving…" : `Approve plan year ${year}`}
            </Button>
            <Button
              variant="outline"
              className="h-11 md:h-9"
              disabled={pending}
              onClick={() => setConfirming(false)}
            >
              Not yet
            </Button>
          </div>
        </>
      ) : (
        <Button
          className="h-11 self-start md:h-9"
          onClick={() => setConfirming(true)}
        >
          Approve
        </Button>
      )}
      <div
        role={outcome && !outcome.ok ? "alert" : "status"}
        className={cn(
          "text-sm empty:hidden",
          outcome && !outcome.ok && "text-destructive",
        )}
      >
        {outcome ? (
          <>
            {outcome.message}
            {outcome.details?.length ? (
              <ul className="mt-1 list-disc pl-5">
                {outcome.details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

function Reopen({ year }: { year: number }) {
  const [state, action, pending] = useActionState(
    reopenPlanYear.bind(null, year),
    INITIAL,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={REOPEN_SCHEMA}
      labels={{ reason: "Why reopen it" }}
      submitLabel="Reopen"
      pendingLabel="Reopening…"
      aria-label={`Reopen plan year ${year}`}
    >
      <TextareaField name="reason" required maxLength={REASON_MAX} rows={2} />
    </ActionForm>
  );
}
