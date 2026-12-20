/**
 * An absolute URL on Ascend's PUBLIC address, for redirects from route handlers.
 *
 * Behind OpenShift the standalone server listens on 0.0.0.0:8080, and a route
 * handler's request.url carries that internal address — so new URL(path,
 * request.url) sent people to http://0.0.0.0:8080/home after the Nucleus
 * hand-off. The router passes the address the browser used in X-Forwarded-Host /
 * X-Forwarded-Proto (and Host); ASCEND_PUBLIC_URL pins it explicitly if set.
 */
export function publicUrl(path: string, request: Request): URL {
  const configured = (process.env.ASCEND_PUBLIC_URL || "").trim();
  if (configured) return new URL(path, configured);
  const h = request.headers;
  const first = (v: string | null) => (v || "").split(",")[0].trim();
  const host = first(h.get("x-forwarded-host")) || first(h.get("host"));
  if (host && !/^(0\.0\.0\.0|\[?::\]?)(:|$)/.test(host)) {
    const proto = first(h.get("x-forwarded-proto")) || new URL(request.url).protocol.replace(":", "");
    return new URL(path, `${proto}://${host}`);
  }
  return new URL(path, request.url);
}
