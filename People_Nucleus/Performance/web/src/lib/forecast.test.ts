import { describe, expect, it } from "vitest";

import {
  bandLabel,
  bandTone,
  countedText,
  errorText,
  monthLabel,
  neededText,
  noteSchema,
  patternText,
  projectedText,
  rangeText,
  trackOutcome,
  type Forecast,
  type LineForecast,
  type TrackRow,
} from "./forecast";

const line: LineForecast = {
  line_id: "l1",
  kpi_name: "Service revenue",
  unit: "PKR m",
  better: "higher",
  year_counted: "sum",
  months_used: 3,
  pattern: "even",
  pattern_from: null,
  likely: "108",
  low: "99",
  high: "117",
  likely_achievement_percent: "108",
  likely_credit_percent: "126.67",
  band: "on_track",
  needed: { threshold: "8.67", target: "10", stretch: "12" },
  sources: [],
  confidence: { level: "low", reason: "Only 3 closed months." },
};

const track: TrackRow = {
  as_of_month: 3,
  made_at: "2027-04-02T00:00:00Z",
  method_version: 1,
  likely_percent: "109.6",
  low_percent: "100",
  high_percent: "120",
  final_percent: "98",
  error_points: "11.6",
  in_range: false,
};

describe("the forecast's words", () => {
  it("names the month the forecast is made from", () => {
    expect(monthLabel(3, 2027)).toBe("March 2027");
  });

  it("states every band in words, not colour alone", () => {
    expect(bandLabel("at_risk")).toBe("At risk");
    expect(bandLabel(null)).toBe("No band: levels missing");
    expect(bandTone("off_track")).toBe("danger");
    expect(bandTone(null)).toBe("muted");
  });

  it("shows the API's values in the line's unit, as sent", () => {
    expect(rangeText(line)).toBe("99 to 117 PKR m");
    expect(rangeText({ ...line, low: "108", high: "108" })).toBe("108 PKR m");
    expect(neededText("10", line)).toBe("10 PKR m a month");
    expect(neededText("10", { ...line, better: "lower" })).toBe(
      "At most 10 PKR m a month",
    );
    expect(neededText(null, line)).toBe("");
  });

  it("says which pattern was used and how the year is counted", () => {
    expect(patternText(line)).toBe(
      "Even months: the plain year-to-date run-rate",
    );
    expect(
      patternText({ pattern: "last_year", pattern_from: "JazzWorld 2026" }),
    ).toBe("Adjusted for last year's months (JazzWorld 2026)");
    expect(countedText("average")).toBe("Average of the months");
  });

  it("shows the projected score with its range, or why there is none", () => {
    const forecast = {
      projected_score: {
        likely_percent: "109.6",
        low_percent: "100",
        high_percent: "120",
      },
      lines_forecast: 2,
      line_count: 2,
    } as Forecast;
    expect(projectedText(forecast)).toBe("109.6%, range 100% to 120%");
    expect(projectedText({ ...forecast, projected_score: null })).toBe(
      "Not projected: 2 of 2 lines have a credit.",
    );
  });

  it("sets each kept forecast beside the final score", () => {
    expect(trackOutcome(track)).toBe("Outside the range");
    expect(errorText(track)).toBe("+11.6 points");
    expect(errorText({ ...track, error_points: "-2.5" })).toBe("-2.5 points");
    expect(trackOutcome({ ...track, final_percent: null })).toBe(
      "Final score not locked yet",
    );
  });
});

describe("the ELT note form", () => {
  it("asks only for the text, and needs some", () => {
    const ok = noteSchema.safeParse({ text: "JazzWorld lands at 109.6%." });
    expect(ok.success).toBe(true);
    const empty = noteSchema.safeParse({ text: " " });
    expect(empty.error?.issues.map((i) => i.path.join("."))).toEqual(["text"]);
  });
});
