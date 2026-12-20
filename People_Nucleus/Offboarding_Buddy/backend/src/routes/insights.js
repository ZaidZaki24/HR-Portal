/* Console routes for the insight layer, mounted under /api/admin: the exit record,
   the quarterly report, alerts, Ask Jazzmin, sharing, and the HR data upload. Every
   route runs through access.js: Group P&O sees all, an HRBP only their entities,
   Employee Relations none of it. */
const express = require("express");
const router = express.Router();
const prisma = require("../db");
const { requireConsole, scopeWhere, canView, audit } = require("../access");
const { consoleOrigin } = require("../security");
const { buildRecord, redactForClient } = require("../insights/record");
const { loadExits } = require("../insights/exits");
const { quarterly, quarterRange, share } = require("../insights/aggregates");
const { toDate } = require("../insights/facts");
const { fromJson } = require("../jsonField");
const crypto = require("crypto");
const alerts = require("../insights/alerts");
const jobs = require("../insights/jobs");
const ask = require("../insights/ask");
const { discriminatoryRequest, REFUSAL } = require("../assistant/guard");
const tx = require("../insights/taxonomy");
const { hrFor, matchInterviews } = require("../hr/lookup");
const hrImport = require("../hr/import");
const { buildTemplate } = require("../hr/excel");
const { ENTITIES, entityName } = require("../hr/entities");
const { enqueue } = require("../outbox");

const hrRoles = requireConsole("group_po", "hrbp");
const groupOnly = requireConsole("group_po");
const fail = (res, e) => {
  if (!e.status) console.error(e);
  res.status(e.status || 500).json({ error: e.status ? e.message : "Something went wrong on the server." });
};
// email links always point at the real console (security.js), never at the caller's Origin header
const origin = req => consoleOrigin(req) || "";
const entitiesFor = user => (user.role === "group_po" ? ENTITIES : ENTITIES.filter(e => user.entityCodes.includes(e.code)));

let lastEvaluation = null;
async function recheckAlerts(req) {
  lastEvaluation = await alerts.evaluate({ consoleOrigin: req ? origin(req) : null });
  return lastEvaluation;
}
jobs.setOnCoded(() => recheckAlerts().catch(e => console.error("alert recheck failed", e.message)));

async function loadForRecord(req, res) {
  const interview = await prisma.interview.findUnique({ where: { id: req.params.id }, include: { messages: { orderBy: { createdAt: "asc" } }, consentNotes: true } });
  if (!interview || !canView(req.user, interview)) {
    res.status(404).json({ error: "not found" });
    return null;
  }
  return interview;
}

async function recordFor(req, interview) {
  const [codingRow, hr, related] = await Promise.all([
    jobs.latestCoding(interview.id),
    hrFor(interview),
    prisma.alert.findMany({ where: { status: { in: ["open", "acknowledged", "actioned"] } } })
  ]);
  const mine = related.filter(a => Array.isArray(a.detail && a.detail.interviewIds) && a.detail.interviewIds.includes(interview.id));
  return buildRecord({ interview, codingRow, hr, alerts: mine });
}

// ---- the exit record -----------------------------------------------------------
router.get("/exits/:id", hrRoles, async (req, res) => {
  try {
    const interview = await loadForRecord(req, res);
    if (!interview) return;
    audit(req.user, "view_exit_record", "interview", interview.id);
    res.json({ record: redactForClient(await recordFor(req, interview)), drivers: tx.DRIVERS, levers: tx.LEVERS });
  } catch (e) {
    fail(res, e);
  }
});

// The restricted manager signal: read on request, and every read is logged.
router.post("/exits/:id/reveal", hrRoles, async (req, res) => {
  try {
    const interview = await loadForRecord(req, res);
    if (!interview) return;
    const row = await jobs.latestCoding(interview.id);
    if (!row) return res.status(404).json({ error: "not coded yet" });
    // logged before it is shown, so no reveal goes unrecorded
    await audit(req.user, "reveal_manager_signal", "interview", interview.id);
    res.json({ managerSignal: row.data.coding.managerSignal });
  } catch (e) {
    fail(res, e);
  }
});

