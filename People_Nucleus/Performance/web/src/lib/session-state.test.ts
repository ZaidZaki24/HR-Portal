import { describe, expect, it } from "vitest";

import { sessionFrom, type DevPerson, type Me } from "./session-state";

const me: Me = {
  person_ref: "P012",
  display_name: "Ali Raza",
  roles: ["employee"],
  entity_ref: "JAZZCASH",
  unit_ref: "SBU-JAZZCASH",
  unit_name: "JazzCash",
  manager_ref: "P004",
  reporting_line: [],
  sees_scorecards: true,
  has_scorecards: true,
};

const people: DevPerson[] = [
  {
    person_ref: "P012",
    display_name: "Ali Raza",
    unit_ref: "SBU-JAZZCASH",
    unit_name: "JazzCash",
    roles: ["employee"],
  },
];

const ok = <T>(data: T) => ({ data, response: { status: 200 } });
const failed = (status: number) => ({ data: undefined, response: { status } });

describe("sessionFrom", () => {
  it("is signed in when the backend knows the person", () => {
    expect(sessionFrom(ok(me), ok(people))).toEqual({
      state: "signed-in",
      me,
      devPeople: people,
    });
  });

  it("has no switcher when dev sign-in is off", () => {
    expect(sessionFrom(ok(me), failed(404))).toEqual({
      state: "signed-in",
      me,
      devPeople: null,
    });
  });

  it("asks who to act as when nobody is chosen yet", () => {
    expect(sessionFrom(failed(401), ok(people))).toEqual({
      state: "choose-person",
      devPeople: people,
    });
  });

  it("says sign-in is unavailable when the backend refuses and offers no one", () => {
    expect(sessionFrom(failed(401), failed(404))).toEqual({
      state: "no-sign-in",
    });
  });

  it("reports the backend as unreachable when its database is down", () => {
    expect(sessionFrom(failed(500), failed(500))).toEqual({
      state: "backend-unreachable",
    });
  });

  it("reports the backend as unreachable when a proxy answers for it", () => {
    expect(sessionFrom(failed(503), failed(503))).toEqual({
      state: "backend-unreachable",
    });
  });

  it("reports the backend as unreachable when either call fails", () => {
    expect(sessionFrom(ok(me), failed(500))).toEqual({
      state: "backend-unreachable",
    });
    expect(sessionFrom(failed(500), ok(people))).toEqual({
      state: "backend-unreachable",
    });
  });
});
