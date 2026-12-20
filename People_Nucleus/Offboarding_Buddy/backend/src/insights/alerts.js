/* The alert rules from Tazeen's report, computed over coded exits. Each rule is a
   pure function with its thresholds in RULES, returning alerts that say why they
   fired (threshold vs what was seen), which exits count, and what would clear it.
   evaluate() stores them de-duplicated by key: a rule that keeps firing updates its
   alert, one that stops firing is marked cleared, and only new alerts are emailed
   (to the entity's HRBPs, a link and the rule, never interview text).
   Red flags are not here: they go to Employee Relations the moment they're made. */
const prisma = require("../db");
const { loadExits } = require("./exits");
const { managerCode } = require("./aggregates");
const { entityName } = require("../hr/entities");
const { driverLabel } = require("./taxonomy");

const DAY = 864e5;
const RULES = {
  single_mgr: { label: "Single regrettable manager exit", windowDays: 90, goesTo: "HRBP", managerTold: "Not yet; the HRBP logs it and watches" },
  team_repeat: { label: "Team repeat", maxTeam: 15, minExits: 2, windowDays: 182, goesTo: "HRBP", managerTold: "Yes: an HRBP conversation framed as a team diagnosis" },
  mgr_threshold: { label: "Manager threshold", minExits: 3, windowDays: 365, goesTo: "HRBP, then the manager's manager", managerTold: "Yes: HRBP first, within a week, before it appears anywhere else" },
  team_spike: { label: "Team spike", windowDays: 90, factor: 2, minExits: 2, goesTo: "HRBP, BU CEO", managerTold: "Yes, via the HRBP" },
  asr_cluster: { label: "Pay review cluster", share: 0.35, minExits: 5, days: 90, windowDays: 365, goesTo: "Rewards, BU CEO", managerTold: "Not individually" },
  dest_cluster: { label: "Destination cluster", minExits: 3, windowDays: 182, goesTo: "HRBP, Talent Acquisition", managerTold: "No" }
};

const within = (e, now, days) => e.date && e.date <= now && now - e.date <= days * DAY;
const groupBy = (list, fn) => {
  const m = new Map();
  for (const x of list) {
    const k = fn(x);
    if (k == null || k === "") continue;
    (m.get(k) || m.set(k, []).get(k)).push(x);
  }
  return m;
};
const people = list => list.map(e => ({ id: e.id, name: e.employee ? e.employee.name : e.interview.employeeName, date: e.date && e.date.toISOString().slice(0, 10), driver: e.primary }));

