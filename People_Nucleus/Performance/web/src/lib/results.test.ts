import { describe, expect, it } from "vitest";

import {
  blockersText,
  changeText,
  checkLabel,
  lockedText,
  restateSchema,
  underpinSchema,
  versionKindLabel,
  lineStatusLabel,
  periodLabel,
  progressText,
  rejectSchema,
  resultDefaults,
  resultSchema,
  scoreText,
  sourceLabel,
  tierLabel,
  uploadSchema,
  valueText,
  waitingFor,
  type Result,
  type ScorecardResults,
} from "./results";

function result(changes: Partial<Result> = {}): Result {
  return {
    id: "r1",
    line_id: "l1",
    period_start: "2027-01-01",
    period_end: "2027-06-30",
    basis: "ytd",
    value: "48.5",
    tier: "closed",
    source: "manual_template",
    source_ref: "Results.xlsx",
    arrived_at: "2027-07-03T09:00:00Z",
    maker: { person_ref: "P040", display_name: "Sana Mir" },
    check_state: "waiting",
    checker: null,
    checked_at: null,
    check_reason: null,
    based_on_id: null,
    restatement_reason: null,
    allowed_actions: ["approve", "reject"],
    ...changes,
  };
}

describe("how a number is described", () => {
  it("says its kind, source and check in words (section 7)", () => {
    expect(tierLabel("provisional")).toBe("Provisional");
    expect(sourceLabel("data_warehouse")).toBe("Data warehouse");
    expect(sourceLabel("manual_template")).toBe("Excel template");
    expect(checkLabel("waiting")).toBe("Waiting for check");
    expect(checkLabel("not_needed")).toBe("Counts");
  });

  it("names the period it covers", () => {
    expect(periodLabel(result())).toBe("Year to date, to 30 Jun 2027");
    expect(
      periodLabel(
        result({
          basis: "period",
          period_start: "2027-06-01",
          period_end: "2027-06-30",
        }),
      ),
    ).toBe("1 Jun 2027 to 30 Jun 2027");
  });

  it("puts the line's unit after the value, as sent", () => {
    expect(valueText("95", "PKR m")).toBe("95 PKR m");
    expect(valueText("1200", null)).toBe("1200");
  });

  it("says why a line has no score (A-70)", () => {
    expect(lineStatusLabel("levels_missing")).toBe(
      "Not scored: levels missing",
    );
    expect(lineStatusLabel("no_full_year")).toBe("No full-year result yet");
  });
});

describe("the score", () => {
  it("is the API's figure, or how many lines are scored (A-121)", () => {
    expect(
      scoreText({ score_percent: "98.67", scored_lines: 2, line_count: 2 }),
    ).toBe("98.67%");
    expect(
      scoreText({ score_percent: null, scored_lines: 3, line_count: 8 }),
    ).toBe("Not scored yet: 3 of 8 lines");
    expect(
      scoreText({ score_percent: null, scored_lines: 0, line_count: 0 }),
    ).toBe("Not scored yet: no lines");
  });
});

describe("a suggested parent's progress (section 5)", () => {
  it("shows the share of the year's target so far when there is one", () => {
    expect(
      progressText({
        value: "62",
        unit: "merchants",
        tier: "closed",
        period_end: "2027-06-30",
        reached_percent: "62",
        reached_as_of: "2027-06-30",
      }),
    ).toBe("62% of the year's target so far · Closed, to 30 Jun 2027");
    expect(
      progressText({
        value: "41",
        unit: "NPS",
        tier: "provisional",
        period_end: "2027-06-30",
        reached_percent: null,
        reached_as_of: null,
      }),
    ).toBe("Latest: 41 NPS · Provisional, to 30 Jun 2027");
  });
});

describe("entering one number (A-127)", () => {
  it("starts on 1 January of the plan year, year to date, closed", () => {
    expect(resultDefaults(2027)).toEqual({
      period_start: "2027-01-01",
      period_end: "",
      basis: "ytd",
      value: "",
      tier: "closed",
    });
  });

  it("checks only the fixed rules; the period rules are the backend's", () => {
    const ok = resultSchema.safeParse({
      ...resultDefaults(2027),
      // Outside the plan year: the backend's to refuse.
      period_end: "2031-01-31",
      value: "1,2".replace(",", ""),
    });
    expect(ok.success).toBe(true);
    const bad = resultSchema.safeParse({
      ...resultDefaults(2027),
      period_end: "30/06/2027",
      value: "about 40",
      tier: "locked",
    });
    expect(bad.error?.issues.map((i) => i.path.join("."))).toEqual([
      "period_end",
      "value",
      "tier",
    ]);
  });

  it("needs a reason to reject", () => {
    expect(rejectSchema.safeParse({ reason: "  " }).success).toBe(false);
    expect(
      rejectSchema.safeParse({ reason: "Budget, not actual" }).success,
    ).toBe(true);
  });
});

