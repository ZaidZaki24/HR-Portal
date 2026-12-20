/* HR context for one interview: the matched employee, their HR events, their
   separation, and the company pay-review dates. Interviews are matched to HR by
   work email (from the Microsoft sign-in) or by an HR upload that names the email. */
const prisma = require("../db");

async function hrFor(interview) {
  let employee = null;
  if (interview.hrEmployeeNo) employee = await prisma.hrEmployee.findUnique({ where: { employeeNo: interview.hrEmployeeNo } });
  if (!employee && interview.employeeEmail) employee = await prisma.hrEmployee.findUnique({ where: { workEmail: interview.employeeEmail.toLowerCase() } });
  if (!employee) return { employee: null, events: [], separation: null, cycles: await prisma.compCycle.findMany() };
  const [events, separation, cycles] = await Promise.all([
    prisma.hrEvent.findMany({ where: { employeeNo: employee.employeeNo }, orderBy: { date: "asc" } }),
    prisma.hrSeparation.findUnique({ where: { employeeNo: employee.employeeNo } }),
    prisma.compCycle.findMany()
  ]);
  return { employee, events, separation, cycles };
}

/** Links interviews to HR records by work email; returns how many were newly matched. */
async function matchInterviews() {
  const unmatched = await prisma.interview.findMany({ where: { hrEmployeeNo: null, employeeEmail: { not: null } }, select: { id: true, employeeEmail: true } });
  let n = 0;
  for (const iv of unmatched) {
    const emp = await prisma.hrEmployee.findUnique({ where: { workEmail: iv.employeeEmail.toLowerCase() } });
    if (!emp) continue;
    await prisma.interview.update({ where: { id: iv.id }, data: { hrEmployeeNo: emp.employeeNo, entityCode: emp.entityCode } });
    n += 1;
  }
  return n;
}

module.exports = { hrFor, matchInterviews };