function evaluateRules(exits, { now = new Date(), headcount = {} } = {}) {
  const out = [];
  const unavailable = [];
  const coded = exits.filter(e => e.coded && e.voluntary !== false);

  // 1. One regrettable exit that codes the manager (main or second reason)
  for (const e of coded.filter(x => x.regrettable && within(x, now, RULES.single_mgr.windowDays) && x.drivers.slice(0, 2).some(d => d.code === "MGR"))) {
    out.push({
      rule: "single_mgr", key: `single_mgr:${e.id}`, entityCode: e.entityCode, severity: "watch",
      title: `A regrettable exit names the manager${e.team ? ` · ${e.team}` : ""}`,
      detail: { why: "A regrettable exit coded the manager as its main or second reason.", threshold: "1 regrettable exit with MGR as primary or secondary", observed: `${e.employee ? e.employee.name : "1 leaver"}, ${driverLabel(e.drivers[0].code)} first`, interviewIds: [e.id], people: people([e]), clears: `Clears after ${RULES.single_mgr.windowDays} days without another`, goesTo: RULES.single_mgr.goesTo, managerTold: RULES.single_mgr.managerTold }
    });
  }

  // 2. Two exits in a small team within six months, same main reason
  const teams = groupBy(coded.filter(e => within(e, now, RULES.team_repeat.windowDays)), e => e.team);
  for (const [team, list] of teams) {
    const size = list[0].teamSize;
    if (size == null) continue;
    if (size > RULES.team_repeat.maxTeam) continue;
    for (const [driver, same] of groupBy(list, e => e.primary)) {
      if (same.length < RULES.team_repeat.minExits) continue;
      out.push({
        rule: "team_repeat", key: `team_repeat:${team}:${driver}`, entityCode: same[0].entityCode, severity: "act",
        title: `${same.length} exits from ${team} cite ${driverLabel(driver).toLowerCase()}`,
        detail: { why: `${same.length} people left ${team} (team of ${size}) within six months with the same main reason.`, threshold: `${RULES.team_repeat.minExits}+ exits, same main reason, team of ${RULES.team_repeat.maxTeam} or fewer, ${RULES.team_repeat.windowDays} days`, observed: `${same.length} exits, ${driverLabel(driver)}, team of ${size}`, interviewIds: same.map(e => e.id), people: people(same), clears: "Clears when fewer than two of these exits fall inside the last six months", goesTo: RULES.team_repeat.goesTo, managerTold: RULES.team_repeat.managerTold }
      });
    }
  }

  // 3. Three manager-coded exits under one manager in a year, any team size
  for (const [mgr, list] of groupBy(coded.filter(e => within(e, now, RULES.mgr_threshold.windowDays)), e => e.managerNo)) {
    const mgrCoded = list.filter(e => e.drivers.some(d => d.code === "MGR"));
    if (mgrCoded.length < RULES.mgr_threshold.minExits) continue;
    const code = managerCode(mgr);
    out.push({
      rule: "mgr_threshold", key: `mgr_threshold:${mgr}`, entityCode: list[0].entityCode, severity: "act",
      title: `Manager ${code} crosses the threshold: ${mgrCoded.length} manager-coded exits in 12 months`,
      detail: { why: `${mgrCoded.length} people who reported to ${code} named the manager as a reason for leaving within a year.`, threshold: `${RULES.mgr_threshold.minExits} MGR-coded exits in ${RULES.mgr_threshold.windowDays} days`, observed: `${mgrCoded.length} of ${list.length} exits`, managerCode: code, unit: list[0].team || list[0].employee && list[0].employee.department, interviewIds: mgrCoded.map(e => e.id), people: people(mgrCoded), clears: "Clears when fewer than three fall inside the last 12 months", goesTo: RULES.mgr_threshold.goesTo, managerTold: RULES.mgr_threshold.managerTold, validate: "Check against the team's engagement data before the conversation goes beyond the HRBP." }
    });
  }

  // 4. A team losing people at more than twice its entity's rate over 90 days
  const recent = coded.filter(e => within(e, now, RULES.team_spike.windowDays));
  const byEntity = groupBy(recent, e => e.entityCode);
  for (const [team, list] of groupBy(recent, e => e.team)) {
    const size = list[0].teamSize;
    const ent = list[0].entityCode;
    const entHead = headcount[ent];
    if (!size || !entHead) {
      unavailable.push({ rule: "team_spike", subject: team, reason: !size ? "no team size in the HR data" : "no headcount for the entity" });
      continue;
    }
    if (list.length < RULES.team_spike.minExits) continue;
    const teamRate = list.length / size;
    const entRate = (byEntity.get(ent) || []).length / entHead;
    if (entRate && teamRate > RULES.team_spike.factor * entRate)
      out.push({
        rule: "team_spike", key: `team_spike:${team}`, entityCode: ent, severity: "act",
        title: `${team} is losing people at ${Math.round(teamRate / entRate)}× the ${entityName(ent)} rate`,
        detail: { why: `${list.length} of ${size} left ${team} in 90 days, against ${(byEntity.get(ent) || []).length} of ${entHead} across ${entityName(ent)}.`, threshold: `team rate over ${RULES.team_spike.factor}× the entity rate, 90 days`, observed: `${Math.round(teamRate * 1000) / 10}% vs ${Math.round(entRate * 1000) / 10}%`, interviewIds: list.map(e => e.id), people: people(list), clears: "Clears when the team's 90-day rate falls under twice the entity's", goesTo: RULES.team_spike.goesTo, managerTold: RULES.team_spike.managerTold }
      });
  }

  // 5. Regrettable exits bunched in the 90 days after the pay review outcome
  for (const [ent, list] of groupBy(coded.filter(e => e.regrettable && within(e, now, RULES.asr_cluster.windowDays) && e.facts.daysAfterAsr != null), e => e.entityCode)) {
    if (list.length < RULES.asr_cluster.minExits) continue;
    const near = list.filter(e => e.facts.daysAfterAsr >= 0 && e.facts.daysAfterAsr <= RULES.asr_cluster.days);
    if (near.length / list.length <= RULES.asr_cluster.share) continue;
    const asr = near[0].facts.asr;
    out.push({
      rule: "asr_cluster", key: `asr_cluster:${ent}:${asr ? asr.name : "asr"}`, entityCode: ent, severity: "act",
      title: `${Math.round((100 * near.length) / list.length)}% of ${entityName(ent)}'s regrettable exits came within 90 days of the ${asr ? asr.name : "pay review"} outcome`,
      detail: { why: `${near.length} of ${list.length} regrettable exits resigned within ${RULES.asr_cluster.days} days of the pay review outcome.`, threshold: `over ${Math.round(RULES.asr_cluster.share * 100)}% of regrettable exits (at least ${RULES.asr_cluster.minExits}) within ${RULES.asr_cluster.days} days`, observed: `${near.length} of ${list.length}`, interviewIds: near.map(e => e.id), people: people(near), clears: "Clears when the share falls to 35% or less", goesTo: RULES.asr_cluster.goesTo, managerTold: RULES.asr_cluster.managerTold }
    });
  }
  if (!coded.some(e => e.facts.asr)) unavailable.push({ rule: "asr_cluster", subject: "all", reason: "no pay review (ASR outcome) date in the HR data" });

  // 6. Three people from one skill family going to the same employer in six months
  const withEmployer = coded.filter(e => within(e, now, RULES.dest_cluster.windowDays) && e.destination && e.destination.employer);
  for (const [k, list] of groupBy(withEmployer, e => `${e.skillFamily || e.team || "?"}|${String(e.destination.employer).toLowerCase().trim()}`)) {
    if (list.length < RULES.dest_cluster.minExits) continue;
    const [skill] = k.split("|");
    out.push({
      rule: "dest_cluster", key: `dest_cluster:${k}`, entityCode: list[0].entityCode, severity: "watch",
      title: `${list.length} ${skill} leavers went to ${list[0].destination.employer}`,
      detail: { why: `${list.length} people from the same skill family joined one employer within six months.`, threshold: `${RULES.dest_cluster.minExits} exits from one skill family to one employer in ${RULES.dest_cluster.windowDays} days`, observed: `${list.length} to ${list[0].destination.employer}`, interviewIds: list.map(e => e.id), people: people(list), clears: "Clears when fewer than three fall inside six months", goesTo: RULES.dest_cluster.goesTo, managerTold: RULES.dest_cluster.managerTold }
    });
  }
  return { alerts: out, unavailable };
}

