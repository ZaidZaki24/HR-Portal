const { createRemoteJWKSet, jwtVerify } = require("jose");
const tokens = require("./tokens");

/* Sign in with Microsoft (Entra ID) for employees, before their exit interview.
 *
 * The interview page is a single-page app registered in Entra with no client
 * secret: the browser signs in with Microsoft and sends us an access token for our
 * own API (scope "access_as_user"). We only verify it: signed by Microsoft (public
 * keys, fetched and cached by jose), issued by the Jazz tenant, meant for this app,
 * not expired. Any Jazz work account may sign in. Who they are (object id, name,
 * email) comes from the token, never from what the page sends. Nothing here is secret.
 *
 * Without ENTRA_* the server refuses to start, unless EMPLOYEE_SIGN_IN=off says on
 * purpose that interviews are anonymous: for local development and CI only.
 */
const TENANT_ID = (process.env.ENTRA_TENANT_ID || "").trim();
const CLIENT_ID = (process.env.ENTRA_CLIENT_ID || "").trim();
const API_URI = (process.env.ENTRA_API_URI || (CLIENT_ID ? `api://${CLIENT_ID}` : "")).trim().replace(/\/+$/, "");
const SCOPE = "access_as_user";

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const off = (process.env.EMPLOYEE_SIGN_IN || "").trim().toLowerCase() === "off";
const configured = Boolean(TENANT_ID || CLIENT_ID);
if (configured && !(GUID.test(TENANT_ID) && GUID.test(CLIENT_ID))) {
  throw new Error("ENTRA_TENANT_ID and ENTRA_CLIENT_ID must both be set to the GUIDs from the Entra app registration");
}
if (!configured && !off) {
  throw new Error(
    "Employees sign in with Microsoft: set ENTRA_TENANT_ID and ENTRA_CLIENT_ID. " +
      "(EMPLOYEE_SIGN_IN=off runs anonymous interviews, for local development and CI only.)"
  );
}
const signInRequired = configured && !off;
if (off) console.warn("EMPLOYEE_SIGN_IN=off: interviews are anonymous. Never use this setting in production.");

// Microsoft rotates its signing keys; jose refetches when it meets an unknown key id.
const keys = signInRequired
  ? createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${TENANT_ID}/discovery/v2.0/keys`))
  : null;

// v2 tokens carry the client id as audience, v1 tokens the Application ID URI; accept either.
const ISSUERS = [`https://login.microsoftonline.com/${TENANT_ID}/v2.0`, `https://sts.windows.net/${TENANT_ID}/`];
const AUDIENCES = [CLIENT_ID, API_URI].filter(Boolean);

class AuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** The signed-in employee { oid, name, email }, or an AuthError (401). */
async function verifyMicrosoftToken(token) {
  if (String(token || "").split(".").length !== 3) throw new AuthError(401, "sign in with Microsoft first");
  let payload;
  try {
    ({ payload } = await jwtVerify(token, keys, { issuer: ISSUERS, audience: AUDIENCES, clockTolerance: 60 }));
  } catch (e) {
    /* Couldn't reach Microsoft's keys (e.g. a firewall): a server problem, not a bad
       sign-in, so the caller answers 503 instead of sending them back to sign in. */
    if (!e.code || e.code === "ERR_JWKS_TIMEOUT") throw e;
    throw new AuthError(401, `Microsoft sign-in rejected (${e.code})`);
  }
  if (payload.tid !== TENANT_ID) throw new AuthError(401, "this account belongs to another organisation");
  if (!String(payload.scp || "").split(" ").includes(SCOPE)) throw new AuthError(401, "sign-in lacks the access_as_user scope");
  if (!payload.oid) throw new AuthError(401, "sign-in has no user id");
  return {
    oid: payload.oid,
    name: payload.name || null,
    email: payload.preferred_username || payload.upn || payload.email || null
  };
}

/** What the browser needs to start a Microsoft sign-in, or null when sign-in is off. */
function publicConfig() {
  return signInRequired ? { tenantId: TENANT_ID, clientId: CLIENT_ID, scope: `${API_URI}/${SCOPE}` } : null;
}

/** The employee behind this request: a Jazzmin SSO session (handed off from
 *  Nucleus) if present, otherwise their Microsoft sign-in; null when sign-in is
 *  off and there is no hand-off. */
async function employeeFrom(req) {
  const sso = tokens.read("employee", tokens.bearer(req));
  if (sso) return { oid: sso.oid || `sso:${sso.email}`, name: sso.name || null, email: sso.email || null };
  return signInRequired ? verifyMicrosoftToken(tokens.bearer(req)) : null;
}

function sendAuthError(res, e) {
  if (e instanceof AuthError) return res.status(e.status).json({ error: e.message, signIn: true });
  console.error("sign-in check failed", e);
  return res.status(503).json({ error: "could not check the sign-in right now" });
}

/* For calls made around an interview that cost us money per use (speech-to-text,
   the avatar): a Microsoft sign-in, or the token of an interview in progress. */
function requireEmployee(req, res, next) {
  if (!signInRequired || tokens.read("interview", tokens.bearer(req))) return next();
  employeeFrom(req).then(() => next(), e => sendAuthError(res, e));
}

module.exports = { signInRequired, verifyMicrosoftToken, publicConfig, employeeFrom, requireEmployee, sendAuthError, AuthError };
