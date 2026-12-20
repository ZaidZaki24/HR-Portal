import "server-only";

import { cache } from "react";

import { apiClient } from "@/lib/api/server";
import { sessionFrom, type Session } from "@/lib/session-state";

export type { DevPerson, Me, Session } from "@/lib/session-state";

/**
 * Who is using the app, worked out by the backend. The web app never decides
 * roles or access itself; it shows what the API returns.
 *
 * devPeople is the list for the person switcher. It is null when the backend
 * has dev sign-in switched off (it answers 404), in which case no switcher is shown.
 * Cached per request, so the layout and the page share one call.
 */
export const getSession = cache(async (): Promise<Session> => {
  const api = await apiClient();
  try {
    const [me, people] = await Promise.all([
      api.GET("/api/v1/me"),
      api.GET("/api/v1/dev/people"),
    ]);
    return sessionFrom(me, people);
  } catch {
    return { state: "backend-unreachable" };
  }
});
