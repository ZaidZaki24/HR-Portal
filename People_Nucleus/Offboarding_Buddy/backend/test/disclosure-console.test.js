/* DISCLOSURE_ACCESS=console (for now, until Employee Relations is set up): HR console
   users can open Incidents, an HRBP only for their own entities, and Group P&O is
   emailed. The exit record itself still never shows the disclosure. */
process.env.DISCLOSURE_ACCESS = "console";
const test = require("node:test");
const assert = require("node:assert/strict");
const { prisma, start, stop, wipe, adminToken, call } = require("./helpers");

const PO = "po.builtin@jazz.com.pk";
const HRBP = "hrbp.cash@jazz.com.pk";
const SECRET = "CANARY-console-mode";

test.before(async () => {
  await start();
  await wipe();
  await prisma.consoleUser.create({ data: { email: HRBP, role: "hrbp", entityCodes: ["JAZZCASH"], addedBy: PO } });
});
test.after(async () => {
  await wipe();
  await stop();
});

test("console mode: HR sees Incidents (HRBP scoped), the record stays clean, Group P&O is emailed", async () => {
  const mk = async entityCode => {
    const iv = await prisma.interview.create({ data: { status: "completed", completedAt: new Date(), employeeName: `P ${entityCode}`, entityCode, isFlagged: true, flagReason: SECRET } });
    const m = await prisma.message.create({ data: { interviewId: iv.id, role: "employee", text: `It happened: ${SECRET}`, visibility: "er_only" } });
    await prisma.message.create({ data: { interviewId: iv.id, role: "employee", text: "Growth stalled." } });
    return prisma.incident.create({ data: { interviewId: iv.id, type: "bullying", summary: SECRET, messageIds: [m.id] } });
  };
  const cash = await mk("JAZZCASH");
  const mob = await mk("JAZZ_MOBILE");

  const me = await call("/admin/me", { token: adminToken(HRBP) });
  assert.equal(me.json.canSeeDisclosures, true);
  const list = await call("/admin/incidents", { token: adminToken(HRBP) });
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.incidents.map(i => i.id), [cash.id], "an HRBP sees only their entity's");
  assert.equal((await call(`/admin/incidents/${mob.id}`, { token: adminToken(HRBP) })).status, 404);
  assert.equal((await call("/admin/incidents", { token: adminToken(PO) })).json.incidents.length, 2);

  const rec = await call(`/admin/interviews/${cash.interviewId}`, { token: adminToken(HRBP) });
  assert.ok(!rec.text.includes(SECRET), "the HR record never shows it");

  const { erRecipients } = require("../src/incidents");
  assert.ok((await erRecipients()).includes(PO), "Group P&O is told while there's no ER contact");
});
