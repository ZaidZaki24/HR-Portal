import { describe, expect, it } from "vitest";

import { dutiesFor } from "./duties";
import { canSee, type NavId } from "./nav";

const ids = (roles: string[]) => dutiesFor(roles).map((duty) => duty.id);

const NAV_BY_HREF: Record<string, NavId> = {
  "/#kpis": "my",
  "/team": "team",
  "/scorecards": "scorecards",
  "/settings": "settings",
};

describe("dutiesFor", () => {
  it("gives an employee only their own KPIs", () => {
    expect(ids(["employee"])).toEqual(["own-kpis"]);
  });

  it("adds agreeing and team KPIs for a line manager", () => {
    expect(ids(["employee", "line_manager"])).toEqual([
      "own-kpis",
      "agree-kpis",
      "team-kpis-line",
    ]);
  });

  it("gives scorecard entry to the CEO and unit CXOs only", () => {
    expect(ids(["employee", "group_ceo"])).toContain("jazzworld-scorecard");
    expect(ids(["employee", "unit_cxo"])).toContain("unit-scorecard");
    expect(ids(["employee", "hrbp"])).not.toContain("unit-scorecard");
  });

  it("never links someone to a screen their navigation hides", () => {
    const people = [
      ["employee"],
      ["employee", "line_manager"],
      ["employee", "hrbp"],
      ["employee", "unit_cxo"],
      ["employee", "group_ceo"],
      ["employee", "cpo"],
    ];
    for (const roles of people) {
      for (const duty of dutiesFor(roles)) {
        if (duty.href === "/scorecards") {
          // Those who enter a scorecard always have it in scope (A-239), and
          // the page keeps the scope before their first card exists, though
          // the navigation waits for one (A-240).
          const entersOne = roles.some((role) =>
            ["group_ceo", "unit_cxo"].includes(role),
          );
          expect(entersOne, duty.id).toBe(true);
          continue;
        }
        expect(
          canSee(
            NAV_BY_HREF[duty.href],
            { roles, has_scorecards: false },
            false,
          ),
          duty.id,
        ).toBe(true);
      }
    }
  });
});
