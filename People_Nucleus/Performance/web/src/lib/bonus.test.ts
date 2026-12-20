import { describe, expect, it } from "vitest";

import { formatDayOf } from "./format";

import {
  bonusHref,
  changeText,
  daysOutText,
  decisionSchema,
  differenceText,
  exceptionSchema,
  leaverSchema,
  partsText,
  runCounts,
  runLabel,
  salariesText,
  snapshotText,
  statusLabel,
  stepDays,
  stepText,
  targetSchema,
  tierLabel,
  totalsText,
  acknowledgementSchema,
  type BonusChange,
  type BonusRun,
  type BonusSegment,
  type BonusStep,
} from "./bonus";

const PERSON = { person_ref: "P032", display_name: "Rewards Head" };

function step(changes: Partial<BonusStep> = {}): BonusStep {
  return {
    starts_on: "2026-01-01",
    ends_on: "2026-12-31",
    tier_code: "L1_3",
    basis: "mix",
    days: 365,
    days_in_year: 365,
    fte: "1",
    target_salaries: "3.00",
    target_from: "tier",
    parts: [
      { component: "SBU", weight: "50", score: "91.30" },
      { component: "INDIVIDUAL", weight: "50", score: "100.00" },
    ],
    achievement: "95.65",
    ni_salaries: null,
    salaries: "2.87",
    ...changes,
  };
}

function segment(changes: Partial<BonusSegment> = {}): BonusSegment {
  return {
    starts_on: "2026-01-01",
    ends_on: "2026-12-31",
    days: 339,
    unpaid_leave_days: 0,
    commission_days: 0,
    entity_name: "JazzCash",
    unit_name: "JazzCash",
    unit_kind: "business_unit",
    grade: "L1",
    tier_code: "L1_3",
    target_tier_code: null,
    ...changes,
  };
}

function change(changes: Partial<BonusChange>): BonusChange {
  return {
    what: "exception",
    value: "exclude",
    reason: "Case open",
    set_by: PERSON,
    set_at: "2026-10-30T09:00:00Z",
    ...changes,
  };
}

describe("the bonus in words", () => {
  it("names each state in words, never by colour alone", () => {
    expect(statusLabel("eligible")).toBe("In the bonus");
    expect(statusLabel("waiting")).toBe("Waiting for the HRBP");
    expect(statusLabel("stopped")).toBe("Not calculated");
  });

  it("names a run and counts it, as the API sends it", () => {
    const run: BonusRun = {
      run_no: 2,
      mode: "final",
      run_at: "2026-10-30T09:00:00Z",
      run_by: PERSON,
      snapshot_no: 3,
      people: 25,
      calculated: 23,
      stopped: 1,
      restates_run_no: null,
      state: "awaiting",
      state_words: "Waiting for the People Committee",
    };
    expect(runLabel(run)).toBe("Final run 2");
    expect(runLabel({ mode: "what_if", run_no: 1 })).toBe("What-if run 1");
    expect(runLabel({ mode: "restatement", run_no: 3 })).toBe(
      "Restatement run 3",
    );
    expect(runCounts(run)).toBe(
      "23 calculated, 1 not calculated, over snapshot 3.",
    );
  });

  it("puts a restatement's differences in words, the sign as a word", () => {
    expect(differenceText(250_000, "PKR")).toBe("PKR 2,500 more");
    expect(differenceText(-100, "PKR")).toBe("PKR 1 less");
    expect(differenceText(0, "PKR")).toBe("No change");
    expect(differenceText(null, "PKR")).toBe("");
    const totals = {
      currency: "PKR" as const,
      people: 24,
      payout_minor: 1_200_000_00,
      difference_minor: -5_000_00,
      up: 0,
      down: 3,
    };
    expect(totalsText(totals)).toBe(
      "PKR 1,200,000 to 24 people; PKR 5,000 less overall (3 down)",
    );
    expect(totalsText({ ...totals, difference_minor: null })).toBe(
      "PKR 1,200,000 to 24 people",
    );
    expect(totalsText({ ...totals, difference_minor: 0, down: 0 })).toBe(
      "PKR 1,200,000 to 24 people; no change overall",
    );
  });

  it("says who is in the snapshot and who waits", () => {
    const snapshot = {
      snapshot_no: 1,
      taken_at: "2026-10-30T09:00:00Z",
      taken_by: PERSON,
      people: 25,
      eligible: 22,
      waiting: 1,
      changes: [],
    };
    expect(snapshotText(snapshot)).toBe(
      "Snapshot 1: 25 people, 22 in the bonus, 1 waiting for the HRBP.",
    );
    expect(snapshotText({ ...snapshot, waiting: 0 })).toBe(
      "Snapshot 1: 25 people, 22 in the bonus.",
    );
    expect(
      snapshotText({ ...snapshot, people: 1, eligible: 1, waiting: 0 }),
    ).toBe("Snapshot 1: 1 person, 1 in the bonus.");
  });

  it("shows tiers and parts in the words of section 9", () => {
    expect(tierLabel("L1_3")).toBe("L1–L3");
    expect(tierLabel("ENTITY_ELT")).toBe("Unit leadership team");
    expect(tierLabel(null)).toBe("No tier");
    expect(partsText(step())).toBe(
      "Unit 50% at 91.30%, Individual 50% at 100.00%",
    );
  });

  it("shows how a segment was reached with the engine's figures, never its own", () => {
    expect(stepText(step())).toBe(
      "the tier's target, 3.00 salaries, at 95.65% achievement.",
    );
    expect(
      stepText(step({ target_from: "person", target_salaries: "5.40" })),
    ).toBe("their own target, 5.40 salaries, at 95.65% achievement.");
    expect(
      stepText(step({ basis: "ni_flat", parts: [], ni_salaries: "1" })),
    ).toBe("NI: a flat 1 salary for the year.");
    expect(stepText(step({ basis: "u_nothing" }))).toBe("U: no bonus.");
    expect(stepDays(step({ starts_on: "2026-04-01", days: 275 }))).toMatch(
      /, 275 of 365 days$/,
    );
    expect(salariesText("2.87")).toBe("2.87 salaries");
    expect(salariesText("1")).toBe("1 salary");
    expect(salariesText(null)).toBe("");
  });

  it("says which days were left out of a segment", () => {
    expect(daysOutText(segment())).toBe("");
    expect(
      daysOutText(segment({ unpaid_leave_days: 26, commission_days: 91 })),
    ).toBe("Days out: 26 unpaid leave, 91 on commission");
  });

  it("names each change in the history", () => {
    expect(changeText(change({}))).toBe("Left out");
    expect(changeText(change({ what: "leaver", value: "good_leaver" }))).toBe(
      "Good leaver",
    );
    expect(changeText(change({ what: "target", value: "45" }))).toBe(
      "Own target 45% of annual base",
    );
    expect(changeText(change({ what: "target", value: null }))).toBe(
      "Back to the tier's target",
    );
  });

  it("links to a year, a run and a person", () => {
    expect(bonusHref(2026)).toBe("/pay?tab=bonus&year=2026");
    expect(bonusHref(2026, { run: 2, person: "P012" })).toBe(
      "/pay?tab=bonus&year=2026&run=2&person=P012",
    );
  });
});

