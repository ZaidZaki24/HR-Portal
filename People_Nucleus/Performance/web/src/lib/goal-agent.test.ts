import { describe, expect, it } from "vitest";

import {
  checkName,
  checkResult,
  confidenceText,
  goalSchema,
  providerText,
  usedDraft,
  type GoalDraft,
} from "./goal-agent";

const LINE = "4f0c8f0e-0000-4000-8000-000000000001";

const draft: GoalDraft = {
  suggestion_id: "9a1d0000-0000-4000-8000-000000000009",
  draft: {
    kpi_type: "quant_up",
    name: "Sign up 400 new merchants in Lahore by end of June",
    unit: "merchants",
    baseline: null,
    threshold: null,
    target: "400",
    stretch: null,
    due_date: "2027-06-30",
    evidence_source: null,
  },
  parents: [
    {
      type: "scorecard_line",
      id: LINE,
      name: "Merchant growth",
      path: ["JazzCash 2027", "Merchant growth"],
      scorecard_type: "SBU",
      unit_name: "JazzCash",
      reason: "Shares “merchant” with your goal.",
      sources: ["Scorecard line: JazzCash 2027 › Merchant growth"],
    },
  ],
  checks: [],
  sources: [],
  confidence: {
    level: "high",
    reason:
      "Every part comes from your words, and it is specific and measurable.",
  },
  provider: "stand-in",
  model: null,
};

describe("using a draft", () => {
  it("becomes the KPI form's answers, with the chosen parent", () => {
    expect(usedDraft(draft, draft.parents[0])).toEqual({
      suggestionId: draft.suggestion_id,
      values: {
        "content.kpi_type": "quant_up",
        "content.name": "Sign up 400 new merchants in Lahore by end of June",
        "content.unit": "merchants",
        "content.baseline": "",
        "content.threshold": "",
        "content.target": "400",
        "content.stretch": "",
        "content.due_date": "2027-06-30",
        "content.evidence_source": "",
        "content.parent": `scorecard_line:${LINE}`,
      },
    });
  });

  it("leaves the parent for the person when none is chosen", () => {
    expect(usedDraft(draft, undefined).values["content.parent"]).toBe("");
  });

  it("never sets the weight: that is the person's to give", () => {
    expect(Object.keys(usedDraft(draft, undefined).values)).not.toContain(
      "content.weight_percent",
    );
  });
});

describe("words for the agent's answer", () => {
  it("names checks and results in words", () => {
    expect(checkName({ name: "not_easier_than_last_year" })).toBe(
      "Not easier than last year",
    );
    expect(checkResult({ result: "pass" })).toBe("Looks fine");
    expect(checkResult({ result: "flag" })).toBe("Look at this");
    expect(checkResult({ result: "not_available" })).toBe("Not available yet");
  });

  it("says plainly who drafted it", () => {
    expect(providerText(draft)).toMatch(/^Written rules standing in/);
    expect(
      providerText({ provider: "openai-compatible", model: "some-model" }),
    ).toBe("An AI model (some-model), outside this system.");
  });

  it("needs the goal in words", () => {
    expect(goalSchema.safeParse({ text: "  " }).success).toBe(false);
    expect(goalSchema.safeParse({ text: "Sign up merchants" }).success).toBe(
      true,
    );
  });
});

describe("confidence", () => {
  it("is said in words, level first, with the backend's reason", () => {
    expect(confidenceText(draft.confidence)).toBe(
      "High. Every part comes from your words, and it is specific and measurable.",
    );
    expect(
      confidenceText({
        level: "low",
        reason: "The draft had to be filled in.",
      }),
    ).toBe("Low. The draft had to be filled in.");
  });
});
