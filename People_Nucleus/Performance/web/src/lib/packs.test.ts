import { describe, expect, it } from "vitest";

import {
  dimensionLabel,
  downloadSchema,
  groupLabel,
  makeSchema,
  packTitle,
  packsHref,
  sectionStatuses,
  statusesText,
} from "./packs";

const allFinal = {
  bonus_pool: "final",
  ratings: "final",
  merit_matrix: "final",
  fairness: "final",
  cycle: "final",
  total_compensation: "final",
} as const;

describe("a committee pack's names", () => {
  it("names the pack by its committee and number", () => {
    expect(packTitle({ committee: "people_committee", pack_no: 2 })).toBe(
      "People Committee pack 2",
    );
    expect(packTitle({ committee: "veon_remco", pack_no: 1 })).toBe(
      "VEON RemCo pack 1",
    );
  });

  it("opens the tab on a year, and on a pack", () => {
    expect(packsHref(2026)).toBe("/pay?tab=packs&year=2026");
    expect(packsHref(2026, "a1")).toBe("/pay?tab=packs&year=2026&pack=a1");
  });

  it("names a group by its unit, else its reference", () => {
    expect(groupLabel({ unit_name: "Finance", unit_ref: "FN-FIN" })).toBe(
      "Finance",
    );
    expect(groupLabel({ unit_name: null, unit_ref: "FN-FIN" })).toBe("FN-FIN");
    expect(groupLabel({})).toBe("Everyone rated");
  });

  it("shows a fairness dimension it does not know as sent", () => {
    expect(dimensionLabel("age_band")).toBe("Age band");
    expect(dimensionLabel("tenure")).toBe("tenure");
  });
});

describe("where a pack's sections stand", () => {
  it("lists the six sections in the pack's order with the API's status", () => {
    expect(
      sectionStatuses({ ...allFinal, merit_matrix: "missing" }).map(
        (s) => `${s.title}: ${s.status}`,
      ),
    ).toEqual([
      "Bonus pool: final",
      "Rating distribution: final",
      "Merit matrix: missing",
      "Fairness test: final",
      "Cycle figures: final",
      "Total compensation: final",
    ]);
  });

  it("says which are not final, or that every one is", () => {
    expect(statusesText(allFinal)).toBe("Every section final");
    expect(
      statusesText({
        ...allFinal,
        merit_matrix: "missing",
        fairness: "not_final",
        cycle: "not_final",
      }),
    ).toBe("Not final: Fairness test, Cycle figures. Not yet: Merit matrix");
  });

  it("counts a section the API did not send as not yet", () => {
    expect(statusesText({ bonus_pool: "final" })).toMatch(
      /^Not yet: Rating distribution, Merit matrix/,
    );
  });
});

describe("the forms' fixed rules", () => {
  it("asks which committee and what the pack is for", () => {
    expect(
      makeSchema.safeParse({ committee: "", purpose: "March meeting" }).success,
    ).toBe(false);
    expect(
      makeSchema.safeParse({ committee: "audit", purpose: "March meeting" })
        .success,
    ).toBe(false);
    expect(
      makeSchema.safeParse({ committee: "board", purpose: "  " }).success,
    ).toBe(false);
    expect(
      makeSchema.safeParse({ committee: "board", purpose: "x".repeat(201) })
        .success,
    ).toBe(false);
    expect(
      makeSchema.safeParse({ committee: "board", purpose: "March meeting" })
        .success,
    ).toBe(true);
  });

  it("asks a reason to download", () => {
    expect(downloadSchema.safeParse({ reason: "" }).success).toBe(false);
    expect(downloadSchema.safeParse({ reason: "x".repeat(1001) }).success).toBe(
      false,
    );
    expect(downloadSchema.safeParse({ reason: "Board papers" }).success).toBe(
      true,
    );
  });
});
