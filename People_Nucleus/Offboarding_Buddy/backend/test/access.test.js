/* Who sees what (src/access.js): role scoping, the 404-not-403 rule, and the canary
   test — a unique string planted in a disclosure must never reach an HR role through
   any endpoint. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { prisma, start, stop, wipe, adminToken, call } = require("./helpers");

const CANARY = "CANARY-7f3a9e-DISCLOSURE";
const PO = "po.builtin@jazz.com.pk"; // built-in (ADMIN_EMAILS)
const HRBP = "hrbp.cash@jazz.com.pk"; // JAZZCASH only
const ER = "er.person@jazz.com.pk";
let A, B, C; // JAZZCASH, JAZZ_MOBILE, not matched to HR

async function interview(entityCode, name, { flagged = false } = {}) {
  const i = await prisma.interview.create({
    data: {
      status: "completed",
      completedAt: new Date(),
      employeeName: name,
      employeeEmail: `${name.toLowerCase().replace(/\W+/g, ".")}@jazz.com.pk`,
      entityCode,
      primaryCategory: "career",
      isFlagged: flagged,
      flagReason: flagged ? `Harassment: ${CANARY} in the flag reason` : null
    }
  });
  await prisma.message.create({ data: { interviewId: i.id, role: "ai", text: "Why are you leaving?" } });
  await prisma.message.create({ data: { interviewId: i.id, role: "employee", text: "Limited growth.", sentimentTag: "difficult" } });
  return i;
}

test.before(async () => {
  await start();
  await wipe();
  await prisma.consoleUser.createMany({
    data: [
      { email: HRBP, role: "hrbp", entityCodes: ["JAZZCASH"], addedBy: PO },
      { email: ER, role: "er", entityCodes: [], addedBy: PO }
    ]
  });
  A = await interview("JAZZCASH", "Cash Leaver", { flagged: true });
  const disclosure = await prisma.message.create({
    data: { interviewId: A.id, role: "employee", text: `My manager said ${CANARY} to me`, visibility: "er_only" }
  });
  await prisma.incident.create({ data: { interviewId: A.id, type: "harassment", summary: `summary ${CANARY}`, messageIds: [disclosure.id] } });
  B = await interview("JAZZ_MOBILE", "Mobile Leaver");
  C = await interview(null, "Unmatched Leaver");
});
test.after(stop);

const HR_ENDPOINTS = () => ["/admin/interviews", `/admin/interviews/${A.id}`, "/admin/trends", "/admin/me", "/admin/access", "/admin/incidents"];

test("canary: a disclosure never reaches Group P&O or an HRBP", async () => {
  for (const who of [PO, HRBP]) {
    for (const path of HR_ENDPOINTS()) {
      const r = await call(path, { token: adminToken(who) });
      assert.ok(!r.text.includes(CANARY), `${who} ${path} leaked the disclosure`);
    }
  }
});

test("Group P&O sees every interview, with the flag as a neutral line", async () => {
  const r = await call("/admin/interviews", { token: adminToken(PO) });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.interviews.map(i => i.employeeName).sort(), ["Cash Leaver", "Mobile Leaver", "Unmatched Leaver"]);
  const a = r.json.interviews.find(i => i.id === A.id);
  assert.equal(a.flagReason, "A disclosure was routed to Employee Relations");
  const report = await call(`/admin/interviews/${A.id}`, { token: adminToken(PO) });
  assert.equal(report.status, 200);
  assert.equal(report.json.interview.transcript.length, 2, "the er_only message is not in the transcript");
  assert.ok(report.json.interview.transcript.every(m => typeof m.seq === "number" && m.id), "messages carry id and seq");
});

test("an HRBP sees only their entity; others answer 404", async () => {
  const t = adminToken(HRBP);
  const list = await call("/admin/interviews", { token: t });
  assert.deepEqual(list.json.interviews.map(i => i.id), [A.id]);
  assert.equal((await call(`/admin/interviews/${A.id}`, { token: t })).status, 200);
  assert.equal((await call(`/admin/interviews/${B.id}`, { token: t })).status, 404, "other entity");
  assert.equal((await call(`/admin/interviews/${C.id}`, { token: t })).status, 404, "not matched to HR yet");
  const trends = await call("/admin/trends", { token: t });
  assert.equal(trends.json.totalStarted, 1, "aggregates are scoped too");
});

test("Employee Relations sees disclosures and nothing of the HR record", async () => {
  const t = adminToken(ER);
  assert.equal((await call("/admin/interviews", { token: t })).status, 403);
  assert.equal((await call(`/admin/interviews/${A.id}`, { token: t })).status, 403);
  assert.equal((await call("/admin/trends", { token: t })).status, 403);
  const list = await call("/admin/incidents", { token: t });
  assert.equal(list.status, 200);
  assert.equal(list.json.incidents.length, 1);
  const detail = await call(`/admin/incidents/${list.json.incidents[0].id}`, { token: t });
  assert.ok(detail.text.includes(CANARY), "ER reads the disclosure itself");
  const upd = await call(`/admin/incidents/${list.json.incidents[0].id}`, { method: "PATCH", body: { status: "acknowledged" }, token: t });
  assert.equal(upd.json.status, "acknowledged");
  for (const who of [PO, HRBP]) assert.equal((await call("/admin/incidents", { token: adminToken(who) })).status, 403);
});

test("viewing a record is audited", async () => {
  const before = await prisma.auditLog.count({ where: { action: "view_record", targetId: B.id } });
  await call(`/admin/interviews/${B.id}`, { token: adminToken(PO) });
  await new Promise(r => setTimeout(r, 200));
  assert.equal(await prisma.auditLog.count({ where: { action: "view_record", targetId: B.id } }), before + 1);
});

test("access: an HRBP adds HRBPs for their own entities only", async () => {
  const t = adminToken(HRBP);
  const ok = await call("/admin/access", { method: "POST", body: { email: "new.hrbp@jazz.com.pk", role: "hrbp", entityCodes: ["jazzcash"] }, token: t });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.deepEqual(ok.json.user.entityCodes, ["JAZZCASH"], "entity codes are normalised");
  const other = await call("/admin/access", { method: "POST", body: { email: "x.hrbp@jazz.com.pk", role: "hrbp", entityCodes: ["JAZZ_MOBILE"] }, token: t });
  assert.equal(other.status, 400);
  const po = await call("/admin/access", { method: "POST", body: { email: "x.po@jazz.com.pk", role: "group_po" }, token: t });
  assert.equal(po.status, 400);
  const gmail = await call("/admin/access", { method: "POST", body: { email: "x@gmail.com", role: "hrbp", entityCodes: ["JAZZCASH"] }, token: t });
  assert.equal(gmail.status, 400);
  assert.equal((await call(`/admin/access/${encodeURIComponent(ER)}`, { method: "DELETE", token: t })).status, 404, "can't remove ER");
  assert.equal((await call(`/admin/access/${encodeURIComponent("new.hrbp@jazz.com.pk")}`, { method: "DELETE", token: t })).status, 200);
});

test("access: Group P&O grants any role; built-ins and yourself are protected", async () => {
  const t = adminToken(PO);
  const er = await call("/admin/access", { method: "POST", body: { email: "er.two@jazz.com.pk", role: "er" }, token: t });
  assert.equal(er.status, 201);
  const noEntity = await call("/admin/access", { method: "POST", body: { email: "h@jazz.com.pk", role: "hrbp", entityCodes: [] }, token: t });
  assert.equal(noEntity.status, 400, "an HRBP needs an entity");
  const change = await call(`/admin/access/${encodeURIComponent("er.two@jazz.com.pk")}`, { method: "PATCH", body: { role: "hrbp", entityCodes: "JAZZ_MOBILE, JAZZCASH" }, token: t });
  assert.equal(change.status, 200);
  assert.deepEqual(change.json.user.entityCodes, ["JAZZ_MOBILE", "JAZZCASH"]);
  assert.equal((await call(`/admin/access/${encodeURIComponent(PO)}`, { method: "DELETE", token: t })).status, 400, "built-in");
  // a re-roled person is affected on their next request
  const asNew = await call("/admin/interviews", { token: adminToken("er.two@jazz.com.pk") });
  assert.equal(asNew.json.interviews.length, 2);
  await call(`/admin/access/${encodeURIComponent("er.two@jazz.com.pk")}`, { method: "DELETE", token: t });
  assert.equal((await call("/admin/interviews", { token: adminToken("er.two@jazz.com.pk") })).status, 401, "removed: signed out at once");
});

test("/me says the role", async () => {
  const r = await call("/admin/me", { token: adminToken(HRBP) });
  assert.equal(r.json.role, "hrbp");
  assert.deepEqual(r.json.entityCodes, ["JAZZCASH"]);
});
