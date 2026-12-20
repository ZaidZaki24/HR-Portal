import { NextResponse } from "next/server";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { localLoginEnabled, nucleusOpenAscend } from "@/lib/nucleus";
import { publicUrl } from "@/lib/public-url";

/**
 * GET /auth/reset — clears a sign-in that points at an account which no
 * longer exists or was deactivated, then goes to the sign-in page.
 *
 * Without this, a still-valid cookie for a removed account loops forever:
 * the middleware (which checks only the cookie's signature) sends /login to
 * /home, and the page (which checks the account) sends /home back to /login.
 * Pages cannot clear cookies while rendering, so they send stale sessions
 * here instead.
 */
export async function GET(request: Request) {
  // Back through Nucleus, which signs them in again (or explains that their
  // Ascend account is gone).
  const response = NextResponse.redirect(
    localLoginEnabled() ? publicUrl("/login", request) : nucleusOpenAscend(),
  );
  response.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions, maxAge: 0 });
  return response;
}
