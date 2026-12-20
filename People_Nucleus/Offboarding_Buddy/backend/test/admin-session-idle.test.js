/* The admin console session must expire on the server after a period of inactivity,
   not only in the browser. Guards the VAPT finding where a captured token stayed
   usable long after the user stopped using it. A session is opened at sign-in, slides
   forward while used, and is refused once idle past the window (60 min). */
const test = require("node:test");
const assert = require("node:assert/strict");
const { prisma, start, stop, wipe, adminToken, call } = require("./helpers");
const tokens = require("../src/tokens");
const sessions = require("../src/sessions");

const PO = "po.builtin@jazz.com.pk";

test.before(async () => { await start(); await wipe(); });
test.after(async () => { await wipe(); await stop(); });

test("an idle admin session is refused on the server; an active one is not", async () => {
  const token = adminToken(PO);
  const claims = tokens.read("admin", token);
  await sessions.open(claims); // as sign-in does

  // fresh session works
  assert.equal((await call("/admin/me", { token })).status, 200);

  // still-active (seen a minute ago) works
  await prisma.adminSession.update({ where: { jti: claims.jti }, data: { lastSeenAt: new Date(Date.now() - 60 * 1000) } });
  assert.equal((await call("/admin/me", { token })).status, 200);

  // idle past the 60-minute window: refused by the server, token not expired
  await prisma.adminSession.update({ where: { jti: claims.jti }, data: { lastSeenAt: new Date(Date.now() - 61 * 60 * 1000) } });
  assert.equal((await call("/admin/me", { token })).status, 401);
  assert.equal((await call("/admin/interviews", { token })).status, 401);
});

test("signing out closes the server session", async () => {
  const token = adminToken(PO);
  const claims = tokens.read("admin", token);
  await sessions.open(claims);

  assert.equal((await call("/admin/me", { token })).status, 200);
  assert.equal((await call("/admin/logout", { method: "POST", token })).status, 200);
  assert.equal(await prisma.adminSession.findUnique({ where: { jti: claims.jti } }), null);
});
