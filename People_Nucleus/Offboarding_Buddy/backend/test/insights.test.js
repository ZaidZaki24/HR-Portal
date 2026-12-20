/* The insight layer: the coding validator, context fusion, small-number suppression,
   alert thresholds at their boundaries, the HR Excel upload (preview, commit,
   rollback), and who can see what on the new console routes. No AI calls: codings
   are built from fixtures. */
const test = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const { prisma, start, stop, wipe, adminToken, call } = require("./helpers");
const { validateCoding, quoteIn, transcriptFor, numbersIn } = require("../src/insights/coding");
const { buildFacts, buildKpis } = require("../src/insights/facts");
const { suppress } = require("../src/insights/aggregates");
const { evaluateRules } = require("../src/insights/alerts");
const { buildTemplate } = require("../src/hr/excel");
const hrImport = require("../src/hr/import");

const CANARY = "CANARY-91b2-ER-ONLY";
const SIGNAL = "SIGNAL-55c1-RESTRICTED";
const PO = "po.builtin@jazz.com.pk";
const HRBP_CASH = "hrbp.cash@jazz.com.pk";
const HRBP_MOB = "hrbp.mobile@jazz.com.pk";

// ---- pure parts ------------------------------------------------------------------
const msgs = new Map([
  [10, { role: "ai", text: "What's the main reason you're leaving?" }],
  [11, { role: "employee", text: "Two Exceeds and nothing moved. I stopped believing the rating meant anything." }],
  [12, { role: "employee", text: "He's not a bad person. He just never asked what I wanted." }]
]);

test("a quote must really be in the employee message it cites", () => {
  assert.ok(quoteIn("I stopped believing the rating meant anything", msgs.get(11)));
  assert.ok(quoteIn("Two Exceeds … the rating meant anything.", msgs.get(11)), "ellipsis joins parts in order");
  assert.equal(quoteIn("I stopped believing in JazzWorld", msgs.get(11)), false, "invented words");
  assert.equal(quoteIn("What's the main reason", msgs.get(10)), false, "the interviewer's words aren't evidence");
});

test("the validator drops invented quotes and unknown codes, and refuses a driver with no evidence", () => {
  const { coding, problems, usable } = validateCoding(
    {
      drivers: [
        { code: "PROG", rank: 1, pushPull: "push", controllable: "yes", confidence: 0.9, evidence: [{ m: 11, quote: "Two Exceeds and nothing moved" }, { m: 11, quote: "made up words here" }] },
        { code: "BOGUS", rank: 2, evidence: [{ m: 12, quote: "never asked what I wanted" }] },
        { code: "MGR", rank: 3, pushPull: "push", evidence: [{ m: 12, quote: "He just never asked what I wanted" }] }
      ],
      verbatims: [{ code: "MGR", m: 12, quote: "He just never asked what I wanted." }, { code: "PROG", m: 99, quote: "anything" }],
      destination: { upliftPct: null },
      alumni: { wouldReturn: 7, recommend: null }
    },
    msgs
  );
  assert.deepEqual(coding.drivers.map(d => d.code), ["PROG", "MGR"]);
  assert.deepEqual(coding.drivers.map(d => d.rank), [1, 2]);
  assert.equal(coding.drivers[0].evidence.length, 1);
  assert.equal(coding.verbatims.length, 1);
  assert.equal(coding.destination.upliftPct, null, "a JSON null stays null, not 0");
  assert.equal(coding.alumni.recommend, null);
  assert.ok(usable);
  assert.ok(problems.some(p => /made up words/.test(p)) && problems.some(p => /BOGUS/.test(p)));
  assert.equal(validateCoding({ drivers: [{ code: "PROG", evidence: [{ m: 11, quote: "not there at all" }] }] }, msgs).usable, false);
});

