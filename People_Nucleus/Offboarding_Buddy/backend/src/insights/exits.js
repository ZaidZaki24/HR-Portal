/* Every finished interview in a scope, joined with its current coding and its HR
   context: the one shape the record page, the quarterly report and the alert rules
   all work from. Loaded in a handful of queries, not one per interview. */
const prisma = require("../db");
const { buildFacts, toDate } = require("./facts");
const { crosswalkDriver } = require("./taxonomy");
const { fromJson } = require("../jsonField");

async function loadExits(where = {}) {
  const interviews = await prisma.interview.findMany({
    where: { status: "completed", ...where },
    select: {
      id: true, employeeName: true, employeeEmail: true, entityCode: true, hrEmployeeNo: true, startedAt: true, completedAt: true,
      activeDurationSeconds: true, language: true, isFlagged: true, primaryCategory: true, primarySubs: true, nps: true, wouldReturn: true,
      destCompany: true, destIndustry: true, codingStatus: true
    }
  });
  if (!interviews.length) return [];
  const ids = interviews.map(i => i.id);
  const codings = await prisma.exitCoding.findMany({ where: { interviewId: { in: ids } }, orderBy: { version: "desc" } });
  const latest = new Map();
  for (const c of codings) if (!latest.has(c.interviewId)) latest.set(c.interviewId, c);

  const emails = interviews.map(i => i.employeeEmail).filter(Boolean);
  const nos = interviews.map(i => i.hrEmployeeNo).filter(Boolean);
  const employees = await prisma.hrEmployee.findMany({ where: { OR: [{ employeeNo: { in: nos } }, { workEmail: { in: emails } }] } });
  const byNo = new Map(employees.map(e => [e.employeeNo, e]));
  const byEmail = new Map(employees.filter(e => e.workEmail).map(e => [e.workEmail, e]));
  const empNos = employees.map(e => e.employeeNo);
  const ratingRows = await prisma.deepdiveRating.findMany({ where: { interviewId: { in: ids } }, select: { interviewId: true, categoryKey: true, rating: true } });
  const ratingsBy = new Map();
  for (const r of ratingRows) (ratingsBy.get(r.interviewId) || ratingsBy.set(r.interviewId, {}).get(r.interviewId))[r.categoryKey] = r.rating;
  const [separations, events, cycles] = await Promise.all([
    prisma.hrSeparation.findMany({ where: { employeeNo: { in: empNos } } }),
    prisma.hrEvent.findMany({ where: { employeeNo: { in: empNos } }, orderBy: { date: "asc" } }),
    prisma.compCycle.findMany()
  ]);
  const sepBy = new Map(separations.map(s => [s.employeeNo, s]));
  const evBy = new Map();
  for (const e of events) (evBy.get(e.employeeNo) || evBy.set(e.employeeNo, []).get(e.employeeNo)).push(e);

  return interviews.map(iv => {
    const employee = (iv.hrEmployeeNo && byNo.get(iv.hrEmployeeNo)) || (iv.employeeEmail && byEmail.get(iv.employeeEmail.toLowerCase())) || null;
    const row = latest.get(iv.id) || null;
    const coding = row ? row.data.coding : null;
    const separation = employee ? sepBy.get(employee.employeeNo) || null : null;
    const evs = employee ? evBy.get(employee.employeeNo) || [] : [];
    const f = buildFacts({ interview: iv, coding: coding || {}, employee, events: evs, separation, cycles });
    const drivers = (coding && coding.drivers) || [];
    const primary = drivers[0] ? drivers[0].code : crosswalkDriver(iv.primaryCategory, fromJson(iv.primarySubs, []));
    return {
      id: iv.id,
      interview: iv,
      codingRow: row,
      coding,
      employee,
      separation,
      events: evs,
      facts: f,
      primary,
      drivers,
      coded: Boolean(coding),
      regrettable: separation ? separation.regrettable : null,
      voluntary: separation ? separation.voluntary : true,
      date: f.resigned || toDate(iv.completedAt),
      entityCode: (employee && employee.entityCode) || iv.entityCode || null,
      team: employee ? employee.team : null,
      teamSize: employee ? employee.teamSize : null,
      managerNo: employee ? employee.managerNo : null,
      grade: employee ? employee.grade : null,
      skillFamily: employee ? employee.skillFamily : null,
      lever: coding && coding.wouldHaveStayed ? coding.wouldHaveStayed.lever : null,
      destination: coding ? coding.destination : null,
      alumni: coding ? coding.alumni : null,
      // the 1-10 ratings they gave each area in the interview (job, manager, team, growth, env)
      ratings: ratingsBy.get(iv.id) || {}
    };
  });
}

module.exports = { loadExits };
