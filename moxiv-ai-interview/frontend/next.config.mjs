/** @type {import('next').NextConfig} */

/*
 * Security headers. The app's Content-Security-Policy is set per request in
 * src/middleware.ts (it carries a nonce); only the static 3D avatar page gets
 * its policy here, because it is a plain HTML file with its own inline module
 * scripts and no user input.
 */
const isDev = process.env.NODE_ENV !== "production";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  // SAMEORIGIN, not DENY: the interview room embeds the avatar page.
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // The interview needs camera and microphone; nothing else.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]),
];

const avatarCsp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
].join("; ");

const nextConfig = {
  // Emits .next/standalone: the server plus only the modules it actually
  // imports, so the deployed image is a fraction of node_modules.
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  // No image optimiser: the app serves its few images as-is, and turning it off
  // removes the /_next/image endpoint and its attack surface altogether.
  images: { unoptimized: true },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/avatar/:path*", headers: [{ key: "Content-Security-Policy", value: avatarCsp }] },
    ];
  },
};

export default nextConfig;
