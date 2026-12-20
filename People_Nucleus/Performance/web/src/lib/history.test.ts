import { describe, expect, it } from "vitest";

import {
  competencySetLabel,
  goalStatusLabel,
  jobThen,
  plainWeight,
  reviewStatusLabel,
  reviewTitle,
  scoreText,
  yearHasContent,
  type HistoryYear,
} from "./history";

function year(changes: Partial<HistoryYear> = {}): HistoryYear {
  return {
    plan_year: 2025,
    loaded_at: "2026-11-02T10:00:00Z",
    grade: "L3",
    division: "People & Organization",
    department: "Rewards",
    designation: "Rewards Analyst",
    manager: null,
    goals: [],
    links_received: [],
    links_given: [],
    reviews: [],
    rating: null,
    ...changes,
  };
}

describe("past years from ENABLE", () => {
  it("labels every state in words", () => {
    expect(goalStatusLabel("approved")).toBe("Approved");
    expect(goalStatusLabel("submitted")).toBe("Submitted, not approved");
    expect(goalStatusLabel(null)).toBe("No status");
    expect(reviewTitle("H1")).toBe("Mid-year review (H1)");
    expect(reviewTitle("H2")).toBe("Year-end review (H2)");
    expect(reviewStatusLabel("submitted_by_employee")).toBe(
      "Submitted by the employee",
    );
    expect(reviewStatusLabel(null)).toBe("Not started");
    expect(competencySetLabel("people_manager")).toBe("People manager");
  });

  it("drops a weight's trailing zeros as text and never rounds", () => {
    expect(plainWeight("25.00")).toBe("25");
    expect(plainWeight("12.50")).toBe("12.5");
    expect(plainWeight("33.33")).toBe("33.33");
    expect(plainWeight("100")).toBe("100");
    expect(plainWeight(null)).toBeNull();
  });

  it("gives the job as ENABLE had it, leaving out what is missing", () => {
    expect(jobThen(year())).toBe("Rewards Analyst, L3, Rewards");
    expect(jobThen(year({ designation: null, grade: null }))).toBe("Rewards");
    expect(
      jobThen(year({ designation: null, grade: null, department: null })),
    ).toBe("");
  });

  it("shows a score or says it was not scored", () => {
    expect(scoreText(0)).toBe("0");
    expect(scoreText(8)).toBe("8");
    expect(scoreText(null)).toBe("Not scored");
  });

  it("finds a year empty when the reader may see nothing in it", () => {
    expect(yearHasContent(year())).toBe(false);
    expect(
      yearHasContent(
        year({ goals: null, links_received: null, links_given: null }),
      ),
    ).toBe(false);
    expect(
      yearHasContent(year({ rating: { code: "ME", label: "Meets" } })),
    ).toBe(true);
  });
});
