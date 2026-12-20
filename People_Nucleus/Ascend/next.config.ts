import type { NextConfig } from "next";

/**
 * SCORM packages are extracted at runtime into /public/scorm-packages and served
 * as static assets. Course content frequently ships its own relative asset paths,
 * so no rewriting is applied — the player iframes the manifest launch URL directly.
 */

/**
 * Matches MAX_BYTES in app/api/scorm/upload/route.ts. Keep the two in step: the
 * route advertises a 400 MB limit, and if the proxy body cap is lower the
 * request is silently truncated and formData() fails to parse — which reads to
 * an administrator as a corrupt package rather than a server limit.
 *
 * Next caps the body it buffers for the proxy at 10 MB by default. Real
 * authoring-tool exports routinely exceed that, so a 12 MB Storyline package
 * failed with no usable reason.
 */
const MAX_UPLOAD_MB = 400;

const nextConfig: NextConfig = {
  // A self-contained server bundle (.next/standalone) — what the OpenShift
  // image ships, since the cluster cannot download packages at build time.
  output: "standalone",
  experimental: {
    proxyClientMaxBodySize: MAX_UPLOAD_MB * 1024 * 1024,
    serverActions: { bodySizeLimit: `${MAX_UPLOAD_MB}mb` },
  },
};

export default nextConfig;