router.post("/exits/:id/recode", hrRoles, async (req, res) => {
  try {
    const interview = await loadForRecord(req, res);
    if (!interview) return;
    if (interview.status !== "completed") return res.status(409).json({ error: "only a finished interview can be coded" });
    audit(req.user, "recode_exit", "interview", interview.id);
    jobs.enqueue(interview.id, { mode: "full", force: Boolean(req.body && req.body.force), actor: req.user.email });
    res.status(202).json({ queued: true });
  } catch (e) {
    fail(res, e);
  }
});

/* An HRBP confirming or correcting the AI's reading: a "human" version the AI never
   overwrites. Drivers come in the order HR puts them; the evidence the AI found for a
   driver is kept, and a driver HR adds has none. */
router.patch("/exits/:id/coding", hrRoles, async (req, res) => {
  try {
    const interview = await loadForRecord(req, res);
    if (!interview) return;
    const prev = await jobs.latestCoding(interview.id);
    if (!prev) return res.status(409).json({ error: "not coded yet" });
    const body = req.body || {};
    const coding = JSON.parse(JSON.stringify(prev.data.coding));
    if (Array.isArray(body.drivers)) {
      const old = new Map(coding.drivers.map(d => [d.code, d]));
      const next = body.drivers.filter(d => d && tx.DRIVER_CODES.includes(d.code)).slice(0, 4);
      if (!next.length) return res.status(400).json({ error: "at least one driver" });
      coding.drivers = next.map((d, i) => ({
        ...(old.get(d.code) || { evidence: [], confidence: 1, summary: null, controllable: "partly" }),
        code: d.code,
        rank: i + 1,
        pushPull: ["push", "pull"].includes(d.pushPull) ? d.pushPull : (old.get(d.code) || {}).pushPull || "push",
        controllable: ["yes", "partly", "no"].includes(d.controllable) ? d.controllable : (old.get(d.code) || {}).controllable || "partly",
        confirmed: true
      }));
    }
    if (body.lever && tx.LEVER_CODES.includes(body.lever)) coding.wouldHaveStayed = { ...coding.wouldHaveStayed, lever: body.lever };
    const row = await prisma.exitCoding.create({
      data: { interviewId: interview.id, version: prev.version + 1, source: "human", model: prev.model, promptVersion: prev.promptVersion, data: { ...prev.data, coding, reviewedBy: req.user.email, reviewNote: body.note ? String(body.note).slice(0, 500) : null }, createdBy: req.user.email }
    });
    audit(req.user, "confirm_exit_coding", "interview", interview.id, { version: row.version, changed: Boolean(body.drivers || body.lever) });
    // the headline is rewritten for the corrected reading
    jobs.enqueue(interview.id, { mode: "diagnosis", actor: req.user.email });
    res.json({ record: redactForClient(await recordFor(req, interview)) });
  } catch (e) {
    fail(res, e);
  }
});

router.post("/exits/:id/ask", hrRoles, async (req, res) => {
  try {
    const question = String((req.body && req.body.question) || "").trim().slice(0, 500);
    if (!question) return res.status(400).json({ error: "ask a question" });
    if (discriminatoryRequest(question)) return res.json({ answer: REFUSAL, cites: [] });
    const interview = await loadForRecord(req, res);
    if (!interview) return;
    const record = await recordFor(req, interview);
    if (!record.transcript.length) return res.status(409).json({ error: "nothing to ask about yet" });
    audit(req.user, "ask_jazzy_record", "interview", interview.id, { question });
    res.json(await ask.askRecord({ record, question }));
  } catch (e) {
    fail(res, e);
  }
});

