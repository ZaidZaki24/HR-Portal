"use client";

import { useActionState, useState, useTransition } from "react";
import { z } from "zod";

import {
  ActionForm,
  ChoiceField,
  ChoicesField,
  TextareaField,
  TextField,
} from "@/components/forms/form";
import { VoluteLoader } from "@/components/loaders/volute-loader";
import { Button } from "@/components/ui/button";
import {
  ACTION_MAX,
  ACTION_SLOTS,
  SUMMARY_LABELS,
  summaryDefaults,
  summarySchema,
  TEXT_MAX,
  type CheckIn,
} from "@/lib/check-ins";
import { draftAsSummary, type SummaryDraft } from "@/lib/feedback-agent";
import { optionalText, requiredDate, requiredText } from "@/lib/form-rules";
import { initialFormState, type FormState } from "@/lib/forms";
import { confidenceText, providerText } from "@/lib/goal-agent";

import {
  answerSummary,
  draftSummary,
  rejectSummaryDraft,
  rescheduleCheckIn,
  sendSummary,
  stepCheckIn,
  type Step,
  type StepState,
  type SummaryState,
  type AnswerState,
  type TimesState,
} from "./actions";

/** What the backend said, in one line: its message and each field's. */
function refusal(state: FormState): string {
  const fields = Object.values(state.fieldErrors).flat();
  return [state.message, ...fields].filter(Boolean).join(" ");
}

const NO_VALUES = initialFormState({}) as StepState;

/** A move that needs no answers. The backend's answer shows beside the button. */
export function StepButton({
  checkInId,
  step,
  label,
  pendingLabel,
  variant = "default",
}: {
  checkInId: string;
  step: Step;
  label: string;
  pendingLabel: string;
  variant?: "default" | "outline";
}) {
  const [state, action, pending] = useActionState(
    stepCheckIn.bind(null, checkInId, step),
    NO_VALUES,
  );
  return (
    <form action={action} className="flex flex-col gap-2">
      <Button
        type="submit"
        variant={variant}
        disabled={pending}
        className="h-11 px-4 sm:self-start md:h-9"
      >
        {pending ? pendingLabel : label}
      </Button>
      <p
        role="status"
        data-testid={`${step}-result`}
        className={
          state.status === "error" ? "text-destructive text-sm" : "text-sm"
        }
      >
        {state.status === "idle" ? "" : refusal(state)}
      </p>
    </form>
  );
}

const clock = () =>
  requiredText(5).refine((text) => /^([01]\d|2[0-3]):[0-5]\d$/.test(text), {
    message: "Enter a time such as 14:30.",
  });
const timesSchema = z.object({
  day: requiredDate(),
  start: clock(),
  end: clock(),
});
const TIMES_LABELS = {
  day: "New day",
  start: "Starts (Pakistan time)",
  end: "Ends (Pakistan time)",
} as const;

/** One-click reschedule (FBK-04 *): a new day and time; the invite moves. */
export function RescheduleForm({ checkInId }: { checkInId: string }) {
  const [state, action, pending] = useActionState(
    rescheduleCheckIn.bind(null, checkInId),
    initialFormState({ day: "", start: "", end: "" }) as TimesState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={timesSchema}
      labels={TIMES_LABELS}
      submitLabel="Move the check-in"
      pendingLabel="Moving…"
      aria-label="Reschedule"
      className="max-w-xl"
    >
      <TextField name="day" type="date" required className="sm:max-w-48" />
      <TextField name="start" type="time" required className="sm:max-w-40" />
      <TextField name="end" type="time" required className="sm:max-w-40" />
    </ActionForm>
  );
}

/**
 * The summary the organiser sends (section 6): what went well, what to
 * improve, actions with an owner and a date, each person's own words where
 * they disagree, and the KPIs it relates to. Sent again after a comment, it
 * starts from the last version (A-32).
 *
 * With a consented transcript, the Feedback Agent drafts it on request
 * (section 11; A-75): the draft fills the form, marked as a draft, and
 * decides nothing. The manager changes anything, then sends, or discards it.
 */
