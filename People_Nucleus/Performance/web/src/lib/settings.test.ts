import { describe, expect, it } from "vitest";

import { formatDateTime } from "./format";
import {
  groupLabel,
  rowId,
  rowTitle,
  settingBody,
  settingDefaults,
  settingLabels,
  settingSchema,
  type SettingInput,
  type SettingRow,
} from "./settings";

function row(overrides: Partial<SettingRow>): SettingRow {
  return {
    key: "kpi_weight_max",
    scope_ref: null,
    scope_name: null,
    label: "Largest weight for one KPI",
    description: "",
    basis: "P-01",
    input: "percent",
    unit: "%",
    value: "40",
    display: "40%",
    is_default: true,
    valid_from: null,
    changed_by: null,
    reason: null,
    etag: '"default"',
    allowed_actions: ["change"],
    group: "general",
    note: null,
    ...overrides,
  };
}

/** A form as submitted: single values and lists. */
function form(values: Record<string, string | string[]>) {
  return {
    get: (name: string) => {
      const v = values[name];
      return typeof v === "string" ? v : "";
    },
    getAll: (name: string) => {
      const v = values[name];
      return Array.isArray(v) ? v : v ? [v] : [];
    },
  };
}

describe("rows", () => {
  it("are identified by key and entity", () => {
    expect(rowId(row({}))).toBe("kpi_weight_max");
    expect(
      rowId(row({ key: "agent_enabled.goal", scope_ref: "JAZZCASH" })),
    ).toBe("agent_enabled.goal:JAZZCASH");
  });

  it("name the entity in a per-entity title", () => {
    expect(rowTitle(row({ label: "Goal Agent", scope_name: "JazzCash" }))).toBe(
      "Goal Agent: JazzCash",
    );
  });
});

describe("settingLabels", () => {
  it("label the value with its unit, then the reason", () => {
    expect(settingLabels(row({}))).toEqual({
      value: "Largest weight for one KPI (%)",
      reason: "Reason",
    });
  });

  it("give a date range two fields, named by their path in the body", () => {
    expect(Object.keys(settingLabels(row({ input: "date_range" })))).toEqual([
      "value.opens",
      "value.closes",
      "reason",
    ]);
  });
});

describe("settingDefaults", () => {
  it("start from the value in force, shaped for the control", () => {
    expect(settingDefaults(row({})).value).toBe("40");
    expect(
      settingDefaults(
        row({ input: "dates", value: ["2027-02-05", "2027-03-23"] }),
      ).value,
    ).toBe("2027-02-05\n2027-03-23");
    expect(
      settingDefaults(row({ input: "weekdays", value: ["sat", "sun"] })).value,
    ).toEqual(["sat", "sun"]);
    expect(settingDefaults(row({ input: "on_off", value: false })).value).toBe(
      "false",
    );
    expect(
      settingDefaults(row({ input: "date_range", value: null })).value,
    ).toEqual({ opens: "", closes: "" });
  });
});

describe("settingBody", () => {
  it("sends numbers as typed; the backend converts and checks them", () => {
    expect(
      settingBody("percent", null, form({ value: " 35 ", reason: "ELT" })),
    ).toEqual({ value: " 35 ", scope_ref: null, reason: "ELT" });
  });

  it("sends the entity for a per-entity setting", () => {
    expect(
      settingBody("on_off", "JAZZCASH", form({ value: "false", reason: "x" })),
    ).toEqual({ value: "false", scope_ref: "JAZZCASH", reason: "x" });
  });

  it("reads ticked weekdays as a list", () => {
    expect(
      settingBody(
        "weekdays",
        null,
        form({ value: ["fri", "sat"], reason: "x" }),
      ).value,
    ).toEqual(["fri", "sat"]);
    expect(settingBody("weekdays", null, form({ reason: "x" })).value).toEqual(
      [],
    );
  });

  it("reads holidays one per line, ignoring blank lines", () => {
    expect(
      settingBody(
        "dates",
        null,
        form({ value: "2027-02-05\r\n\n 2027-03-23 \n", reason: "x" }),
      ).value,
    ).toEqual(["2027-02-05", "2027-03-23"]);
  });

  it("clears a window left wholly blank, and leaves out a blank half", () => {
    expect(
      settingBody("date_range", null, form({ reason: "x" })).value,
    ).toBeNull();
    expect(
      settingBody(
        "date_range",
        null,
        form({ "value.opens": "2026-12-01", reason: "x" }),
      ).value,
    ).toEqual({ opens: "2026-12-01" });
  });
});

describe("settingSchema", () => {
  function errors(input: SettingInput, values: Record<string, unknown>) {
    const result = settingSchema(input).safeParse(values);
    return result.success
      ? {}
      : Object.fromEntries(
          result.error.issues.map((i) => [i.path.join("."), i.message]),
        );
  }

  it("needs a reason", () => {
    expect(errors("percent", { value: "35", reason: " " })).toEqual({
      reason: "Required.",
    });
  });

  it("checks only the fixed rules: format, not the limits", () => {
    expect(errors("percent", { value: "lots", reason: "x" })).toEqual({
      value: "Enter a number.",
    });
    // 500% is the backend's to refuse: limits are never checked here.
    expect(errors("percent", { value: "500", reason: "x" })).toEqual({});
  });

  it("names the holiday line that is not a date", () => {
    expect(
      errors("dates", { value: "2027-02-05\n5 Feb", reason: "x" }),
    ).toEqual({ value: "Line 2: Enter a date." });
  });

  it("checks each date of the window", () => {
    expect(
      errors("date_range", {
        value: { opens: "2026-12-01", closes: "soon" },
        reason: "x",
      }),
    ).toEqual({ "value.closes": "Enter a date." });
  });

  it("needs the agent switch answered", () => {
    expect(errors("on_off", { value: "", reason: "x" })).toEqual({
      value: "Required.",
    });
  });
});

describe("formatDateTime", () => {
  it("shows UTC times in Pakistan time", () => {
    expect(formatDateTime("2026-10-07T09:05:00Z")).toBe("7 Oct 2026, 14:05");
    expect(formatDateTime("2026-12-31T20:30:00Z")).toBe("1 Jan 2027, 01:30");
  });
});

describe("the AI agents' switches", () => {
  it("are listed under their own chip", () => {
    expect(groupLabel("ai_agents")).toBe("AI agents");
    expect(groupLabel("general")).toBe("General");
  });

  it("name the entity, or every entity, in the title", () => {
    expect(
      rowTitle(
        row({
          key: "agent_enabled.feedback",
          label: "Feedback Agent",
          scope_ref: "JAZZCASH",
          scope_name: "JazzCash",
          group: "ai_agents",
          note: "Not built yet",
        }),
      ),
    ).toBe("Feedback Agent: JazzCash");
    expect(
      rowTitle(
        row({
          key: "agent_enabled_everywhere.goal",
          label: "Goal Agent, every entity",
          group: "ai_agents",
        }),
      ),
    ).toBe("Goal Agent, every entity");
  });
});