describe("the bonus forms", () => {
  it("needs an exception from its choices, and a reason", () => {
    expect(
      exceptionSchema.safeParse({ effect: "exclude", reason: "Case open" })
        .success,
    ).toBe(true);
    expect(exceptionSchema.safeParse({ effect: "", reason: "" }).success).toBe(
      false,
    );
    expect(
      exceptionSchema.safeParse({ effect: "maybe", reason: "x" }).success,
    ).toBe(false);
  });

  it("needs a leaver kind and a reason", () => {
    expect(
      leaverSchema.safeParse({ kind: "good_leaver", reason: "Retired" })
        .success,
    ).toBe(true);
    expect(leaverSchema.safeParse({ kind: "", reason: "x" }).success).toBe(
      false,
    );
  });

  it("takes an empty own target as back on the tier's, and needs a reason", () => {
    const cleared = targetSchema.safeParse({
      target_percent: "",
      reason: "Back to the tier",
    });
    expect(cleared.success && cleared.data.target_percent).toBe(undefined);
    expect(
      targetSchema.safeParse({ target_percent: "45", reason: "Agreed" })
        .success,
    ).toBe(true);
    expect(
      targetSchema.safeParse({ target_percent: "forty", reason: "x" }).success,
    ).toBe(false);
    expect(
      targetSchema.safeParse({ target_percent: "45", reason: "" }).success,
    ).toBe(false);
  });
});

describe("the People Committee's and the person's forms", () => {
  it("needs a decision and its reason, and takes a response or none", () => {
    expect(decisionSchema.safeParse({ decision: "", reason: "" }).success).toBe(
      false,
    );
    expect(
      decisionSchema.safeParse({ decision: "approved", reason: "Minute 4.2" })
        .success,
    ).toBe(true);
    expect(acknowledgementSchema.safeParse({ response: "" }).data).toEqual({
      response: undefined,
    });
    expect(
      acknowledgementSchema.safeParse({ response: "x".repeat(1001) }).success,
    ).toBe(false);
  });
});

describe("the day a decision was made", () => {
  it("is the day in Pakistan, not in UTC", () => {
    expect(formatDayOf("2026-11-05T20:30:00Z")).toBe("6 Nov 2026");
    expect(formatDayOf("2026-11-05T09:00:00Z")).toBe("5 Nov 2026");
  });
});
