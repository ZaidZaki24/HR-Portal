import { describe, expect, it } from "vitest";

import {
  bottomRateText,
  bottomRatioText,
  countsText,
  dimensionMeta,
  fairnessHeadline,
  flagRecordText,
  flagsHeadline,
  groupRateText,
  kindLabel,
  liveBasis,
  rateHeading,
  ratioText,
  topWords,
  triggerText,
  skewNote,
  skewShareText,
  testsBottom,
  type CalibrationSkew,
  type FairnessDimension,
  type FairnessGroup,
  type FairnessLive,
  type FairnessReport,
  type FlagRecord,
} from "./calibration-agent";

function group(changes: Partial<FairnessGroup> = {}): FairnessGroup {
  return {
    key: "female",
    label: "Female",
    people: 10,
    top: 3,
    rate: "30.0",
    ratio: "60.0",
    status: "fail",
    status_words: "Below four-fifths",
    ...changes,
  };
}

function dimension(
  changes: Partial<FairnessDimension> = {},
): FairnessDimension {
  return {
    dimension: "gender",
    dimension_words: "Gender",
    not_recorded: 0,
    highest: "male",
    failed: false,
    groups: [group({ status: "pass", status_words: "Passes" })],
    ...changes,
  };
}

function report(
  dimensions: FairnessDimension[],
  changes: Partial<FairnessReport> = {},
): FairnessReport {
  return {
    id: "r1",
    plan_year: 2026,
    kind: "ratings",
    median_percent: null,
    basis: "as_it_stands",
    basis_words: "On the ratings as they stand: not final",
    trigger: "manual",
    top_code: "EE",
    min_group: 5,
    threshold_percent: "80.00",
    bottom_limit_percent: null,
    people: 24,
    failed: dimensions.some((d) => d.failed),
    dimensions,
    run_by: { person_ref: "P032", display_name: "Sadia Javed" },
    run_at: "2026-11-06T09:00:00Z",
    ...changes,
  };
}

function skew(changes: Partial<CalibrationSkew> = {}): CalibrationSkew {
  return {
    plan_year: 2026,
    group: "all",
    department: null,
    flags_on: true,
    off_message: null,
    rules_version: 1,
    curve_set: true,
    skew: [],
    ...changes,
  };
}

describe("the evidence pack in words", () => {
  it("counts confirmed feedback and check-ins, singular and plural", () => {
    expect(countsText({ feedback_count: 2, check_in_count: 1 })).toBe(
      "2 confirmed feedback items and 1 confirmed check-in this year",
    );
    expect(countsText({ feedback_count: 1, check_in_count: 0 })).toBe(
      "1 confirmed feedback item and 0 confirmed check-ins this year",
    );
  });

  it("says why there are no flags", () => {
    expect(
      flagsHeadline({ plan_year: 2026, rules_version: null, flags: [] }),
    ).toBe("No calibration flags: 2026 has no flag rules yet.");
    expect(
      flagsHeadline({ plan_year: 2026, rules_version: 1, flags: [] }),
    ).toBe("No flags on this rating.");
    const flag = {
      kind: "repeat" as const,
      kind_words: "The same rating, years running",
      words: "ME in 2026, 2025 and 2024.",
      sources: ["ENABLE 2025"],
    };
    expect(
      flagsHeadline({ plan_year: 2026, rules_version: 1, flags: [flag, flag] }),
    ).toBe("2 flags to discuss.");
  });
});

describe("a flag kept as a record (plan R3-2D slice 2)", () => {
  it("says who closed it and how, or that its facts no longer hold", () => {
    const record = (changes: Partial<FlagRecord>) =>
      ({
        status: "open",
        status_words: "Open",
        closed_by: null,
        ...changes,
      }) as FlagRecord;
    expect(flagRecordText(record({}))).toBe(
      "Open: closed by whoever holds the stage",
    );
    expect(
      flagRecordText(
        record({
          status: "dismissed",
          status_words: "Dismissed",
          closed_by: {
            display_name: "Fatima Zaidi",
          } as FlagRecord["closed_by"],
        }),
      ),
    ).toBe("Dismissed by Fatima Zaidi");
    expect(
      flagRecordText(
        record({ status: "cleared", status_words: "No longer holds" }),
      ),
    ).toBe("No longer holds");
  });
});

describe("the skew of a room's group", () => {
  it("shows the API's share against the curve", () => {
    expect(
      skewShareText({
        code: "EE",
        count: 0,
        percent: "0.0",
        target: "20",
        difference: "-20.0",
        flag: "below",
        flag_words: "Below the curve",
      }),
    ).toBe("EE 0.0%, curve 20%");
  });

  it("says why nothing shows", () => {
    expect(
      skewNote(skew({ flags_on: false, off_message: "Switched off." })),
    ).toBe("Switched off.");
    expect(skewNote(skew({ rules_version: null }))).toBe(
      "No calibration flag rules for 2026 yet.",
    );
    expect(skewNote(skew({ curve_set: false }))).toBe(
      "No agreed curve in this year's rules.",
    );
    expect(skewNote(skew())).toMatch(/large enough to measure/);
  });
});

