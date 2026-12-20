/* Signing out must end the session on the server, not only in the browser.
   Guards the assessment finding where a console bearer token stayed valid after
   logout: after POST /admin/logout the same token is refused, while other
   sessions (and fresh sign-ins) keep working. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { start, stop, wipe, adminToken, call } = require("./helpers");

const PO = "po.builtin@jazz.com.pk"; // built-in group_po (ADMIN_EMAILS)

test.before(async () => { await start(); await wipe(); });
test.after(async () => { await wipe(); await stop(); });

test("logout revokes the presented token server-side; other sessions are unaffected", async () => {
  const token = adminToken(PO);
  const other = adminToken(PO); // a second device / tab for the same person

  // both sessions work to begin with
  assert.equal((await call("/admin/me", { token })).status, 200);
  assert.equal((await call("/admin/me", { token: other })).status, 200);

  // signing out ends this one session on the server
  const out = await call("/admin/logout", { method: "POST", token });
  assert.equal(out.status, 200);
  assert.equal(out.json.ok, true);

  // the signed-out token is now refused everywhere it was accepted...
  assert.equal((await call("/admin/me", { token })).status, 401);
  assert.equal((await call("/admin/interviews", { token })).status, 401);
  assert.equal((await call("/sso/self-interview", { method: "POST", token })).status, 401);

  // ...but the other session, and a brand-new sign-in, still work
  assert.equal((await call("/admin/me", { token: other })).status, 200);
  assert.equal((await call("/admin/me", { token: adminToken(PO) })).status, 200);
});

test("logout needs a valid session (no token -> 401)", async () => {
  assert.equal((await call("/admin/logout", { method: "POST" })).status, 401);
});
