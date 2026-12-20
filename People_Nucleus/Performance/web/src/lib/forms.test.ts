import { describe, expect, it } from "vitest";

import {
  bodyFrom,
  fieldId,
  formFailure,
  formSuccess,
  formUnreachable,
  initialFormState,
  isProblem,
  problemToFormErrors,
  readValues,
  summaryItems,
  UNREACHABLE_MESSAGE,
  type Problem,
} from "./forms";

function problem(overrides: Partial<Problem> = {}): Problem {
  return {
    type: "about:blank",
    title: "Unprocessable Content",
    status: 422,
    detail: "Some answers need changing.",
    code: "validation_failed",
    errors: [],
    ...overrides,
  };
}

describe("problemToFormErrors", () => {
  it("groups field errors by field and keeps the form's message", () => {
    const result = problemToFormErrors(
      problem({
        errors: [
          { field: "name", code: "missing", message: "Required." },
          { field: "content.target", code: "a", message: "Enter a number." },
          { field: "content.target", code: "b", message: "Too many digits." },
        ],
      }),
    );
    expect(result).toEqual({
      message: "Some answers need changing.",
      fieldErrors: {
        name: ["Required."],
        "content.target": ["Enter a number.", "Too many digits."],
      },
    });
  });

  it("falls back to the title when there is no detail", () => {
    expect(
      problemToFormErrors(
        problem({ status: 409, title: "Conflict", detail: null }),
      ).message,
    ).toBe("Conflict");
  });

  it("asks the person to sign in again on 401", () => {
    expect(problemToFormErrors(problem({ status: 401 })).message).toMatch(
      /no longer signed in/,
    );
  });

  it("shows nothing from a server error or a body that is not a problem", () => {
    const leaky = problem({ status: 500, detail: "password=hunter2" });
    expect(problemToFormErrors(leaky).message).not.toContain("hunter2");
    expect(problemToFormErrors("<html>Bad gateway</html>").message).toMatch(
      /Something went wrong/,
    );
    expect(problemToFormErrors(undefined).fieldErrors).toEqual({});
  });
});

describe("isProblem", () => {
  it("needs code, status and title", () => {
    expect(isProblem(problem())).toBe(true);
    expect(isProblem({ detail: "Not Found" })).toBe(false);
    expect(isProblem(null)).toBe(false);
  });
});

describe("form states", () => {
  const values = { name: "Grow wallets" };
  const start = initialFormState({ name: "" });

  it("count every answer and keep what was typed", () => {
    const failed = formFailure(start, values, problem());
    expect(failed).toMatchObject({ status: "error", attempt: 1, values });

    const again = formUnreachable(failed, values);
    expect(again).toMatchObject({
      status: "error",
      message: UNREACHABLE_MESSAGE,
      attempt: 2,
      values,
    });

    const done = formSuccess(again, values, "Saved.");
    expect(done).toEqual({
      status: "success",
      message: "Saved.",
      fieldErrors: {},
      values,
      attempt: 3,
    });
  });
});

describe("readValues and bodyFrom", () => {
  it("reads named fields as typed, blank for missing ones", () => {
    const formData = new FormData();
    formData.set("name", "  زیادہ صارفین ");
    formData.set("$ACTION_ID_abc", "");
    formData.set("file", new Blob(["x"]));
    expect(readValues(formData, ["name", "target", "file"])).toEqual({
      name: "  زیادہ صارفین ",
      target: "",
      file: "",
    });
  });

  it("leaves blank answers out and changes nothing else", () => {
    expect(bodyFrom({ name: " Grow ", target: "", reason: "   " })).toEqual({
      name: " Grow ",
    });
  });
});

describe("summaryItems", () => {
  const labels = { name: "Name", weight_percent: "Weight (%)" };

  it("lists errors in the form's field order, linked to the field", () => {
    expect(
      summaryItems(
        {
          weight_percent: ["Must be between 5% and 40%."],
          name: ["Required."],
        },
        labels,
      ),
    ).toEqual([
      { href: "#field-name", text: "Name: Required." },
      {
        href: "#field-weight_percent",
        text: "Weight (%): Must be between 5% and 40%.",
      },
    ]);
  });

  it("puts errors for fields not on the form last, without a link", () => {
    expect(
      summaryItems(
        { "query.limit": ["Too big."], name: ["Required."] },
        labels,
      ),
    ).toEqual([
      { href: "#field-name", text: "Name: Required." },
      { text: "Too big." },
    ]);
  });
});

describe("fieldId", () => {
  it("makes a safe id from a body path", () => {
    expect(fieldId("content.target")).toBe("field-content-target");
    expect(fieldId("lines.0.weight")).toBe("field-lines-0-weight");
    // Two forms on one screen: each field keeps an id of its own.
    expect(fieldId("reason", "withdraw-1a2b")).toBe(
      "field-withdraw-1a2b-reason",
    );
  });
});

describe("a server error the backend worded for the person", () => {
  it("shows the Goal Agent's own message, not the general one", () => {
    const detail =
      "The Goal Agent could not draft this just now. Enter the KPI yourself.";
    expect(
      problemToFormErrors({
        type: "about:blank",
        title: "Bad Gateway",
        status: 502,
        detail,
        code: "agent_unavailable",
        errors: [],
      }).message,
    ).toBe(detail);
  });
});