test("the model never reads a disclosure: er_only messages are left out of its transcript", () => {
  const iv = { employeeName: "Ayesha Rahman", startedAt: new Date("2026-10-31T10:00:00Z") };
  const { text, bySeq } = transcriptFor(iv, [
    { seq: 1, role: "ai", text: "Why are you leaving, Ayesha?", createdAt: new Date("2026-10-31T10:00:00Z") },
    { seq: 2, role: "employee", text: `Something happened: ${CANARY}`, visibility: "er_only", createdAt: new Date("2026-10-31T10:03:00Z") },
    { seq: 3, role: "employee", text: "Progression, mostly.", createdAt: new Date("2026-10-31T10:14:00Z") }
  ]);
  assert.ok(!text.includes(CANARY) && !bySeq.has(2));
  assert.ok(!/Ayesha/.test(text) && /\[name\]/.test(text), "the name is taken out");
  assert.match(text, /\[m3\] \(min 14\) Employee: Progression, mostly\./);
});

test("fusion: HR dates beat the interview, and the window and stay conversation are computed", () => {
  const f = buildFacts({
    interview: { completedAt: new Date("2026-10-31") },
    coding: { events: [{ type: "trigger", dateGuess: "2026-08", label: "Second application declined" }], destination: { upliftPct: 40, type: "digital bank", levelChange: "up" } },
    employee: { hireDate: new Date("2023-03-01"), lastPromotionDate: new Date("2024-01-01"), managerSince: new Date("2026-04-01"), ratings: [{ cycle: "FY25", rating: "Exceeds" }, { cycle: "FY24", rating: "Exceeds" }], entityCode: "JAZZCASH" },
    events: [{ type: "internal_application_declined", date: new Date("2026-02-10"), detail: "Enterprise product role" }, { type: "internal_application_declined", date: new Date("2026-08-14"), detail: "JLV growth role" }],
    separation: { resignationDate: new Date("2026-10-20"), lastDay: new Date("2026-11-19"), regrettable: true },
    cycles: [{ kind: "asr_outcome", name: "ASR 2026", date: new Date("2026-07-15") }]
  });
  assert.equal(f.monthsSincePromotion, 34, "Jan 2024 to 20 Oct 2026");
  assert.equal(f.declined.length, 2);
  assert.equal(f.trigger.date.toISOString().slice(0, 10), "2026-08-14", "the trigger takes the HR event's exact date");
  assert.equal(f.lagWeeks, 10);
  assert.equal(f.stayConversation, "no");
  assert.equal(f.daysAfterAsr, 97);
  assert.ok(f.consecutiveTop);
  const tiles = buildKpis(f, { destination: { upliftPct: 40, type: "digital bank", levelChange: "up" } });
  assert.deepEqual(tiles.map(t => t.value), ["34", "2", "10", "+40%"]);
  assert.ok(numbersIn(f.facts.map(x => x.text).join(" ")).includes("40%"));
});

test("small groups never leak through the report's words or shares", () => {
  const { quarterly } = require("../src/insights/aggregates");
  const ex = (code, regrettable) => ({ id: code + Math.random(), coded: true, voluntary: true, regrettable, date: new Date("2026-08-10"), primary: code, drivers: [{ code }], facts: {}, interview: {}, entityCode: "JAZZCASH" });
  const r = quarterly([ex("PROG", true), ex("PROG", true), ex("MGR", false), ex("COMP", false), ex("COMP", false), ex("COMP", false)], { quarter: "2026-Q3" });
  assert.ok(!/\d/.test(r.lines.join(" ")), `no counts for hidden groups in the words: ${r.lines}`);
  assert.equal(r.alumni.wouldReturn, null);
  const { share } = require("../src/insights/aggregates");
  assert.equal(share(1, 2).text, "<3");
  assert.equal(share(4, 6).text, "4 of 6");
  assert.equal(share(5, 20).text, "25%");
});

