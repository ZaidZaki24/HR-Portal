import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, verifySession } from "./auth";
import { findUser } from "./people";
import type { SessionPayload } from "./auth";
import type { User } from "./types";

/**
 * Server-side session access. Route handlers and server components call these
 * rather than reading the cookie directly, so the "is this person allowed"
 * question is answered in exactly one place.
 */

export async function currentSession(): Promise<SessionPayload | null> {
  const store = await cookies();
  return verifySession(store.get(SESSION_COOKIE)?.value);
}

export async function currentUser(): Promise<User | null> {

  const session = await currentSession();
  if (!session) return null;
  let user = await findUser(session.sub);
  // The skills database may hold a role Ascend's copy of the account lacks
  // (set in the Skills console, or by an earlier sync): take it on, so My
  // plan, Assessment and Today see the same role as My skills.
  if (user && user.active && !user.jobRoleId) {
    const { adoptLayerRole } = await import("./people");
    user = (await adoptLayerRole(user).catch(() => undefined)) ?? user;
  }
  // A session for a deleted or deactivated account is treated as no session.
  return user && user.active ? user : null;
}

/**
 * For pages: sends anyone unauthenticated to sign-in. A signed-in session
 * whose account has since been deleted or deactivated is cleared first —
 * otherwise the middleware, seeing a valid cookie, bounces /login straight
 * back here and the browser loops.
 */
export async function requireUser(): Promise<User> {
  const user = await currentUser();
  if (!user) redirect((await currentSession()) ? "/auth/reset" : "/login");
  return user;
}

/** For admin pages: learners are sent to their own home rather than a 403. */
export async function requireAdmin(): Promise<User> {
  const user = await requireUser();
  if (user.role !== "admin") redirect("/home");
  return user;
}

/** For API routes: returns null rather than redirecting, so the caller can 401. */
export async function apiUser(): Promise<User | null> {
  return currentUser();
}

export async function apiAdmin(): Promise<User | null> {
  const user = await currentUser();
  return user?.role === "admin" ? user : null;
}
