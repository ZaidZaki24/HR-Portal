import { describe, expect, it } from "vitest";

import { formatDateTime } from "./format";
import {
  KIND_LABELS,
  QUESTION_MAX,
  WORDED_BY_LABELS,
  answerMeta,
  confidenceText,
  questionSchema,
  sourcesText,
  type PayAnswer,
} from "./pay-explain";

function answer(over: Partial<PayAnswer> = {}): PayAnswer {
  return {
    id: "a1",
    plan_year: 2026,
    question: "Why is my increase this much?",
    kind: "answered",
    answer: "Your merit increase is 12.2%.",
    sources: [],
    confidence: null,
    worded_by: "written_rules",
    asked_at: "2026-11-12T09:30:00Z",
    ...over,
  };
}

describe("the question form", () => {
  it("needs a question", () => {
    expect(questionSchema.safeParse({ question: "" }).success).toBe(false);
    expect(questionSchema.safeParse({ question: "   " }).success).toBe(false);
  });

  it("keeps the question trimmed", () => {
    const parsed = questionSchema.safeParse({ question: "  Why this much?  " });
    expect(parsed.success && parsed.data.question).toBe("Why this much?");
  });

  it("has a length, as the backend does", () => {
    expect(
      questionSchema.safeParse({ question: "a".repeat(QUESTION_MAX) }).success,
    ).toBe(true);
    expect(
      questionSchema.safeParse({ question: "a".repeat(QUESTION_MAX + 1) })
        .success,
    ).toBe(false);
  });

  it("takes Urdu as typed", () => {
    expect(
      questionSchema.safeParse({ question: "میری بڑھوتری اتنی کیوں ہے؟" })
        .success,
    ).toBe(true);
  });
});

describe("how an answer is labelled", () => {
  it("names every state in words, never by colour alone", () => {
    expect(KIND_LABELS).toEqual({
      answered: "Answer",
      plain: "Steps from your letter",
      refused: "Not answered",
    });
  });

  it("says who worded it, so AI can be told from rules", () => {
    expect(WORDED_BY_LABELS.ai_model).toBe("AI model");
    expect(WORDED_BY_LABELS.written_rules).toBe("Written rules");
    expect(WORDED_BY_LABELS.none).toBe("Fixed wording");
  });

  it("puts the state, the wording and the time on one line", () => {
    const line = answerMeta(answer({ worded_by: "ai_model" }));
    expect(line).toBe(
      `Answer, AI model, ${formatDateTime("2026-11-12T09:30:00Z")}`,
    );
  });

  it("writes the confidence with the backend's reason", () => {
    expect(confidenceText(null)).toBeNull();
    expect(
      confidenceText({
        level: "medium",
        reason: "It named a fact it was not given.",
      }),
    ).toBe("Medium: It named a fact it was not given.");
    expect(confidenceText({ level: "high", reason: "" })).toBe("High");
  });

  it("counts the facts an answer used", () => {
    expect(sourcesText(0)).toBe("");
    expect(sourcesText(1)).toBe("Based on 1 fact");
    expect(sourcesText(4)).toBe("Based on 4 facts");
  });
});
