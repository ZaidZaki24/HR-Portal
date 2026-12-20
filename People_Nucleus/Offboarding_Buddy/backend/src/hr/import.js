/* The HR upload, database side. Upload → preview (nothing saved but the batch) →
   commit (one transaction) → optional rollback of the latest commit, which puts back
   exactly what the commit replaced. Every step is audited by the route. */
const prisma = require("../db");
const { readWorkbook } = require("./excel");

const EMP_FIELDS = ["name", "workEmail", "entityCode", "department", "team", "teamSize", "jobTitle", "grade", "skillFamily", "criticalRole", "hireDate", "managerNo", "managerName", "managerEmail", "managerSince", "lastPromotionDate", "lastPayChangeDate", "lastPayChangePct", "lastPayChangeType"];
const SEP_FIELDS = ["resignationDate", "lastDay", "voluntary", "regrettable", "regrettableReason", "counterOfferDate", "counterOfferPct", "counterOfferResult"];

const iso = v => (v instanceof Date ? v.toISOString() : v);
const revive = v => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) ? new Date(v) : v);
const reviveRow = r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, revive(v)]));

function employeeData(e) {
  const d = {};
  for (const k of EMP_FIELDS) if (e[k] !== undefined) d[k] = e[k];
  if (d.criticalRole == null) delete d.criticalRole;
  const ratings = [e.rating1 && { cycle: e.rating1Cycle || "latest", rating: e.rating1 }, e.rating2 && { cycle: e.rating2Cycle || "previous", rating: e.rating2 }].filter(Boolean);
  if (ratings.length) d.ratings = ratings;
  return d;
}

const same = (a, b) => JSON.stringify(a == null ? null : iso(a)) === JSON.stringify(b == null ? null : iso(b));

/** Reads the file and stores it as a preview batch. */
async function preview(buffer, { fileName, uploadedBy }) {
  const { rows, problems } = await readWorkbook(buffer);
  const emps = rows.Employees || [];
  const known = new Set((await prisma.hrEmployee.findMany({ select: { employeeNo: true } })).map(e => e.employeeNo));
  const inFile = new Set(emps.map(e => e.employeeNo));
  for (const [sheet, list] of [["Leavers", rows.Leavers || []], ["Events", rows.Events || []]])
    for (const r of list)
      if (!inFile.has(r.employeeNo) && !known.has(r.employeeNo)) problems.push({ sheet, row: r._row, column: "Employee No", message: "not on the Employees sheet and not uploaded before", level: "error" });

  // an email already used by a different employee
  const emails = emps.filter(e => e.workEmail).map(e => e.workEmail);
  const owners = await prisma.hrEmployee.findMany({ where: { workEmail: { in: emails } }, select: { workEmail: true, employeeNo: true } });
  for (const o of owners) {
    const e = emps.find(x => x.workEmail === o.workEmail);
    if (e && e.employeeNo !== o.employeeNo) problems.push({ sheet: "Employees", row: e._row, column: "Work email", message: `already belongs to employee ${o.employeeNo}`, level: "error" });
  }

  const existing = await prisma.hrEmployee.findMany({ where: { employeeNo: { in: [...inFile] } } });
  const byNo = new Map(existing.map(e => [e.employeeNo, e]));
  let created = 0, changed = 0, unchanged = 0;
  for (const e of emps) {
    const prev = byNo.get(e.employeeNo);
    if (!prev) created += 1;
    else {
      const d = employeeData(e);
      Object.keys(d).some(k => !same(d[k], prev[k])) ? (changed += 1) : (unchanged += 1);
    }
  }
  const matchable = await prisma.interview.count({ where: { employeeEmail: { in: emails } } });
  const errors = problems.filter(p => p.level === "error").length;
  const summary = {
    employees: { total: emps.length, new: created, changed, unchanged },
    leavers: (rows.Leavers || []).length,
    events: (rows.Events || []).length,
    cycles: (rows["Pay cycles"] || []).length,
    interviewsToMatch: matchable,
    errors,
    warnings: problems.length - errors
  };
  const plain = Object.fromEntries(Object.entries(rows).map(([k, list]) => [k, list.map(r => Object.fromEntries(Object.entries(r).map(([a, b]) => [a, iso(b)])))]));
  const batch = await prisma.hrImportBatch.create({ data: { fileName, uploadedBy, summary, problems: problems.slice(0, 500), rows: plain } });
  return batch;
}

