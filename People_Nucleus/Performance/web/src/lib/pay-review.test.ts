import { describe, expect, it } from "vitest";

import {
  adjustSchema,
  barFill,
  barState,
  barText,
  payReviewHref,
  promotionSchema,
  rangeText,
  sendBackSchema,
  waitingText,
  type PayReviewBar,
  type PayReviewSheetSummary,
} from "./pay-review";

const bar = (over: Partial<PayReviewBar> = {}): PayReviewBar => ({
  currency: "PKR",
  budget_minor: 10_000_000,
  spend_minor: 12_000_000,
  people: 2,
  over: true,
  used_percent: "120.0",
  ...over,
});

describe("payReviewHref", () => {
  it("opens the tab on the year, with the sheet when one is chosen", () => {
    expect(payReviewHref(2026)).toBe("/pay?tab=pay-review&year=2026");
    expect(payReviewHref(2026, { sheet: "abc" })).toBe(
      "/pay?tab=pay-review&year=2026&sheet=abc",
    );
    expect(payReviewHref(2026, { sheet: "abc", person: "P012" })).toBe(
      "/pay?tab=pay-review&year=2026&sheet=abc&person=P012",
    );
  });
});

describe("the budget bar", () => {
  it("puts the API's amounts and state in words", () => {
    expect(barText(bar())).toBe("PKR 120,000 of PKR 100,000");
    expect(barState(bar())).toBe("Over budget");
    expect(barState(bar({ over: false }))).toBe("Within budget");
  });

  it("fills the track with the API's share, never past its end", () => {
    expect(barFill(bar())).toBe(100);
    expect(barFill(bar({ used_percent: "62.5" }))).toBe(62.5);
    expect(barFill(bar({ used_percent: null }))).toBe(0);
  });
});

describe("rangeText and waitingText", () => {
  it("shows the API's range and who the sheet waits for", () => {
    expect(rangeText({ low_percent: "2.8", high_percent: "6.8" })).toBe(
      "2.8% to 6.8%",
    );
    const sheet = {
      next: "skip_level",
      next_words: "Waiting for the skip-level",
      waiting_for: [{ person_ref: "P010", display_name: "Usman Tariq" }],
    } as PayReviewSheetSummary;
    expect(waitingText(sheet)).toBe("Waiting for the skip-level: Usman Tariq");
    expect(
      waitingText({
        ...sheet,
        next: "rewards",
        next_words: "Waiting for Rewards' check",
        waiting_for: [],
      }),
    ).toBe("Waiting for Rewards' check");
  });
});

describe("the forms' fixed rules", () => {
  it("needs a number and a reason for a change, and leaves the limit to the API", () => {
    expect(adjustSchema.safeParse({ percent: "", reason: "x" }).success).toBe(
      false,
    );
    expect(adjustSchema.safeParse({ percent: "12", reason: "" }).success).toBe(
      false,
    );
    // 99 is far outside any limit: the browser does not know the limit.
    expect(
      adjustSchema.safeParse({ percent: "99", reason: "Launch" }).success,
    ).toBe(true);
  });

  it("needs a reason to send a sheet back and every part of a promotion", () => {
    expect(sendBackSchema.safeParse({ reason: " " }).success).toBe(false);
    expect(
      promotionSchema.safeParse({
        person_ref: "P012",
        new_grade: "L3",
        increase_percent: "10",
        reason: "Promoted",
      }).success,
    ).toBe(true);
    expect(
      promotionSchema.safeParse({
        person_ref: "P012",
        new_grade: "",
        increase_percent: "ten",
        reason: "Promoted",
      }).success,
    ).toBe(false);
  });
});
