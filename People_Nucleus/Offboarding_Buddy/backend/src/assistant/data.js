/* What Jazzmin (the console's voice assistant) can count and list: one row per
   interview the signed-in user may see (access.js scopeWhere), with its HR context
   and its insight coding. Filtering, counting and grouping are pure functions over
   these rows, so every number Jazzmin says comes from code, never from the model. */
const prisma = require("../db");
const { scopeWhere } = require("../access");
const { entityName, entityCodeOf, ENTITIES } = require("../hr/entities");
const { driverLabel, leverLabel, DRIVERS, LEVERS } = require("../insights/taxonomy");
const { destGroup } = require("../insights/aggregates");
const { language } = require("../languages");

async function buildRows(user) {
  const ivs = await prisma.interview.findMany({
    where: scopeWhere(user),
    select: { id: true, employeeName: true, employeeEmail: true, status: true, startedAt: true, completedAt: true, language: true, entityCode: true, hrEmployeeNo: true, isFlagged: true, primaryCategory: true, _count: { select: { messages: { where: { role: "employee" } } } } }
  });
  const live = ivs.filter(i => i._count.messages > 0);
  const ids = live.map(i => i.id);
  const nos = live.map(i => i.hrEmployeeNo).filter(Boolean);
  const [codings, emps, seps] = await Promise.all([
    prisma.exitCoding.findMany({ where: { interviewId: { in: ids } }, orderBy: { version: "desc" }, select: { interviewId: true, data: true } }),
    prisma.hrEmployee.findMany({ where: { employeeNo: { in: nos } } }),
    prisma.hrSeparation.findMany({ where: { employeeNo: { in: nos } } })
  ]);
  const cod = new Map();
  codings.forEach(c => !cod.has(c.interviewId) && cod.set(c.interviewId, c.data));
  const empBy = new Map(emps.map(e => [e.employeeNo, e]));
  const sepBy = new Map(seps.map(s => [s.employeeNo, s]));
  return live.map(i => {
    const e = i.hrEmployeeNo ? empBy.get(i.hrEmployeeNo) : null;
    const s = i.hrEmployeeNo ? sepBy.get(i.hrEmployeeNo) : null;
    const d = cod.get(i.id);
    const c = d && d.coding;
    return {
      id: i.id,
      name: (e && e.name) || i.employeeName || "Anonymous",
      status: i.status,
      interviewDate: i.startedAt.toISOString().slice(0, 10),
      resignationDate: s ? s.resignationDate.toISOString().slice(0, 10) : null,
      entity: (e && e.entityCode) || i.entityCode || null,
      department: e ? e.department : null,
      team: e ? e.team : null,
      grade: e ? e.grade : null,
      jobTitle: e ? e.jobTitle : null,
      language: i.language,
      regrettable: s ? s.regrettable : null,
      driver: c && c.drivers[0] ? c.drivers[0].code : null,
      drivers: c ? c.drivers.map(x => x.code) : [],
      lever: c && c.wouldHaveStayed ? c.wouldHaveStayed.lever : null,
      destination: c && c.destination ? destGroup(c.destination) : null,
      employer: c && c.destination ? c.destination.employer : null,
      headline: d && d.diagnosis ? d.diagnosis.headline : null,
      flagged: i.isFlagged
    };
  });
}

const norm = s => String(s || "").toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();
// "P&O" matches "People & Organisation" by initials too
const initials = s => norm(s).split(" ").map(w => (w === "and" ? "" : w[0])).join("");
function matchesText(value, wanted) {
  if (!wanted) return true;
  if (!value) return false;
  const v = norm(value), w = norm(wanted);
  return v === w || v.includes(w) || w.includes(v) || initials(value) === w.replace(/ /g, "") || initials(value) === norm(wanted.replace(/&/g, "")).replace(/ /g, "");
}

/** Applies Jazzmin's filters. Unknown filter values are reported back, not ignored silently. */
function filterRows(rows, f = {}) {
  const notes = [];
  const basis = f.dateBasis === "resignation" ? "resignationDate" : "interviewDate";
  let out = rows;
  if (f.from) out = out.filter(r => r[basis] && r[basis] >= f.from);
  if (f.to) out = out.filter(r => r[basis] && r[basis] <= f.to);
  if (f.entity) {
    const code = entityCodeOf(f.entity);
    if (!code) notes.push(`"${f.entity}" isn't an entity; entities are ${ENTITIES.map(e => e.name).join(", ")}`);
    else out = out.filter(r => r.entity === code);
  }
  for (const key of ["department", "team", "grade", "jobTitle"]) {
    if (!f[key]) continue;
    const known = [...new Set(rows.map(r => r[key]).filter(Boolean))];
    if (!known.some(k => matchesText(k, f[key]))) notes.push(`no ${key} matches "${f[key]}"${known.length ? `; the HR data has: ${known.slice(0, 15).join(", ")}` : " (no HR data uploaded for these interviews yet)"}`);
    out = out.filter(r => matchesText(r[key], f[key]));
  }
  if (f.status) out = out.filter(r => (f.status === "completed" ? r.status === "completed" : r.status !== "completed"));
  if (f.language) out = out.filter(r => r.language === f.language);
  if (f.regrettable === true || f.regrettable === false) out = out.filter(r => r.regrettable === f.regrettable);
  if (f.driver) out = out.filter(r => (f.anyDriver ? r.drivers.includes(f.driver) : r.driver === f.driver));
  if (f.lever) out = out.filter(r => r.lever === f.lever);
  if (f.name) out = out.filter(r => matchesText(r.name, f.name));
  return { rows: out, notes };
}

const LABEL = {
  driver: v => (v ? driverLabel(v) : "Not coded yet"),
  lever: v => (v ? leverLabel(v) : "Not coded yet"),
  entity: v => (v ? entityName(v) : "Not matched to HR data"),
  regrettable: v => (v === true ? "Regrettable" : v === false ? "Not regrettable" : "Not marked by HR"),
  language: v => language(v).name,
  status: v => (v === "completed" ? "Completed" : "Not finished"),
  month: v => v
};

/** Counts per value of one field, largest first. */
function groupRows(rows, by) {
  const counts = new Map();
  for (const r of rows) {
    const k = by === "month" ? (r.interviewDate || "").slice(0, 7) : r[by] == null ? null : r[by];
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const label = LABEL[by] || (v => v || "Unknown");
  return [...counts.entries()].map(([k, n]) => ({ value: k, label: label(k), n })).sort((a, b) => (by === "month" ? String(a.value).localeCompare(String(b.value)) : b.n - a.n));
}

const CODES = { drivers: DRIVERS.map(d => `${d.code} (${d.label})`).join(", "), levers: LEVERS.map(l => `${l.code} (${l.label})`).join(", ") };

module.exports = { buildRows, filterRows, groupRows, matchesText, CODES };