// "Send to HRBP": a link and a note to the entity's HRBPs (or one address)
router.post("/exits/:id/send", hrRoles, async (req, res) => {
  try {
    const interview = await loadForRecord(req, res);
    if (!interview) return;
    const note = String((req.body && req.body.note) || "").trim().slice(0, 500);
    let to = [];
    if (req.body && req.body.to) {
      const u = await prisma.consoleUser.findUnique({ where: { email: String(req.body.to).trim().toLowerCase() } });
      if (!u || u.role === "er" || !canView(u, interview)) return res.status(400).json({ error: "that person can't open this record" });
      to = [u.email];
    } else {
      to = (await prisma.consoleUser.findMany({ where: { role: "hrbp" } })).filter(u => interview.entityCode && u.entityCodes.includes(interview.entityCode)).map(u => u.email);
    }
    to = to.filter(e => e !== req.user.email);
    if (!to.length) return res.status(400).json({ error: `no HRBP has access to ${interview.entityCode ? entityName(interview.entityCode) : "this record"} yet; add one in Access` });
    await enqueue("record_link", to, { from: req.admin.name, note, consoleUrl: `${origin(req)}/admin` });
    audit(req.user, "send_exit_record", "interview", interview.id, { to });
    res.json({ sent: to });
  } catch (e) {
    fail(res, e);
  }
});

// "Share the consented line": only the exact line the leaver chose to share, to their manager
router.post("/exits/:id/share-consent", hrRoles, async (req, res) => {
  try {
    const interview = await loadForRecord(req, res);
    if (!interview) return;
    const note = interview.consentNotes.find(n => n.audience === "manager" && n.status === "shared");
    if (!note) return res.status(409).json({ error: "there's no line the leaver chose to share with their manager" });
    if (note.deliveredAt) return res.status(409).json({ error: `already sent on ${note.deliveredAt.toISOString().slice(0, 10)} by ${note.deliveredBy}` });
    const { employee } = await hrFor(interview);
    if (!employee || !employee.managerEmail) return res.status(409).json({ error: "the HR data has no manager email for this leaver" });
    await enqueue("consented_line", [employee.managerEmail], { line: note.text || note.textOriginal, sentBy: req.admin.name });
    await prisma.consentNote.update({ where: { id: note.id }, data: { deliveredAt: new Date(), deliveredBy: req.user.email } });
    audit(req.user, "share_consented_line", "interview", interview.id, { to: employee.managerEmail });
    res.json({ sentTo: employee.managerEmail });
  } catch (e) {
    fail(res, e);
  }
});

// ---- the quarterly report -------------------------------------------------------
async function reportFor(req) {
  return reportForUser(req.user, req.query.quarter !== undefined ? req.query : req.body || {});
}

/** The quarterly report as this user may see it (also used by the console assistant). */
async function reportForUser(user, { quarter, entity, department } = {}) {
  const ent = entity && entitiesFor(user).some(e => e.code === entity) ? entity : null;
  const exits = await loadExits(scopeWhere(user));
  const seps = await prisma.hrSeparation.findMany();
  const emps = await prisma.hrEmployee.findMany({ where: { employeeNo: { in: seps.map(s => s.employeeNo) } }, select: { employeeNo: true, entityCode: true, department: true } });
  const empBy = new Map(emps.map(e => [e.employeeNo, e]));
  const visible = new Set(entitiesFor(user).map(e => e.code));
  const separations = seps.map(s => ({ ...s, ...(empBy.get(s.employeeNo) || {}) })).filter(s => user.role === "group_po" || visible.has(s.entityCode));
  const report = quarterly(exits, { quarter, entity: ent, department: department || null, separations });
  return { ...report, entities: entitiesFor(user), entityName: ent ? entityName(ent) : "All JazzWorld" };
}

router.get("/insights", hrRoles, async (req, res) => {
  try {
    res.json(await reportFor(req));
  } catch (e) {
    fail(res, e);
  }
});

// A stable, non-identifying session code for the flagged table (never the raw id).
const sessionCode = id => `EX-${(parseInt(crypto.createHash("sha256").update(`exit:${id}`).digest("hex").slice(0, 8), 16) % 9000) + 1000}`;
const SENTIMENT_VALUE = { positive: 1, neutral: 0, difficult: -1 };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/* The Home analytics dashboard, from real interviews only: participation (funnel,
   completion rate, average session, language mix) and why people leave (exit eNPS,
   regretted attrition, themes, sentiment through the year, flagged cases). Scoped to
   what the reader may see, for one quarter and entity, with the quarterly report's
   same under-3 suppression. */
