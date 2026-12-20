/* DISCLOSURE_EMAILS: a named allowlist of console users cleared to read disclosures
   without the Employee Relations role and without opening disclosures console-wide.
   A listed Group P&O user gets the Incidents (Disclosures) view and the content; a
   console user who is NOT listed still sees nothing — the canary must hold for them. */
process.env.DISCLOSURE_EMAILS = "po.builtin@jazz.com.pk";
const test = require("node:test");
const assert = require("node:assert/strict");
const { prisma, start, stop, wipe, adminToken, call } = require("./helpers");

const PO = "po.builtin@jazz.com.pk"; // built-in Group P&O, and on the allowlist
const HRBP = "hrbp.cash@jazz.com.pk"; // console user, NOT on the allowlist
const SECRET = "CANARY-allowlist-mode";

test.before(async () => {
  await start();
  await wipe();
  await prisma.consoleUser.create({ data: { email: HRBP, role: "hrbp", entityCodes: ["JAZZCASH"], addedBy: PO } });
});
test.after(async () => {
  await wipe();
  await stop();
});

test("allowlist: a listed Group P&O user reads disclosures; an unlisted console user still cannot", async () => {
  const iv = await prisma.interview.create({
    data: { status: "completed", completedAt: new Date(), employeeName: "Flagged Leaver", entityCode: "JAZZCASH", isFlagged: true, flagReason: SECRET }
  });
  const m = await prisma.message.create({ data: { interviewId: iv.id, role: "employee", text: `It happened: ${SECRET}`, visibility: "er_only" } });
  await prisma.message.create({ data: { interviewId: iv.id, role: "employee", text: "Growth stalled." } });
  const incident = await prisma.incident.create({ data: { interviewId: iv.id, type: "harassment", summary: SECRET, messageIds: [m.id] } });

  // The listed user is cleared for disclosures and can read the incident and its content.
  const mePo = await call("/admin/me", { token: adminToken(PO) });
  assert.equal(mePo.json.canSeeDisclosures, true, "listed user canSeeDisclosures");
  const list = await call("/admin/incidents", { token: adminToken(PO) });
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.incidents.map(i => i.id), [incident.id]);
  const detail = await call(`/admin/incidents/${incident.id}`, { token: adminToken(PO) });
  assert.equal(detail.status, 200);
  assert.ok(detail.text.includes(SECRET), "the listed user sees the disclosure content in the Incidents view");
  // ...but the exit record itself stays clean, as it does for every non-ER role — the
  // disclosure lives only in the dedicated view, never inline in the record.
  const rec = await call(`/admin/interviews/${iv.id}`, { token: adminToken(PO) });
  assert.ok(!rec.text.includes(SECRET), "the exit record never shows the disclosure, even for a listed user");

  // The unlisted HRBP is unchanged: no disclosure access, and the canary never leaks.
  const meHrbp = await call("/admin/me", { token: adminToken(HRBP) });
  assert.equal(meHrbp.json.canSeeDisclosures, false, "unlisted user canSeeDisclosures stays false");
  assert.equal((await call("/admin/incidents", { token: adminToken(HRBP) })).status, 403);
  for (const path of ["/admin/interviews", `/admin/interviews/${iv.id}`, "/admin/me"]) {
    const r = await call(path, { token: adminToken(HRBP) });
    assert.ok(!r.text.includes(SECRET), `${path} leaked the disclosure to an unlisted user`);
  }
});
