import { describe, expect, it } from "vitest";

import {
  kpiContent,
  kpiDefaults,
  kpiSchema,
  KPI_FIELDS,
  measureText,
  monthChoices,
  moveText,
  parentGroups,
  parentRef,
  parentValue,
  progressSchema,
  stateText,
  weightText,
  type KpiValues,
  type KpiVersion,
} from "./kpis";
import type { ParentOption } from "./team-kpis";

const LINE = "4f0c8f0e-0000-4000-8000-000000000001";
const TEAM = "4f0c8f0e-0000-4000-8000-000000000002";

function values(changes: Partial<KpiValues> = {}): KpiValues {
  const blank = Object.fromEntries(KPI_FIELDS.map((f) => [f, ""])) as KpiValues;
  return {
    ...blank,
    "content.kpi_type": "quant_up",
    "content.name": "Sign up merchants in Lahore",
    ...changes,
  };
}

describe("stateText", () => {
  const base = { in_force: null, last_move: null, closed_reason: null };

  it("names each state in words", () => {
    expect(stateText({ ...base, status: "drafted" })).toBe("Draft");
    expect(stateText({ ...base, status: "submitted" })).toBe(
      "Waiting for agreement",
    );
    expect(stateText({ ...base, status: "active" })).toBe("Active");
    expect(stateText({ ...base, status: "closed" })).toBe("Closed");
  });

  it("tells a draft the manager sent back from a new one", () => {
    const last_move = {
      from_state: "submitted",
      to_state: "drafted",
      actor: null,
      acted_at: "2026-10-08T09:00:00Z",
      reason: "Say which segment.",
    };
    expect(stateText({ ...base, status: "drafted", last_move })).toBe(
      "Sent back",
    );
  });

  it("tells a proposed change from a first submission", () => {
    expect(
      stateText({
        ...base,
        status: "submitted",
        in_force: {} as KpiVersion,
      }),
    ).toBe("Change waiting for agreement");
  });

  it("names a discarded draft", () => {
    expect(
      stateText({ ...base, status: "closed", closed_reason: "discarded" }),
    ).toBe("Discarded");
  });
});

describe("parents", () => {
  it("round-trips a parent through the select's value", () => {
    expect(parentValue({ type: "team_kpi", id: TEAM })).toBe(
      `team_kpi:${TEAM}`,
    );
    expect(parentRef(`scorecard_line:${LINE}`)).toEqual({
      type: "scorecard_line",
      id: LINE,
    });
    expect(parentValue(null)).toBe("");
    expect(parentRef("")).toBeUndefined();
    // A goal of the person's manager (A-105).
    expect(parentRef("kpi:123")).toEqual({ type: "kpi", id: "123" });
    expect(parentRef("person:123")).toBeUndefined();
  });

  it("puts the manager's goals first (A-105)", () => {
    const groups = parentGroups([
      {
        type: "scorecard_line",
        id: LINE,
        name: "Merchant growth",
        path: ["JazzCash 2027", "Merchant growth"],
        scorecard_type: "SBU",
        unit_name: "JazzCash",
      },
      {
        type: "kpi",
        id: "k1",
        name: "Grow merchants in Lahore",
        path: ["Your manager's goals", "Grow merchants in Lahore"],
        scorecard_type: "KPI",
        unit_name: null,
      },
      {
        type: "team_kpi",
        id: TEAM,
        name: "Active merchants",
        path: ["Your manager's goals", "Active merchants"],
        scorecard_type: "TEAM",
        unit_name: null,
      },
    ]);
    expect(groups.map((g) => g.label)).toEqual([
      "Your manager's goals",
      "JazzCash 2027",
    ]);
    expect(groups[0].choices.map((c) => c.value)).toEqual([
      "kpi:k1",
      `team_kpi:${TEAM}`,
    ]);
  });

  it("groups lines by scorecard and puts team KPIs last", () => {
    const option = (
      type: ParentOption["type"],
      id: string,
      path: string[],
    ): ParentOption => ({
      type,
      id,
      name: path[path.length - 1],
      path,
      scorecard_type: "SBU",
      unit_name: "JazzCash",
    });
    expect(
      parentGroups([
        option("scorecard_line", LINE, ["JazzCash 2027", "Merchant growth"]),
        option("team_kpi", TEAM, [
          "JazzCash 2027",
          "Merchant growth",
          "Active merchants",
        ]),
      ]),
    ).toEqual([
      {
        label: "JazzCash 2027",
        choices: [
          { value: `scorecard_line:${LINE}`, label: "Merchant growth" },
        ],
      },
      {
        label: "Team KPIs",
        choices: [
          {
            value: `team_kpi:${TEAM}`,
            label: "Active merchants (Merchant growth)",
          },
        ],
      },
    ]);
  });
});

