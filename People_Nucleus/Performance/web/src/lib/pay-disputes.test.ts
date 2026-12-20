import { describe, expect, it } from "vitest";

import {
  deadlineText,
  holdText,
  raiseSchema,
  settledText,
  standing,
  type PayDispute,
  type PayDisputeMine,
} from "./pay-disputes";

const dispute = (over: Partial<PayDispute> = {}): PayDispute => ({
  id: "d1",
  plan_year: 2026,
  person: { person_ref: "P012", display_name: "Ali Raza" },
  element: "bonus",
  status: "raised",
  is_open: true,
  final: null,
  reason: "My days are wrong",
  raised_at: "2026-11-11T09:00:00Z",
  checked_by: null,
  check_note: null,
  checked_at: null,
  decided_by: null,
  outcome: null,
  decision_reason: null,
  decided_at: null,
  escalate_by: null,
  escalation_reason: null,
  escalated_at: null,
  final_by: null,
  final_outcome: null,
  final_reason: null,
  final_at: null,
  settled_by: null,
  settled_at: null,
  settlement_note: null,
  settled_run_no: null,
  corrections: [],
  allowed_actions: [],
  ...over,
});

describe("pay disputes", () => {
  it("says what settled a dispute", () => {
    const by = { person_ref: "P032", display_name: "Rewards Head" };
    expect(settledText(dispute())).toBeNull();
    expect(
      settledText(
        dispute({
          settled_at: "2026-11-12T09:00:00Z",
          settled_by: by,
          settled_run_no: 2,
        }),
      ),
    ).toContain("bonus restatement 2");
    expect(
      settledText(
        dispute({ settled_at: "2026-11-12T09:00:00Z", settled_by: by }),
      ),
    ).toContain("approval of the correction");
  });

  it("words where a dispute stands from the API's fields", () => {
    expect(standing(dispute())).toBe("Waiting for Rewards' check");
    expect(standing(dispute({ status: "closed", final: "stands" }))).toBe(
      "The figure stands (final)",
    );
    expect(standing(dispute({ status: "closed", final: "recalculated" }))).toBe(
      "Recalculated: waiting for Rewards' correction",
    );
  });

  it("says the line is held only while the API says it is open", () => {
    expect(holdText(dispute())).toContain("bonus line stays out");
    expect(holdText(dispute({ is_open: false }))).toBeNull();
  });

  it("shows the deadline only while something may still be disputed", () => {
    const mine: PayDisputeMine = {
      plan_year: 2026,
      dispute_days: 10,
      dispute_by: "2026-11-25",
      can_dispute: ["merit"],
      disputes: [],
    };
    expect(deadlineText(mine)).toContain("10 working days");
    expect(deadlineText({ ...mine, can_dispute: [] })).toBeNull();
    expect(deadlineText({ ...mine, dispute_by: null })).toBeNull();
  });

  it("asks for a reason", () => {
    expect(
      raiseSchema.safeParse({ element: "bonus", reason: "  " }).success,
    ).toBe(false);
    expect(
      raiseSchema.safeParse({ element: "bonus", reason: "Days" }).success,
    ).toBe(true);
  });
});
