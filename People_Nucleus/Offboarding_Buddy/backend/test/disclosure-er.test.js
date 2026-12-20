/* DISCLOSURE_ACCESS=er is the SECURE DEFAULT (Tazeen's design): only Employee
   Relations may read disclosures (harassment / misconduct). This guards the
   security-assessment finding where Group P&O could read another employee's
   harassment report while the interim "console" mode was on. */
process.env.DISCLOSURE_ACCESS = "er";
const test = require("node:test");
const assert = require("node:assert/strict");
const { prisma, start, stop, wipe, adminToken, call } = require("./helpers");

const PO = "po.builtin@jazz.com.pk"; // built-in Group P&O (ADMIN_EMAILS)
const ER = "er.officer@jazz.com.pk";
const SECRET = "CANARY-er-only";

test.before(async () => {
  await start();
  await wipe();
  await prisma.consoleUser.create({ data: { email: ER, role: "er", entityCodes: [], addedBy: PO } });
});
test.after(async () => {
  await wipe();
  await stop();
});

test("er mode (secure default): Group P&O cannot read disclosures, only Employee Relations can", async () => {
  const iv = await prisma.interview.create({ data: { status: "completed", completedAt: new Date(), employeeName: "Zaid Bin Zaki", entityCode: "TEKNOSYS", isFlagged: true, flagReason: SECRET } });
  const m = await prisma.message.create({ data: { interviewId: iv.id, role: "employee", text: `It happened: ${SECRET}`, visibility: "er_only" } });
  const inc = await prisma.incident.create({ data: { interviewId: iv.id, type: "harassment", summary: SECRET, messageIds: [m.id] } });

  // Group P&O: no disclosure access, and the Incidents APIs are refused.
  const poMe = await call("/admin/me", { token: adminToken(PO) });
  assert.equal(poMe.json.disclosureAccess, "er", "running in the secure mode");
  assert.equal(poMe.json.canSeeDisclosures, false, "Group P&O must NOT see disclosures");
  assert.equal((await call("/admin/incidents", { token: adminToken(PO) })).status, 403, "Group P&O refused the incidents list");
  assert.equal((await call(`/admin/incidents/${inc.id}`, { token: adminToken(PO) })).status, 403, "Group P&O refused a specific disclosure (the assessment's API 2)");

  // Even the exit record never leaks the disclosure to Group P&O.
  const rec = await call(`/admin/interviews/${iv.id}`, { token: adminToken(PO) });
  assert.ok(!rec.text.includes(SECRET), "the HR exit record never shows the disclosure");

  // Employee Relations: full, legitimate access.
  const erMe = await call("/admin/me", { token: adminToken(ER) });
  assert.equal(erMe.json.canSeeDisclosures, true, "Employee Relations may read disclosures");
  const list = await call("/admin/incidents", { token: adminToken(ER) });
  assert.equal(list.status, 200);
  assert.ok(list.json.incidents.map(i => i.id).includes(inc.id), "ER sees the incident");
  assert.equal((await call(`/admin/incidents/${inc.id}`, { token: adminToken(ER) })).status, 200, "ER can open the disclosure");
});
