import { describe, expect, it } from "vitest";

import { activeNavId, navFor, roleLabel } from "./nav";

const ids = (roles: string[], devTools = false, has_scorecards = false) =>
  navFor({ roles, has_scorecards }, devTools).map((item) => item.id);

describe("navFor", () => {
  it("gives an employee their own performance, rating and pay", () => {
    // Pay (plan R3-1B, A-177): their own shows once the CPO releases it.
    // Ratings (plan R3-2A, A-200): their self-reflection, and their own
    // rating once released.
    expect(ids(["employee"])).toEqual([
      "my",
      "feedback",
      "ratings",
      "pay",
      "organisation",
    ]);
  });

  it("shows Scorecards only where one is in the person's scope (A-239)", () => {
    expect(ids(["employee"], false, true)).toContain("scorecards");
    // Roles alone never decide it: the reporting chain does.
    for (const role of ["line_manager", "hrbp", "cpo", "group_ceo"]) {
      expect(ids(["employee", role])).not.toContain("scorecards");
    }
  });

  it("adds Team for anyone who can see other people's goals", () => {
    for (const role of [
      "line_manager",
      "hrbp",
      "unit_cxo",
      "group_ceo",
      "cpo",
    ]) {
      expect(ids(["employee", role])).toContain("team");
    }
  });

  it("shows Reward rules to the roles that read plan-year rules (A-155, A-164)", () => {
    for (const role of [
      "rewards",
      "cpo",
      "group_ceo",
      "people_committee",
      "finance",
    ]) {
      expect(ids(["employee", role])).toContain("reward-rules");
    }
    for (const role of ["line_manager", "hrbp", "unit_cxo", "compliance"]) {
      expect(ids(["employee", role])).not.toContain("reward-rules");
    }
  });

  it("gives no Team to roles with no goals access (section 12)", () => {
    for (const role of [
      "rewards",
      "finance",
      "people_committee",
      "compliance",
    ]) {
      expect(ids(["employee", role])).not.toContain("team");
    }
  });

  it("shows Oversight to the roles with an oversight tool (plan 3C)", () => {
    for (const role of [
      "hrbp",
      "compliance",
      "cpo",
      "group_ceo",
      "people_committee",
    ]) {
      expect(ids(["employee", role])).toContain("oversight");
    }
    for (const role of ["line_manager", "rewards", "finance", "unit_cxo"]) {
      expect(ids(["employee", role])).not.toContain("oversight");
    }
  });

  it("shows Pay data to Rewards, the CPO and the Group CEO (A-168)", () => {
    for (const role of ["rewards", "cpo", "group_ceo"]) {
      expect(ids(["employee", role])).toContain("pay-data");
    }
    for (const role of ["finance", "group_cfo", "hrbp", "line_manager"]) {
      expect(ids(["employee", role])).not.toContain("pay-data");
    }
  });

  it("shows Settings to the CPO only", () => {
    expect(ids(["employee", "cpo"])).toContain("settings");
    expect(ids(["employee", "group_ceo"])).not.toContain("settings");
  });

  it("shows the access check only while dev sign-in is on", () => {
    expect(ids(["employee"], true)).toContain("dev-access");
    expect(ids(["employee"], false)).not.toContain("dev-access");
  });
});

describe("activeNavId", () => {
  it("matches home exactly and the rest by prefix", () => {
    expect(activeNavId("/")).toBe("my");
    expect(activeNavId("/team")).toBe("team");
    expect(activeNavId("/ratings")).toBe("ratings");
    expect(activeNavId("/team/P012")).toBe("team");
    expect(activeNavId("/teamwork")).toBeUndefined();
  });
});

describe("roleLabel", () => {
  it("uses plain names and falls back to the code", () => {
    expect(roleLabel("unit_cxo")).toBe("Unit CXO");
    expect(roleLabel("something_new")).toBe("something_new");
  });
});

describe("the organisation graph", () => {
  it("is for everyone, and the cascade view belongs to it", () => {
    expect(ids(["employee"])).toContain("organisation");
    expect(activeNavId("/organisation")).toBe("organisation");
    expect(activeNavId("/cascade/kpi/4f0c8f0e")).toBe("organisation");
  });
});

describe("a KPI's pages", () => {
  it("belong to My performance", () => {
    expect(activeNavId("/kpis/new")).toBe("my");
    expect(activeNavId("/kpis/4f0c8f0e/edit")).toBe("my");
  });
});