export function SummaryForm({
  checkIn,
  kpis,
  canDraft = false,
}: {
  checkIn: CheckIn;
  kpis: { id: string; name: string }[];
  canDraft?: boolean;
}) {
  const [draft, setDraft] = useState<SummaryDraft | null>(null);
  const [error, setError] = useState("");
  const [discarded, setDiscarded] = useState(false);
  const [working, startWorking] = useTransition();

  function ask() {
    setError("");
    setDiscarded(false);
    startWorking(async () => {
      const answer = await draftSummary(checkIn.id);
      if (answer.draft) setDraft(answer.draft);
      setError(answer.error ?? "");
    });
  }

  function discard(current: SummaryDraft) {
    setError("");
    startWorking(async () => {
      if (await rejectSummaryDraft(checkIn.id, current.suggestion_id)) {
        setDraft(null);
        setDiscarded(true);
      } else {
        setError("The draft could not be discarded just now. Try again.");
      }
    });
  }

  return (
    <>
      {canDraft ? (
        <section
          aria-labelledby="draft-heading"
          className="border-border mb-8 max-w-2xl border-b pb-8"
        >
          <h3 id="draft-heading" className="title-sub">
            Start from a draft
          </h3>
          <Button
            type="button"
            variant="outline"
            className="h-11 px-4 md:h-9"
            disabled={working}
            onClick={ask}
          >
            {draft ? "Draft again" : "Draft the summary"}
          </Button>
          {working ? (
            <p className="text-muted-foreground mt-4">
              <VoluteLoader label="The Feedback Agent is working" />
            </p>
          ) : null}
          <p role="status" className="mt-3 text-sm" data-testid="draft-status">
            {working
              ? ""
              : error ||
                (discarded
                  ? "Draft discarded. Draft again, or write the summary yourself."
                  : "")}
          </p>
          {draft && !working ? (
            <div
              className="agent-panel animate-rise rounded-2xl px-4 py-4"
              data-testid="summary-draft"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-sm font-medium">
                  Draft from the Feedback Agent
                </h4>
                <span className="border-border rounded-full border px-2 py-0.5 text-xs font-medium">
                  Draft
                </span>
              </div>
              <p className="text-muted-foreground mt-1 text-sm">
                It is in the form below. Check it against what was said before
                you send it; nothing is sent until you do.
              </p>
              <details className="mt-2">
                <summary className="focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-sm font-medium outline-none focus-visible:ring-3 md:min-h-9">
                  Sources and confidence
                </summary>
                <dl className="mt-1 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                  <div className="contents">
                    <dt className="text-muted-foreground">Confidence</dt>
                    <dd>{confidenceText(draft.confidence)}</dd>
                  </div>
                  {draft.sources.map((source) => (
                    <div key={source.part} className="contents">
                      <dt className="text-muted-foreground">{source.part}</dt>
                      <dd>{source.source}</dd>
                    </div>
                  ))}
                  {draft.left_out.map((reason) => (
                    <div key={reason} className="contents">
                      <dt className="text-muted-foreground">Left out</dt>
                      <dd>{reason}</dd>
                    </div>
                  ))}
                  <div className="contents">
                    <dt className="text-muted-foreground">Drafted by</dt>
                    <dd>
                      {providerText({ provider: draft.provider, model: null })}
                    </dd>
                  </div>
                </dl>
              </details>
              <Button
                type="button"
                variant="outline"
                className="mt-3 h-11 px-4 md:h-9"
                onClick={() => discard(draft)}
              >
                Discard the draft
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
      <SummaryFields
        // A new draft, or none, starts the form again from its answers.
        key={draft?.suggestion_id ?? "own"}
        checkIn={checkIn}
        kpis={kpis}
        draft={draft}
      />
    </>
  );
}

function SummaryFields({
  checkIn,
  kpis,
  draft,
}: {
  checkIn: CheckIn;
  kpis: { id: string; name: string }[];
  draft: SummaryDraft | null;
}) {
  const people = {
    employee: checkIn.employee.person_ref,
    manager: checkIn.manager.person_ref,
  };
  const [state, action, pending] = useActionState(
    sendSummary.bind(null, checkIn.id, people, draft?.suggestion_id ?? null),
    initialFormState({}) as SummaryState,
  );
  const owners = [
    { value: people.employee, label: checkIn.employee.display_name },
    { value: people.manager, label: checkIn.manager.display_name },
  ];
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={summarySchema}
      labels={{
        ...SUMMARY_LABELS,
        employee_words: `Where ${checkIn.employee.display_name} disagrees, in their own words`,
      }}
      defaultValues={
        draft
          ? {
              ...summaryDefaults(draftAsSummary(draft), people),
              // The KPIs are the manager's choice; keep the last version's.
              kpi_ids: checkIn.summary?.kpis.map((k) => k.id) ?? [],
            }
          : summaryDefaults(checkIn.summary, people)
      }
      submitLabel={
        checkIn.summary ? "Send the summary again" : "Send the summary"
      }
      pendingLabel="Sending…"
      aria-label="Check-in summary"
      className="max-w-2xl"
    >
      <TextareaField name="went_well" required maxLength={TEXT_MAX} rows={3} />
      <TextareaField name="to_improve" required maxLength={TEXT_MAX} rows={3} />
      {ACTION_SLOTS.map((n) => (
        <div
          key={n}
          className="border-border flex flex-col gap-4 border-t pt-4"
        >
          <TextField
            name={`action_${n}_text`}
            maxLength={ACTION_MAX}
            description={
              n === 1 ? "Leave an action blank to leave it out." : undefined
            }
          />
          <ChoiceField name={`action_${n}_owner`} choices={owners} />
          <TextField
            name={`action_${n}_due`}
            type="date"
            className="sm:max-w-48"
          />
        </div>
      ))}
      <TextareaField
        name="employee_words"
        maxLength={TEXT_MAX}
        rows={2}
        description="Only if you disagreed. Write what they said, as they said it."
      />
      <TextareaField name="manager_words" maxLength={TEXT_MAX} rows={2} />
      {kpis.length > 0 ? (
        <ChoicesField
          name="kpi_ids"
          description="A confirmed summary becomes evidence on these KPIs."
          choices={kpis.map((k) => ({ value: k.id, label: k.name }))}
        />
      ) : null}
    </ActionForm>
  );
}

const confirmSchema = z.object({
  comment: optionalText(TEXT_MAX),
  reason: optionalText(TEXT_MAX),
});
const commentSchema = z.object({
  comment: optionalText(TEXT_MAX),
  reason: requiredText(TEXT_MAX),
});
const NO_ANSWER = initialFormState({ comment: "", reason: "" }) as AnswerState;

/** The employee's answer: confirm, with a comment if they wish. */
export function ConfirmForm({ checkInId }: { checkInId: string }) {
  const [state, action, pending] = useActionState(
    answerSummary.bind(null, checkInId, "confirm"),
    NO_ANSWER,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={confirmSchema}
      labels={{ comment: "Comment with your confirmation", reason: "" }}
      submitLabel="Confirm the summary"
      pendingLabel="Confirming…"
      aria-label="Confirm the summary"
      className="max-w-xl"
    >
      <TextareaField name="comment" maxLength={TEXT_MAX} rows={2} />
    </ActionForm>
  );
}

/** Or comment without confirming: it goes back to the manager (A-32). */
export function CommentForm({ checkInId }: { checkInId: string }) {
  const [state, action, pending] = useActionState(
    answerSummary.bind(null, checkInId, "comment"),
    NO_ANSWER,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={commentSchema}
      labels={{ comment: "", reason: "What should change" }}
      submitLabel="Send comment, do not confirm yet"
      pendingLabel="Sending…"
      aria-label="Comment on the summary"
      className="max-w-xl"
    >
      <TextareaField
        name="reason"
        required
        maxLength={TEXT_MAX}
        rows={3}
        description="Your manager reads it and can send the summary again."
      />
    </ActionForm>
  );
}
