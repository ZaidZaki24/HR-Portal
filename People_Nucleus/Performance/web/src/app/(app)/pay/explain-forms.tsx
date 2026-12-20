"use client";

import { useActionState } from "react";

import { ActionForm, TextField } from "@/components/forms/form";
import { initialFormState } from "@/lib/forms";
import {
  QUESTION_LABELS,
  QUESTION_MAX,
  questionSchema,
  type QuestionValues,
} from "@/lib/pay-explain";

import { askPayExplainer, type QuestionState } from "./explain-actions";

/** The question box under a letter (plan R3-5B). */
export function AskPayExplainerForm({
  year,
  idScope,
}: {
  year: number;
  idScope: string;
}) {
  const [state, action, pending] = useActionState(
    askPayExplainer.bind(null, year),
    initialFormState({
      question: "",
    } satisfies QuestionValues) as QuestionState,
  );
  return (
    <ActionForm
      action={action}
      state={state}
      pending={pending}
      schema={questionSchema}
      labels={QUESTION_LABELS}
      idScope={idScope}
      submitLabel="Ask"
      pendingLabel="Asking…"
      aria-label="Ask the Pay Explainer about your letter"
    >
      <TextField
        name="question"
        required
        maxLength={QUESTION_MAX}
        autoComplete="off"
        dir="auto"
        placeholder="Why is my increase this much?"
        description="Ask in your own words. It answers only about your own letters."
      />
    </ActionForm>
  );
}
