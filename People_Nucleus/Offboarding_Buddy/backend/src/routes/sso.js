/* Single sign-on hand-off from Nucleus.
 *
 *   POST /api/sso                 { token }  → a Jazzmin session for that person:
 *                                   an admin token if they're an HR admin, else an
 *                                   employee token for their exit interview.
 *   POST /api/sso/self-interview  (admin)    → an employee token for the admin's OWN
 *                                   email, so an admin can take the interview too.
 *
 * The admin list is ADMIN_EMAILS (see access.js); an admin who takes the
 * interview is just treated as the interviewee for that session.
 */
const express = require("express");
const router = express.Router();
const tokens = require("../tokens");
const sso = require("../ssoAuth");
const revocation = require("../revocation");
const sessions = require("../sessions");
const { consoleUser, nameFromEmail } = require("../access");

const ADMIN_TTL = 8 * 60 * 60 * 1000;   // match the console session length
const EMP_TTL = 3 * 60 * 60 * 1000;     // plenty for one interview

function employeeToken(email, name) {
  return tokens.issue("employee", { email, name: name || null, oid: `sso:${email}` }, EMP_TTL);
}

router.post("/sso", async (req, res) => {
  if (!sso.enabled()) return res.status(503).json({ error: "single sign-on is not configured" });
  let who;
  try {
    who = await sso.verifyNucleusSso((req.body && req.body.token) || "");
  } catch (e) {
    return res.status(401).json({ error: "this sign-in link is invalid or has expired" });
  }
  if (!who) return res.status(401).json({ error: "this sign-in link is invalid" });
  try {
    const admin = await consoleUser(who.email);
    if (admin) {
      const token = tokens.issue("admin", { email: who.email }, ADMIN_TTL);
      await sessions.open(tokens.read("admin", token)); // start the server-side session
      return res.json({ role: "admin", email: who.email, token });
    }
    return res.json({ role: "employee", email: who.email, name: who.name,
      token: employeeToken(who.email, who.name) });
  } catch (e) {
    console.error("sso exchange failed", e);
    return res.status(500).json({ error: "could not complete sign-in" });
  }
});

router.post("/sso/self-interview", async (req, res) => {
  const session = tokens.read("admin", tokens.bearer(req));
  if (!session || !session.email) return res.status(401).json({ error: "admin sign-in required" });
  // a signed-out or idle-expired admin token can't mint an interview either
  if ((await revocation.isRevoked(session.jti)) || !(await sessions.active(session))) return res.status(401).json({ error: "admin sign-in required" });
  const email = String(session.email).toLowerCase();
  // The admin session has only an email; derive a display name from it so the admin's
  // own interview is filed under their name, not "Anonymous".
  return res.json({ role: "employee", email, token: employeeToken(email, nameFromEmail(email)) });
});

module.exports = router;
