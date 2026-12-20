import { describe, expect, it } from "vitest";

import {
  createBody,
  createChoices,
  levels,
  lineBody,
  lineDefaults,
  lineSchema,
  percent,
  type ScorecardLine,
} from "./scorecards";

const line: ScorecardLine = {
  id: "l1",
  position: 1,
  category: "Financial",
  category_weight_percent: "60",
  kpi_name: "Service revenue",
  unit: "PKR bn",
  weight_percent: "25",
  target_value: "412.5",
  threshold_percent: "90",
  target_percent: "100",
  stretch_percent: "115",
  source_system: null,
  supports_line_id: null,
  supports: null,
  better: "higher",
  year_counted: "sum",
  in_use: false,
  allowed_actions: ["edit", "delete"],
};

describe("starting a scorecard", () => {
  it("offers JazzWorld or a unit, named the way people say it", () => {
    expect(
      createChoices([
        { type: "JW", owner_unit_ref: null, unit_name: null },
        {
          type: "FUNCTION",
          owner_unit_ref: "FN-FINANCE",
          unit_name: "Finance",
        },
      ]),
    ).toEqual([
      { value: "JW", label: "JazzWorld" },
      { value: "FUNCTION:FN-FINANCE", label: "Finance (Function)" },
    ]);
  });

  it("turns the choice into the request", () => {
    expect(createBody(2027, "SBU:SBU-JAZZCASH", "JazzCash 2027")).toEqual({
      plan_year: 2027,
      type: "SBU",
      owner_unit_ref: "SBU-JAZZCASH",
      name: "JazzCash 2027",
    });
    expect(createBody(2027, "JW", "JazzWorld 2027").owner_unit_ref).toBeNull();
  });
});

describe("lines", () => {
  it("shows the backend's percentages as they came", () => {
    expect(percent("37.5")).toBe("37.5%");
    expect(percent(null)).toBe("");
    expect(levels(line)).toBe("90% / 100% / 115%");
    expect(
      levels({ ...line, threshold_percent: null, stretch_percent: null }),
    ).toBe("– / 100% / –");
    expect(
      levels({
        ...line,
        threshold_percent: null,
        target_percent: null,
        stretch_percent: null,
      }),
    ).toBe("");
  });

  it("leaves blanks out of a new line and clears them on an edit", () => {
    const values = { ...lineDefaults(), kpi_name: "NPS", weight_percent: "10" };
    expect(lineBody(values, "add")).toEqual({
      kpi_name: "NPS",
      weight_percent: "10",
      better: "higher", // a new measure starts as higher is better (A-69)
      year_counted: "sum", // and as a sum of its months (A-139)
    });
    const edited = lineBody({ ...lineDefaults(line), unit: "" }, "edit");
    expect(edited.unit).toBeNull();
    expect(edited.weight_percent).toBe("25");
  });

  it("keeps the line's direction and sends a change to it", () => {
    expect(lineDefaults({ ...line, better: "lower" }).better).toBe("lower");
    const edited = lineBody({ ...lineDefaults(line), better: "lower" }, "edit");
    expect(edited.better).toBe("lower");
    const bad = lineSchema.safeParse({ ...lineDefaults(), better: "sideways" });
    expect(bad.error?.issues.map((i) => i.path.join("."))).toContain("better");
  });

  it("keeps how the line's year is counted and sends a change to it", () => {
    expect(
      lineDefaults({ ...line, year_counted: "average" }).year_counted,
    ).toBe("average");
    const edited = lineBody(
      { ...lineDefaults(line), year_counted: "average" },
      "edit",
    );
    expect(edited.year_counted).toBe("average");
    const bad = lineSchema.safeParse({
      ...lineDefaults(),
      year_counted: "median",
    });
    expect(bad.error?.issues.map((i) => i.path.join("."))).toContain(
      "year_counted",
    );
  });

  it("checks only the fixed rules in the browser", () => {
    const ok = lineSchema.safeParse({
      ...lineDefaults(),
      kpi_name: "NPS",
      weight_percent: "250",
    });
    // 250% is the backend's to refuse: the limit is not repeated here.
    expect(ok.success).toBe(true);
    const bad = lineSchema.safeParse({
      ...lineDefaults(),
      kpi_name: " ",
      weight_percent: "a lot",
    });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues.map((i) => [i.path.join("."), i.message])).toEqual(
      [
        ["kpi_name", "Required."],
        ["weight_percent", "Enter a number."],
      ],
    );
  });
});