describe("the queue of numbers to check", () => {
  it("lists only waiting numbers the caller may approve", () => {
    const results = {
      lines: [
        {
          history: [
            result({ id: "mine", allowed_actions: [] }),
            result({ id: "theirs" }),
            result({
              id: "done",
              check_state: "approved",
              allowed_actions: [],
            }),
          ],
        },
        { history: [result({ id: "other-line" })] },
      ],
    } as unknown as ScorecardResults;
    expect(waitingFor(results).map((r) => r.id)).toEqual([
      "theirs",
      "other-line",
    ]);
  });
});

describe("the template file (A-120)", () => {
  const files = (...list: File[]) =>
    Object.assign([...list], { length: list.length });

  it("must be one .xlsx file of at most 1 MB", () => {
    const xlsx = new File(["x"], "June results.XLSX");
    expect(uploadSchema.safeParse({ file: files(xlsx) }).success).toBe(true);
    const messages = (file: unknown) =>
      uploadSchema.safeParse({ file }).error?.issues.map((i) => i.message);
    expect(messages(files())).toEqual(["Required."]);
    expect(messages(files(new File(["x"], "results.csv")))).toEqual([
      "Choose the filled-in .xlsx template.",
    ]);
    const big = new File([new Uint8Array(1_000_001)], "results.xlsx");
    expect(messages(files(big))).toEqual(["The file is larger than 1 MB."]);
  });
});

describe("the lock, restatements and the underpin (plan R2-3B)", () => {
  it("says who locked the results", () => {
    expect(
      lockedText(
        { locked_by: { person_ref: "P003", display_name: "Sana Qureshi" } },
        "31 Jan 2028, 10:00",
      ),
    ).toBe("Locked 31 Jan 2028, 10:00 by Sana Qureshi");
  });

  it("says in words why the lock must wait (A-129, A-136)", () => {
    expect(
      blockersText({
        lines_without_closed_year: 1,
        lines_without_levels: 2,
        waiting: 3,
      }),
    ).toBe(
      "1 line has no approved closed number for the year; 2 lines have no target, threshold and stretch; 3 numbers wait for a check.",
    );
    expect(
      blockersText({
        lines_without_closed_year: 0,
        lines_without_levels: 0,
        waiting: 1,
      }),
    ).toBe("1 number waits for a check.");
  });

  it("names each kind of score version", () => {
    expect(versionKindLabel("lock")).toBe("Lock");
    expect(versionKindLabel("restatement")).toBe("Restatement");
    expect(versionKindLabel("underpin")).toBe("Underpin");
  });

  it("shows a changed line beside its earlier value, as sent", () => {
    const line = {
      line_id: "l1",
      kpi_name: "Revenue",
      value: "101",
      achievement_percent: "101",
      credit_percent: "103.33",
      previous_value: "103",
      previous_credit_percent: "110",
      changed: true,
    };
    expect(changeText(line, "PKR m")).toBe("103 PKR m → 101 PKR m");
    expect(changeText({ ...line, changed: false }, null)).toBe("101");
  });

  it("asks for a value and a reason to restate", () => {
    expect(
      restateSchema.safeParse({ value: "101", reason: "Audit" }).success,
    ).toBe(true);
    expect(
      restateSchema.safeParse({ value: "abc", reason: "Audit" }).success,
    ).toBe(false);
    expect(restateSchema.safeParse({ value: "101", reason: " " }).success).toBe(
      false,
    );
  });

  it("asks for the penalty, reason, approver and reference (A-133)", () => {
    const filled = {
      penalty_percent: "20",
      reason: "Internal audit finding",
      approved_by: "Audit Committee",
      approval_reference: "AC 2028/03",
    };
    expect(underpinSchema.safeParse(filled).success).toBe(true);
    expect(
      underpinSchema.safeParse({ ...filled, approved_by: "" }).success,
    ).toBe(false);
    // The range (0 to 100) is the backend's to check, with its own message.
    expect(
      underpinSchema.safeParse({ ...filled, penalty_percent: "120" }).success,
    ).toBe(true);
  });
});
