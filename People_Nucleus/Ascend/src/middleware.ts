import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";
import { localLoginEnabled, nucleusOpenAscend } from "@/lib/nucleus";

/**
 * Route protection. Runs on every request that is not a static asset, so an
 * unauthenticated request can never reach a learner or admin screen — the
 * protection does not depend on each page remembering to check.
 */

// /sso is the Nucleus single-sign-on landing: it must be reachable without a
// session (the whole point is that it creates one), so the route handler — not
// this middleware — decides where the visitor goes.
const PUBLIC_PATHS = ["/", "/login", "/sso"];
const ADMIN_PREFIX = "/admin";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const session = await verifySession(request.cookies.get(SESSION_COOKIE)?.value);

  // API routes are never redirected. A caller expecting JSON must get JSON, so
  // each handler answers for itself with 401 or 403 — redirecting them to the
  // sign-in HTML would look like success to anything parsing the response.
  // The one gate worth keeping here is the admin boundary, so an admin-only
  // route cannot be reached even if a handler ever forgets to check.
  if (pathname.startsWith("/api/")) {
    if (pathname.startsWith("/api/admin") && session?.role !== "admin") {
      return NextResponse.json(
        { error: "Administrator access required." },
        { status: session ? 403 : 401 },
      );
    }
    return NextResponse.next();
  }

  // Signed-in people have no use for the marketing page or the sign-in form.
  if (session && (pathname === "/" || pathname === "/login")) {
    return NextResponse.redirect(new URL(session.role === "admin" ? "/admin" : "/home", request.url));
  }

  // People sign in at Nucleus, not here: without a session, everything but the
  // hand-off itself goes to the Nucleus hub, which signs them in (if needed) and
  // opens Ascend again through /sso. ASCEND_LOCAL_LOGIN=true keeps the old
  // sign-in form reachable as a break-glass.
  if (!session) {
    if (pathname === "/sso") return NextResponse.next();
    if (localLoginEnabled()) {
      if (PUBLIC_PATHS.includes(pathname)) return NextResponse.next();
      const url = new URL("/login", request.url);
      // Remember where they were headed so sign-in can complete the journey.
      if (pathname !== "/home") url.searchParams.set("next", pathname);
      return NextResponse.redirect(url);
    }
    return NextResponse.redirect(nucleusOpenAscend());
  }

  if (PUBLIC_PATHS.includes(pathname)) return NextResponse.next();

  if (pathname.startsWith(ADMIN_PREFIX) && session.role !== "admin") {
    return NextResponse.redirect(new URL("/home", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Everything except Next internals, the SCORM asset mount and static files.
     *
     * api/scorm/upload is also excluded, and for a different reason: a request
     * that reaches the proxy has its body buffered so this function could read
     * it, and a SCORM package is hundreds of megabytes. Excluding it keeps the
     * upload streaming straight to the route handler instead of being held in
     * memory twice. Nothing is given up — the handler calls apiAdmin() before
     * it touches the body, so it is not relying on this gate.
     */
    "/((?!_next/static|_next/image|scorm-packages|api/scorm/upload|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|gif|webp|ico|css|js|woff2?)$).*)",
  ],
};
