import { describe, expect, it } from "vitest";

import {
  breakAmounts,
  closeSchema,
  explainSchema,
  fileTitle,
  owedText,
  payrollHref,
  reconciliationText,
  rejectSchema,
  type PayrollBreak,
  type PayrollFile,
} from "./payroll";

const file = (over: Partial<PayrollFile> = {}): PayrollFile => ({
  id: "f1",
  plan_year: 2026,
  element: "bonus",
  currency: "PKR",
  file_no: 2,
  kind: "supplementary",
  headcount: 3,
  total_minor: 120_000,
  lines_sha256: "ab".repeat(32),
  approvals: [],
  made_by: { person_ref: "P032", display_name: "Rewards A" },
  made_at: "2026-12-01T09:00:00Z",
  state: "approved",
  checked_by: null,
  checked_at: null,
  check_reason: null,
  returns: 0,
  breaks: 0,
  unexplained: 0,
  reconciled: false,
  can_check: false,
  can_download: false,
  can_upload_return: false,
  ...over,
});

const gap = (over: Partial<PayrollBreak> = {}): PayrollBreak => ({
  id: "b1",
  person: { person_ref: "P012", display_name: "Someone" },
  kind: "amount_differs",
  expected_minor: 150_000,
  paid_minor: 140_000,
  paid_on: "2026-12-20",
  explanation: null,
  explained_by: null,
  explained_at: null,
  ...over,
});

describe("payrollHref", () => {
  it("opens the tab on the year, with the file when one is chosen", () => {
    expect(payrollHref(2026)).toBe("/pay?tab=payroll&year=2026");
    expect(payrollHref(2026, "abc")).toBe(
      "/pay?tab=payroll&year=2026&file=abc",
    );
  });
});

describe("a file in words", () => {
  it("names the element, number and currency", () => {
    expect(fileTitle(file())).toBe("Bonus file 2 (PKR)");
    expect(fileTitle(file({ element: "merit", file_no: 1 }))).toBe(
      "Merit increase file 1 (PKR)",
    );
  });

  it("says where the file stands against its return", () => {
    expect(reconciliationText(file({ state: "waiting" }))).toBe(
      "Not sent to payroll",
    );
    expect(reconciliationText(file({ state: "rejected" }))).toBe(
      "Not sent to payroll",
    );
    expect(reconciliationText(file())).toBe("No return yet");
    expect(
      reconciliationText(file({ returns: 1, breaks: 2, unexplained: 1 })),
    ).toBe("1 of 2 breaks to explain");
    expect(
      reconciliationText(
        file({ returns: 1, breaks: 1, unexplained: 0, reconciled: true }),
      ),
    ).toBe("Reconciled: 1 break explained");
    expect(reconciliationText(file({ returns: 1, reconciled: true }))).toBe(
      "Reconciled: every line matched",
    );
  });
});

describe("what an element owes", () => {
  it("lists the API's totals per currency", () => {
    expect(owedText({ owed: [] })).toBe("Nobody is owed outside a file.");
    expect(
      owedText({
        owed: [
          { currency: "PKR", people: 21, total_minor: 120_000 },
          { currency: "USD", people: 1, total_minor: 40_050 },
        ],
      }),
    ).toBe("PKR 1,200 for 21 people; USD 400.50 for 1 person");
  });
});

describe("a break's amounts", () => {
  it("shows both sides, or none where a side is missing", () => {
    expect(breakAmounts(gap(), "PKR")).toBe(
      "In the file: PKR 1,500. Paid: PKR 1,400.",
    );
    expect(
      breakAmounts(gap({ kind: "missing", paid_minor: null }), "PKR"),
    ).toBe("In the file: PKR 1,500. Paid: none.");
    expect(
      breakAmounts(gap({ kind: "extra", expected_minor: null }), "PKR"),
    ).toBe("In the file: none. Paid: PKR 1,400.");
  });
});

describe("the forms' fixed rules", () => {
  it("asks a reason to reject a file or explain a break", () => {
    expect(rejectSchema.safeParse({ reason: "  " }).success).toBe(false);
    expect(rejectSchema.safeParse({ reason: "Total wrong" }).success).toBe(
      true,
    );
    expect(explainSchema.safeParse({ reason: "" }).success).toBe(false);
    expect(explainSchema.safeParse({ reason: "x".repeat(1001) }).success).toBe(
      false,
    );
  });

  it("closes the year with or without a comment", () => {
    expect(closeSchema.safeParse({ reason: "" }).success).toBe(true);
    expect(closeSchema.safeParse({ reason: "All paid" }).success).toBe(true);
  });
});