test("small numbers: a cell under 3 is hidden, and so is the next smallest", () => {
  const rows = suppress([{ label: "a", n: 12 }, { label: "b", n: 5 }, { label: "c", n: 2 }, { label: "d", n: 4 }]);
  assert.deepEqual(rows.map(r => r.display), ["12", "5", "<3", "<3"]);
  assert.deepEqual(suppress([{ n: 1 }, { n: 2 }, { n: 9 }]).map(r => r.display), ["<3", "<3", "9"]);
});

// ---- alert boundaries -----------------------------------------------------------------
const NOW = new Date("2026-11-06T00:00:00Z");
const daysAgo = d => new Date(NOW.getTime() - d * 864e5);
let seq = 0;
function exit({ team = "Product", teamSize = 11, primary = "PROG", drivers = null, managerNo = "M1", regrettable = true, days = 10, entityCode = "JAZZCASH", employer = null, skillFamily = "credit", daysAfterAsr = null } = {}) {
  seq += 1;
  const ds = drivers || [{ code: primary }];
  return { id: `x${seq}`, coded: true, voluntary: true, regrettable, date: daysAgo(days), team, teamSize, managerNo, entityCode, primary: ds[0].code, drivers: ds, skillFamily, destination: employer ? { employer } : {}, facts: { daysAfterAsr, asr: daysAfterAsr != null ? { name: "ASR 2026" } : null }, employee: { name: `P${seq}` }, interview: {} };
}
const rulesOf = list => evaluateRules(list, { now: NOW, headcount: { JAZZCASH: 200 } }).alerts.map(a => a.rule);

test("team repeat fires at 2 same-driver exits in a team of 15, not 16, and not past 182 days", () => {
  assert.ok(rulesOf([exit({ teamSize: 15 }), exit({ teamSize: 15 })]).includes("team_repeat"));
  assert.ok(!rulesOf([exit({ teamSize: 16 }), exit({ teamSize: 16 })]).includes("team_repeat"));
  assert.ok(!rulesOf([exit({ primary: "PROG" }), exit({ primary: "COMP" })]).includes("team_repeat"));
  assert.ok(rulesOf([exit({ days: 182 }), exit({ days: 1 })]).includes("team_repeat"));
  assert.ok(!rulesOf([exit({ days: 183 }), exit({ days: 1 })]).includes("team_repeat"));
});

test("manager threshold fires at 3 manager-coded exits in a year, not 2", () => {
  const mgr = () => exit({ drivers: [{ code: "PROG" }, { code: "MGR" }], team: null, teamSize: null });
  assert.ok(rulesOf([mgr(), mgr(), mgr()]).includes("mgr_threshold"));
  assert.ok(!rulesOf([mgr(), mgr()]).includes("mgr_threshold"));
});

test("pay review cluster fires over 35% (n of 5 or more), not at 35%", () => {
  const near = n => Array.from({ length: n }, () => exit({ team: null, daysAfterAsr: 30 }));
  const far = n => Array.from({ length: n }, () => exit({ team: null, daysAfterAsr: 200 }));
  assert.ok(!rulesOf([...near(7), ...far(13)]).includes("asr_cluster"), "7 of 20 = 35%");
  assert.ok(rulesOf([...near(8), ...far(12)]).includes("asr_cluster"), "8 of 20 = 40%");
  assert.ok(!rulesOf([...near(4)]).includes("asr_cluster"), "n of 4 is too few");
});

test("destination cluster fires at 3 to one employer from one skill family, not 2", () => {
  const to = n => Array.from({ length: n }, () => exit({ team: null, employer: "Bazaar Bank" }));
  assert.ok(rulesOf(to(3)).includes("dest_cluster"));
  assert.ok(!rulesOf(to(2)).includes("dest_cluster"));
});