/** Recomputes every rule and stores the result; returns what changed. */
async function evaluate({ now = new Date(), consoleOrigin = null } = {}) {
  const exits = await loadExits();
  const heads = await prisma.hrEmployee.groupBy({ by: ["entityCode"], _count: { _all: true } });
  const headcount = Object.fromEntries(heads.map(h => [h.entityCode, h._count._all]));
  const { alerts, unavailable } = evaluateRules(exits, { now, headcount });
  const keys = new Set(alerts.map(a => a.key));
  const fresh = [];
  for (const a of alerts) {
    const prev = await prisma.alert.findUnique({ where: { key: a.key } });
    if (!prev) fresh.push(await prisma.alert.create({ data: { ...a, detail: a.detail } }));
    else await prisma.alert.update({ where: { key: a.key }, data: { title: a.title, detail: a.detail, severity: a.severity, entityCode: a.entityCode, lastSeen: now, ...(prev.status === "cleared" ? { status: "open" } : {}) } });
  }
  const cleared = await prisma.alert.updateMany({ where: { status: { in: ["open", "acknowledged"] }, key: { notIn: [...keys] } }, data: { status: "cleared" } });
  // new alerts: email the entity's HRBPs (no interview text, just the rule and a link)
  if (fresh.length) {
    const { enqueue } = require("../outbox");
    const hrbps = await prisma.consoleUser.findMany({ where: { role: "hrbp" } });
    for (const a of fresh) {
      const to = hrbps.filter(u => a.entityCode && u.entityCodes.includes(a.entityCode)).map(u => u.email);
      if (!to.length) continue;
      await enqueue("alert", to, { title: a.title, rule: RULES[a.rule].label, consoleUrl: `${process.env.CONSOLE_URL || consoleOrigin || ""}/admin` }).catch(() => {});
      await prisma.alert.update({ where: { id: a.id }, data: { emailedAt: new Date() } });
    }
  }
  return { fired: alerts.length, new: fresh.length, cleared: cleared.count, unavailable, evaluatedAt: now.toISOString() };
}

module.exports = { RULES, evaluateRules, evaluate };
