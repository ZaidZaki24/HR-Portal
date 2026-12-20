import { NextResponse, type NextRequest } from "next/server";

/*
 * Content-Security-Policy with a fresh nonce per request.
 *
 * Next.js hydrates the page with inline <script> tags. A policy of
 * script-src 'self' blocks them and the page never becomes interactive, while
 * 'unsafe-inline' would let any injected script run too. A nonce allows exactly
 * the scripts this server rendered: Next reads it from the request's CSP header
 * and stamps it onto its own tags, and 'strict-dynamic' extends that trust to
 * the chunks they load.
 *
 * The 3D avatar (public/avatar) is a static page with its own, separate policy
 * set in next.config.mjs, so it is excluded here.
 *
 * NEXT_PUBLIC_API_BASE="/" means the API is served from this same host (the
 * deployed setup), and then 'self' already covers it.
 */
const API_ORIGIN = (() => {
  const configured = (process.env.NEXT_PUBLIC_API_BASE ?? "").trim();
  if (!configured || configured === "/" || configured === "same-origin") return "";
  try {
    return new URL(configured).origin;
  } catch {
    return "";
  }
})();

const isDev = process.env.NODE_ENV !== "production";

export function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${API_ORIGIN}`.trim(),
    `media-src 'self' blob: data: ${API_ORIGIN}`.trim(),
    "font-src 'self' data:",
    `connect-src 'self' ${API_ORIGIN}${isDev ? " ws: wss:" : ""}`.trim(),
    "worker-src 'self' blob:",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
    // Skipped when the API is on plain http (local dev): upgrading would
    // rewrite every request to https and break them.
    ...(!isDev && (!API_ORIGIN || API_ORIGIN.startsWith("https:")) ? ["upgrade-insecure-requests"] : []),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!_next/static|_next/image|favicon.svg|avatar/).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
