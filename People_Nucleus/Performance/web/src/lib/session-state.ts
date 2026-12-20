import type { components } from "@/lib/api/schema";

export type Me = components["schemas"]["Me"];
export type DevPerson = components["schemas"]["DevPerson"];

export type Session =
  | { state: "signed-in"; me: Me; devPeople: DevPerson[] | null }
  | { state: "choose-person"; devPeople: DevPerson[] }
  | { state: "no-sign-in" }
  | { state: "backend-unreachable" };

/** The parts of an API answer the session needs. */
type Answer<T> = { data?: T; response: { status: number } };

/**
 * Work out the session from the backend's answers to GET /me and
 * GET /dev/people. A 5xx from either means the backend or its database
 * failed (or a proxy in front of it did), not that nobody is signed in, so it
 * is reported as unreachable rather than as sign-in being unavailable.
 */
export function sessionFrom(
  me: Answer<Me>,
  people: Answer<DevPerson[]>,
): Session {
  if (me.response.status >= 500 || people.response.status >= 500) {
    return { state: "backend-unreachable" };
  }
  const devPeople = people.data ?? null;
  if (me.data) {
    return { state: "signed-in", me: me.data, devPeople };
  }
  if (devPeople) {
    return { state: "choose-person", devPeople };
  }
  return { state: "no-sign-in" };
}
