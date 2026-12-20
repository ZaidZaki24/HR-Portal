import { describe, expect, it } from "vitest";

import {
  againstText,
  calibrationHref,
  costText,
  cutsFor,
  groupMeta,
  groupTitle,
  inverseNormal,
  measuredText,
  shareText,
  shownShares,
  Z_MAX,
  type CalibrationDistribution,
  type CalibrationShare,
} from "./calibration";

function share(changes: Partial<CalibrationShare> = {}): CalibrationShare {
  return {
    code: "ME",
    count: 13,
    percent: "65.0",
    target: "70",
    difference: "-5.0",
    flag: "on",
    flag_words: "On the curve",
    ...changes,
  };
}

function distribution(
  changes: Partial<CalibrationDistribution> = {},
): CalibrationDistribution {
  return {
    rated: 23,
    with_rating: 20,
    not_proposed: 3,
    shares: [
      share({ code: "EE", count: 5, percent: "25.0", target: "20" }),
      share(),
      share({ code: "NI", count: 2, percent: "10.0", target: "10" }),
      share({ code: "U", count: 0, percent: "0.0", target: "0" }),
    ],
    curve_set: true,
    applies: true,
    within: true,
    tolerance_points: "5",
    min_people: 10,
    ...changes,
  };
}

describe("the calibration room's words", () => {
  it("links to a group, a department and a rating's people", () => {
    expect(calibrationHref(2026, {})).toBe(
      "/ratings?tab=calibration&year=2026",
    );
    expect(
      calibrationHref(2026, {
        group: "SBU-JAZZCASH",
        department: "P010",
        rating: "EE",
      }),
    ).toBe(
      "/ratings?tab=calibration&year=2026&group=SBU-JAZZCASH&department=P010&rating=EE",
    );
  });

  it("names the group, and the department by its head", () => {
    const groups = [
      {
        key: "SBU-JAZZCASH",
        name: "JazzCash",
        people: 8,
        departments: [
          {
            hod_ref: "P010",
            head: { person_ref: "P010", display_name: "Usman Tariq" },
            people: 4,
          },
        ],
      },
    ];
    expect(
      groupTitle({ groups, group: "SBU-JAZZCASH", department: null }),
    ).toBe("JazzCash");
    expect(
      groupTitle({ groups, group: "SBU-JAZZCASH", department: "P010" }),
    ).toBe("JazzCash, under Usman Tariq");
  });

  it("shows the ratings lowest first, U only when it has a share or people", () => {
    expect(shownShares(distribution()).map((s) => s.code)).toEqual([
      "NI",
      "ME",
      "EE",
    ]);
    const held = distribution();
    held.shares[3] = share({
      code: "U",
      count: 1,
      percent: "5.0",
      target: "0",
    });
    expect(shownShares(held).map((s) => s.code)).toEqual([
      "U",
      "NI",
      "ME",
      "EE",
    ]);
  });

  it("puts the API's difference in words, the sign as a word", () => {
    expect(againstText(share())).toBe("On the curve: 5.0 points under 70%");
    expect(
      againstText(
        share({
          difference: "30.0",
          flag: "above",
          flag_words: "Above the curve",
        }),
      ),
    ).toBe("Above the curve: 30.0 points over 70%");
    expect(againstText(share({ difference: "0.0" }))).toBe("On the curve: 70%");
    expect(againstText(share({ flag: null, flag_words: null }))).toBe(
      "Curve 70%",
    );
    expect(againstText(share({ target: null }))).toBe("No curve set");
    expect(shareText(share({ percent: null }))).toBe("None yet");
  });

  it("says whether the group is measured, from the API's flags", () => {
    expect(measuredText(distribution())).toBe("On the curve, within 5 points");
    expect(measuredText(distribution({ within: false }))).toBe(
      "Off the curve by more than 5 points",
    );
    expect(measuredText(distribution({ applies: false, with_rating: 8 }))).toBe(
      "Too few to measure: 8 with a rating, of at least 10",
    );
    expect(measuredText(distribution({ curve_set: false }))).toBe(
      "No curve in this year's rules",
    );
    expect(groupMeta(distribution())).toBe(
      "23 people rated, 3 waiting for a proposal",
    );
  });

  it("puts the bonus's cost in words, never adding it up", () => {
    expect(costText({ difference_minor: 250_000, currency: "PKR" })).toBe(
      "PKR 2,500 more",
    );
    expect(costText({ difference_minor: -100, currency: "PKR" })).toBe(
      "PKR 1 less",
    );
    expect(costText({ difference_minor: 0, currency: "PKR" })).toBe(
      "No change to the bonus",
    );
  });
});

describe("the curve's drawing", () => {
  it("finds where a share of the bell's area ends", () => {
    expect(inverseNormal(0.5)).toBeCloseTo(0, 6);
    expect(inverseNormal(0.975)).toBeCloseTo(1.959964, 4);
    expect(inverseNormal(0.01)).toBeCloseTo(-2.326348, 4);
    expect(inverseNormal(0)).toBe(-Infinity);
  });

  it("cuts the bell in order, end to end, with nothing for an empty share", () => {
    const cuts = cutsFor([
      { code: "NI", value: 10 },
      { code: "ME", value: 70 },
      { code: "EE", value: 20 },
    ]);
    expect(cuts[0].from).toBe(-Z_MAX);
    expect(cuts[2].to).toBe(Z_MAX);
    expect(cuts[0].to).toBeCloseTo(inverseNormal(0.1), 6);
    expect(cuts[1].to).toBeCloseTo(inverseNormal(0.8), 6);
    expect(cuts[1].from).toBe(cuts[0].to);
    const none = cutsFor([
      { code: "NI", value: 0 },
      { code: "ME", value: 100 },
      { code: "EE", value: 0 },
    ]);
    expect(none[0].to).toBe(-Z_MAX);
    expect(none[2].from).toBe(Z_MAX);
    expect(
      cutsFor([{ code: "ME", value: 0 }]).every((c) => c.from === c.to),
    ).toBe(true);
  });
});
