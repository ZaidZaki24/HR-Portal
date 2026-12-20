import { describe, expect, it } from "vitest";

import {
  benchmarkText,
  buildBody,
  buildDefaults,
  buildLabel,
  buildSchema,
  cellText,
  crBandLabel,
  differenceLine,
  inMatrixText,
  salaryReviewHref,
  spreadText,
  weightsFrom,
  weightsText,
  type SalaryReviewCell,
  type SalaryReviewMatrix,
} from "./salary-review";

function matrix(changes: Partial<SalaryReviewMatrix> = {}): SalaryReviewMatrix {
  return {
    id: "m1",
    entity_ref: "JAZZWORLD",
    entity_name: "JazzWorld",
    currency: "PKR",
    option: "A",
    budget_minor: 1_000_000_000,
    spend_minor: 1_000_000_000,
    difference_minor: 0,
    within_tolerance: true,
    people: 17,
    lifted_by_floor: 2,
    rating_order: true,
    cr_order: true,
    spread: { min: "2.0", max: "18.5", average: "9.8" },
    rating_weights: { EE: "1.5", ME: "1", NI: "0.4" },
    cr_weights: { below_70: "1.4", above_130: "0.6" },
    ratings: ["EE", "ME", "NI"],
    cr_bands: ["below_70", "above_130"],
    bands: [],
    cells: [],
    problems: [],
    calculation_id: "c1",
    in_force: false,
    can_approve: false,
    ...changes,
  };
}

function cell(changes: Partial<SalaryReviewCell> = {}): SalaryReviewCell {
  return {
    grade_band: "L1-L2",
    rating: "ME",
    cr_band: "90_110",
    percent: "12.345678",
    percent_shown: "12.3",
    zero: false,
    people: 3,
    cost_minor: 100,
    ...changes,
  };
}

describe("the salary review's words", () => {
  it("links to the tab with the build and option", () => {
    expect(salaryReviewHref(2026)).toBe("/pay?tab=salary-review&year=2026");
    expect(salaryReviewHref(2026, { build: 3, option: "B" })).toBe(
      "/pay?tab=salary-review&year=2026&build=3&option=B",
    );
  });

  it("names a build and its people", () => {
    expect(buildLabel({ build_no: 3, mode: "what_if" })).toBe(
      "Build 3, what-if",
    );
    expect(inMatrixText({ in_matrix: 17, people: 25 })).toBe(
      "17 of 25 people in the matrix",
    );
  });

  it("shows the cell's percentage as the API rounded it, never the engine's own", () => {
    expect(cellText(cell())).toBe("12.3%");
    expect(
      cellText(cell({ zero: true, percent: "0", percent_shown: "0.0" })),
    ).toBe("No increase");
    expect(cellText(cell({ percent: null, percent_shown: null }))).toBe("None");
  });

  it("puts the API's difference in words, the sign as a word", () => {
    expect(differenceLine(matrix({ difference_minor: 250 }))).toEqual({
      label: "Over budget by",
      value: "PKR 2.50",
    });
    expect(differenceLine(matrix({ difference_minor: -100 }))).toEqual({
      label: "Under budget by",
      value: "PKR 1",
    });
    expect(differenceLine(matrix())).toEqual({
      label: "Difference",
      value: "None",
    });
  });

  it("says the spread, or that nobody is in the matrix", () => {
    expect(spreadText(matrix().spread)).toBe("2.0% to 18.5%, average 9.8%");
    expect(spreadText(null)).toBe("Nobody in the matrix");
  });

  it("reads the compa-ratio band codes", () => {
    expect(crBandLabel("below_70")).toBe("Below 70");
    expect(crBandLabel("70_90")).toBe("70 to 90");
    expect(crBandLabel("above_130")).toBe("Above 130");
    expect(crBandLabel("odd")).toBe("odd");
  });

  it("names the benchmark", () => {
    expect(
      benchmarkText({
        upload_id: "u",
        survey_name: "Market survey",
        survey_date: "2026-06-30",
        version_no: 2,
      }),
    ).toBe("Market survey, version 2, surveyed 30 Jun 2026");
    expect(
      benchmarkText({
        upload_id: "u",
        survey_name: null,
        survey_date: null,
        version_no: null,
      }),
    ).toBe("Market benchmark");
  });
});

describe("the build form", () => {
  const defaults = [
    {
      option: "A" as const,
      rating_weights: { EE: "1.5", ME: "1", NI: "0.4" },
      cr_weights: { below_70: "1.4", "70_90": "1.2" },
    },
  ];

  it("starts from the year's default options, in their order", () => {
    const start = buildDefaults(defaults, true);
    expect(start.mode).toBe("");
    expect(start.options[0]).toEqual({
      rating_weights: "EE 1.5, ME 1, NI 0.4",
      cr_weights: "below_70 1.4, 70_90 1.2",
    });
    expect(start.options[1]).toEqual({ rating_weights: "", cr_weights: "" });
    expect(buildDefaults(defaults, false).mode).toBe("what_if");
  });

  it("writes weights as typed and reads them back the same way", () => {
    expect(weightsText({ ME: "1", EE: "1.5" }, ["EE", "ME", "NI"])).toBe(
      "EE 1.5, ME 1",
    );
    expect(weightsFrom(" EE 1.5 ,ME 1, NI ,, ")).toEqual({
      EE: "1.5",
      ME: "1",
      NI: "",
    });
  });

  it("sends the options typed and leaves out one with both boxes blank", () => {
    const form: Record<string, string> = {
      mode: "what_if",
      budget_percent: " 8 ",
      "options.0.rating_weights": "EE 1.5, ME 1, NI 0.4",
      "options.0.cr_weights": "below_70 1.4",
      "options.1.rating_weights": "",
      "options.1.cr_weights": "",
      "options.2.rating_weights": "EE 2",
      "options.2.cr_weights": "",
    };
    const body = buildBody({ get: (name) => form[name] ?? "" });
    expect(body.mode).toBe("what_if");
    expect(body.budget_percent).toBe("8");
    expect(body.options?.map((o) => o.option)).toEqual(["A", "C"]);
    expect(body.options?.[1]).toEqual({
      option: "C",
      rating_weights: { EE: "2" },
      cr_weights: {},
    });
    expect(
      buildBody({ get: (name) => ({ mode: "final" })[name] ?? "" })
        .budget_percent,
    ).toBeNull();
  });

  it("checks fixed rules only: a kind of build, a number for the budget", () => {
    const blank = buildSchema.safeParse({
      mode: "",
      budget_percent: "lots",
      options: [],
    });
    expect(blank.success).toBe(false);
    const fine = buildSchema.safeParse({
      mode: "final",
      budget_percent: "",
      options: [{ rating_weights: "EE 0", cr_weights: "" }],
    });
    expect(fine.success).toBe(true);
  });
});