async function analyticsFor(user, { quarter, entity } = {}) {
  const ent = entity && entitiesFor(user).some(e => e.code === entity) ? entity : null;
  const scope = scopeWhere(user);
  const entWhere = ent ? { entityCode: ent } : {};

  // One load of the reader's finished interviews, reused for the report and the extras.
  const exits = await loadExits(scope);
  const seps = await prisma.hrSeparation.findMany();
  const emps = await prisma.hrEmployee.findMany({ where: { employeeNo: { in: seps.map(s => s.employeeNo) } }, select: { employeeNo: true, entityCode: true, department: true } });
  const empBy = new Map(emps.map(e => [e.employeeNo, e]));
  const visible = new Set(entitiesFor(user).map(e => e.code));
  const separations = seps.map(s => ({ ...s, ...(empBy.get(s.employeeNo) || {}) })).filter(s => user.role === "group_po" || visible.has(s.entityCode));
  const report = quarterly(exits, { quarter, entity: ent, department: null, separations });
  const range = quarterRange(report.quarter);

  const inRange = d => d && d >= range.from && d < range.to;
  const matchEnt = e => !ent || e.entityCode === ent;

  // Completed interviews in the quarter (the richer entity comes from the HR match).
  const completed = exits.filter(e => matchEnt(e) && inRange(toDate(e.interview.completedAt)));
  const completedIds = completed.map(e => e.id);

  // Funnel: invited (HR voluntary leavers) → started → completed → consented to share.
  const started = await prisma.interview.count({ where: { ...scope, ...entWhere, startedAt: { gte: range.from, lt: range.to } } });
  const consented = completedIds.length
    ? await prisma.consentNote.count({ where: { interviewId: { in: completedIds }, audience: "manager", status: "shared" } })
    : 0;
  const invited = report.coverage.voluntaryExits; // null when there's no HR leaver data
  const funnelBase = invited != null ? invited : started || completed.length || 0;
  const pct = n => (funnelBase ? Math.round((100 * n) / funnelBase) : null);
  const funnelSteps = [];
  if (invited != null) funnelSteps.push({ key: "invited", label: "Invited by HR", n: invited });
  funnelSteps.push({ key: "started", label: "Started with Jazzmin", n: started });
  funnelSteps.push({ key: "completed", label: "Completed all questions", n: completed.length });
  funnelSteps.push({ key: "consented", label: "Consented to share with manager", n: consented });
  const funnel = funnelSteps.map(s => ({ ...s, pct: pct(s.n) }));
  // Biggest fall between consecutive funnel steps.
  let drop = null;
  for (let i = 1; i < funnel.length; i++) {
    const lost = funnel[i - 1].n - funnel[i].n;
    if (lost > 0 && (!drop || lost > drop.lost)) drop = { from: funnel[i - 1].label, to: funnel[i].label, lost };
  }

  // Average completed session length.
  const durations = completed.map(e => e.interview.activeDurationSeconds).filter(x => typeof x === "number" && x > 0);
  const avgSessionSeconds = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null;

  // Completion rate and regretted attrition (shares; under-3 groups suppressed).
  const completionRate = share(completed.length, invited != null ? invited : started);
  const regrettedAttrition = invited ? share(report.coverage.regrettable || 0, invited) : null;

  // Language mix (English / Urdu / Turkish) of completed interviews.
  const LANGS = [["en", "English"], ["ur", "Urdu"], ["tr", "Turkish"]];
  const langMix = LANGS.map(([code, label]) => ({ code, label, n: completed.filter(e => (e.interview.language || "en") === code).length }))
    .filter(r => r.n > 0)
    .map(r => ({ ...r, share: share(r.n, completed.length) }));

  // Themes Jazzmin detected: share of coded exits that mention each driver.
  const coded = completed.filter(e => e.coded);
  const themeCounts = {};
  coded.forEach(e => {
    const codes = new Set((e.drivers || []).map(d => d.code).filter(Boolean));
    if (!codes.size && e.primary) codes.add(e.primary);
    codes.forEach(c => (themeCounts[c] = (themeCounts[c] || 0) + 1));
  });
  const themes = tx.DRIVERS.map(d => ({ code: d.code, label: d.label, n: themeCounts[d.code] || 0 }))
    .filter(r => r.n > 0)
    .sort((a, b) => b.n - a.n)
    .map(r => ({ ...r, share: share(r.n, coded.length) }));

  // Sentiment through the year: average employee-message sentiment per month for the
  // 12 months ending at the quarter — all leavers, and the regrettable ones.
  const from12 = new Date(Date.UTC(range.to.getUTCFullYear(), range.to.getUTCMonth() - 12, 1));
  const regrettableId = new Set(exits.filter(e => e.regrettable === true).map(e => e.id));
  const scopedIds = exits.filter(matchEnt).map(e => e.id);
  const msgs = scopedIds.length
    ? await prisma.message.findMany({
        where: { interviewId: { in: scopedIds }, role: "employee", sentimentTag: { not: null }, createdAt: { gte: from12, lt: range.to } },
        select: { interviewId: true, sentimentTag: true, createdAt: true }
      })
    : [];
  const buckets = new Map();
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(from12.getUTCFullYear(), from12.getUTCMonth() + i, 1));
    buckets.set(`${d.getUTCFullYear()}-${d.getUTCMonth()}`, { y: d.getUTCFullYear(), m: d.getUTCMonth(), all: [], reg: [] });
  }
  msgs.forEach(msg => {
    const v = SENTIMENT_VALUE[msg.sentimentTag];
    if (v === undefined) return;
    const d = toDate(msg.createdAt);
    const b = d && buckets.get(`${d.getUTCFullYear()}-${d.getUTCMonth()}`);
    if (!b) return;
    b.all.push(v);
    if (regrettableId.has(msg.interviewId)) b.reg.push(v);
  });
  const mean = xs => (xs.length ? Math.round((100 * xs.reduce((a, b) => a + b, 0)) / xs.length) / 100 : null);
  const MIN_POINTS = 3;
  const sentiment = [...buckets.values()].map(b => ({
    label: MONTHS[b.m],
    month: `${b.y}-${String(b.m + 1).padStart(2, "0")}`,
    all: b.all.length >= MIN_POINTS ? mean(b.all) : null,
    regretted: b.reg.length >= MIN_POINTS ? mean(b.reg) : null
  }));
  const hasRegretted = sentiment.some(p => p.regretted != null);

  // Flagged by Jazzmin: completed interviews she flagged for a human, this quarter.
  const flaggedRows = await prisma.interview.findMany({
    where: { ...scope, ...entWhere, isFlagged: true, completedAt: { gte: range.from, lt: range.to } },
    select: { id: true, entityCode: true, flagReason: true, hrContext: true }
  });
  const flagged = flaggedRows.map(r => {
    const hr = fromJson(r.hrContext, null);
    const owner = hr && Array.isArray(hr.hrbp) && hr.hrbp[0] && hr.hrbp[0].name ? hr.hrbp[0].name : null;
    return { id: r.id, session: sessionCode(r.id), business: r.entityCode ? entityName(r.entityCode) : "—", reason: r.flagReason || "Flagged for review", owner, status: "Open" };
  });

  return {
    quarter: report.quarter,
    label: report.label,
    quarters: report.quarters,
    entity: ent,
    entities: entitiesFor(user),
    entityName: ent ? entityName(ent) : "All JazzWorld",
    headline: report.headline,
    lines: report.lines,
    kpis: {
      completed: completed.length,
      completionRate,
      avgSessionSeconds,
      enps: report.experience ? report.experience.recommend.enps : null,
      enpsCounts: report.experience ? report.experience.recommend : null,
      regrettedAttrition,
      regrettableN: report.coverage.regrettable,
      voluntaryExits: invited
    },
    funnel,
    funnelBase: invited != null ? "invited" : "started",
    drop,
    langMix,
    themes,
    sentiment,
    hasRegretted,
    flagged
  };
}

