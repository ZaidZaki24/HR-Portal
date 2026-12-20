import type { NextConfig } from "next";

/**
 * Baseline security headers on every page (A-334), matching what the API
 * already sends. A full Content-Security-Policy waits until the sign-in and
 * home backdrop no longer loads scripts from public CDNs (A-335); until then
 * the policy says only who may frame the app: nobody (clickjacking). Teams
 * (plan 4B) will need its hosts added to frame-ancestors.
 *
 * HSTS is sent everywhere but browsers obey it only over https (RFC 6797
 * section 8.1), so it takes effect in the deployed environments and never on
 * a developer's http://localhost.
 */
const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
];

const nextConfig: NextConfig = {
  reactCompiler: true,
  // The container image (web/Containerfile) builds a self-contained server
  // with NEXT_OUTPUT=standalone; local development and CI keep `next start`.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  poweredByHeader: false,
  headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
