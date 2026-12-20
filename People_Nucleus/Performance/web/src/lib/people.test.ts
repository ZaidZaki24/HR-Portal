import { describe, expect, it } from "vitest";

import {
  describeRole,
  headlineRole,
  initials,
  matchesPerson,
  personGroup,
  ROLE_DESCRIPTIONS,
  roleSummary,
  sortRoles,
} from "./people";
import { ROLE_LABELS } from "./nav";

const ali = {
  person_ref: "P012",
  display_name: "Ali Raza",
  unit_ref: "SBU-JAZZCASH",
  unit_name: "JazzCash",
  roles: ["employee"],
};

describe("initials", () => {
  it("takes the first and last words", () => {
    expect(initials("Ali Raza")).toBe("AR");
    expect(initials("Muhammad Abdul Rehman Khan Niazi-Durrani")).toBe("MN");
  });

  it("works for one word, Urdu script and blank names", () => {
    expect(initials("Ayesha")).toBe("A");
    expect(initials("زینب حسین")).toBe("زح");
    expect(initials("  ")).toBe("?");
  });
});

describe("roles", () => {
  it("orders roles from most to least senior", () => {
    expect(sortRoles(["employee", "line_manager", "group_ceo"])).toEqual([
      "group_ceo",
      "line_manager",
      "employee",
    ]);
  });

  it("names the headline role and summarises the rest", () => {
    expect(headlineRole(["employee", "hrbp"])).toBe("HRBP");
    expect(roleSummary(["employee"])).toBe("Employee");
    expect(roleSummary(["employee", "line_manager", "unit_cxo"])).toBe(
      "Unit CXO, Line manager",
    );
  });

  it("puts each person in the first group their roles reach", () => {
    expect(personGroup(["employee", "cpo", "line_manager"])).toBe("leadership");
    expect(personGroup(["employee", "hrbp"])).toBe("hr-finance");
    expect(personGroup(["employee", "line_manager"])).toBe("managers");
    expect(personGroup(["employee"])).toBe("employees");
  });

  it("describes every role the app can show", () => {
    for (const role of Object.keys(ROLE_LABELS)) {
      expect(ROLE_DESCRIPTIONS[role], role).toBeTruthy();
    }
    expect(describeRole("unknown")).toBe("");
  });
});

describe("matchesPerson", () => {
  it("matches name, person, unit and role, ignoring case", () => {
    expect(matchesPerson(ali, "")).toBe(true);
    expect(matchesPerson(ali, "raza")).toBe(true);
    expect(matchesPerson(ali, "p012")).toBe(true);
    expect(matchesPerson(ali, "jazzcash")).toBe(true);
    expect(matchesPerson(ali, "sbu-jazz")).toBe(true);
    expect(matchesPerson(ali, "employee")).toBe(true);
    expect(matchesPerson(ali, "ali jazzcash")).toBe(true);
    expect(matchesPerson(ali, "ali consumer")).toBe(false);
  });
});
