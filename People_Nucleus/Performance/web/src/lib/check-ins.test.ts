import { describe, expect, it } from "vitest";

import {
  bookBody,
  bookSchema,
  busyText,
  pakistanTime,
  recordingText,
  statusText,
  summaryBody,
  summaryDefaults,
  summarySchema,
  timeRange,
  withText,
  type CheckIn,
  type Summary,
} from "./check-ins";
import { listRows } from "./feedback";
import { activeNavId } from "./nav";

const ALI = { person_ref: "P012", display_name: "Ali Raza" };
const FATIMA = { person_ref: "P011", display_name: "Fatima Zaidi" };

function checkIn(overrides: Partial<CheckIn>): CheckIn {
  return {
    id: "c1",
    employee: ALI,
    manager: FATIMA,
    status: "scheduled",
    starts_at: "2027-02-03T05:00:00Z",
    ends_at: "2027-02-03T05:30:00Z",
    mode: null,
    join_url: "https://teams.example/join",
    recording: {
      allowed: true,
      consent: { employee: false, manager: false },
      on: false,
    },
    agenda: null,
    summary: null,
    earlier_summaries: [],
    has_transcript: false,
    confirm_by: null,
    unconfirmed_at_year_end: false,
    allowed_actions: [],
    ...overrides,
  };
}

function form(values: Record<string, string | string[]>) {
  return {
    get: (name: string) => {
      const v = values[name];
      return typeof v === "string" ? v : "";
    },
    getAll: (name: string) => {
      const v = values[name];
      return Array.isArray(v) ? v : typeof v === "string" && v ? [v] : [];
    },
  };
}

describe("the state in words", () => {
  it("names each state, and Not confirmed at year-end (section 6)", () => {
    expect(statusText(checkIn({ status: "held" }))).toBe(
      "Held, summary to write",
    );
    expect(
      statusText(
        checkIn({ status: "summarised", unconfirmed_at_year_end: true }),
      ),
    ).toBe("Not confirmed");
  });
});

describe("what recording is doing", () => {
  const recording = (
    on: boolean,
    employee: boolean,
    manager: boolean,
    allowed = true,
  ) => ({ allowed, consent: { employee, manager }, on });

  it("says who it is waiting for", () => {
    expect(
      recordingText(
        checkIn({ mode: "record", recording: recording(false, false, true) }),
      ),
    ).toBe("Not recording. Waiting for Ali Raza to agree.");
    expect(
      recordingText(
        checkIn({ mode: "record", recording: recording(false, false, false) }),
      ),
    ).toBe("Not recording. Waiting for Ali Raza and Fatima Zaidi to agree.");
  });

  it("says when it runs, when it is notes only, and when it is switched off", () => {
    expect(
      recordingText(
        checkIn({ mode: "record", recording: recording(true, true, true) }),
      ),
    ).toContain("either of you can stop it");
    expect(recordingText(checkIn({ mode: "notes_only" }))).toBe(
      "Notes only. Nothing is recorded.",
    );
    expect(
      recordingText(
        checkIn({
          mode: "record",
          recording: recording(false, true, true, false),
        }),
      ),
    ).toBe("Recording check-ins is switched off.");
    expect(recordingText(checkIn({}))).toContain("Not chosen yet");
  });
});

describe("times, shown in Pakistan time", () => {
  it("formats a range and a busy day", () => {
    expect(timeRange("2027-02-03T05:00:00Z", "2027-02-03T05:30:00Z")).toBe(
      "10:00 to 10:30",
    );
    expect(busyText({ person: ALI, available: false, blocks: [] })).toBe(
      "Calendar could not be read",
    );
    expect(busyText({ person: ALI, available: true, blocks: [] })).toBe(
      "Free all day",
    );
    expect(
      busyText({
        person: ALI,
        available: true,
        blocks: [
          { start: "2027-02-03T04:00:00Z", end: "2027-02-03T05:00:00Z" },
        ],
      }),
    ).toBe("09:00 to 10:00");
  });

  it("sends the booked time with the Pakistan offset", () => {
    expect(pakistanTime("2027-02-03", "14:30")).toBe(
      "2027-02-03T14:30:00+05:00",
    );
    expect(
      bookBody({
        employee_ref: "P012",
        day: "2027-02-03",
        start: "10:00",
        end: "10:30",
      }),
    ).toEqual({
      employee_ref: "P012",
      starts_at: "2027-02-03T10:00:00+05:00",
      ends_at: "2027-02-03T10:30:00+05:00",
    });
  });

  it("checks only that a day and clock times were given", () => {
    const ok = {
      employee_ref: "P012",
      day: "2027-02-03",
      start: "10:00",
      end: "10:30",
    };
    expect(bookSchema.safeParse(ok).success).toBe(true);
    expect(bookSchema.safeParse({ ...ok, start: "25:00" }).success).toBe(false);
    expect(bookSchema.safeParse({ ...ok, day: "" }).success).toBe(false);
    // Whether the end is after the start is the backend rule.
    expect(bookSchema.safeParse({ ...ok, end: "09:00" }).success).toBe(true);
  });
});

