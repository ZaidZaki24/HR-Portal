/*
 * Content-Security-Policy with a fresh nonce on every page request.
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

const API_ORIGIN = process.env.NEXT_PUBLIC_API_BASE || "http://localhost:8471";
// Moxiv serves interview recordings and room photos from its own host, as
// signed links. Without it in media-src the recording player stays blank.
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
    `media-src 'self' blob: data: ${API_ORIGIN} ${MOXIV_ORIGIN}`,
    "font-src 'self' data:",
    `connect-src 'self' ${API_ORIGIN}` + (isDev ? " ws: wss:" : ""),
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // Same-origin framing only: the in-app guided tour embeds our own pages.
    "frame-ancestors 'self'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export function middleware(request: NextRequest) {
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
  // Pages only: static files and images carry no scripts. Prefetches are
  // skipped so they don't mint nonces for pages never shown.
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|ico|txt|xml)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
