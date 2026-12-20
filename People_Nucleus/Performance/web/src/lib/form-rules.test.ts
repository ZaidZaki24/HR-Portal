import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  MESSAGES,
  optionalDate,
  requiredDate,
  optionalNumber,
  optionalText,
  requiredChoice,
  requiredNumber,
  requiredText,
} from "./form-rules";

/** The messages a rule gives for an answer; [] when it passes. */
function messages(rule: z.ZodType, value: string): string[] {
  const result = rule.safeParse(value);
  return result.success ? [] : result.error.issues.map((i) => i.message);
}

function output(rule: z.ZodType, value: string): unknown {
  return rule.parse(value);
}

describe("requiredText", () => {
  const rule = requiredText(5);

  it("is required, and blank after trimming counts as missing", () => {
    expect(messages(rule, "")).toEqual([MESSAGES.required]);
    expect(messages(rule, "   ")).toEqual([MESSAGES.required]);
  });

  it("counts characters as the backend does, after trimming", () => {
    expect(messages(rule, "  abcde  ")).toEqual([]);
    expect(messages(rule, "abcdef")).toEqual([MESSAGES.tooLong(5)]);
    expect(messages(rule, "😀😀😀😀😀")).toEqual([]); // five characters, ten UTF-16 units
    expect(messages(rule, "زیادہ")).toEqual([]);
  });

  it("gives the trimmed text", () => {
    expect(output(rule, "  abc ")).toBe("abc");
  });
});

describe("optionalText", () => {
  it("treats blank as not given, and still checks length", () => {
    const rule = optionalText(3);
    expect(output(rule, "  ")).toBeUndefined();
    expect(messages(rule, "abcd")).toEqual([MESSAGES.tooLong(3)]);
  });
});

describe("numbers", () => {
  // Everything here is accepted by the backend's decimal parser (probed on
  // 7 Oct 2026); the browser must never refuse what the backend accepts.
  const backendAccepts = [
    "12.5",
    " 12.5 ",
    "+5",
    "-0",
    ".5",
    "5.",
    "1e2",
    "1E-2",
    "1_000",
    "_1", // the backend drops every "_", wherever it is
    "1._5",
    "1e2_",
    "١٢", // Arabic-Indic digits
    "۱۲", // Urdu (Extended Arabic-Indic) digits
    "12.5000000", // decimal places are the backend's to check
  ];
  const backendRefuses = [
    "12,5",
    "1 000",
    "NaN",
    "Infinity",
    "0x10",
    "lots",
    "1e",
    "_",
    "1٫5", // Arabic decimal separator
  ];

  it.each(backendAccepts)("accepts %j", (value) => {
    expect(messages(requiredNumber(), value)).toEqual([]);
    expect(messages(optionalNumber(), value)).toEqual([]);
  });

  it.each(backendRefuses)("refuses %j", (value) => {
    expect(messages(requiredNumber(), value)).toEqual([MESSAGES.number]);
  });

  it("required: blank is missing, not malformed", () => {
    expect(messages(requiredNumber(), "")).toEqual([MESSAGES.required]);
  });

  it("optional: blank is not given", () => {
    expect(output(optionalNumber(), "")).toBeUndefined();
  });

  it("is sent as typed, trimmed: decimals travel as strings", () => {
    expect(output(requiredNumber(), " 12.50 ")).toBe("12.50");
  });
});

describe("optionalDate", () => {
  const rule = optionalDate();

  it("accepts a real date as <input type=date> sends it", () => {
    expect(messages(rule, "2027-12-31")).toEqual([]);
    expect(messages(rule, "2028-02-29")).toEqual([]); // leap year
  });

  it("refuses what the backend refuses", () => {
    for (const value of ["2027-02-30", "2027-1-5", "20271231", "31/12/2027"]) {
      expect(messages(rule, value)).toEqual([MESSAGES.date]);
    }
  });

  it("treats blank as not given", () => {
    expect(output(rule, "")).toBeUndefined();
  });
});

describe("requiredDate", () => {
  const rule = requiredDate();

  it("needs a real date", () => {
    expect(messages(rule, "2027-12-31")).toEqual([]);
    expect(messages(rule, "")).toEqual([MESSAGES.required]);
    expect(messages(rule, "2027-02-30")).toEqual([MESSAGES.date]);
  });
});

describe("requiredChoice", () => {
  const rule = requiredChoice(["quant_up", "milestone"]);

  it("is required, like the backend's missing field", () => {
    expect(messages(rule, "")).toEqual([MESSAGES.required]);
  });

  it("accepts only the listed values", () => {
    expect(messages(rule, "milestone")).toEqual([]);
    expect(messages(rule, "sideways")).toEqual([MESSAGES.choice]);
  });
});

describe("messages", () => {
  // The backend's own words (backend/app/platform/problems.py), so an error
  // reads the same whichever side caught it.
  it("match the backend", () => {
    expect(MESSAGES.required).toBe("Required.");
    expect(MESSAGES.number).toBe("Enter a number.");
    expect(MESSAGES.date).toBe("Enter a date.");
    expect(MESSAGES.choice).toBe("Choose one of the options.");
    expect(MESSAGES.tooLong(200)).toBe("Too long: at most 200 characters.");
  });
});
