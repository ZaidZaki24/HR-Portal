import { describe, expect, it } from "vitest";

import {
  accrualSchema,
  decisionSchema,
  hasRemainder,
  moneyOrNone,
  movementLines,
  poolPeopleText,
  projectionBasisText,
  quarterLabel,
  remainingLine,
  scoreText,
  sourceText,
  versionText,
  type Accrual,
  type AccrualAmount,
  type PoolCurrency,
  type PoolProjection,
} from "./bonus-pool";

function pool(changes: Partial<PoolCurrency> = {}): PoolCurrency {
  return {
    currency: "PKR",
    people: 24,
    without_target: 0,
    calculated: 24,
    pool_at_target_minor: 224_993_293_000,
    jw_score_percent: "103",
    funded_minor: 231_743_091_800,
    utilised_minor: 230_000_000_000,
    remaining_minor: 1_743_091_800,
    calculation_id: "6f1b7c5e-0000-4000-8000-000000000001",
    decision: null,
    ...changes,
  };
}

describe("the pool in words", () => {
  it("shows a score as sent, or none yet", () => {
    expect(scoreText("103")).toBe("103%");
    expect(scoreText("97.5")).toBe("97.5%");
    expect(scoreText(null)).toBe("None yet");
  });

  it("shows an amount in its currency without rounding it", () => {
    expect(moneyOrNone(231_743_091_800, "PKR")).toBe("PKR 2,317,430,918");
    expect(moneyOrNone(120_264, "USD")).toBe("USD 1,202.64");
    expect(moneyOrNone(null, "PKR")).toBe("None yet");
  });

  it("says what remains, or the overspend, as a word and not a colour", () => {
    expect(remainingLine(pool())).toEqual({
      label: "Remaining",
      value: "PKR 17,430,918",
    });
    expect(remainingLine(pool({ remaining_minor: -4_772_000 }))).toEqual({
      label: "Overspent by",
      value: "PKR 47,720",
    });
    expect(remainingLine(pool({ remaining_minor: 0 }))).toEqual({
      label: "Remaining",
      value: "PKR 0",
    });
    expect(
      remainingLine(pool({ remaining_minor: null, funded_minor: null })),
    ).toEqual({ label: "Remaining", value: "None yet" });
  });

  it("offers a decision only where something remains or is overspent", () => {
    expect(hasRemainder(pool())).toBe(true);
    expect(hasRemainder(pool({ remaining_minor: -1 }))).toBe(true);
    expect(hasRemainder(pool({ remaining_minor: 0 }))).toBe(false);
    expect(hasRemainder(pool({ remaining_minor: null }))).toBe(false);
  });

  it("counts people, naming those without a target apart", () => {
    expect(poolPeopleText(pool({ people: 1 }))).toBe("1 person");
    expect(poolPeopleText(pool({ without_target: 2 }))).toBe(
      "24 people, 2 without a target",
    );
  });
});

describe("the projection", () => {
  const base: PoolProjection = {
    plan_year: 2026,
    snapshot_no: 1,
    scorecard_name: "JazzWorld 2026",
    basis: "forecast",
    as_of_month: 6,
    as_of_label: "June 2026",
    likely: "97",
    low: "94",
    high: "100",
    pools: [],
    message: null,
  };

  it("says what it is funded at and from when", () => {
    expect(projectionBasisText(base)).toBe(
      "At the Forecast Agent's likely score of 97% from June 2026, within a range of 94% to 100%.",
    );
    expect(
      projectionBasisText({ ...base, basis: "locked", likely: "103" }),
    ).toBe("At the locked JazzWorld score of 103%.");
  });

  it("says why there is none, in the API's words", () => {
    expect(
      projectionBasisText({
        ...base,
        basis: null,
        likely: null,
        message: "Rewards has not taken the eligibility snapshot.",
      }),
    ).toBe("Rewards has not taken the eligibility snapshot.");
  });
});

describe("the accrual", () => {
  const amount: AccrualAmount = {
    currency: "PKR",
    people: 24,
    without_target: 0,
    pool_at_target_minor: 100,
    projected_minor: 100,
    accrued_ytd_minor: 100,
    booked_before_minor: 0,
    charge_minor: 100,
    movement: [
      { driver: "time", words: "Time passing", minor: 21_840_000 },
      { driver: "score", words: "The score", minor: -1_344_800 },
    ],
    calculation_id: "id",
  };
  const accrual: Accrual = {
    quarter: 2,
    version_no: 1,
    source: "forecast",
    score_percent: "97",
    forecast_month_label: "March 2026",
    reason: null,
    elapsed_days: 181,
    snapshot_no: 1,
    amounts: [amount],
    made_by: { person_ref: "P040", display_name: "Asad Kazmi" },
    made_at: "2026-07-02T09:00:00Z",
  };

  it("labels the quarter with the day it ends", () => {
    expect(quarterLabel(1)).toBe("Quarter 1 (to 31 March)");
    expect(quarterLabel(4)).toBe("Quarter 4 (to 31 December)");
  });

  it("says where the score came from", () => {
    expect(sourceText(accrual)).toBe(
      "The Forecast Agent's likely score, 97% from March 2026",
    );
    expect(
      sourceText({ ...accrual, source: "estimate", score_percent: "95.5" }),
    ).toBe("Finance's estimate, 95.5%");
  });

  it("marks a quarter done again", () => {
    expect(versionText(accrual)).toBe("");
    expect(versionText({ ...accrual, version_no: 2 })).toBe("Version 2");
  });

  it("lists the movement in the API's figures, a fall with its sign", () => {
    expect(movementLines(amount)).toEqual([
      "Time passing: PKR 218,400",
      "The score: PKR -13,448",
    ]);
    expect(movementLines({ ...amount, movement: null })).toEqual([]);
  });
});

describe("the forms' fixed rules", () => {
  it("asks for a pool, what is decided and why", () => {
    expect(decisionSchema.safeParse({}).success).toBe(false);
    expect(
      decisionSchema.safeParse({
        currency: "EUR",
        decision: "Hold it",
        reason: "Because",
      }).success,
    ).toBe(false);
    expect(
      decisionSchema.safeParse({
        currency: "PKR",
        decision: " Hold it ",
        reason: " Because ",
      }),
    ).toMatchObject({
      success: true,
      data: { currency: "PKR", decision: "Hold it", reason: "Because" },
    });
  });

  it("takes a quarter and a source, and a number only if one is typed", () => {
    expect(accrualSchema.safeParse({}).success).toBe(false);
    expect(
      accrualSchema.safeParse({ quarter: "5", source: "forecast" }).success,
    ).toBe(false);
    const forecast = accrualSchema.safeParse({
      quarter: "2",
      source: "forecast",
      estimate_percent: "",
      reason: "",
    });
    expect(forecast).toMatchObject({
      success: true,
      data: { quarter: 2, source: "forecast" },
    });
    expect(
      accrualSchema.safeParse({
        quarter: "1",
        source: "estimate",
        estimate_percent: "ninety",
      }).success,
    ).toBe(false);
  });

  it("leaves 'an estimate needs a score and a reason' to the backend", () => {
    // A rule between two fields is the backend's; the browser only checks each.
    expect(
      accrualSchema.safeParse({ quarter: "1", source: "estimate" }).success,
    ).toBe(true);
  });
});
