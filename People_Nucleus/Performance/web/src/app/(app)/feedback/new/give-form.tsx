"use client";

import { useActionState, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";

import {
  ActionForm,
  ChoiceField,
  HiddenField,
  SelectField,
  TextareaField,
} from "@/components/forms/form";
import { SHOW_HELP_TEXT } from "@/lib/copy";
import {
  GIVE_LABELS,
  giveSchema,
  KIND_HINTS,
  KIND_LABELS,
  SHOW_NAME_CHOICES,
  TEXT_MAX,
  type FeedbackKind,
  type GiveOptions,
  type GiveValues,
} from "@/lib/feedback";
import { Button } from "@/components/ui/button";
import { findingLabel, type ToneReview } from "@/lib/feedback-agent";
import { initialFormState } from "@/lib/forms";
import { confidenceText, providerText } from "@/lib/goal-agent";

import { giveFeedback, type GiveState } from "../actions";

/**
 * The Feedback Agent's tone and specificity check (F32; A-66), beside the
 * giver's own words: a draft until the giver decides (CLAUDE.md section 11).
 * Use the rewrite and change anything, keep their own words, or send it as
 * written. The outcome is recorded when the feedback is sent: the same words
 * as before count as rejected, the rewrite as accepted, anything else as
 * edited (backend `feedback_agent.tone_used`).
 */
function ToneSuggestion({ review }: { review: ToneReview }) {
  const { setValue } = useFormContext();
  const [kept, setKept] = useState(false);
  const id = (
    <input
      type="hidden"
      name="tone_suggestion_id"
      value={review.suggestion_id}
    />
  );
  if (kept) {
    return (
      <>
        {id}
        <p role="status" className="text-muted-foreground text-sm">
          Your own words stay. The Feedback Agent&apos;s draft is set aside.
        </p>
      </>
    );
  }
  return (
    <section
      aria-labelledby="tone-heading"
      className="agent-panel animate-rise rounded-2xl px-4 py-4"
      data-testid="tone-review"
    >
      {id}
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="tone-heading" className="title-sub">
          A draft from the Feedback Agent
        </h2>
        <span className="border-border rounded-full border px-2 py-0.5 text-xs font-medium">
          Draft
        </span>
      </div>
      <p className="text-muted-foreground mt-1 text-sm">
        Nothing is sent yet. It is your feedback: send it as it stands, or use
        the rewrite and change anything first.
      </p>
      <ul className="divide-border border-border mt-3 divide-y border-y text-sm">
        {review.findings.map((finding) => (
          <li
            key={finding.detail}
            className="grid gap-x-4 gap-y-0.5 py-2 sm:grid-cols-[9rem_1fr]"
          >
            <span className="font-medium">{findingLabel(finding.about)}</span>
            <span className="text-muted-foreground">{finding.detail}</span>
          </li>
        ))}
      </ul>
      {review.rewrite ? (
        <>
          <h3 className="title-sub mt-4">Suggested rewrite</h3>
          <p
            className="mt-1 text-sm [overflow-wrap:anywhere] whitespace-pre-line"
            dir="auto"
            data-testid="tone-rewrite"
          >
            {review.rewrite}
          </p>
          <Button
            type="button"
            variant="outline"
            className="mt-3 h-11 px-4 md:h-9"
            onClick={() =>
              setValue("text", review.rewrite ?? "", { shouldDirty: true })
            }
          >
            Use the rewrite
          </Button>
        </>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        className={
          review.rewrite
            ? "mt-3 ml-2 h-11 px-4 md:h-9"
            : "mt-3 h-11 px-4 md:h-9"
        }
        onClick={() => setKept(true)}
      >
        Keep my words
      </Button>
      <details className="mt-3">
        <summary className="focus-visible:ring-ring/50 -mx-1 inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-sm font-medium outline-none focus-visible:ring-3 md:min-h-9">
          Sources and confidence
        </summary>
        <dl className="mt-1 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <div className="contents">
            <dt className="text-muted-foreground">Confidence</dt>
            <dd>{confidenceText(review.confidence)}</dd>
          </div>
          {review.sources.map((source) => (
            <div key={source.part} className="contents">
              <dt className="text-muted-foreground">{source.part}</dt>
              <dd>{source.source}</dd>
            </div>
          ))}
          <div className="contents">
            <dt className="text-muted-foreground">Checked by</dt>
            <dd>{providerText({ provider: review.provider, model: null })}</dd>
          </div>
        </dl>
      </details>
    </section>
  );
}

/** Only a peer chooses whether the person sees their name (section 6; A-48). */
function NameChoice() {
  const kind = useWatch({ name: "kind" });
  if (kind !== "peer") return null;
  return (
    <ChoiceField
      name="show_name"
      required
      choices={SHOW_NAME_CHOICES}
      description="Their manager always sees who gave it."
    />
  );
}

/**
 * Give feedback in three taps (FBK-01 *): the kind is preset from where the
 * person came from, so it is type and send. Only the kinds the backend
 * offers are shown; the KPI is optional (A-60), and fixed when answering a
 * request.
 */
export function GiveForm({
  options,
  kind,
  kpiId,
  requestId,
  returnTo,
  initialText = "",
}: {
  options: GiveOptions;
  kind: FeedbackKind;
  kpiId: string;
  requestId: string;
  returnTo: string;
  /** Words the voice assistant brought (A-87); the person still presses Send. */
  initialText?: string;
}) {
  const ask = options.asks.find((a) => a.request_id === requestId);
  const [state, action, pending] = useActionState(
    giveFeedback.bind(null, returnTo),
    initialFormState({
      kind,
      about: options.about.person_ref,
      text: initialText,
      kpi_id: ask ? ask.kpi.id : kpiId,
      show_name: "true",
      request_id: ask ? ask.request_id : "",
    } satisfies GiveValues) as GiveState,
  );
  const kinds = ask
    ? options.kinds.filter((k) => k === "peer" || k === "manager")
    : options.kinds;

  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={giveSchema}
      labels={GIVE_LABELS}
      submitLabel={state.review ? "Send as it stands" : "Send feedback"}
      pendingLabel="Sending…"
      aria-label="Give feedback"
      className="max-w-xl"
    >
      <HiddenField name="about" />
      <HiddenField name="request_id" />
      {kinds.length > 1 ? (
        <ChoiceField
          name="kind"
          required
          choices={kinds.map((k) => ({ value: k, label: KIND_LABELS[k] }))}
        />
      ) : (
        <>
          <HiddenField name="kind" />
          {SHOW_HELP_TEXT ? (
            <p className="text-muted-foreground text-sm">{KIND_HINTS[kind]}</p>
          ) : null}
        </>
      )}
      <TextareaField
        name="text"
        required
        maxLength={TEXT_MAX}
        description="English or Urdu. Once sent it is not changed; you can always see what you gave."
      />
      {state.review ? (
        <ToneSuggestion
          key={state.review.suggestion_id}
          review={state.review}
        />
      ) : null}
      {ask ? (
        <>
          <HiddenField name="kpi_id" />
          <p className="text-sm" dir="auto">
            On the KPI “<bdi>{ask.kpi.name}</bdi>”, asked by{" "}
            <bdi>{ask.requester.display_name}</bdi>.
          </p>
        </>
      ) : options.kpis.length > 0 ? (
        <SelectField
          name="kpi_id"
          placeholder="No particular KPI"
          groups={[
            {
              label: `${options.about.display_name}'s KPIs`,
              choices: options.kpis.map((k) => ({
                value: k.id,
                label: k.name,
              })),
            },
          ]}
        />
      ) : (
        <HiddenField name="kpi_id" />
      )}
      <NameChoice />
    </ActionForm>
  );
}