router.get("/analytics", hrRoles, async (req, res) => {
  try {
    res.json(await analyticsFor(req.user, req.query));
  } catch (e) {
    fail(res, e);
  }
});

/* Drill into one theme (driver): the coded interviews that mention it, each with the
   employee's own words, how controllable it was, and what would have kept them — plus
   the push/pull split, where it concentrates, and the levers that recur. Same scope,
   quarter and entity as the dashboard, so the numbers agree with the Themes card. Each
   row carries the interview id so the console can open its full exit record. */
async function themeDetailFor(user, code, { quarter, entity } = {}) {
  const driver = tx.DRIVERS.find(x => x.code === code);
  if (!driver) {
    const err = new Error("unknown theme");
    err.status = 404;
    throw err;
  }
  const ent = entity && entitiesFor(user).some(e => e.code === entity) ? entity : null;
  const exits = await loadExits(scopeWhere(user));
  const report = quarterly(exits, { quarter, entity: ent, department: null, separations: [] });
  const range = quarterRange(report.quarter);
  const inRange = d => d && d >= range.from && d < range.to;
  const matchEnt = e => !ent || e.entityCode === ent;
  const coded = exits.filter(e => matchEnt(e) && inRange(toDate(e.interview.completedAt)) && e.coded);

  const pushPull = { push: 0, pull: 0 };
  const controllable = { yes: 0, partly: 0, no: 0 };
  const leverCount = {};
  const deptCount = {};
  const interviews = [];
  coded.forEach(e => {
    const drivers = e.drivers || [];
    const hit = drivers.find(x => x.code === code);
    if (!hit && !(drivers.length === 0 && e.primary === code)) return;
    const pp = hit ? hit.pushPull : "push";
    pushPull[pp === "pull" ? "pull" : "push"] += 1;
    const ctrl = hit ? hit.controllable : null;
    if (ctrl && controllable[ctrl] != null) controllable[ctrl] += 1;
    if (e.lever) leverCount[e.lever] = (leverCount[e.lever] || 0) + 1;
    const dept = (e.employee && e.employee.department) || e.team || null;
    if (dept) deptCount[dept] = (deptCount[dept] || 0) + 1;
    interviews.push({
      id: e.id,
      session: sessionCode(e.id),
      name: e.interview.employeeName || null,
      business: e.entityCode ? entityName(e.entityCode) : null,
      department: dept,
      grade: e.grade || null,
      regrettable: e.regrettable === true,
      pushPull: pp,
      controllable: ctrl,
      rank: hit ? hit.rank : null,
      summary: hit ? hit.summary : null,
      quote: hit && Array.isArray(hit.evidence) && hit.evidence[0] ? hit.evidence[0].quote : null,
      lever: e.lever ? tx.leverLabel(e.lever) : null,
      date: e.date ? toDate(e.date) : null
    });
  });
  interviews.sort((a, b) => (a.rank || 9) - (b.rank || 9) || Number(b.regrettable) - Number(a.regrettable));
  const top = (counts, labelOf) =>
    Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([key, n]) => ({ label: labelOf ? labelOf(key) : key, n }));

  return {
    code,
    label: driver.label,
    hint: driver.hint,
    quarter: report.quarter,
    periodLabel: report.label,
    entityName: ent ? entityName(ent) : "All JazzWorld",
    n: interviews.length,
    share: share(interviews.length, coded.length),
    pushPull,
    controllable,
    topDepartments: top(deptCount),
    topLevers: top(leverCount).slice(0, 3),
    interviews
  };
}

