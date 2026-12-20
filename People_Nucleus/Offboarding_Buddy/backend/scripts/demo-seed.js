/* Loads the demo data for the insight pages into a LOCAL database:
     node scripts/demo-seed.js            build demo/Jazzmin_HR_demo.xlsx, upload it the
                                          normal way (preview + commit), then add the 20
                                          demo exit interviews with their coding
     node scripts/demo-seed.js --remove   take all of it out again
   Everyone in it is fictional (demo/personas.json). The interviews were generated
   once by simulated conversations (demo/demo-interviews.json), so seeding needs no AI.
   Refuses to run against anything that looks like production. */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const ExcelJS = require("exceljs");

if (process.env.NODE_ENV === "production" || /apps\.ocpv2|people-org/.test(process.env.DATABASE_URL || "")) {
  console.error("demo-seed is for local databases only");
  process.exit(1);
}
const prisma = require("../src/db");
const { buildTemplate } = require("../src/hr/excel");
const hrImport = require("../src/hr/import");

const DIR = path.join(__dirname, "..", "demo");
const P = JSON.parse(fs.readFileSync(path.join(DIR, "personas.json"), "utf8"));
const emailOf = name => `${name.toLowerCase().replace(/[^a-z ]/g, "").trim().split(/\s+/).join(".")}.demo@jazz.com.pk`;
const TEAM_DEPT = Object.fromEntries(P.managers.map(m => [m.team, { entity: m.entity, department: m.department, manager: m }]));

// people who stayed, so team sizes and entity headcounts are real numbers
const FIRST = ["Ali", "Fatima", "Hassan", "Amna", "Usman", "Mahnoor", "Saad", "Iqra", "Talha", "Rida", "Waleed", "Kiran", "Asim", "Hiba", "Fahad", "Sidra", "Junaid", "Laiba", "Adeel", "Mehwish"];
const LAST = ["Raza", "Khan", "Sheikh", "Butt", "Chaudhry", "Malik", "Qureshi", "Baig", "Abbasi", "Mirza"];
function stayers() {
  const out = [];
  let n = 2001;
  for (const [team, size] of Object.entries(P.teams)) {
    const leavers = P.leavers.filter(l => l.team === team).length;
    const stay = Math.max(0, Math.min(size - leavers - 1, 12));
    for (let i = 0; i < stay; i++) {
      const name = `${FIRST[(n * 7) % FIRST.length]} ${LAST[(n * 3) % LAST.length]}`;
      out.push({ employeeNo: `D${n}`, name, team, grade: ["L1", "L2", "L2", "L3"][n % 4] });
      n += 1;
    }
  }
  return out;
}

async function buildWorkbook() {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildTemplate());
  const sheet = name => wb.getWorksheet(name);
  const add = (name, obj) => {
    const ws = sheet(name);
    const headers = ws.getRow(1).values.map(v => String(v || "").replace(" *", ""));
    ws.addRow(headers.map(h => (h in obj ? obj[h] : null)));
  };
  for (const ws of ["Employees", "Leavers", "Events", "Pay cycles"]) sheet(ws).spliceRows(2, 1); // drop the example row
  for (const m of P.managers)
    add("Employees", { "Employee No": m.employeeNo, Name: m.name, "Work email": m.email, Entity: m.entity, Department: m.department, Team: m.team, "Team size": P.teams[m.team], "Job title": "Line manager", Grade: "L4" });
  for (const l of P.leavers) {
    const t = TEAM_DEPT[l.team];
    add("Employees", {
      "Employee No": l.employeeNo, Name: l.name, "Work email": emailOf(l.name), Entity: t.entity, Department: t.department, Team: l.team, "Team size": P.teams[l.team],
      "Job title": l.jobTitle, Grade: l.grade, "Skill family": l.skillFamily, "Critical role": l.critical ? "Y" : "N", "Hire date": l.hireDate,
      "Manager employee no": l.manager, "Manager name": t.manager.name, "Manager email": t.manager.email, "Manager since": l.managerSince,
      "Last promotion date": l.lastPromotionDate, "Latest rating": l.ratings[0] && l.ratings[0][1], "Latest rating cycle": l.ratings[0] && l.ratings[0][0],
      "Previous rating": l.ratings[1] && l.ratings[1][1], "Previous rating cycle": l.ratings[1] && l.ratings[1][0],
      "Last pay change date": l.pay.date, "Last pay change %": l.pay.pct, "Last pay change type": l.pay.type
    });
    add("Leavers", {
      "Employee No": l.employeeNo, "Resignation date": l.resigned, "Last day": l.lastDay, Voluntary: "Y", Regrettable: l.regrettable ? "Y" : "N", "Regrettable reason": l.regrettableReason || null,
      "Counter-offer date": l.counterOffer ? l.counterOffer.date : null, "Counter-offer %": l.counterOffer ? l.counterOffer.pct : null, "Counter-offer result": l.counterOffer ? l.counterOffer.result : null
    });
    for (const [type, date, detail] of l.events || []) add("Events", { "Employee No": l.employeeNo, Event: type, Date: date, Detail: detail });
  }
  for (const s of stayers()) {
    const t = TEAM_DEPT[s.team];
    add("Employees", { "Employee No": s.employeeNo, Name: s.name, "Work email": `${s.name.toLowerCase().replace(" ", ".")}.${s.employeeNo.toLowerCase()}.demo@jazz.com.pk`, Entity: t.entity, Department: t.department, Team: s.team, "Team size": P.teams[s.team], Grade: s.grade, "Manager employee no": t.manager.employeeNo, "Manager name": t.manager.name });
  }
  for (const c of P.cycles) add("Pay cycles", { Kind: c.kind, Name: c.name, Date: c.date });
  const file = path.join(DIR, "Jazzmin_HR_demo.xlsx");
  await wb.xlsx.writeFile(file);
  return file;
}

