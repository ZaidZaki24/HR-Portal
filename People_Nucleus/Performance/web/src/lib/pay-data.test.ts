import { describe, expect, it } from "vitest";

import { formatMoney } from "./format";
import {
  ageLabel,
  benchmarkUploadSchema,
  commissionUploadSchema,
  quarterLabel,
  rejectSchema,
  stateLabel,
  surveyLabel,
  veonUploadSchema,
  type Upload,
} from "./pay-data";

function upload(changes: Partial<Upload> = {}): Upload {
  return {
    id: "u1",
    kind: "benchmark",
    file_name: "Benchmark.xlsx",
    row_count: 12,
    plan_year: null,
    quarter: null,
    version_no: 3,
    survey_name: "Mercer TRS",
    survey_date: "2026-05-01",
    age_months: 5,
    older_than_limit: false,
    uploaded_at: "2026-10-26T09:00:00Z",
    maker: { person_ref: "P032", display_name: "Head of Rewards" },
    check_state: "waiting",
    checker: null,
    checked_at: null,
    check_reason: null,
    in_force: false,
    allowed_actions: [],
    ...changes,
  };
}

const files = (...list: File[]) =>
  Object.assign([...list], { length: list.length });

describe("money from minor units (CLAUDE.md section 3)", () => {
  it("shows the amount as sent, split as text, never rounded", () => {
    expect(formatMoney(300_000_000, "PKR")).toBe("PKR 3,000,000");
    expect(formatMoney(530_000_050, "PKR")).toBe("PKR 5,300,000.50");
    expect(formatMoney(5, "USD")).toBe("USD 0.05");
    expect(formatMoney(0, "PKR")).toBe("PKR 0");
    expect(formatMoney(-1_250, "USD")).toBe("USD -12.50");
    // A large salary in paisa keeps every digit.
    expect(formatMoney(123_456_789_012_345, "PKR")).toBe(
      "PKR 1,234,567,890,123.45",
    );
  });
});

describe("a file's state, as text", () => {
  it("says in force first, then the check", () => {
    expect(
      stateLabel(upload({ in_force: true, check_state: "approved" })),
    ).toBe("In force");
    expect(stateLabel(upload({ check_state: "approved" }))).toBe(
      "Approved, replaced",
    );
    expect(stateLabel(upload())).toBe("Waiting for a check");
    expect(stateLabel(upload({ check_state: "rejected" }))).toBe("Rejected");
  });

  it("names the survey, the quarter and the age the API gave", () => {
    expect(surveyLabel(upload())).toBe("Mercer TRS, 1 May 2026");
    expect(quarterLabel(upload({ plan_year: 2027, quarter: 2 }))).toBe(
      "Q2 2027",
    );
    expect(ageLabel(upload(), 18)).toBe("5 months old");
    expect(ageLabel(upload({ age_months: 1 }), 18)).toBe("1 month old");
    expect(
      ageLabel(upload({ age_months: 20, older_than_limit: true }), 18),
    ).toBe("Older than 18 months");
    // A-333: the newest plan year whose matrix design sets the limit.
    expect(
      ageLabel(upload({ age_months: 14, older_than_limit: true }), 12, 2027),
    ).toBe("Older than 12 months (plan year 2027's limit)");
  });
});

describe("the upload forms check fixed rules only", () => {
  const xlsx = new File(["x"], "Survey.xlsx");

  it("needs a survey name, a date and one .xlsx file for a benchmark", () => {
    expect(
      benchmarkUploadSchema.safeParse({
        benchmark_file: files(xlsx),
        survey_name: "Mercer TRS",
        survey_date: "2026-05-01",
      }).success,
    ).toBe(true);
    const issues = benchmarkUploadSchema
      .safeParse({
        benchmark_file: files(),
        survey_name: " ",
        survey_date: "May",
      })
      .error?.issues.map((i) => i.path.join("."));
    expect(issues).toEqual(["benchmark_file", "survey_name", "survey_date"]);
  });

  it("needs a quarter from 1 to 4 for a commission list", () => {
    const ok = (quarter: string) =>
      commissionUploadSchema.safeParse({
        commission_file: files(xlsx),
        quarter,
      }).success;
    expect(ok("3")).toBe(true);
    expect(ok("5")).toBe(false);
    expect(ok("")).toBe(false);
  });

  it("refuses a file that is not .xlsx or is over 1 MB", () => {
    const messages = (file: File) =>
      veonUploadSchema
        .safeParse({ file: files(file) })
        .error?.issues.map((i) => i.message);
    expect(messages(new File(["x"], "VEON.csv"))).toEqual([
      "Choose the filled-in .xlsx file.",
    ]);
    expect(
      messages(new File([new Uint8Array(1_000_001)], "VEON.xlsx")),
    ).toEqual(["The file is larger than 1 MB."]);
  });

  it("asks for a reason before a rejection", () => {
    expect(rejectSchema.safeParse({ reason: "  " }).success).toBe(false);
    expect(rejectSchema.safeParse({ reason: "Old survey" }).success).toBe(true);
  });
});
