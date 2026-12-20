import { describe, expect, it } from "vitest";

import {
  anyFlag,
  basisText,
  budgetKey,
  farApartText,
  flagRuleTexts,
  sentenceGroups,
  sourcesOf,
  underLineText,
  type IncrementBandFlags,
  type IncrementBudget,
} from "./increment-agent";

const SOURCE_A = "Option A of build 2: its merit matrix calculation";
const SOURCE_B = "Option B of build 2: its merit matrix calculation";

function budget(changes: Partial<IncrementBudget> = {}): IncrementBudget {
  return {
    entity_ref: "JAZZWORLD",
    entity_name: "JazzWorld",
    currency: "PKR",
    sentences: [
      {
        option: "A",
        kind: "facts",
        text: "Option A spends PKR 9.",
        source: SOURCE_A,
      },
      {
        option: "B",
        kind: "facts",
        text: "Option B spends PKR 9.",
        source: SOURCE_B,
      },
      {
        option: "A",
        kind: "facts",
        text: "It lifts 2 of them.",
        source: SOURCE_A,
      },
      {
        option: "B",
        kind: "difference",
        text: "Option B widens it.",
        source: SOURCE_B,
      },
      {
        option: "B",
        kind: "approved",
        text: "The CPO approved option B.",
        source: "The CPO's approval of option B, build 2",
      },
    ],
    note: null,
    flags: [],
    ...changes,
  };
}

function flags(changes: Partial<IncrementBandFlags> = {}): IncrementBandFlags {
  return {
    grade_band: "L1_L2",
    cr_gap_groups: 0,
    cr_gap_people: 0,
    low_cr_people: 0,
    ...changes,
  };
}

describe("the Increment Agent's comparison", () => {
  it("reads each option's facts, then the differences, then the approval", () => {
    const groups = sentenceGroups(budget());
    expect(groups.map((g) => g.heading)).toEqual([
      "Option A",
      "Option B",
      "How they differ",
      "Approved",
    ]);
    expect(groups[0]?.sentences.map((s) => s.text)).toEqual([
      "Option A spends PKR 9.",
      "It lifts 2 of them.",
    ]);
  });

  it("has no groups when the agent wrote nothing", () => {
    expect(sentenceGroups(budget({ sentences: [] }))).toEqual([]);
  });

  it("lists each source once", () => {
    expect(sourcesOf(budget())).toEqual([
      SOURCE_A,
      SOURCE_B,
      "The CPO's approval of option B, build 2",
    ]);
  });

  it("keys a budget by entity and currency", () => {
    expect(budgetKey({ entity_ref: "JAZZCASH", currency: "USD" })).toBe(
      "JAZZCASH|USD",
    );
  });
});

describe("the pay-equity flags", () => {
  it("puts the year's rules in words, as Rewards set them", () => {
    const words = flagRuleTexts({
      version_no: 1,
      cr_gap_points: "20",
      min_group: 2,
      low_cr_line: "80",
      low_cr_ratings: ["EE", "ME"],
    });
    expect(words.farApart).toBe(
      "Same job, grade and rating, with compa-ratios more than 20 points apart (groups of 2 or more)",
    );
    expect(words.underLine).toBe("Rated EE or ME, with a compa-ratio under 80");
  });

  it("counts groups and people in words", () => {
    expect(farApartText(flags())).toBe("None");
    expect(farApartText(flags({ cr_gap_groups: 1, cr_gap_people: 3 }))).toBe(
      "1 group, 3 people",
    );
    expect(farApartText(flags({ cr_gap_groups: 2, cr_gap_people: 1 }))).toBe(
      "2 groups, 1 person",
    );
    expect(underLineText(flags())).toBe("None");
    expect(underLineText(flags({ low_cr_people: 1 }))).toBe("1 person");
  });

  it("knows whether a budget has any flag", () => {
    expect(anyFlag([flags(), flags({ grade_band: "L5" })])).toBe(false);
    expect(anyFlag([flags(), flags({ low_cr_people: 1 })])).toBe(true);
  });

  it("says when the flags are not final", () => {
    expect(basisText("as_it_stands")).toMatch(/^Not final/);
    expect(basisText("locked")).toMatch(/locked ratings/);
    expect(basisText(null)).toBeNull();
  });
});
