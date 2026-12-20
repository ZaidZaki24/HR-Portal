import { describe, expect, it } from "vitest";

import {
  CREATE_FIELDS,
  createBody,
  parentGroups,
  scopeChoices,
  scopeText,
  type CreateValues,
} from "./team-kpis";

const blank = Object.fromEntries(
  CREATE_FIELDS.map((f) => [f, ""]),
) as CreateValues;

describe("team KPIs", () => {
  it("offers the line and each unit the person leads", () => {
    expect(
      scopeChoices([
        { assign_scope: "line", unit_ref: null, unit_name: null },
        {
          assign_scope: "unit",
          unit_ref: "SBU-JAZZCASH",
          unit_name: "JazzCash",
        },
      ]),
    ).toEqual([
      { value: "line", label: "People in your line" },
      { value: "unit:SBU-JAZZCASH", label: "Everyone in JazzCash" },
    ]);
    expect(scopeText({ assign_scope: "unit", unit_name: "JazzCash" })).toBe(
      "Across JazzCash",
    );
  });

  it("groups scorecard lines by scorecard and leaves team KPIs out", () => {
    const groups = parentGroups([
      {
        type: "scorecard_line",
        id: "a",
        name: "Revenue",
        path: ["JazzWorld 2027", "Revenue"],
        scorecard_type: "JW",
        unit_name: null,
      },
      {
        type: "scorecard_line",
        id: "b",
        name: "Merchants",
        path: ["JazzCash 2027", "Merchants"],
        scorecard_type: "SBU",
        unit_name: "JazzCash",
      },
      {
        type: "team_kpi",
        id: "c",
        name: "Lahore",
        path: ["JazzCash 2027", "Merchants", "Lahore"],
        scorecard_type: "SBU",
        unit_name: "JazzCash",
      },
    ]);
    expect(groups).toEqual([
      { label: "JazzWorld 2027", choices: [{ value: "a", label: "Revenue" }] },
      { label: "JazzCash 2027", choices: [{ value: "b", label: "Merchants" }] },
    ]);
  });

  it("builds the request with the content nested and blanks left out", () => {
    const body = createBody(2027, {
      ...blank,
      scope: "unit:SBU-JAZZCASH",
      parent_line_id: "line-1",
      "content.kpi_type": "quant_up",
      "content.name": "Active merchants",
      "content.target": "1200",
    });
    expect(body).toEqual({
      plan_year: 2027,
      assign_scope: "unit",
      unit_ref: "SBU-JAZZCASH",
      parent_line_id: "line-1",
      content: {
        kpi_type: "quant_up",
        name: "Active merchants",
        target: "1200",
      },
    });
    expect(createBody(2027, { ...blank, scope: "line" }).unit_ref).toBeNull();
  });
});
