"use client";
/**
 * The signed-in user, derived from the real session.
 *
 * There is no fixture behind this. The app previously greeted every user as
 * "Marcus" and stamped "Marcus Lee" on the avatar, which is worse than showing
 * nothing: it tells the operator the screen is not really about them, and it
 * undermines trust in every other number on the page.
 *
 * What we genuinely know comes from the JWT: role, tenant and subject (CNIC).
 * A display name is only shown if a matching tenant user record actually
 * exists; otherwise we fall back to the role, which is true. We never
 * synthesise a person.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { api, getSession, getTenant, type Session } from "@/lib/api";

// The token itself is an HttpOnly cookie this code can't read; sign-in hands
// back these display fields alongside it. Display only, never trusted.
export type SessionClaims = Session;

const titleCase = (s?: string) =>
  s ? s.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "";

export function useSession() {
  // Read on mount, not during render: localStorage does not exist on the
  // server and touching it during render breaks hydration. That applies to the
  // tenant as much as the token — reading it inline had the server render
  // "Workspace" and the browser render the real workspace name on its first
  // pass, and React tears the whole tree down over a text mismatch that small.
  // It surfaced as "Application error: a client-side exception has occurred"
  // on every signed-in page.
  const [claims, setClaims] = React.useState<SessionClaims | null>(null);
  const [storedTenant, setStoredTenant] = React.useState<string | null>(null);
  React.useEffect(() => {
    setClaims(getSession());
    setStoredTenant(getTenant());
  }, []);
  const token = claims;

  // Optional enrichment. Failure is silent by design — a missing directory
  // must not blank out the header.
  const users = useQuery({
    queryKey: ["tenant-users"],
    queryFn: () => api<any[]>("/tenant/users"),
    // Line managers / HODs carry their name in the token and may not read the
    // tenant user list.
    enabled: Boolean(token) && !claims?.name,
    staleTime: 10 * 60_000,
    retry: false,
  });

  const record = React.useMemo(() => {
    if (!claims?.sub || !Array.isArray(users.data)) return null;
    const sub = String(claims.sub);
    return (
      users.data.find(
        (u) =>
          String(u?.cnic ?? "") === sub ||
          String(u?.user_id ?? "") === sub ||
          String(u?.email ?? "") === sub,
      ) ?? null
    );
  }, [claims?.sub, users.data]);

  const role = titleCase(claims?.role) || "";
  const name: string = record?.name || record?.full_name || claims?.name || "";

  return {
    isAuthenticated: Boolean(token),
    claims,
    role,
    tenantId: claims?.tenant_id || storedTenant || "",
    /** Real name when one exists, otherwise the role. Never invented. */
    displayName: name || role || "there",
    /** True only when we have an actual person's name to show. */
    hasName: Boolean(name),
    email: record?.email || claims?.email || "",
    initials:
      (name || role || "?")
        .split(/\s+/)
        .slice(0, 2)
        .map((w: string) => w[0])
        .join("")
        .toUpperCase() || "?",
  };
}

/** Time-of-day greeting from the viewer's real clock. */
export function useGreeting() {
  // Computed after mount so the server and client can't disagree on the hour.
  const [greeting, setGreeting] = React.useState("Welcome");
  const [dateLabel, setDateLabel] = React.useState("");

  React.useEffect(() => {
    const now = new Date();
    const h = now.getHours();
    setGreeting(h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening");
    setDateLabel(
      now.toLocaleDateString(undefined, {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    );
  }, []);

  return { greeting, dateLabel };
}
