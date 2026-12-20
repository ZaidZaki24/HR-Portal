import { describe, expect, it } from "vitest";

import {
  approveSchema,
  declineSchema,
  opensText,
  optionalBody,
  requestSchema,
  stateLabel,
  untilText,
  type Grant,
} from "./break-glass";
import { MESSAGES } from "./form-rules";

const grant = (changes: Partial<Grant>): Grant =>
  ({
    state: "requested",
    requested_until: "2026-10-14",
    ends_on: null,
    ...changes,
  }) as Grant;

function errors(
  schema: { safeParse: (v: unknown) => unknown },
  value: unknown,
) {
  const result = schema.safeParse(value) as {
    success: boolean;
    error?: { issues: { path: PropertyKey[]; message: string }[] };
  };
  return result.success
    ? []
    : result.error!.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
}

describe("break-glass", () => {
  it("words each state", () => {
    expect(stateLabel("requested")).toBe("Waiting for the CPO");
    expect(stateLabel("active")).toBe("Active");
    expect(stateLabel("expired")).toBe("Expired");
    expect(stateLabel("something_new")).toBe("something_new");
  });

  it("says until when: the day asked for, then the day approved", () => {
    expect(untilText(grant({}))).toBe("Asked until 14 Oct 2026");
    expect(untilText(grant({ state: "active", ends_on: "2026-10-12" }))).toBe(
      "Until 12 Oct 2026",
    );
  });

  it("asks for a person, what it opens, a day and a reason, and nothing about the longest allowed", () => {
    expect(errors(requestSchema, {})).toEqual([
      `subject_person_ref: ${MESSAGES.required}`,
      "opens: Choose what it opens.",
      `ends_on: ${MESSAGES.required}`,
      `reason: ${MESSAGES.required}`,
    ]);
    // A day a year away is the backend's to refuse (a run-time setting).
    expect(
      errors(requestSchema, {
        subject_person_ref: "P012",
        opens: ["goals", "pay"],
        ends_on: "2027-10-09",
        reason: "Case 2026-114",
      }),
    ).toEqual([]);
  });

  it("says what a grant opens in words (A-185)", () => {
    expect(opensText(["goals"])).toBe("goals");
    expect(opensText(["pay", "goals"])).toBe("goals and pay");
    expect(opensText(["goals", "ratings", "pay"])).toBe(
      "goals, ratings and pay",
    );
  });

  it("lets the CPO approve without changing anything, but not decline without a reason", () => {
    expect(errors(approveSchema, { ends_on: "", reason: "" })).toEqual([]);
    expect(errors(declineSchema, { reason: " " })).toEqual([
      `reason: ${MESSAGES.required}`,
    ]);
  });

  it("leaves blank optional answers out of the request", () => {
    expect(optionalBody({ ends_on: "", reason: " Shorter " })).toEqual({
      reason: "Shorter",
    });
  });
});
