import { describe, expect, it } from "vitest";

import {
  exportSchema,
  holdSchema,
  holdStateLabel,
  liftSchema,
  releaseSchema,
  releaseText,
  segmentsText,
  tabsFor,
  windowText,
  type Hold,
  type PayOverview,
} from "./pay";

function overview(changes: Partial<PayOverview> = {}): PayOverview {
  return {
    sees_people: false,
    sees_totals: false,
    sees_holds: false,
    sees_bonus: false,
    sees_salary_review: false,
    sees_pay_review: false,
    sees_payroll: false,
    sees_disputes: false,
    sees_packs: false,
    bonus_year: null,
    can_raise_holds: false,
    can_export: false,
    review_window: null,
    review_window_open: false,
    own_pay_released: false,
    ...changes,
  };
}

describe("the Pay tabs", () => {
  it("shows only what the API says this person may open", () => {
    expect(tabsFor(overview())).toEqual([]);
    expect(tabsFor(overview({ sees_holds: true }))).toEqual(["holds"]);
    expect(
      tabsFor(
        overview({ sees_people: true, sees_totals: true, sees_holds: true }),
      ),
    ).toEqual(["people", "totals", "holds"]);
    expect(tabsFor(overview({ sees_bonus: true, bonus_year: 2026 }))).toEqual([
      "bonus",
    ]);
    expect(
      tabsFor(
        overview({
          sees_bonus: true,
          sees_salary_review: true,
          bonus_year: 2026,
        }),
      ),
    ).toEqual(["bonus", "salary-review"]);
    // A manager with a sheet, or someone with a letter (plan R3-4B).
    expect(
      tabsFor(overview({ sees_pay_review: true, bonus_year: 2026 })),
    ).toEqual(["pay-review"]);
    // Rewards, the CPO, the Group CEO and Finance (plan R3-5A, A-276).
    expect(
      tabsFor(
        overview({
          sees_bonus: true,
          sees_payroll: true,
          bonus_year: 2026,
        }),
      ),
    ).toEqual(["bonus", "payroll"]);
    // Rewards, the CPO and the Group CEO, and the People Committee for its
    // own packs; never Finance (plan R3-5C, A-302).
    expect(
      tabsFor(
        overview({
          sees_bonus: true,
          sees_payroll: true,
          sees_packs: true,
          bonus_year: 2026,
        }),
      ),
    ).toEqual(["bonus", "payroll", "packs"]);
    expect(tabsFor(overview({ sees_packs: true, bonus_year: 2026 }))).toEqual([
      "packs",
    ]);
  });
});

describe("the salary-review window", () => {
  it("says when it is not set", () => {
    expect(windowText(overview())).toBe("The salary-review window is not set.");
  });

  it("takes open or closed from the API, never from today's date", () => {
    const window = { opens: "2026-11-01", closes: "2026-11-30" };
    expect(
      windowText(overview({ review_window: window, review_window_open: true })),
    ).toBe("Salary-review window open: 1 Nov 2026 to 30 Nov 2026.");
    expect(windowText(overview({ review_window: window }))).toBe(
      "Salary-review window closed (1 Nov 2026 to 30 Nov 2026).",
    );
  });
});

describe("labels", () => {
  it("names a hold's state in words", () => {
    expect(holdStateLabel({ status: "raised" } as Hold)).toBe("On hold");
    expect(holdStateLabel({ status: "lifted" } as Hold)).toBe("Lifted");
  });

  it("says a release date and whether it has passed, as the API says", () => {
    const row = {
      kind: "pay" as const,
      release_on: "2027-03-15",
      reason: "Letters",
      set_by: { person_ref: "P002", display_name: "CPO" },
      set_at: "2026-10-28T10:00:00Z",
    };
    expect(releaseText(null, false)).toBe("Not set");
    expect(releaseText(row, false)).toBe("15 Mar 2027");
    expect(releaseText(row, true)).toBe("15 Mar 2027, released");
  });

  it("counts segments", () => {
    expect(segmentsText(1)).toBe("1 segment");
    expect(segmentsText(2)).toBe("2 segments");
  });
});

describe("the forms check fixed rules only", () => {
  it("needs a reason to export", () => {
    expect(exportSchema.safeParse({ reason: "" }).success).toBe(false);
    expect(exportSchema.safeParse({ reason: "Board pack" }).success).toBe(true);
    expect(exportSchema.safeParse({ reason: "x".repeat(1001) }).success).toBe(
      false,
    );
  });

  it("needs every answer of a hold, from its fixed choices", () => {
    const hold = {
      person_ref: "P012",
      hold_type: "disciplinary",
      applies_to: "both",
      case_reference: "ER-2027-4",
      reason: "Investigation open",
    };
    expect(holdSchema.safeParse(hold).success).toBe(true);
    expect(
      holdSchema.safeParse({ ...hold, applies_to: "salary" }).success,
    ).toBe(false);
    expect(holdSchema.safeParse({ ...hold, case_reference: "" }).success).toBe(
      false,
    );
  });

  it("needs a reason to lift a hold", () => {
    expect(liftSchema.safeParse({ reason: "" }).success).toBe(false);
  });

  it("needs a kind, a date and a reason to set a release date", () => {
    const body = { kind: "pay", release_on: "2027-03-15", reason: "Letters" };
    expect(releaseSchema.safeParse(body).success).toBe(true);
    expect(
      releaseSchema.safeParse({ ...body, release_on: "15/03/2027" }).success,
    ).toBe(false);
    expect(releaseSchema.safeParse({ ...body, kind: "bonus" }).success).toBe(
      false,
    );
  });
});