router.get("/analytics/theme/:code", hrRoles, async (req, res) => {
  try {
    res.json(await themeDetailFor(req.user, String(req.params.code || ""), req.query));
  } catch (e) {
    fail(res, e);
  }
});

router.post("/insights/ask", hrRoles, async (req, res) => {
  try {
    const question = String((req.body && req.body.question) || "").trim().slice(0, 500);
    if (!question) return res.status(400).json({ error: "ask a question" });
    const report = await reportFor(req);
    audit(req.user, "ask_jazzy_report", "report", report.quarter, { question });
    res.json(await ask.askReport({ report, question }));
  } catch (e) {
    fail(res, e);
  }
});

// ---- alerts ----------------------------------------------------------------------
router.get("/alerts", hrRoles, async (req, res) => {
  try {
    if (!lastEvaluation) await recheckAlerts(req);
    const where = req.user.role === "group_po" ? {} : { entityCode: { in: req.user.entityCodes.length ? req.user.entityCodes : ["__none__"] } };
    // the ones that need a conversation ("act") first, newest first within each
    const rows = await prisma.alert.findMany({ where, orderBy: [{ severity: "asc" }, { firstSeen: "desc" }] });
    const visibleIds = new Set((await prisma.interview.findMany({ where: scopeWhere(req.user), select: { id: true } })).map(i => i.id));
    res.json({
      alerts: rows.map(a => ({ ...a, ruleLabel: (alerts.RULES[a.rule] || {}).label || a.rule, detail: { ...a.detail, people: (a.detail.people || []).filter(p => visibleIds.has(p.id)) } })),
      rules: Object.entries(alerts.RULES).map(([k, r]) => ({ key: k, ...r })),
      evaluation: lastEvaluation
    });
  } catch (e) {
    fail(res, e);
  }
});

