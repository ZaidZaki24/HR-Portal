import { describe, expect, it } from "vitest";

import { summaryDefaults } from "./check-ins";
import {
  draftAsSummary,
  findingLabel,
  isToneReview,
  slotsFrom,
  slotValues,
  type SummaryDraft,
} from "./feedback-agent";

const ALI = { person_ref: "P012", display_name: "Ali Raza" };
const FATIMA = { person_ref: "P011", display_name: "Fatima Zaidi" };

const draft: SummaryDraft = {
  suggestion_id: "9a1d0000-0000-4000-8000-000000000009",
  went_well: "The onboarding numbers are ahead of plan.",
  to_improve: "The monthly progress came in late twice.",
  actions: [
    {
      text: "Send the monthly progress on time",
      owner: ALI,
      due_date: "2027-02-17",
    },
    { text: "Ask about campaign support", owner: FATIMA, due_date: null },
  ],
  disagreements: [
    { person: ALI, words: "I do not agree." },
    { person: FATIMA, words: "I still think the target is too easy now." },
    { person: ALI, words: "The target is right as it stands." },
  ],
  sources: [
    { part: "Actions", source: "What each person said they would do." },
  ],
  left_out: [],
  confidence: { level: "medium", reason: "Drafted from the transcript." },
  provider: "stand-in",
};

describe("a suggested slot (A-73)", () => {
  it("fills the booking form in Pakistan time", () => {
    expect(
      slotValues({
        starts_at: "2027-02-01T05:00:00Z",
        ends_at: "2027-02-01T05:30:00Z",
      }),
    ).toEqual({ day: "2027-02-01", start: "10:00", end: "10:30" });
    // Late evening UTC is already the next day in Pakistan.
    expect(
      slotValues({
        starts_at: "2027-02-01T20:00:00+00:00",
        ends_at: "2027-02-01T20:30:00+00:00",
      }).day,
    ).toBe("2027-02-02");
  });

  it("looks from the chosen day, or from today in Pakistan", () => {
    expect(slotsFrom("2027-02-03")).toBe("2027-02-03");
    expect(slotsFrom("", new Date("2027-02-01T20:00:00Z"))).toBe("2027-02-02");
    expect(slotsFrom("soon", new Date("2027-02-01T05:00:00Z"))).toBe(
      "2027-02-01",
    );
  });
});

describe("the summary draft (A-75)", () => {
  const people = { employee: "P012", manager: "P011" };

  it("fills the summary form, each person's words kept together", () => {
    const values = summaryDefaults(draftAsSummary(draft), people);
    expect(values.went_well).toBe(draft.went_well);
    expect(values.action_1_owner).toBe("P012");
    expect(values.action_1_due).toBe("2027-02-17");
    expect(values.action_2_owner).toBe("P011");
    expect(values.action_2_due).toBe("");
    expect(values.employee_words).toBe(
      "I do not agree.\nThe target is right as it stands.",
    );
    expect(values.manager_words).toBe(
      "I still think the target is too easy now.",
    );
    // The KPIs are the manager's to choose: a draft suggests none.
    expect(values.kpi_ids).toEqual([]);
  });
});

describe("the tone check (A-66)", () => {
  it("tells a review from feedback that was saved", () => {
    expect(isToneReview({ needs_review: true, findings: [] })).toBe(true);
    expect(isToneReview({ id: "f1", text: "Thanks" })).toBe(false);
    expect(isToneReview(undefined)).toBe(false);
  });

  it("names what a finding is about", () => {
    expect(findingLabel("tone")).toBe("Tone");
    expect(findingLabel("specificity")).toBe("How specific it is");
  });
});