// the consolidation keys that map onto Interview columns (as in routes/interview.js /complete)
const SCALAR = ["primaryCategory", "biggestFactor", "timelineWindow", "tippingPoint", "exploredInternal", "exploredWhyNot", "couldChangeMind", "couldChangeDetail", "nps", "engagementTrend", "referFriend", "boomerang", "candor", "destMoveType", "destIndustry", "destCompany", "destJobTitle", "destCompRange", "destAttracted", "raisedWithHR", "raisedResponse", "valued", "likedLeast", "recommendManager", "doBetter", "additional", "wouldReturn"];

function remap(coding, map) {
  const m = v => (v != null && map.has(v) ? map.get(v) : v);
  const c = JSON.parse(JSON.stringify(coding));
  c.drivers.forEach(d => d.evidence.forEach(e => (e.m = m(e.m))));
  c.verbatims.forEach(v => (v.m = m(v.m)));
  c.events.forEach(e => (e.m = m(e.m)));
  if (c.stated) c.stated.m = m(c.stated.m);
  if (c.wouldHaveStayed) c.wouldHaveStayed.m = m(c.wouldHaveStayed.m);
  if (c.candour) c.candour.deflections.forEach(d => (d.m = m(d.m)));
  return c;
}

async function remove() {
  const ivs = await prisma.interview.findMany({ where: { employeeEmail: { endsWith: ".demo@jazz.com.pk" } }, select: { id: true } });
  await prisma.interview.deleteMany({ where: { id: { in: ivs.map(i => i.id) } } });
  const nos = (await prisma.hrEmployee.findMany({ where: { workEmail: { endsWith: ".demo@jazz.com.pk" } }, select: { employeeNo: true } })).map(e => e.employeeNo);
  await prisma.hrEvent.deleteMany({ where: { employeeNo: { in: nos } } });
  await prisma.hrSeparation.deleteMany({ where: { employeeNo: { in: nos } } });
  await prisma.hrEmployee.deleteMany({ where: { employeeNo: { in: nos } } });
  const batches = await prisma.hrImportBatch.findMany({ where: { fileName: "Jazzmin_HR_demo.xlsx" }, select: { id: true } });
  await prisma.compCycle.deleteMany({ where: { batchId: { in: batches.map(b => b.id) } } });
  await prisma.hrImportBatch.deleteMany({ where: { id: { in: batches.map(b => b.id) } } });
  await prisma.alert.deleteMany({});
  console.log(`removed ${ivs.length} demo interviews and ${nos.length} demo HR records`);
}

