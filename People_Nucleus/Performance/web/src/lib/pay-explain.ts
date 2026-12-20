import { z } from "zod";

import type { components } from "@/lib/api/schema";
import { formatDateTime } from "./format";
import { apiSchema, requiredText } from "./form-rules";

/**
 * The Pay Explainer (plan R3-5B; plain BRD sections 11 and 13; A-282 to
 * A-286). What it answers, and what it will not, is the backend's: these
 * screens show the answer, the facts it used and who worded it, exactly as
 * logged. The form checks fixed rules only (a question is required and has
 * a length); no figure is worked out or checked here.
 */

export type PayAnswer = components["schemas"]["ExplainOut"];
export type PayAnswerSource = components["schemas"]["ExplainSourceOut"];
// The screen asks about the person's own letters only; `about` (a manager
// asking about someone in their line) is not offered here.
type ExplainBody = Pick<components["schemas"]["ExplainIn"], "question">;

export const QUESTION_MAX = 500;
export const QUESTION_FIELDS = ["question"] as const;
export type QuestionValues = Record<(typeof QUESTION_FIELDS)[number], string>;
export const QUESTION_LABELS: Record<keyof QuestionValues, string> = {
  question: "Your question",
};
export const questionSchema = apiSchema<ExplainBody>()(
  z.object({ question: requiredText(QUESTION_MAX) }),
);

/** A text label for every answer's state, never colour alone. */
export const KIND_LABELS: Record<PayAnswer["kind"], string> = {
  answered: "Answer",
  plain: "Steps from your letter",
  refused: "Not answered",
};

/** Who worded it (never a key or a prompt): a person can tell AI from rules. */
export const WORDED_BY_LABELS: Record<PayAnswer["worded_by"], string> = {
  written_rules: "Written rules",
  ai_model: "AI model",
  none: "Fixed wording",
};

const CONFIDENCE_LABELS: Record<
  NonNullable<PayAnswer["confidence"]>["level"],
  string
> = { high: "High", medium: "Medium", low: "Low" };

export function confidenceText(
  confidence: PayAnswer["confidence"],
): string | null {
  if (!confidence) return null;
  const level = CONFIDENCE_LABELS[confidence.level];
  return confidence.reason ? `${level}: ${confidence.reason}` : level;
}

export function sourcesText(count: number): string {
  if (count === 0) return "";
  return count === 1 ? "Based on 1 fact" : `Based on ${count} facts`;
}

/** The line under an answer: its state, who worded it, when. */
export function answerMeta(answer: PayAnswer): string {
  return [
    KIND_LABELS[answer.kind],
    WORDED_BY_LABELS[answer.worded_by],
    formatDateTime(answer.asked_at),
  ].join(", ");
}
