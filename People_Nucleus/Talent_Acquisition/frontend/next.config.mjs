/** @type {import('next').NextConfig} */

/*
 * Security headers for every page the frontend serves.
 *
 * Set here as well as in nginx so the guarantees hold if this app is ever run
 * behind a different proxy, port-forwarded, or reached directly — a header that
 * only exists in one proxy config is a header you will eventually lose.
 *
 * The Content-Security-Policy is not here: it carries a fresh nonce on every
 * request, so src/middleware.ts builds it.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    // The interview genuinely needs camera and microphone; nothing else.
    value: "camera=(self), microphone=(self), geolocation=(), payment=(), usb=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=31536000; includeSubDomains",
  },
];

const nextConfig = {
  reactStrictMode: true,
  // Self-contained server build (server.js + only the modules it needs) so the
  // runtime image is small and needs no npm install — required for the offline
  // OpenShift build.
  output: "standalone",
  // Do not advertise the framework version to scanners.
  poweredByHeader: false,
  // CI lints (ta-ci.yml, report only while the existing findings are worked
  // down); the build must not fail on them. Type errors still fail the build.
  eslint: { ignoreDuringBuilds: true },
  // Never ship source maps to browsers: they hand over the original source.
  productionBrowserSourceMaps: false,
  compiler: {
    // Debug logging stays out of the production bundle; warnings and errors
    // still reach the console.
    removeConsole: process.env.NODE_ENV === "production" ? { exclude: ["error", "warn"] } : false,
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "avatar.vercel.sh" },
      { protocol: "https", hostname: "api.dicebear.com" },
    ],
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // Single-origin reverse proxy: the browser only ever talks to /api on its own
  // origin, and Next forwards it to the backend service (stripping /api). This is
  // what lets the whole app — pages AND API — live on one host behind the WAF
  // (people-nucleus.jazz.com.pk) without the API's bare paths (/candidates,
  // /jobs, /agents …) colliding with the identically-named frontend pages.
  // In-cluster the backend is the nucleus-api Service; local dev points
  // API_PROXY_TARGET at a local backend.
  async rewrites() {
    const target = process.env.API_PROXY_TARGET || "http://nucleus-api:8000";
    return [{ source: "/api/:path*", destination: `${target}/:path*` }];
  },
};

export default nextConfig;
