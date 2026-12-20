/*
 * Content-Security-Policy with a fresh nonce on every page request, plus the
 * server-side login gate for the authenticated app (VAPT-008).
 *
 * Next's App Router hydrates through inline <script> tags, which is why the
 * policy used to allow 'unsafe-inline' (and 'unsafe-eval') for scripts. That
 * allowance is what lets an injected <script> run, so cross-site scripting was
 * effectively unmitigated. Now each response carries a random nonce: Next
 * stamps it on its own scripts (it reads the policy from the request headers
 * set here), the theme script gets it from the root layout, and any script
 * without it is refused. 'strict-dynamic' lets those trusted scripts load the
 * app's code chunks.
 *
 * The development server needs eval and inline scripts for hot reload, so dev
 * keeps the permissive script policy; production never does.
 */
import { NextResponse, type NextRequest } from "next/server";

// The API is same-origin — reverse-proxied under /api (see next.config.mjs) — so
// 'self' already covers it in connect-src and media-src; no API host is listed.
// Moxiv serves interview recordings and room photos from its own host, as signed
// links. Without it in media-src the recording player stays blank.
const MOXIV_ORIGIN = process.env.NEXT_PUBLIC_MOXIV_ORIGIN || "https://ai-interview-people-org.apps.ocpv2.jazz.com.pk";
const isDev = process.env.NODE_ENV !== "production";

function policy(nonce: string): string {
  return [
    "default-src 'self'",
    isDev
      ? "script-src 'self' 'unsafe-eval' 'unsafe-inline'"
      : `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    // Tailwind, Radix and framer-motion set inline styles.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    `media-src 'self' blob: data: ${MOXIV_ORIGIN}`,
    "font-src 'self' data:",
    "connect-src 'self'" + (isDev ? " ws: wss:" : ""),
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Same-origin framing only: the in-app guided tour embeds our own pages.
    "frame-ancestors 'self'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

// VAPT-008 — deny by default. Everything is treated as an authenticated app
// surface and needs a session, EXCEPT the public entry points listed here:
//   • auth pages (sign-in, OTP, password reset, SSO, invite links)
//   • candidate interview ENTRY: /start/<invite-token> redeems the invite and
//     establishes the candidate session (sets nx_auth) before sending them on,
//     and /candidate (role picker) is reached straight after candidate sign-in;
//     these must load cookie-less. The in-interview pages at /session/* are NOT
//     public — rendering that shell needs a session, so a forged/absent token is
//     redirected before any interview UI is produced (VAPT-008 re-test).
//   • the public careers / apply / interview-scheduling pages
// Listing the *public* routes (not the protected ones) means a newly added app
// page is protected automatically instead of being forgotten and left open.
const PUBLIC_PREFIXES = [
  // Auth
  "/login", "/signup", "/otp", "/2fa", "/forgot-password", "/reset-password",
  "/org-login", "/sso", "/invite",
  // Candidate interview ENTRY only (these set the session before /session/*)
  "/start", "/candidate",
  // Public careers / apply / scheduling
  "/apply", "/careers", "/schedule",
];

function isPublic(pathname: string): boolean {
  if (pathname === "/") return true;
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // VAPT-008: never hand the authenticated app shell to a request without a
  // session — redirect to the login page BEFORE the page is produced. This runs
  // on every request the matcher allows, prefetch and RSC requests included, so
  // the shell cannot be pulled out by setting a `purpose: prefetch` header.
  // (The API still enforces the real session on every data call.)
  if (!isPublic(pathname) && !request.cookies.get("nx_auth")) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    // Keep the query too, so a shared link like /candidates/x?tab=ai-interview
    // opens the same view after signing in.
    url.search = `?next=${encodeURIComponent(pathname + request.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }

  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const nonce = btoa(String.fromCharCode(...bytes));
  const csp = policy(nonce);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  // Run on every page request. Excluded: /api/* (reverse-proxied backend calls —
  // they must reach the API, never be auth-redirected to /login), plus static
  // files and images (no scripts). The prefetch/RSC exclusion was removed
  // deliberately: it let the login gate above be skipped with a prefetch header
  // (VAPT-008).
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|ico|txt|xml)$).*)",
  ],
};