describe("the other person", () => {
  it("is named from the side of whoever is looking", () => {
    const c = checkIn({});
    expect(withText(c, "P012")).toBe("With Fatima Zaidi");
    expect(withText(c, "P011")).toBe("With Ali Raza");
    expect(withText(c, "P010")).toBe("Ali Raza with Fatima Zaidi");
  });
});

describe("the summary form", () => {
  const people = { employee: "P012", manager: "P011" };

  it("leaves out blank actions and blank disagreements", () => {
    const body = summaryBody(
      form({
        went_well: "Good progress.",
        to_improve: "Hand-offs.",
        action_1_text: "Agree a checklist",
        action_1_owner: "P011",
        action_1_due: "2027-03-31",
        action_2_text: "  ",
        employee_words: "The target is too high.",
        manager_words: "",
        kpi_ids: ["k1", "k2"],
      }),
      people,
    );
    expect(body.actions).toEqual([
      {
        text: "Agree a checklist",
        owner_person_ref: "P011",
        due_date: "2027-03-31",
      },
    ]);
    expect(body.disagreements).toEqual([
      { person_ref: "P012", words: "The target is too high." },
    ]);
    expect(body.kpi_ids).toEqual(["k1", "k2"]);
  });

  it("gives an action with no owner to the employee", () => {
    const body = summaryBody(
      form({ went_well: "a", to_improve: "b", action_1_text: "Do it" }),
      people,
    );
    expect(body.actions?.[0]).toEqual({
      text: "Do it",
      owner_person_ref: "P012",
      due_date: null,
    });
  });

  it("starts again from the last version sent (A-32)", () => {
    const previous: Summary = {
      version_no: 1,
      went_well: "Good.",
      to_improve: "Less.",
      actions: [{ text: "Do it", owner: FATIMA, due_date: null }],
      disagreements: [{ person: ALI, words: "Too high." }],
      kpis: [{ id: "k1", name: "Merchants" }],
      from_agent: false,
      sent_by: FATIMA,
      sent_at: "2027-02-03T06:00:00Z",
      responses: [],
    };
    const defaults = summaryDefaults(previous, people);
    expect(defaults.went_well).toBe("Good.");
    expect(defaults.action_1_owner).toBe("P011");
    expect(defaults.action_2_owner).toBe("P012");
    expect(defaults.employee_words).toBe("Too high.");
    expect(defaults.kpi_ids).toEqual(["k1"]);
    expect(summaryDefaults(null, people).went_well).toBe("");
  });

  it("needs what went well and what to improve", () => {
    const values = summaryDefaults(null, people);
    expect(summarySchema.safeParse(values).success).toBe(false);
    expect(
      summarySchema.safeParse({ ...values, went_well: "a", to_improve: "b" })
        .success,
    ).toBe(true);
  });
});

describe("the My performance list with check-ins (A-59)", () => {
  it("puts check-ins between KPIs and feedback, each with its own row id", () => {
    const rows = listRows([{ id: "k1" }], [], [checkIn({ id: "c9" })]);
    expect(rows.map((r) => [r.type, r.id])).toEqual([
      ["kpi", "kpi-k1"],
      ["check_in", "check-in-c9"],
    ]);
  });

  it("keeps My performance lit on a check-in page", () => {
    expect(activeNavId("/check-ins/c9")).toBe("my");
  });
});