describe("the KPI form", () => {
  it("sends blank answers as not given and the parent as a reference", () => {
    expect(
      kpiContent(
        values({
          "content.parent": `scorecard_line:${LINE}`,
          "content.weight_percent": "20",
          "content.target": " 400 ",
          reason: "Not part of the content",
        }),
      ),
    ).toEqual({
      kpi_type: "quant_up",
      name: "Sign up merchants in Lahore",
      parent: { type: "scorecard_line", id: LINE },
      weight_percent: "20",
      target: " 400 ",
    });
  });

  it("lets a draft leave the parent and the weight empty", () => {
    const parsed = kpiSchema.safeParse(kpiDefaults());
    expect(parsed.success).toBe(false); // the name is still required
    const named = kpiDefaults() as { content: Record<string, string> };
    named.content.name = "Launch the merchant app";
    expect(kpiSchema.safeParse(named).success).toBe(true);
  });

  it("checks number format but never the weight limits", () => {
    const answers = kpiDefaults() as { content: Record<string, string> };
    answers.content.name = "Launch";
    answers.content.weight_percent = "95";
    expect(kpiSchema.safeParse(answers).success).toBe(true);
    answers.content.weight_percent = "a lot";
    expect(kpiSchema.safeParse(answers).success).toBe(false);
  });

  it("starts an edit from the version's own values", () => {
    const version = {
      version_no: 2,
      state: "pending",
      content: {
        kpi_type: "quant_down",
        name: "Cut complaints",
        unit: "complaints",
        target: "40",
      },
      weight_percent: "15",
      parent: { type: "team_kpi", id: TEAM, name: "Quality", path: [] },
    } as unknown as KpiVersion;
    expect(kpiDefaults(version)).toMatchObject({
      content: {
        kpi_type: "quant_down",
        name: "Cut complaints",
        parent: `team_kpi:${TEAM}`,
        weight_percent: "15",
        target: "40",
        baseline: "",
      },
    });
  });
});

describe("progress", () => {
  it("lists the plan year's twelve months", () => {
    const months = monthChoices(2027);
    expect(months).toHaveLength(12);
    expect(months[0]).toEqual({ value: "2027-01-01", label: "January 2027" });
    expect(months[11]).toEqual({ value: "2027-12-01", label: "December 2027" });
  });

  it("needs a month and a confidence, not an actual", () => {
    const answers = {
      period: "2027-01-01",
      actual: "",
      confidence: "at_risk",
      evidence_url: "",
    };
    expect(progressSchema.safeParse(answers).success).toBe(true);
    expect(
      progressSchema.safeParse({ ...answers, confidence: "" }).success,
    ).toBe(false);
    expect(progressSchema.safeParse({ ...answers, period: "" }).success).toBe(
      false,
    );
  });
});

describe("display", () => {
  it("shows values as the API sent them", () => {
    expect(measureText("400", "merchants")).toBe("400 merchants");
    expect(measureText("12.5", null)).toBe("12.5");
    expect(measureText(null, "merchants")).toBe("");
  });

  it("puts the weights in one sentence", () => {
    const weights = {
      allocated_percent: "65",
      unallocated_percent: "35",
      drafted_percent: "10",
      min_each_percent: "5",
      max_each_percent: "40",
    };
    expect(weightText(weights)).toBe(
      "65% allocated, 35% unallocated, 10% in drafts.",
    );
    expect(weightText({ ...weights, drafted_percent: "0" })).toBe(
      "65% allocated, 35% unallocated.",
    );
  });

  it("describes a move in words", () => {
    expect(moveText({ from_state: null, to_state: "drafted" })).toBe(
      "Created as Draft",
    );
    expect(moveText({ from_state: "submitted", to_state: "agreed" })).toBe(
      "Submitted to Agreed",
    );
  });
});