router.post("/alerts/recheck", hrRoles, async (req, res) => {
  try {
    res.json(await recheckAlerts(req));
  } catch (e) {
    fail(res, e);
  }
});

router.patch("/alerts/:id", hrRoles, async (req, res) => {
  try {
    const a = await prisma.alert.findUnique({ where: { id: req.params.id } });
    if (!a || (req.user.role !== "group_po" && !req.user.entityCodes.includes(a.entityCode))) return res.status(404).json({ error: "not found" });
    const status = req.body && req.body.status;
    if (!["open", "acknowledged", "actioned", "dismissed"].includes(status)) return res.status(400).json({ error: "status must be open, acknowledged, actioned or dismissed" });
    const row = await prisma.alert.update({ where: { id: a.id }, data: { status, detail: { ...a.detail, history: [...(a.detail.history || []), { status, by: req.user.email, at: new Date().toISOString(), note: req.body.note ? String(req.body.note).slice(0, 300) : null }] } } });
    audit(req.user, "alert_status", "alert", a.id, { status });
    res.json({ alert: row });
  } catch (e) {
    fail(res, e);
  }
});

// ---- HR data upload (Group P&O) ------------------------------------------------------
router.get("/hr/status", hrRoles, async (req, res) => {
  try {
    const [employees, leavers, events, cycles, matched, unmatched, batches] = await Promise.all([
      prisma.hrEmployee.count(),
      prisma.hrSeparation.count(),
      prisma.hrEvent.count(),
      prisma.compCycle.findMany({ orderBy: { date: "desc" } }),
      prisma.interview.count({ where: { hrEmployeeNo: { not: null } } }),
      prisma.interview.count({ where: { hrEmployeeNo: null, status: "completed" } }),
      prisma.hrImportBatch.findMany({ orderBy: { createdAt: "desc" }, take: 20, select: { id: true, fileName: true, uploadedBy: true, status: true, summary: true, createdAt: true, committedAt: true, rolledBackAt: true } })
    ]);
    res.json({ employees, leavers, events, cycles, matched, unmatched, batches, canUpload: req.user.role === "group_po", entities: ENTITIES });
  } catch (e) {
    fail(res, e);
  }
});

router.get("/hr/template", hrRoles, async (req, res) => {
  try {
    const buf = await buildTemplate();
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="Jazzmin_HR_upload_template.xlsx"');
    res.send(Buffer.from(buf));
  } catch (e) {
    fail(res, e);
  }
});

router.post("/hr/upload", groupOnly, express.raw({ type: () => true, limit: "15mb" }), async (req, res) => {
  try {
    if (!req.body || !req.body.length) return res.status(400).json({ error: "no file" });
    const fileName = String(req.get("x-file-name") || "upload.xlsx").slice(0, 200);
    const batch = await hrImport.preview(req.body, { fileName, uploadedBy: req.user.email });
    audit(req.user, "hr_upload_preview", "hr_batch", batch.id, batch.summary);
    res.json({ batch: { id: batch.id, fileName: batch.fileName, status: batch.status, summary: batch.summary, problems: batch.problems } });
  } catch (e) {
    fail(res, e);
  }
});

