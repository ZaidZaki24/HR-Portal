import { describe, expect, it } from "vitest";

import { navFor } from "./nav";
import { baseEntries, filterEntries } from "./palette";
import type { DevPerson } from "./session-state";

const as = (roles: string[]) => ({ roles, has_scorecards: false });

const people: DevPerson[] = [
  {
    person_ref: "P012",
    display_name: "Ali Raza",
    unit_ref: "SBU-JAZZCASH",
    unit_name: "JazzCash",
    roles: ["employee"],
  },
  {
    person_ref: "P010",
    display_name: "Usman Tariq",
    unit_ref: "SBU-JAZZCASH",
    unit_name: "JazzCash",
    roles: ["employee", "line_manager"],
  },
];

describe("the command palette", () => {
  it("offers only the destinations of the person's role", () => {
    const labels = baseEntries(
      navFor(as(["employee"]), false),
      null,
      "P012",
    ).map((entry) => entry.label);
    expect(labels).toContain("My performance");
    expect(labels).toContain("Organisation");
    expect(labels).not.toContain("Team");
    expect(labels).not.toContain("Settings");
    expect(labels).not.toContain("Book a check-in");
  });

  it("offers Book a check-in to those with a team", () => {
    const labels = baseEntries(
      navFor(as(["employee", "line_manager"]), false),
      null,
      "P010",
    ).map((entry) => entry.label);
    expect(labels).toContain("Book a check-in");
  });

  it("offers Act as only with dev sign-in, never the current person", () => {
    const entries = baseEntries(navFor(as(["employee"]), true), people, "P012");
    const acting = entries.filter((entry) => entry.group === "Act as");
    expect(acting.map((entry) => entry.label)).toEqual(["Act as Usman Tariq"]);
    expect(
      baseEntries(navFor(as(["employee"]), false), null, "P012").some(
        (entry) => entry.group === "Act as",
      ),
    ).toBe(false);
  });

  it("shows destinations until something is typed", () => {
    const entries = baseEntries(navFor(as(["employee"]), true), people, "P012");
    const shown = filterEntries(entries, "");
    expect(shown.every((entry) => entry.group === "Go to")).toBe(true);
  });

  it("matches every word, best first, in group order", () => {
    const entries = baseEntries(navFor(as(["employee"]), true), people, "P012");
    expect(filterEntries(entries, "usman")[0]?.label).toBe(
      "Act as Usman Tariq",
    );
    expect(filterEntries(entries, "feedback").map((e) => e.label)).toEqual([
      "Feedback",
      "Give feedback",
      "Ask for feedback",
    ]);
    expect(filterEntries(entries, "dark")[0]?.group).toBe("Appearance");
    expect(filterEntries(entries, "nobody here")).toEqual([]);
  });
});