// ---- the Excel upload -----------------------------------------------------------------
async function workbook(fill) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildTemplate());
  fill(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test.before(async () => {
  await start();
  await wipe();
  await prisma.consoleUser.createMany({
    data: [
      { email: HRBP_CASH, role: "hrbp", entityCodes: ["JAZZCASH"], addedBy: PO },
      { email: HRBP_MOB, role: "hrbp", entityCodes: ["JAZZ_MOBILE"], addedBy: PO }
    ]
  });
});
test.after(async () => {
  await wipe();
  await stop();
});

test("upload: problems are found before anything is saved; commit matches interviews; rollback undoes it", async () => {
  const iv = await prisma.interview.create({ data: { status: "completed", completedAt: new Date(), employeeName: "Ayesha Rahman", employeeEmail: "ayesha.rahman@jazz.com.pk" } });
  const bad = await workbook(wb => {
    wb.getWorksheet("Employees").addRow(["100245", "Ayesha Rahman", "ayesha.rahman@jazz.com.pk", "Atlantis"]);
    wb.getWorksheet("Employees").addRow(["100246", "=HYPERLINK(1)", "x@jazz.com.pk", "JazzCash"]);
    wb.getWorksheet("Leavers").addRow(["999999", "31/13/2026"]);
  });
  const p1 = await hrImport.preview(bad, { fileName: "bad.xlsx", uploadedBy: PO });
  const msgsOf = p1.problems.map(p => `${p.sheet}:${p.column}:${p.message}`).join("\n");
  assert.match(msgsOf, /Employees:Entity:unknown entity/);
  assert.match(msgsOf, /Employees:Name:starts like a formula/);
  assert.match(msgsOf, /Leavers:Resignation date:/);
  await assert.rejects(hrImport.commit(p1.id, PO), /fix the errors/);
  assert.equal(await prisma.hrEmployee.count(), 0, "a preview saves nothing");

  const good = await workbook(wb => {
    const e = wb.getWorksheet("Employees");
    const headers = e.getRow(1).values.map(v => String(v || "").replace(" *", ""));
    const row = {};
    Object.assign(row, { "Employee No": "100245", Name: "Ayesha Rahman", "Work email": "Ayesha.Rahman@jazz.com.pk", Entity: "JazzCash", Department: "Product", Team: "ReadyCash Product", "Team size": 11, Grade: "L3", "Hire date": "01/03/2023", "Last promotion date": "2024-01-01", "Latest rating": "Exceeds", "Latest rating cycle": "FY25", "Manager email": "kamran.ali@jazz.com.pk" });
    e.addRow(headers.map(h => (h in row ? row[h] : null)));
    wb.getWorksheet("Leavers").addRow(["100245", "20/10/2026", "19/11/2026", "Y", "Y"]);
    wb.getWorksheet("Events").addRow(["100245", "Internal application declined", "14/08/2026", "JLV growth role"]);
    wb.getWorksheet("Pay cycles").addRow(["ASR outcome", "ASR 2026", "15/07/2026"]);
  });
  const p2 = await hrImport.preview(good, { fileName: "good.xlsx", uploadedBy: PO });
  assert.equal(p2.summary.errors, 0, JSON.stringify(p2.problems));
  assert.deepEqual([p2.summary.employees.new, p2.summary.leavers, p2.summary.events, p2.summary.cycles, p2.summary.interviewsToMatch], [1, 1, 1, 1, 1]);
  const done = await hrImport.commit(p2.id, PO);
  assert.equal(done.matched.length, 1);
  const emp = await prisma.hrEmployee.findUnique({ where: { employeeNo: "100245" } });
  assert.equal(emp.workEmail, "ayesha.rahman@jazz.com.pk");
  assert.deepEqual(emp.ratings, [{ cycle: "FY25", rating: "Exceeds" }]);
  assert.equal((await prisma.interview.findUnique({ where: { id: iv.id } })).entityCode, "JAZZCASH");

  await hrImport.rollback(p2.id);
  assert.equal(await prisma.hrEmployee.count(), 0);
  assert.equal(await prisma.hrEvent.count(), 0);
  assert.equal(await prisma.compCycle.count(), 0);
  assert.equal((await prisma.interview.findUnique({ where: { id: iv.id } })).entityCode, null, "the match is undone");
  await prisma.interview.delete({ where: { id: iv.id } });
});

// ---- who sees what on the new routes ---------------------------------------------------
async function codedExit(entityCode, name) {
  const iv = await prisma.interview.create({ data: { status: "completed", completedAt: new Date(), startedAt: new Date(Date.now() - 20 * 60000), employeeName: name, entityCode, codingStatus: "done", isFlagged: true, flagReason: `x ${CANARY}` } });
  const q = await prisma.message.create({ data: { interviewId: iv.id, role: "ai", text: "Why are you leaving?" } });
  const a = await prisma.message.create({ data: { interviewId: iv.id, role: "employee", text: "Two Exceeds and nothing moved, so I stopped believing in the rating." } });
  await prisma.message.create({ data: { interviewId: iv.id, role: "employee", text: `Something else: ${CANARY}`, visibility: "er_only" } });
  const bySeq = new Map([[q.seq, { role: "ai", text: q.text }], [a.seq, { role: "employee", text: a.text }]]);
  const { coding } = validateCoding(
    { drivers: [{ code: "PROG", rank: 1, pushPull: "push", controllable: "yes", confidence: 0.9, summary: "stalled", evidence: [{ m: a.seq, quote: "Two Exceeds and nothing moved" }] }], managerSignal: { support: "low", read: SIGNAL }, wouldHaveStayed: { lever: "PROMOTION_PATH" } },
    bySeq
  );
  await prisma.exitCoding.create({ data: { interviewId: iv.id, version: 1, source: "ai", model: "test", promptVersion: "t", data: { coding, diagnosis: { headline: `${name} left over progression.`, template: false } } } });
  return iv;
}

test("record, report and alerts: scoped by entity; disclosures and the manager signal never leak", async () => {
  const cash = await codedExit("JAZZCASH", "Ayesha Cash");
  const mob = await codedExit("JAZZ_MOBILE", "Omer Mobile");

  const r = await call(`/admin/exits/${cash.id}`, { token: adminToken(HRBP_CASH) });
  assert.equal(r.status, 200);
  assert.equal(r.json.record.headline, "Ayesha Cash left over progression.");
  assert.ok(!r.text.includes(CANARY), "no disclosure text in the record");
  assert.ok(!r.text.includes(SIGNAL), "the manager signal isn't in the page");
  assert.equal(r.json.record.folded.redFlags, "A disclosure was routed to Employee Relations");
  assert.equal(r.json.record.folded.managerSignal, true);

  assert.equal((await call(`/admin/exits/${mob.id}`, { token: adminToken(HRBP_CASH) })).status, 404, "another entity's record is not found");
  assert.equal((await call(`/admin/exits/${mob.id}/reveal`, { method: "POST", token: adminToken(HRBP_CASH) })).status, 404);

  const rev = await call(`/admin/exits/${cash.id}/reveal`, { method: "POST", token: adminToken(HRBP_CASH) });
  assert.equal(rev.json.managerSignal.read, SIGNAL);
  assert.equal(await prisma.auditLog.count({ where: { action: "reveal_manager_signal", targetId: cash.id, actorEmail: HRBP_CASH } }), 1, "every reveal is logged");

  const rep = await call("/admin/insights", { token: adminToken(HRBP_CASH) });
  assert.equal(rep.status, 200);
  assert.equal(rep.json.n.exits, 1, "an HRBP's report counts only their entity");
  assert.ok(!rep.text.includes(CANARY) && !rep.text.includes(SIGNAL));
  const repPo = await call("/admin/insights", { token: adminToken(PO) });
  assert.equal(repPo.json.n.exits, 2);

  const list = await call("/admin/interviews", { token: adminToken(HRBP_CASH) });
  assert.deepEqual(list.json.interviews.map(i => i.headline), ["Ayesha Cash left over progression."], "the list shows the headline, own entity only");
  assert.equal((await call("/admin/hr/upload", { method: "POST", token: adminToken(HRBP_CASH) })).status, 403, "only Group P&O uploads HR data");
});
