const { jwtVerify } = require("jose");

/* Single sign-on hand-off from Nucleus (People Nucleus / Talent Acquisition).
 *
 * When a signed-in Nucleus user opens Offboarding Buddy from the hub, Nucleus
 * mints a short-lived JWT carrying their identity, signed with a secret shared
 * ONLY between the two backends. We verify it here and trust who they are — no
 * second sign-in. Set SSO_SHARED_SECRET to the SAME value Nucleus uses; without
 * it the hand-off is simply unavailable (direct Microsoft sign-in still works).
 */
const SECRET = (process.env.SSO_SHARED_SECRET || "").trim();
const key = SECRET ? new TextEncoder().encode(SECRET) : null;

function enabled() {
  return Boolean(key);
}

/** The person behind a valid Nucleus hand-off token { email, name }, or null. */
async function verifyNucleusSso(token) {
  if (!key) throw new Error("SSO_SHARED_SECRET is not set");
  const { payload } = await jwtVerify(String(token || ""), key, {
    algorithms: ["HS256"], issuer: "nucleus", audience: "jazzmin", clockTolerance: 30,
  });
  const email = String(payload.email || "").trim().toLowerCase();
  if (!email || !email.includes("@")) return null;
  return { email, name: payload.name || null };
}

module.exports = { enabled, verifyNucleusSso };