describe("the fairness report in words", () => {
  it("names the dimensions below four-fifths", () => {
    expect(fairnessHeadline(report([dimension()]))).toBe(
      "Every group large enough to test passes the four-fifths rule.",
    );
    const failed = dimension({ failed: true });
    const location = dimension({
      dimension: "location",
      dimension_words: "Location",
      failed: true,
    });
    expect(fairnessHeadline(report([failed, location]))).toBe(
      "Below four-fifths by Gender, Location.",
    );
  });

  it("says what the increases' report counts (plan R3-4B, A-259)", () => {
    const increases = report([], {
      kind: "increments",
      top_code: null,
      median_percent: "9.5",
      basis: "signed_off",
      trigger: "sign_off",
    });
    expect(topWords(increases)).toBe(
      "increases at or above the median of 9.5%",
    );
    expect(rateHeading(increases)).toBe("At or above the median");
    expect(groupRateText(group(), increases)).toBe(
      "3 of 10 at or above the median (30.0%)",
    );
    expect(triggerText(increases)).toBe("at the sign-off");
    expect(kindLabel(increases)).toBe("Increases");
    expect(topWords(report([]))).toBe("EE ratings");
    expect(triggerText(report([]))).toBe("on request");
  });

  it("shows each group's rate and ratio as sent", () => {
    expect(groupRateText(group(), report([]))).toBe("3 of 10 rated EE (30.0%)");
    expect(ratioText(group())).toBe("60.0% of the highest");
    expect(ratioText(group({ status: "too_few", ratio: null }))).toBe(
      "Not compared",
    );
    expect(ratioText(group({ status: "pass", ratio: null }))).toBe(
      "Nobody rated top",
    );
  });

  it("counts the people not recorded", () => {
    const found = report([dimension({ not_recorded: 2 })]);
    expect(dimensionMeta(found.dimensions[0], found)).toBe(
      "24 people, 2 not recorded",
    );
  });
});

describe("the bottom test and small groups (plan R3-2D slice 3, A-320)", () => {
  const tested = group({
    status: "pass",
    status_words: "Passes",
    bottom: 2,
    bottom_rate: "20.0",
    bottom_ratio: "160.0",
    bottom_status: "fail",
    bottom_status_words: "Above 125% of the lowest",
  });

  it("shows the NI and U rate against the lowest group's", () => {
    expect(bottomRateText(tested)).toBe("2 of 10 rated NI or U (20.0%)");
    expect(bottomRatioText(tested)).toBe("160.0% of the lowest");
    expect(
      bottomRatioText(
        group({ bottom: 1, bottom_ratio: null, bottom_status: "fail" }),
      ),
    ).toBe("The lowest group has none");
    expect(
      bottomRatioText(
        group({ bottom: 0, bottom_ratio: null, bottom_status: "pass" }),
      ),
    ).toBe("None rated NI or U");
    expect(testsBottom([dimension({ groups: [tested] })])).toBe(true);
    expect(testsBottom([dimension()])).toBe(false);
  });

  it("shows a group too small to conclude by its size only", () => {
    const small = group({
      people: 1,
      top: null,
      rate: null,
      ratio: null,
      status: "too_few",
      status_words: "Too small to conclude",
      bottom: null,
      bottom_rate: null,
      bottom_status: "too_few",
    });
    expect(groupRateText(small, report([]))).toBe("1 person");
    expect(bottomRateText(small)).toBe("1 person");
    expect(ratioText(small)).toBe("Not compared");
    expect(bottomRatioText(small)).toBe("Not compared");
  });

  it("names the dimensions failing each test", () => {
    const both = { bottom_limit_percent: "125.00" };
    const passing = dimension({ bottom_failed: false });
    expect(fairnessHeadline(report([passing], both))).toBe(
      "Every group large enough to test passes both tests.",
    );
    // The API's `failed` covers both tests; only the bottom one failed here.
    const bottom = dimension({
      failed: true,
      bottom_failed: true,
      groups: [tested],
    });
    expect(fairnessHeadline(report([bottom], both))).toBe(
      "NI and U above 125.00% of the lowest group by Gender.",
    );
  });

  it("words the live test as a ratings report", () => {
    const live = { top_code: "EE" } as FairnessLive;
    expect(liveBasis(live)).toEqual({
      kind: "ratings",
      top_code: "EE",
      median_percent: null,
    });
    expect(topWords(liveBasis(live))).toBe("EE ratings");
  });
});
