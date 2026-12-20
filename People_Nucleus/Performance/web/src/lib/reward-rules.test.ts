import { describe, expect, it } from "vitest";

import {
  cellInput,
  cellText,
  contentFromForm,
  editorDefaults,
  editorField,
  editorLabels,
  formatMinor,
  sentRowIndexes,
  SPARE_ROWS,
  SPECS,
  startingRowCounts,
} from "./reward-rules";

const MIX = {
  rows: [
    {
      tier_code: "L5",
      unit_kind: "business_unit",
      components: [
        { component: "SBU", weight_percent: "50" },
        { component: "INDIVIDUAL", weight_percent: "50" },
      ],
    },
  ],
};

function reader(values: Record<string, string>) {
  return { get: (name: string) => values[name] ?? "" };
}

describe("reward rules", () => {
  it("shows a mix's parts in words, as set", () => {
    const parts = SPECS.sti_mix.lists[0].columns[2];
    expect(cellText(parts, MIX.rows[0].components)).toBe(
      "Unit 50% · Individual 50%",
    );
    expect(cellInput(parts, MIX.rows[0].components)).toBe(
      "SBU 50, INDIVIDUAL 50",
    );
  });

  it("shows a choice by its label and a blank cell by what blank means", () => {
    const [entity, tier] = SPECS.sti_tiers.lists[0].columns;
    expect(cellText(tier, "L1_3")).toBe("L1–L3");
    expect(cellText(entity, null)).toBe("Every entity");
  });

  it("moves the decimal point of minor units without dividing", () => {
    expect(formatMinor(224_993_293_000, "PKR")).toBe("PKR 2,249,932,930");
    expect(formatMinor(101, "USD")).toBe("USD 1.01");
    expect(formatMinor(5, "USD")).toBe("USD 0.05");
  });

  it("offers the rows set and spare blank ones", () => {
    const counts = startingRowCounts("sti_mix", MIX);
    expect(counts).toEqual({ rows: 1 + SPARE_ROWS });
    const defaults = editorDefaults("sti_mix", MIX, counts) as {
      content: { rows: Record<string, string>[] };
    };
    expect(defaults.content.rows[0]).toEqual({
      tier_code: "L5",
      unit_kind: "business_unit",
      components: "SBU 50, INDIVIDUAL 50",
    });
    expect(defaults.content.rows[1].tier_code).toBe("");
    const labels = editorLabels("sti_mix", counts);
    expect(labels["content.rows.0.tier_code"]).toBe("Mixes, row 1: Tier");
    expect(Object.keys(labels).at(-1)).toBe("reason");
  });

  it("sends what was typed, leaving out blank rows and blank cells", () => {
    const typed = reader({
      "content.rows.0.tier_code": "L5",
      "content.rows.0.unit_kind": "any",
      "content.rows.0.components": "jw 50, INDIVIDUAL 50",
      "content.rows.2.tier_code": "L4",
    });
    const counts = { rows: 3 };
    expect(contentFromForm("sti_mix", typed, counts)).toEqual({
      rows: [
        {
          tier_code: "L5",
          unit_kind: "any",
          components: [
            { component: "JW", weight_percent: "50" },
            { component: "INDIVIDUAL", weight_percent: "50" },
          ],
        },
        { tier_code: "L4" },
      ],
    });
    // The backend's row 1 is the editor's row 3: its error lands there.
    const sent = sentRowIndexes("sti_mix", typed, counts);
    expect(sent).toEqual({ rows: [0, 2] });
    expect(editorField("sti_mix", "content.rows.1.unit_kind", sent)).toBe(
      "content.rows.2.unit_kind",
    );
    // An error inside a cell's list, or about a whole row, goes to a cell of it.
    expect(
      editorField(
        "sti_mix",
        "content.rows.0.components.1.weight_percent",
        sent,
      ),
    ).toBe("content.rows.0.components");
    expect(editorField("sti_mix", "content.rows.0", sent)).toBe(
      "content.rows.0.tier_code",
    );
    expect(editorField("sti_mix", "content", sent)).toBe("content");
  });

  it("sends single values and lists of grades", () => {
    const typed = reader({
      "content.cr_reference": "market_median",
      "content.grade_bands.0.code": "L1_L2",
      "content.grade_bands.0.grades": "L1, L2",
    });
    const content = contentFromForm("matrix_design", typed, {
      grade_bands: 1,
      cr_bands: 0,
      floors: 0,
      band_budget_split: 0,
    });
    expect(content.cr_reference).toBe("market_median");
    expect(content.grade_bands).toEqual([
      { code: "L1_L2", grades: ["L1", "L2"] },
    ]);
    expect(content.floors).toEqual([]);
    expect("benchmark_max_age_months" in content).toBe(false);
  });

  it("sends the Manifesto criteria and their levels as typed (A-191)", () => {
    const typed = reader({
      "content.criteria.0.code": "C1",
      "content.criteria.0.name": "Customer first",
      "content.levels.0.code": "below",
      "content.levels.0.name": "Below",
      "content.levels.1.code": "meets",
      "content.levels.1.name": "Meets",
    });
    expect(
      contentFromForm("manifesto_criteria", typed, { criteria: 2, levels: 3 }),
    ).toEqual({
      criteria: [{ code: "C1", name: "Customer first" }],
      levels: [
        { code: "below", name: "Below" },
        { code: "meets", name: "Meets" },
      ],
    });
  });

  it("sends who is in the bonus and NI's amount per tier as typed (A-203, A-205)", () => {
    const typed = reader({
      "content.joiner_cutoff_month": "9",
      "content.joiner_cutoff_day": "30",
      "content.leaver_treatment": "good_leavers_pro_rata",
      "content.ni_amounts.0.tier_code": "L1_3",
      "content.ni_amounts.0.salaries": "1.0",
    });
    expect(
      contentFromForm("sti_eligibility", typed, { ni_amounts: 2 }),
    ).toEqual({
      joiner_cutoff_month: "9",
      joiner_cutoff_day: "30",
      leaver_treatment: "good_leavers_pro_rata",
      ni_amounts: [{ tier_code: "L1_3", salaries: "1.0" }],
    });
    const [treatment] = SPECS.sti_eligibility.scalars.slice(2);
    expect(cellText(treatment, "all_pro_rata")).toBe("Every leaver pro rata");
  });

  it("marks as required only what the backend's schema needs", () => {
    const required = (columns: { key: string; required?: true }[]) =>
      columns.filter((c) => c.required).map((c) => c.key);
    // Every point of the slider; nothing with a default.
    expect(required(SPECS.payout_curve.scalars)).toEqual([
      "below_threshold",
      "at_threshold",
      "at_target",
      "at_stretch",
    ]);
    expect(required(SPECS.rounding.scalars)).toEqual([]);
    expect(required(SPECS.asr_eligibility.scalars)).toEqual([]);
    // Within a row: the rating, its order and salary review; not the bonus parts.
    expect(required(SPECS.rating_scale.lists[0].columns)).toEqual([
      "code",
      "order",
      "asr_eligible",
    ]);
    // A band's ends may be open.
    const crBands = SPECS.matrix_design.lists.find(
      (l) => l.path === "cr_bands",
    );
    expect(required(crBands?.columns ?? [])).toEqual(["code"]);
    expect(required(SPECS.budgets.lists[0].columns)).toHaveLength(4);
  });
});