async function seed() {
  const gen = JSON.parse(fs.readFileSync(path.join(DIR, "demo-interviews.json"), "utf8"));
  await remove();
  const file = await buildWorkbook();
  const batch = await hrImport.preview(fs.readFileSync(file), { fileName: "Jazzmin_HR_demo.xlsx", uploadedBy: "demo-seed" });
  if (batch.summary.errors) throw new Error(`the demo workbook has errors: ${JSON.stringify(batch.problems.slice(0, 5))}`);
  await hrImport.commit(batch.id, "demo-seed");
  console.log(`HR upload: ${batch.summary.employees.total} people, ${batch.summary.leavers} leavers, ${batch.summary.events} events, ${batch.summary.cycles} cycles`);

  let n = 0;
  for (const g of gen) {
    if (g.error || !g.usable) {
      console.warn(`skipped ${g.employeeNo}: ${g.error || "coding didn't check out"}`);
      continue;
    }
    const p = P.leavers.find(l => l.employeeNo === g.employeeNo);
    const emp = await prisma.hrEmployee.findUnique({ where: { employeeNo: p.employeeNo } });
    const data = { status: "completed", startedAt: new Date(g.startedAt), completedAt: new Date(g.completedAt), employeeName: p.name, employeeEmail: emailOf(p.name), language: g.language, isFlagged: g.isFlagged, flagReason: g.flagReason, activeDurationSeconds: g.activeDurationSeconds, entityCode: emp.entityCode, hrEmployeeNo: emp.employeeNo, codingStatus: "done" };
    const c = g.consolidation || {};
    for (const k of SCALAR) if (c[k] != null && c[k] !== "") data[k] = k === "nps" ? Math.max(1, Math.min(10, Math.round(c[k]))) : c[k];
    if (Array.isArray(c.primarySubs)) data.primarySubs = JSON.stringify(c.primarySubs);
    if (Array.isArray(c.npsReasons)) data.npsReasons = JSON.stringify(c.npsReasons);
    const iv = await prisma.interview.create({ data });
    const map = new Map();
    const erIds = [];
    for (const m of g.messages) {
      const row = await prisma.message.create({ data: { interviewId: iv.id, role: m.role, text: m.text, textEn: m.textEn || null, categoryTag: m.categoryTag || null, visibility: m.visibility, createdAt: new Date(m.createdAt) } });
      map.set(m.seq, row.seq);
      if (m.visibility === "er_only") erIds.push(row.id);
    }
    for (const d of Array.isArray(c.deepdive) ? c.deepdive : []) {
      if (!["job", "manager", "team", "growth", "env"].includes(d.category) || typeof d.rating !== "number") continue;
      await prisma.deepdiveRating.create({ data: { interviewId: iv.id, categoryKey: d.category, rating: Math.max(1, Math.min(10, Math.round(d.rating))), direction: d.direction || null, drivingFactor: (d.factors || [])[0] || null, factors: JSON.stringify(d.factors || []), note: d.note || null } });
    }
    if (g.farewell) await prisma.farewellNote.create({ data: { interviewId: iv.id, text: g.farewell } });
    for (const cn of g.consent) {
      const msg = await prisma.message.findFirst({ where: { interviewId: iv.id, seq: map.get(cn.seq) } });
      await prisma.consentNote.create({ data: { interviewId: iv.id, audience: cn.audience, messageId: msg ? msg.id : null, textOriginal: cn.textOriginal, text: cn.text, textEn: cn.textEn, status: cn.status, decidedAt: cn.status === "shared" ? new Date(g.completedAt) : null } });
    }
    if (g.isFlagged) await prisma.incident.create({ data: { interviewId: iv.id, type: (g.incident && g.incident.type) || "unclassified", summary: g.flagReason || "Disclosure during the interview", messageIds: erIds } });
    await prisma.exitCoding.create({ data: { interviewId: iv.id, version: 1, source: "ai", model: g.model, promptVersion: "coding-2026-11-v1", data: { coding: remap(g.coding, map), dropped: g.dropped, diagnosis: g.diagnosis, diagnosisFacts: g.diagnosisFacts } } });
    n += 1;
  }
  console.log(`added ${n} demo exit interviews`);
  const { evaluate } = require("../src/insights/alerts");
  const r = await evaluate();
  console.log(`alerts: ${r.fired} firing (${r.new} new)`);
}

(process.argv.includes("--remove") ? remove() : seed())
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
