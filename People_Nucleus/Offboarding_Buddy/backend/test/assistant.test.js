/* The console assistant's data tools (src/assistant/): the filters behind "exit interviews in P&O
   from 1 Jan to 1 Aug 2026", scoped to what the user may see. No AI calls. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { prisma, start, stop, wipe, adminToken, call } = require("./helpers");
const { filterRows, groupRows, matchesText } = require("../src/assistant/data");
const { runTool } = require("../src/assistant/agent");

const PO = "po.builtin@jazz.com.pk";
const HRBP = "hrbp.cash@jazz.com.pk";

test("department names match the way people say them", () => {
  assert.ok(matchesText("People & Organisation", "P&O"));
  assert.ok(matchesText("People and Organisation", "p&o"));
  assert.ok(matchesText("Product", "product"));
  assert.ok(!matchesText("Product", "P&O"));
});

test("date range, department and notes for names that don't exist", () => {
  const rows = [
    { id: "a", interviewDate: "2026-01-01", department: "People & Organisation", status: "completed", drivers: [] },
    { id: "b", interviewDate: "2026-08-01", department: "People & Organisation", status: "completed", drivers: [] },
    { id: "c", interviewDate: "2026-08-02", department: "People & Organisation", status: "completed", drivers: [] },
    { id: "d", interviewDate: "2026-03-10", department: "Product", status: "in_progress", drivers: [] }
  ];
  const r = filterRows(rows, { from: "2026-01-01", to: "2026-08-01", department: "P&O" });
  assert.deepEqual(r.rows.map(x => x.id), ["a", "b"], "both ends inclusive");
  assert.deepEqual(r.notes, []);
  const none = filterRows(rows, { department: "Finance" });
  assert.equal(none.rows.length, 0);
  assert.match(none.notes[0], /no department matches "Finance"; the HR data has: People & Organisation, Product/);
  assert.match(filterRows(rows, { entity: "Atlantis" }).notes[0], /isn't an entity/);
  assert.deepEqual(groupRows(rows, "status").map(g => [g.label, g.n]), [["Completed", 3], ["Not finished", 1]]);
});

test.before(async () => {
  await start();
  await wipe();
  await prisma.consoleUser.create({ data: { email: HRBP, role: "hrbp", entityCodes: ["JAZZCASH"], addedBy: PO } });
  for (const [no, entity, dept, day] of [["E1", "JAZZCASH", "People & Organisation", "2026-02-10"], ["E2", "JAZZCASH", "Product", "2026-05-01"], ["E3", "JAZZ_MOBILE", "People & Organisation", "2026-03-03"]]) {
    await prisma.hrEmployee.create({ data: { employeeNo: no, name: `Person ${no}`, workEmail: `${no.toLowerCase()}@jazz.com.pk`, entityCode: entity, department: dept } });
    const iv = await prisma.interview.create({ data: { status: "completed", startedAt: new Date(`${day}T09:00:00Z`), completedAt: new Date(`${day}T09:20:00Z`), employeeName: `Person ${no}`, employeeEmail: `${no.toLowerCase()}@jazz.com.pk`, entityCode: entity, hrEmployeeNo: no } });
    await prisma.message.create({ data: { interviewId: iv.id, role: "employee", text: "Leaving for growth." } });
  }
});
test.after(async () => {
  await wipe();
  await stop();
});

test("the assistant counts only what the user may see", async () => {
  const filters = { from: "2026-01-01", to: "2026-08-01", department: "P&O" };
  const po = await runTool("count_exits", { filters }, await prisma.consoleUser.findUnique({ where: { email: HRBP } }).then(() => ({ email: PO, role: "group_po", entityCodes: [] })), {});
  assert.equal(po.count, 2, "Group P&O: both entities");
  const hrbp = await runTool("count_exits", { filters, groupBy: "entity" }, await prisma.consoleUser.findUnique({ where: { email: HRBP } }), {});
  assert.equal(hrbp.count, 1, "an HRBP: their entity only");
  assert.deepEqual(hrbp.groups.map(g => g.label), ["JazzCash"]);
});

test("the assistant routes need a console sign-in", async () => {
  assert.equal((await call("/admin/assistant", { method: "POST", body: { messages: [{ role: "user", content: "hi" }] } })).status, 401);
  assert.equal((await call("/admin/assistant/voice-token", { method: "POST" })).status, 401);
  assert.equal((await call("/admin/assistant", { method: "POST", token: adminToken(PO), body: { messages: [] } })).status, 400);
});
