import { describe, expect, it } from "vitest";

import { INTRO, namesOf, personOf, STEPS, type TourState } from "./tour";

const state: TourState = {
  step: 0,
  planYear: 2026,
  kpiId: "k1",
  kpiName: "Onboarding clinics for new joiners",
  people: [
    { key: "ceo", person_ref: "P001", display_name: "Ayesha Rahman" },
    { key: "cpo", person_ref: "P002", display_name: "Bilal Ahmed" },
    { key: "hrbp", person_ref: "P010", display_name: "Imran Qureshi" },
    { key: "line_manager", person_ref: "P011", display_name: "Fatima Zaidi" },
    { key: "employee", person_ref: "P012", display_name: "Ali Raza" },
    { key: "employee_2", person_ref: "P013", display_name: "Zainab Khan" },
  ],
  sound: true,
};

const names = namesOf(state);

describe("the walkthrough (A-117)", () => {
  it("names people from the backend's list", () => {
    expect(names.full("line_manager")).toBe("Fatima Zaidi");
    expect(names.first("employee_2")).toBe("Zainab");
    expect(personOf(state, "cpo")).toBe("P002");
  });

  it("runs one change from submit to agree, each saved by a tapped card", () => {
    const carded = STEPS.filter((step) =>
      step.beats.some((beat) => beat.kind === "card"),
    );
    expect(carded.map((step) => [step.id, step.as])).toEqual([
      ["submit", "employee_2"],
      ["agree", "line_manager"],
    ]);
    // Each card follows the question that brings it.
    for (const step of carded) {
      const kinds = step.beats.map((beat) => beat.kind);
      expect(kinds.indexOf("ask")).toBeLessThan(kinds.indexOf("card"));
    }
    const agree = STEPS.find((step) => step.id === "agree");
    expect(agree?.beats[0].text(names)).toBe("Agree Zainab Khan's KPI.");
  });

  it("opens the agreed KPI by the id the reset gave", () => {
    const active = STEPS.find((step) => step.id === "active");
    expect(active?.path(state)).toBe("/kpis/k1");
  });

  it("narrates every step, in plain words without dashes", () => {
    for (const step of STEPS) {
      expect(step.beats.some((beat) => beat.kind === "narrate")).toBe(true);
    }
    const all = [
      ...INTRO.map((line) => line.text(names)),
      ...STEPS.flatMap((step) => [
        step.title(names),
        ...step.beats.map((beat) => beat.text(names)),
      ]),
    ];
    for (const text of all) expect(text).not.toMatch(/[–—]/);
  });
});