/** Applies a preview batch. Refused while it has errors. Returns the interviews it matched. */
async function commit(batchId, actor) {
  const batch = await prisma.hrImportBatch.findUnique({ where: { id: batchId } });
  if (!batch) throw Object.assign(new Error("upload not found"), { status: 404 });
  if (batch.status !== "preview") throw Object.assign(new Error(`this upload is already ${batch.status.replace("_", " ")}`), { status: 409 });
  if (batch.summary.errors > 0) throw Object.assign(new Error("fix the errors in the file and upload it again"), { status: 400 });

  const rows = Object.fromEntries(Object.entries(batch.rows).map(([k, list]) => [k, list.map(reviveRow)]));
  const emps = rows.Employees || [];
  const leavers = rows.Leavers || [];
  const result = await prisma.$transaction(async txn => {
    const before = { employees: {}, separations: {}, interviews: {} };
    const prevEmps = await txn.hrEmployee.findMany({ where: { employeeNo: { in: emps.map(e => e.employeeNo) } } });
    prevEmps.forEach(e => (before.employees[e.employeeNo] = Object.fromEntries(Object.entries(e).map(([k, v]) => [k, iso(v)]))));
    for (const e of emps) {
      const d = employeeData(e);
      await txn.hrEmployee.upsert({ where: { employeeNo: e.employeeNo }, update: { ...d, batchId }, create: { employeeNo: e.employeeNo, ...d, batchId } });
    }
    const prevSeps = await txn.hrSeparation.findMany({ where: { employeeNo: { in: leavers.map(l => l.employeeNo) } } });
    prevSeps.forEach(s => (before.separations[s.employeeNo] = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, iso(v)]))));
    for (const l of leavers) {
      const d = {};
      for (const k of SEP_FIELDS) if (l[k] !== undefined) d[k] = l[k];
      if (d.voluntary == null) d.voluntary = true;
      await txn.hrSeparation.upsert({ where: { employeeNo: l.employeeNo }, update: { ...d, batchId }, create: { employeeNo: l.employeeNo, ...d, batchId } });
    }
    // events and cycles are added; an identical one already there is skipped
    let events = 0;
    for (const ev of rows.Events || []) {
      const dup = await txn.hrEvent.findFirst({ where: { employeeNo: ev.employeeNo, type: ev.type, date: ev.date } });
      if (dup) continue;
      await txn.hrEvent.create({ data: { employeeNo: ev.employeeNo, type: ev.type, date: ev.date, detail: ev.detail || null, batchId } });
      events += 1;
    }
    let cycles = 0;
    for (const c of rows["Pay cycles"] || []) {
      const dup = await txn.compCycle.findFirst({ where: { kind: c.kind, date: c.date, entityCode: c.entityCode || null } });
      if (dup) continue;
      await txn.compCycle.create({ data: { kind: c.kind, name: c.name, date: c.date, entityCode: c.entityCode || null, batchId } });
      cycles += 1;
    }
    // match interviews to these people by work email
    const matched = [];
    for (const e of emps.filter(x => x.workEmail)) {
      const ivs = await txn.interview.findMany({ where: { employeeEmail: e.workEmail }, select: { id: true, hrEmployeeNo: true, entityCode: true } });
      for (const iv of ivs) {
        if (iv.hrEmployeeNo === e.employeeNo && iv.entityCode === e.entityCode) continue;
        before.interviews[iv.id] = { hrEmployeeNo: iv.hrEmployeeNo, entityCode: iv.entityCode };
        await txn.interview.update({ where: { id: iv.id }, data: { hrEmployeeNo: e.employeeNo, entityCode: e.entityCode } });
        matched.push(iv.id);
      }
    }
    await txn.hrImportBatch.update({ where: { id: batchId }, data: { status: "committed", committedAt: new Date(), before, summary: { ...batch.summary, applied: { events, cycles, matched: matched.length } } } });
    return { matched, events, cycles };
  }, { timeout: 120000 });
  return result;
}

/** Undoes the most recent committed upload. Returns the interviews whose match changed. */
async function rollback(batchId) {
  const batch = await prisma.hrImportBatch.findUnique({ where: { id: batchId } });
  if (!batch) throw Object.assign(new Error("upload not found"), { status: 404 });
  if (batch.status !== "committed") throw Object.assign(new Error("only a committed upload can be rolled back"), { status: 409 });
  const later = await prisma.hrImportBatch.findFirst({ where: { status: "committed", committedAt: { gt: batch.committedAt } } });
  if (later) throw Object.assign(new Error("roll back the newer uploads first"), { status: 409 });

  const before = batch.before || { employees: {}, separations: {}, interviews: {} };
  const rows = batch.rows;
  return prisma.$transaction(async txn => {
    await txn.hrEvent.deleteMany({ where: { batchId } });
    await txn.compCycle.deleteMany({ where: { batchId } });
    for (const l of rows.Leavers || []) {
      const prev = before.separations[l.employeeNo];
      if (prev) await txn.hrSeparation.update({ where: { employeeNo: l.employeeNo }, data: reviveRow(prev) });
      else await txn.hrSeparation.deleteMany({ where: { employeeNo: l.employeeNo, batchId } });
    }
    for (const e of rows.Employees || []) {
      const prev = before.employees[e.employeeNo];
      if (prev) {
        const { updatedAt, ...data } = reviveRow(prev);
        await txn.hrEmployee.update({ where: { employeeNo: e.employeeNo }, data });
      } else await txn.hrEmployee.deleteMany({ where: { employeeNo: e.employeeNo, batchId } });
    }
    const touched = Object.keys(before.interviews || {});
    for (const id of touched) await txn.interview.updateMany({ where: { id }, data: before.interviews[id] });
    await txn.hrImportBatch.update({ where: { id: batchId }, data: { status: "rolled_back", rolledBackAt: new Date() } });
    return { interviews: touched };
  }, { timeout: 120000 });
}

module.exports = { preview, commit, rollback };
