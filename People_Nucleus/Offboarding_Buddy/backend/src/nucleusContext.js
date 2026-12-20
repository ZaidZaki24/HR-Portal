/* The employee's HR context for a personalised exit interview, fetched from Nucleus
 * (Talent Acquisition) — the one place that can see the HR records, the Entra / MS
 * Teams directory and the HRBP-by-division list. Jazzmin never touches that data
 * directly; it asks Nucleus for the few fields it needs, over a declared flow signed
 * with the SAME secret as the SSO hand-off (SSO_SHARED_SECRET), issuer "jazzmin",
 * audience "nucleus".
 *
 * Best-effort and fast: a short timeout, and any failure returns null so the
 * interview always proceeds (just without personalisation). Needs NUCLEUS_API_BASE
 * and SSO_SHARED_SECRET set; without them this is simply off.
 *
 * NUCLEUS_API_BASE is the in-cluster Nucleus backend, http://nucleus-api:8000 — a
 * pod can't reliably reach its own public route, and the backend serves these paths
 * directly (the public site only adds the /api prefix for browsers). The endpoint
 * path (/ta/offboarding/employee-context) is appended here, so BASE has no /api.
 */
const { SignJWT } = require("jose");

const SECRET = (process.env.SSO_SHARED_SECRET || "").trim();
const key = SECRET ? new TextEncoder().encode(SECRET) : null;
const BASE = (process.env.NUCLEUS_API_BASE || "").trim().replace(/\/+$/, "");
const TIMEOUT_MS = Number(process.env.NUCLEUS_CONTEXT_TIMEOUT_MS || 2500);

function enabled() {
  return Boolean(key && BASE);
}

/** The HR context for one employee by work email, or null (never throws). */
async function fetchContext(email) {
  const e = String(email || "").trim().toLowerCase();
  if (!enabled() || !e.includes("@")) return null;
  let token;
  try {
    token = await new SignJWT({ email: e })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("jazzmin")
      .setAudience("nucleus")
      .setIssuedAt()
      .setExpirationTime("30s")
      .sign(key);
  } catch (err) {
    console.error("nucleus context: could not sign request:", err.message);
    return null;
  }
  const url = `${BASE}/ta/offboarding/employee-context`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal
    });
    if (!res.ok) {
      // 401/403 => the shared secret doesn't match Nucleus; 404 => wrong path/host.
      console.error(`nucleus context: ${res.status} ${res.statusText} from ${url}`);
      return null;
    }
    return await res.json();
  } catch (err) {
    // A timeout, a network error (host unreachable), or bad JSON — skipped, but logged
    // so the reason is visible instead of silent.
    console.error(`nucleus context: request to ${url} failed: ${err.name} ${err.message}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { enabled, fetchContext };
