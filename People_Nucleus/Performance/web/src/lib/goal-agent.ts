import { z } from "zod";

import type { components } from "@/lib/api/schema";

import { requiredText } from "./form-rules";
import { parentValue } from "./kpis";

/**
 * The Goal Agent's data side (plan 2C). The agent drafts; the person decides.
 * Everything shown is what the backend returned: the draft, the suggested
 * parents, the checks and their sources. Nothing is worked out here.
 */

export type GoalAgentStatus = components["schemas"]["AgentStatus"];
export type GoalDraft = components["schemas"]["DraftOut"];
export type SuggestedParent = components["schemas"]["SuggestedParent"];
export type AgentCheck = components["schemas"]["AgentCheck"];

export const GOAL_TEXT_MAX = 2000;

export const goalSchema = z.object({ text: requiredText(GOAL_TEXT_MAX) });

export const GOAL_LABELS = { text: "Your goal, in your own words" } as const;

const CHECK_NAMES: Record<AgentCheck["name"], string> = {
  specific: "Specific",
  measurable: "Measurable",
  weights: "Weights",
  not_easier_than_last_year: "Not easier than last year",
};

const CHECK_RESULTS: Record<AgentCheck["result"], string> = {
  pass: "Looks fine",
  flag: "Look at this",
  not_available: "Not available yet",
};

export function checkName(check: Pick<AgentCheck, "name">): string {
  return CHECK_NAMES[check.name];
}

/** The result in words, never colour alone. */
export function checkResult(check: Pick<AgentCheck, "result">): string {
  return CHECK_RESULTS[check.result];
}

const CONFIDENCE_LEVELS: Record<GoalDraft["confidence"]["level"], string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

/**
 * How confident the draft is, in words (section 11; A-38). The level and the
 * reason are the backend's, from written rules; never the model's own view.
 */
export function confidenceText(confidence: GoalDraft["confidence"]): string {
  return `${CONFIDENCE_LEVELS[confidence.level]}. ${confidence.reason}`;
}

/** Who drafted it, said plainly: the stand-in is written rules, not a model. */
export function providerText(
  draft: Pick<GoalDraft, "provider" | "model">,
): string {
  if (draft.provider === "stand-in") {
    return "Written rules standing in for the AI model. Nothing left this system.";
  }
  return draft.model
    ? `An AI model (${draft.model}), outside this system.`
    : "An AI model, outside this system.";
}

/** The draft the person chose to use, as the KPI form's answers. */
export type UsedDraft = {
  suggestionId: string;
  values: Record<string, string>;
};

export function usedDraft(
  draft: GoalDraft,
  parent: SuggestedParent | undefined,
): UsedDraft {
  const c = draft.draft;
  return {
    suggestionId: draft.suggestion_id,
    values: {
      "content.kpi_type": c.kpi_type,
      "content.name": c.name,
      "content.unit": c.unit ?? "",
      "content.baseline": c.baseline ?? "",
      "content.threshold": c.threshold ?? "",
      "content.target": c.target ?? "",
      "content.stretch": c.stretch ?? "",
      "content.due_date": c.due_date ?? "",
      "content.evidence_source": c.evidence_source ?? "",
      "content.parent": parentValue(parent),
    },
  };
}