router.get("/hr/batches/:id", groupOnly, async (req, res) => {
  try {
    const b = await prisma.hrImportBatch.findUnique({ where: { id: req.params.id }, select: { id: true, fileName: true, uploadedBy: true, status: true, summary: true, problems: true, createdAt: true, committedAt: true } });
    if (!b) return res.status(404).json({ error: "not found" });
    res.json({ batch: b });
  } catch (e) {
    fail(res, e);
  }
});

async function afterHrChange(req, interviewIds) {
  await matchInterviews();
  // newly matched or changed context: rewrite headlines (coded) or code them (not yet)
  const ivs = await prisma.interview.findMany({ where: { id: { in: interviewIds }, status: "completed" }, select: { id: true, codingStatus: true } });
  for (const iv of ivs) jobs.enqueue(iv.id, { mode: iv.codingStatus === "done" ? "diagnosis" : "full" });
  await recheckAlerts(req).catch(e => console.error("alert recheck failed", e.message));
}

router.post("/hr/batches/:id/commit", groupOnly, async (req, res) => {
  try {
    const out = await hrImport.commit(req.params.id, req.user.email);
    audit(req.user, "hr_upload_commit", "hr_batch", req.params.id, { matched: out.matched.length, events: out.events, cycles: out.cycles });
    // every completed interview of the people in this upload gets its context refreshed
    const batch = await prisma.hrImportBatch.findUnique({ where: { id: req.params.id } });
    const emails = (batch.rows.Employees || []).map(e => e.workEmail).filter(Boolean);
    const affected = await prisma.interview.findMany({ where: { OR: [{ employeeEmail: { in: emails } }, { id: { in: out.matched } }] }, select: { id: true } });
    afterHrChange(req, affected.map(i => i.id)).catch(e => console.error("after HR commit", e.message));
    res.json({ committed: true, matched: out.matched.length, events: out.events, cycles: out.cycles });
  } catch (e) {
    fail(res, e);
  }
});

router.post("/hr/batches/:id/rollback", groupOnly, async (req, res) => {
  try {
    const out = await hrImport.rollback(req.params.id);
    audit(req.user, "hr_upload_rollback", "hr_batch", req.params.id, { interviews: out.interviews.length });
    afterHrChange(req, out.interviews).catch(e => console.error("after HR rollback", e.message));
    res.json({ rolledBack: true, interviews: out.interviews.length });
  } catch (e) {
    fail(res, e);
  }
});

router.post("/hr/batches/:id/discard", groupOnly, async (req, res) => {
  try {
    const b = await prisma.hrImportBatch.updateMany({ where: { id: req.params.id, status: "preview" }, data: { status: "discarded", rows: {} } });
    if (!b.count) return res.status(409).json({ error: "only a preview can be discarded" });
    audit(req.user, "hr_upload_discard", "hr_batch", req.params.id);
    res.json({ discarded: true });
  } catch (e) {
    fail(res, e);
  }
});

/* Nightly: alerts are recomputed at 01:30 Pakistan time even when nothing new came
   in, so rules with a time window clear on their own. */
let nightlyTimer = null;
function startNightly() {
  if (nightlyTimer) return;
  let lastDay = null;
  nightlyTimer = setInterval(() => {
    const pk = new Date(Date.now() + 5 * 3600e3);
    const day = pk.toISOString().slice(0, 10);
    if (day !== lastDay && (pk.getUTCHours() > 1 || (pk.getUTCHours() === 1 && pk.getUTCMinutes() >= 30))) {
      lastDay = day;
      recheckAlerts().catch(e => console.error("nightly alerts failed", e.message));
    }
  }, 10 * 60 * 1000);
  nightlyTimer.unref();
}

module.exports = { router, startNightly, recheckAlerts, reportForUser, recordFor };
